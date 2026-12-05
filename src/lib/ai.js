// Claude accounts as blocks. Each account answers its own trigger phrase ("@claude",
// "@claude-pro") in the repositories it's added to, through Claude Code's GitHub Action
// (anthropics/claude-code-action): Bridge commits a workflow per account per repository,
// .github/workflows/claude-<id>.yml, which reads that account's key (from
// `claude setup-token`) from its own Actions secret, sealed in the browser. Bridge never
// keeps the key. The Claude GitHub app, installed once on a repository, posts the answers;
// it's the same for every account.

import { S, changed, saveSystems as save } from "./bridge.js";
import { gh, commitFiles, putSecret, secretNames } from "./github.js";

export const APP_URL = "https://github.com/apps/claude/installations/new";
export const slug = (name) => String(name).toLowerCase().replace(/^claude\b/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "claude";
export const fileOf = (a) => `claude-${a.id}.yml`;
export const pathOf = (a) => `.github/workflows/${fileOf(a)}`;
export const secretOf = (a) => `CLAUDE_CODE_OAUTH_TOKEN_${a.id.toUpperCase().replace(/-/g, "_")}`;
/** A trigger is @ and a name: letters, digits and hyphens. */
export const okTrigger = (t) => /^@[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(t);

// GitHub's expressions have no word boundaries, so an account skips comments that only
// mention another account whose trigger starts with its own ("@claude" and "@claude-pro").
function said(a, x) {
  const others = (S.ai || []).filter((o) => okTrigger(o.trigger) && o.id !== a.id && o.trigger.toLowerCase().startsWith(a.trigger.toLowerCase()) && o.trigger.length > a.trigger.length);
  return [`contains(${x}, '${a.trigger}')`, ...others.map((o) => `!contains(${x}, '${o.trigger}')`)].join(" && ");
}

/** A name on one line, without anything YAML or a commit message would read differently. */
export const cleanName = (n) => String(n).replace(/[\u0000-\u001f\u007f#"'`$\\{}]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

/** The workflow for one account in one repository. */
export function workflow(a) {
  if (!okTrigger(a.trigger) || !/^[a-z0-9-]+$/.test(a.id)) throw new Error("That account's phrase can't be used.");
  a = { ...a, name: cleanName(a.name) || "Claude" };
  const c = "github.event.comment.body", r = "github.event.review.body", i = "format('{0} {1}', github.event.issue.title, github.event.issue.body)";
  return `# ${a.name} answers "${a.trigger}" in this repository's issues and pull requests.
# Set up by Bridge. The key is the secret ${secretOf(a)}, from \`claude setup-token\`.
name: ${JSON.stringify(a.name)}
on:
  issue_comment:
    types: [created]
  pull_request_review_comment:
    types: [created]
  pull_request_review:
    types: [submitted]
  issues:
    types: [opened]
concurrency:
  group: claude-${a.id}-\${{ github.event.issue.number || github.event.pull_request.number }}
jobs:
  claude:
    if: >-
      ((github.event_name == 'issue_comment' || github.event_name == 'pull_request_review_comment') && ${said(a, c)}) ||
      (github.event_name == 'pull_request_review' && ${said(a, r)}) ||
      (github.event_name == 'issues' && ${said(a, i)})
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      issues: write
      id-token: write
      actions: read
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 1
      - uses: anthropics/claude-code-action@v1
        with:
          claude_code_oauth_token: \${{ secrets.${secretOf(a)} }}
          trigger_phrase: "${a.trigger}"
`;
}

// ------------------------------------------------------------------ the accounts, saved

export function addAccount({ name, trigger }) {
  let id = slug(name), n = 2;
  while (S.ai.some((a) => a.id === id)) id = `${slug(name)}-${n++}`;
  const a = { id, name: cleanName(name) || "Claude", trigger: trigger.trim(), repos: [] };
  S.ai.push(a);
  save();
  return a;
}
export function removeAccount(id) { S.ai = S.ai.filter((a) => a.id !== id); S.aiRuns.delete(id); save(); }
export function restoreAccount(a) { if (!S.ai.some((x) => x.id === a.id)) { S.ai.push(a); save(); } }

/** Accounts whose phrases start one with the other skip each other's: their workflows go together. */
const related = (a, o) => o.id !== a.id && (o.trigger.toLowerCase().startsWith(a.trigger.toLowerCase()) || a.trigger.toLowerCase().startsWith(o.trigger.toLowerCase()));
function filesFor(full, a) {
  const files = { [pathOf(a)]: workflow(a) };
  for (const o of S.ai) if (o.repos.includes(full) && related(a, o)) files[pathOf(o)] = workflow(o);
  return files;
}

/**
 * Add an account to a repository: its workflow, and its key as a sealed secret (only
 * when given; a repository that already has the secret keeps it).
 */
export async function install(a, full, key) {
  if (key) await putSecret(full, secretOf(a), key.trim());
  await commitFiles(full, filesFor(full, a), `Add ${a.name}: answers ${a.trigger} in issues and pull requests`, await branchOf(full));
  if (!a.repos.includes(full)) a.repos.push(full);
  save();
  await loadAccount(a, { keys: true });
}
/** Take an account out of a repository: its workflow goes; its secret too. */
export async function uninstall(a, full) {
  await commitFiles(full, { [pathOf(a)]: null }, `Remove ${a.name}`, await branchOf(full)).catch((e) => { if (e.status !== 404 && e.status !== 422) throw e; });
  await gh(`/repos/${full}/actions/secrets/${secretOf(a)}`, { method: "DELETE" }).catch(() => {});
  a.repos = a.repos.filter((r) => r !== full);
  save();
  await loadAccount(a, { keys: true });
}
/** A new trigger, or a new name: every repository gets the workflow again. */
export async function update(a, changes) {
  if (changes.trigger != null && !okTrigger(changes.trigger)) throw new Error("A phrase is @ and a name, like @claude-pro.");
  const was = { name: a.name, trigger: a.trigger };
  Object.assign(a, changes, changes.name != null ? { name: cleanName(changes.name) || a.name } : {});
  try {
    for (const full of a.repos) await commitFiles(full, filesFor(full, a), `${a.name} answers ${a.trigger}`, await branchOf(full));
  } catch (err) {
    // Not written everywhere: the account keeps its old name and phrase, so saving again
    // writes the new ones to every repository, the ones that got them included.
    Object.assign(a, was);
    throw err;
  }
  save();
  await loadAccount(a);
}
/** A repository's default branch: workflows only answer from there. */
async function branchOf(full) {
  return S.repoInfo.get(full)?.branch || S.allRepos.find((r) => r.full_name === full)?.default_branch || (await gh(`/repos/${full}`)).default_branch || "main";
}
export const replaceKey = (a, full, key) => putSecret(full, secretOf(a), key.trim());
/** Pause or resume an account: its workflow, in every repository. */
export async function setPaused(a, paused) {
  for (const full of a.repos) await gh(`/repos/${full}/actions/workflows/${fileOf(a)}/${paused ? "disable" : "enable"}`, { method: "PUT" }).catch((e) => { if (e.status !== 404) throw e; });
  await loadAccount(a);
}

// ------------------------------------------------------------------ what it's done

/**
 * An account's runs in one repository, without the ones it skipped. Its workflow starts
 * on every comment and skips those that don't say its phrase, so in a busy repository
 * the newest runs are nearly all skipped: up to three pages are read until 20 real ones
 * are found. null when the workflow isn't there; the runs known before when GitHub
 * doesn't answer.
 */
async function claudeRuns(full, a, known) {
  const real = [];
  for (let page = 1; page <= 3; page++) {
    let batch;
    try { batch = (await gh(`/repos/${full}/actions/workflows/${fileOf(a)}/runs?per_page=100&page=${page}`)).workflow_runs || []; } catch (e) {
      if (e.status === 404) return null;
      return page === 1 ? known || [] : real;
    }
    real.push(...batch.filter((r) => r.conclusion !== "skipped"));
    if (batch.length < 100 || real.length >= 20) break;
  }
  return real.slice(0, 30);
}

/** Its runs in each repository, newest first, and whether its key is there. */
export async function loadAccount(a, { keys = false } = {}) {
  const prev = S.aiRuns.get(a.id);
  const repos = await Promise.all(a.repos.map(async (full) => {
    // Whether its key is there is asked once, and again after Bridge changes it.
    const known = !keys && prev?.repos?.find((r) => r.full === full && r.hasKey != null);
    const [runs, wf, names] = await Promise.all([
      claudeRuns(full, a, prev?.repos?.find((r) => r.full === full)?.runs),
      gh(`/repos/${full}/actions/workflows/${fileOf(a)}`).catch(() => null),
      known ? null : secretNames(full).catch(() => null),
    ]);
    return { full, installed: runs !== null, runs: (runs || []).filter((r) => r.conclusion !== "skipped").map((r) => ({ ...r, full })), paused: !!wf?.state && wf.state !== "active", hasKey: known ? known.hasKey : names ? names.has(secretOf(a)) : null };
  }));
  const runs = repos.flatMap((r) => r.runs).sort((x, y) => Date.parse(y.run_started_at || y.created_at) - Date.parse(x.run_started_at || x.created_at));
  S.aiRuns.set(a.id, { loaded: true, repos, runs, at: Date.now(), prev: prev?.runs });
  changed();
  return S.aiRuns.get(a.id);
}

/** What a run was about: "#12 New journal layout", from the issue or pull request. */
export const runTitle = (r) => r.display_title || r.name || "Run";
export const runSecs = (r) => (r.status === "completed" ? Math.max(0, (Date.parse(r.updated_at) - Date.parse(r.run_started_at || r.created_at)) / 1000) : (Date.now() - Date.parse(r.run_started_at || r.created_at)) / 1000);
export const runState = (r) => (r.status !== "completed" ? "busy" : r.conclusion === "success" ? "ok" : r.conclusion === "failure" || r.conclusion === "timed_out" ? "err" : "");

/** An account's week: runs per day (7, oldest first), runs, and seconds of work. */
export function week(runs, now = Date.now()) {
  const day = 86400000, start = new Date(now); start.setHours(0, 0, 0, 0);
  const per = Array(7).fill(0);
  let n = 0, secs = 0;
  for (const r of runs) {
    const t = Date.parse(r.run_started_at || r.created_at);
    const d = Math.floor((start.getTime() + day - t) / day);
    if (d < 0 || d > 6) continue;
    per[6 - d]++; n++; secs += runSecs(r);
  }
  return { per, n, secs };
}

/** Everything Claude did on the canvas's accounts, for the AI timeline. */
export const allRuns = () => S.ai.map((a) => ({ a, d: S.aiRuns.get(a.id) }));
