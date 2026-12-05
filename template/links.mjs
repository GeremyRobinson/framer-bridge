#!/usr/bin/env node
// Keeps folders in step between linked repositories, as listed in .links.json:
//
//   {
//     "pull": [{ "repo": "owner/name", "branch": "main", "path": "content", "into": "content", "propose": true }],
//     "push": [{ "repo": "owner/other", "branch": "main" }]
//   }
//
//   node tools/links.mjs pull     copy each "pull" folder into this repo, commit what changed
//                                 and tell the "push" repos when something did
//
// A link with "propose" asks first: its first copy goes straight in, and every later
// change arrives as a pull request from the branch bridge/update-<folder>, so this
// repository's own checks run on it before anyone merges it.
//   node tools/links.mjs notify   tell each "push" repo watching this branch to pull now
//
// SYNC_TOKEN is a GitHub token that can read the linked repos and start their
// workflows. Without it, public repos still pull with GITHUB_TOKEN, on the
// timer. An empty "path" means the whole repository. Node 20+.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, appendFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const CONFIG = ".links.json";
const TOKEN = process.env.SYNC_TOKEN || "";
const READ_TOKEN = TOKEN || process.env.GITHUB_TOKEN || "";
// Overridable for tests.
const GIT_BASE = process.env.LINKS_GIT_BASE || "https://github.com";
const API = process.env.LINKS_API_BASE || "https://api.github.com";
// Never copied between repos, and never written into.
const PROTECTED = [".git", ".github", "tools", CONFIG, ".site.json"];

const log = (s) => console.log(s);
const warn = (s) => console.log(`::warning::${s}`);
const fail = (s) => console.log(`::error::${s}`);
const scrub = (s) => (READ_TOKEN ? String(s).split(READ_TOKEN).join("***") : String(s));

function git(args, opts = {}) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts }).trim();
}

function readConfig() {
  if (!existsSync(CONFIG)) return { pull: [], push: [] };
  const c = JSON.parse(readFileSync(CONFIG, "utf8"));
  return { pull: c.pull || [], push: c.push || [] };
}

/** A folder inside the repo: no leading or trailing slash, no "..". */
function cleanDir(v) {
  const d = String(v ?? "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (d.split("/").some((part) => part === ".." || part === ".")) throw new Error(`"${v}" can't contain . or ..`);
  return d;
}

function checkLink(link) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(link.repo || "")) throw new Error(`"${link.repo}" isn't an owner/name repository`);
  if (link.branch && !/^[\w./-]+$/.test(link.branch)) throw new Error(`"${link.branch}" isn't a branch name`);
  const from = cleanDir(link.path);
  const into = cleanDir(link.into);
  if (!into) throw new Error(`the link from ${link.repo} needs a folder to copy into`);
  if (PROTECTED.includes(into.split("/")[0])) throw new Error(`${into} is kept for the repository's own setup`);
  return { ...link, from, into };
}

function cloneUrl(repo) {
  if (GIT_BASE.startsWith("https://") && READ_TOKEN) {
    return `${GIT_BASE.replace("https://", `https://x-access-token:${READ_TOKEN}@`)}/${repo}.git`;
  }
  return `${GIT_BASE}/${repo}.git`;
}

/** A copy of the linked folder's repository: { tmp, sha, src }. The caller removes tmp. */
function fetchSource(link) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "link-"));
  try {
    try {
      git(["clone", "-q", "--depth", "1", ...(link.branch ? ["--branch", link.branch] : []), cloneUrl(link.repo), tmp]);
    } catch (err) {
      throw new Error(`couldn't read ${link.repo}${link.branch ? ` (${link.branch})` : ""}. ${TOKEN ? "Check it still exists and the token can read it." : "Private repositories need the SYNC_TOKEN secret."}\n${scrub(err.stderr || err.message)}`);
    }
    const sha = git(["-C", tmp, "rev-parse", "--short", "HEAD"]);
    const src = path.join(tmp, link.from);
    if (!existsSync(src)) throw new Error(`${link.repo} has no folder "${link.from}"`);
    return { tmp, sha, src };
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
}

/** Make link.into an exact copy of the source folder and stage it. True when that changed anything. */
function copyIn(link, src) {
  // Files removed at the source go here too.
  const skip = new Set([".git", ...(link.from ? [] : PROTECTED)].map((p) => path.join(src, p)));
  rmSync(link.into, { recursive: true, force: true });
  mkdirSync(link.into, { recursive: true });
  cpSync(src, link.into, { recursive: true, verbatimSymlinks: true, filter: (f) => !skip.has(f) });
  git(["add", "-A", "--", link.into]);
  try { git(["diff", "--cached", "--quiet"]); return false; } catch { return true; }
}

const label = (link) => `${link.repo}${link.from ? `/${link.from}` : ""}`;
const proposalBranch = (link) => `bridge/update-${link.into.replace(/[^\w.-]+/g, "-")}`;
const treeOf = (ref, dir) => { try { return git(["rev-parse", "-q", "--verify", `${ref}:${dir}`]); } catch { return null; } };

/** Push a proposal's branch. */
function pushProposal(name) {
  const repo = process.env.GITHUB_REPOSITORY;
  // With SYNC_TOKEN the push is yours, so the repository's checks run on it: GitHub starts
  // none for a push made with the workflow's own token. The checkout step leaves that
  // token in git's settings as a header, which has to be cleared for another to be used.
  if (TOKEN && repo && GIT_BASE.startsWith("https://")) {
    git(["-c", `http.${GIT_BASE}/.extraheader=`, "push", "-q", "--force", cloneUrl(repo), `HEAD:refs/heads/${name}`]);
  } else {
    git(["push", "-q", "--force", "origin", `HEAD:refs/heads/${name}`]);
  }
}

const api = (url, init = {}) => fetch(`${API}${url}`, {
  ...init,
  headers: { Authorization: `Bearer ${READ_TOKEN}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
}).then(async (res) => ({ ok: res.ok, status: res.status, body: await res.json().catch(() => null) }), (err) => ({ ok: false, status: 0, body: { message: err.message } }));

/** Every pull request made from a proposal's branch, newest first. */
async function proposals(name) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo || !READ_TOKEN) return [];
  const r = await api(`/repos/${repo}/pulls?state=all&per_page=30&head=${encodeURIComponent(`${repo.split("/")[0]}:${name}`)}`);
  return r.ok && Array.isArray(r.body) ? r.body : [];
}

/** Open the pull request for a proposal's branch. Returns its number, or null. */
async function openProposal(link, name, base, sha) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo || !READ_TOKEN) { warn(`Pushed ${name}. Open a pull request from it to bring the update in.`); return null; }
  const made = await api(`/repos/${repo}/pulls`, {
    method: "POST",
    body: JSON.stringify({
      title: `Update ${link.into} from ${label(link)} (${sha})`,
      head: name,
      base,
      body: `${label(link)} changed, and this link asks before updating.\n\nMerging this replaces \`${link.into}/\` with the new version. Nothing here changes until then. Later changes to ${link.repo} update this same pull request; closing it skips this version.`,
    }),
  });
  if (made.ok) return made.body.number;
  const why = made.status === 403 && !TOKEN
    ? "Allow it under Settings, Actions, General: \"Allow GitHub Actions to create and approve pull requests\"."
    : `GitHub answered ${made.status}${made.body?.message ? `: ${made.body.message}` : ""}.`;
  warn(`Pushed ${name}, but couldn't open its pull request. ${why} Until then, open one from that branch yourself.`);
  return null;
}

/**
 * Bring a "propose" link's change in as a pull request instead of a commit.
 * Returns what happened, for the log and the summary.
 */
async function propose(link, base) {
  const name = proposalBranch(link);
  const { tmp, sha, src } = fetchSource(link);
  try {
    git(["checkout", "-q", "-B", name]);
    const changed = copyIn(link, src);
    let waiting = true;
    try { git(["fetch", "-q", "origin", `+refs/heads/${name}:refs/remotes/origin/${name}`]); } catch { waiting = false; }
    if (!changed) {
      // It's here already (the last proposal was merged, or the source went back):
      // a proposal still open has nothing left to propose.
      if (waiting) { try { git(["push", "-q", "origin", "--delete", name]); } catch {} }
      return { sha, words: "no change" };
    }
    git(["commit", "-q", "-m", `Update ${link.into} from ${label(link)} (${sha})`]);
    const prs = await proposals(name);
    const open = prs.find((p) => p.state === "open");
    // Closed without merging: this version was turned down. The next one is proposed again.
    const declined = !open && prs.find((p) => p.state === "closed" && !p.merged_at && String(p.title).endsWith(`(${sha})`));
    if (declined) return { sha, words: `turned down in #${declined.number}` };
    // The same version may be waiting already: pushing it again would only restart its checks.
    const same = waiting && treeOf(`refs/remotes/origin/${name}`, link.into) === treeOf("HEAD", link.into);
    if (!same) pushProposal(name);
    // An open proposal now holds this version: its title says which, so turning it down is remembered.
    if (open && !same) await api(`/repos/${process.env.GITHUB_REPOSITORY}/pulls/${open.number}`, { method: "PATCH", body: JSON.stringify({ title: `Update ${link.into} from ${label(link)} (${sha})` }) });
    const number = open ? open.number : await openProposal(link, name, base, sha);
    return { sha, words: number ? `proposed in #${number}` : `proposed on ${name}` };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    try { git(["reset", "-q", "--hard"]); git(["checkout", "-q", "-f", base]); } catch (err) { warn(`Couldn't go back to ${base}: ${scrub(err.stderr || err.message)}`); }
  }
}

function summary(lines) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}

async function pull() {
  const { pull: links } = readConfig();
  if (!links.length) return log("Nothing to pull.");
  git(["config", "user.name", "github-actions[bot]"]);
  git(["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);
  const rows = ["| From | Into | Version | Changed |", "| --- | --- | --- | --- |"];
  let commits = 0, failures = 0;
  const branch = process.env.GITHUB_REF_NAME || git(["rev-parse", "--abbrev-ref", "HEAD"]);
  const later = [];
  for (const raw of links) {
    let link, tmp;
    try {
      link = checkLink(raw);
      // A link that asks first waits until the rest is pushed. Its first copy doesn't ask:
      // there is nothing here yet to protect.
      if (link.propose && existsSync(link.into)) { later.push(link); continue; }
      const got = fetchSource(link);
      tmp = got.tmp;
      const changed = copyIn(link, got.src);
      if (changed) {
        git(["commit", "-q", "-m", `Update ${link.into} from ${label(link)} (${got.sha})`]);
        commits++;
      }
      log(`${label(link)} @ ${got.sha} -> ${link.into}: ${changed ? "updated" : "no change"}`);
      rows.push(`| ${link.repo}/${link.from} | ${link.into}/ | ${got.sha} | ${changed ? "yes" : "no"} |`);
    } catch (err) {
      failures++;
      fail(scrub(err.message));
      rows.push(`| ${raw.repo}/${raw.path || ""} | ${raw.into || ""}/ | – | failed |`);
      git(["reset", "-q"]);
    } finally {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
    }
  }
  if (commits) {
    let pushed = false;
    for (let i = 0; i < 3 && !pushed; i++) {
      try {
        git(["pull", "-q", "--rebase", "origin", branch]);
        git(["push", "-q", "origin", `HEAD:${branch}`]);
        pushed = true;
      } catch (err) {
        warn(`Push attempt ${i + 1} failed: ${scrub(err.stderr || err.message)}`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    if (!pushed) { summary(rows); fail("Couldn't push the pulled changes"); process.exit(1); }
    log(`Pushed ${commits} update${commits > 1 ? "s" : ""}.`);
    // Pushes made with GITHUB_TOKEN don't start workflows, so pass the news on.
    await notify(branch);
  }
  for (const link of later) {
    try {
      const r = await propose(link, branch);
      log(`${label(link)} @ ${r.sha} -> ${link.into}: ${r.words}`);
      rows.push(`| ${link.repo}/${link.from} | ${link.into}/ | ${r.sha} | ${r.words} |`);
    } catch (err) {
      failures++;
      fail(scrub(err.stderr || err.message));
      rows.push(`| ${link.repo}/${link.from} | ${link.into}/ | – | failed |`);
    }
  }
  summary(rows);
  if (failures) process.exit(1);
}

async function notify(branch = process.env.GITHUB_REF_NAME) {
  const { push: targets } = readConfig();
  const due = targets.filter((t) => !t.branch || !branch || t.branch === branch);
  if (!due.length) return log("No linked repositories to tell."), 0;
  if (!TOKEN) return warn("SYNC_TOKEN isn't set, so linked repositories pick up changes on their timer instead."), 0;
  let failures = 0;
  for (const t of due) {
    const res = await fetch(`${API}/repos/${t.repo}/dispatches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
      body: JSON.stringify({ event_type: "source-updated", client_payload: { from: process.env.GITHUB_REPOSITORY || "" } }),
    }).catch((err) => ({ ok: false, status: 0, statusText: err.message }));
    if (res.ok) log(`Told ${t.repo} to pull.`);
    else { failures++; warn(`Couldn't reach ${t.repo}: ${res.status} ${res.statusText}`); }
  }
  return failures === due.length ? 1 : 0;
}

const cmd = process.argv[2];
if (cmd === "pull") await pull();
else if (cmd === "notify") process.exitCode = await notify();
else {
  console.error("Usage: node tools/links.mjs pull|notify");
  process.exit(2);
}
