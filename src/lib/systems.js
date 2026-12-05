// Everything on the canvas beyond the Framer pipeline: what any repository is (its last
// push, version, deploys per day, whether it uses Supabase), and Supabase projects with
// what each is used for and whether it is answering.
//
// GitHub tells Bridge about deploys: Vercel and GitHub Pages both record theirs there,
// so hosting needs no extra login. Supabase does: its account API only answers its own
// website, so Bridge asks through its server function (api/supabase.js), passing along
// the access kept in this browser (from Connect Supabase, or a pasted token).

import { S, changed } from "./bridge.js";
import { gh, b64decode } from "./github.js";
import { store } from "./store.js";
import { webUrl } from "./format.js";
import { TOKEN_KEYS, accessToken, forget } from "./connect.js";

export const SUPA_TOKEN_KEY = TOKEN_KEYS.supabase;
const PROD = "https://framer-bridge-khaki.vercel.app";
// The GitHub Pages copy of Bridge has no server, so it asks the Vercel copy's.
const supaBase = () => (location.hostname.endsWith("github.io") ? PROD : "");
export const hasSupabaseToken = () => Boolean(store.get(SUPA_TOKEN_KEY));
/** A pasted token replaces whatever connected Supabase before; null forgets either kind. */
export function setSupabaseToken(t) { forget("supabase"); if (t) store.set(SUPA_TOKEN_KEY, t); S.supa.clear(); changed(); }

export async function supa(op, ref = "") {
  // Access from Connect Supabase runs out, and is renewed here first.
  const token = await accessToken("supabase");
  if (!token) throw Object.assign(new Error("Connect Supabase first."), { status: 401 });
  const res = await fetch(`${supaBase()}/api/supabase?op=${op}${ref ? `&ref=${ref}` : ""}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(body?.message || `Bridge's server answered ${res.status}`), { status: res.status });
  return body;
}

// ------------------------------------------------------------------ days

export const DAYS = 14;
/** Counts per day for the last 14 days, oldest first; today is the last. */
export function perDay(dates) {
  const out = Array(DAYS).fill(0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (const d of dates) {
    const t = new Date(d); t.setHours(0, 0, 0, 0);
    const i = DAYS - 1 - Math.round((today - t) / 86400000);
    if (i >= 0 && i < DAYS) out[i]++;
  }
  return out;
}

// ------------------------------------------------------------------ any repository

/** deployment id -> final state, once it can no longer change */
const settled = new Map();
async function deployState(full, d) {
  if (settled.has(d.id)) return settled.get(d.id);
  const ss = await gh(`/repos/${full}/deployments/${d.id}/statuses?per_page=1`).catch(() => []);
  const s = ss[0];
  const st = { state: s?.state || "pending", url: webUrl(s?.environment_url || s?.target_url), at: s?.created_at || d.created_at };
  if (["success", "failure", "error", "inactive"].includes(st.state)) settled.set(d.id, st);
  return st;
}

/**
 * What a repository is, read from GitHub: S.repoInfo.get(full) =
 * { pushedAt, sha, message, version, private, homepage, supabase, host, deploys, deploysPerDay, live, loaded }.
 * host is "vercel" or "pages" when its production deploys are recorded on GitHub.
 */
export async function loadRepo(full) {
  const info = S.repoInfo.get(full) || { full };
  S.repoInfo.set(full, info);
  try {
    // An empty repository answers 404 or 409, which is an answer. Anything else GitHub
    // didn't answer leaves what was known as it was: an empty answer here would take the
    // repository's hosting and address blocks off the canvas.
    const empty = (err) => (err.status === 404 || err.status === 409 ? [] : null);
    const [repo, root, commits] = await Promise.all([
      gh(`/repos/${full}`),
      gh(`/repos/${full}/contents/`).catch(empty),
      gh(`/repos/${full}/commits?per_page=1`).catch(empty),
    ]);
    Object.assign(info, { pushedAt: repo.pushed_at, private: repo.private, homepage: webUrl(repo.homepage), branch: repo.default_branch });
    if (commits) Object.assign(info, { sha: commits[0]?.sha?.slice(0, 7) || "", message: commits[0]?.commit?.message?.split("\n")[0] || "" });
    if (root) {
      const names = new Set(root.map((f) => f.name));
      const pkg = names.has("package.json") ? await gh(`/repos/${full}/contents/package.json`).then((f) => JSON.parse(b64decode(f.content)), (err) => (err.status === 404 ? null : undefined)) : null;
      if (pkg !== undefined) {
        const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
        Object.assign(info, {
          version: pkg?.version && pkg.version !== "0.0.0" ? pkg.version : "",
          supabase: names.has("supabase") || Object.keys(deps).some((k) => k.startsWith("@supabase/")),
        });
      }
    }
    // Production deploys: Vercel records them as "Production", GitHub Pages as "github-pages".
    const [vercel, pages] = await Promise.all([
      gh(`/repos/${full}/deployments?environment=Production&per_page=30`),
      gh(`/repos/${full}/deployments?environment=github-pages&per_page=30`),
    ]);
    const list = vercel.length ? vercel : pages;
    info.host = vercel.length ? "vercel" : pages.length ? "pages" : null;
    const recent = list.filter((d, i) => i < 3 || Date.now() - new Date(d.created_at) < DAYS * 86400000);
    const states = await Promise.all(recent.map((d) => deployState(full, d)));
    info.deploys = recent.map((d, i) => ({ id: d.id, at: d.created_at, sha: d.sha?.slice(0, 7), ...states[i] }));
    info.deploysPerDay = perDay(list.map((d) => d.created_at));
    const lastOk = info.deploys.find((d) => d.state === "success");
    info.liveUrl = info.homepage || lastOk?.url || "";
    info.err = null;
    info.known = true;
  } catch (err) {
    // What the last good read found stays; known says there was one.
    info.err = err.message;
  }
  info.loaded = true;
  changed();
  return info;
}

// ------------------------------------------------------------------ Supabase

/**
 * S.supa.get(ref) = { health: { status, services }, usage, checkedAt, err }.
 * Health is checked every minute; usage every ten.
 */
export async function loadSupabase(ref, { usage = false } = {}) {
  const s = S.supa.get(ref) || {};
  S.supa.set(ref, s);
  try {
    // What it's used for is asked of its database, which a paused or struggling project
    // can't answer. That must not hide the health answer, which says why.
    const [health, u] = await Promise.all([supa("health", ref), usage || !s.usage ? supa("usage", ref).catch((e) => (e.status === 401 ? Promise.reject(e) : s.usage || null)) : s.usage]);
    const was = supaState(s)[1];
    s.health = health;
    s.usage = u;
    noteChange(ref, was, s);
    s.err = null;
  } catch (err) {
    s.err = err.message;
    s.errStatus = err.status;
    // Bridge's server answered but Supabase didn't: count it as not answering.
    const was = supaState(s)[1];
    // (Supabase refusing or not knowing the project is "couldn't check", not an outage.)
    if (err.status >= 500) s.health = { ...(s.health || {}), status: "UNREACHABLE", services: [] };
    noteChange(ref, was, s);
  }
  s.checkedAt = new Date().toISOString();
  changed();
  return s;
}

/** When a Supabase project's state changed while Bridge was open, newest first: [{ ref, st, words, at }]. */
export const supaChanges = [];
function noteChange(ref, was, s) {
  const [st, words] = supaState(s);
  if (!s.health || was === words || was === "Checking") return;
  supaChanges.unshift({ ref, st, words, was, at: new Date().toISOString() });
  supaChanges.length = Math.min(supaChanges.length, 20);
}

/** [state, words] for a Supabase project: "ok" up, "err" paused or not answering, "" unknown. */
export function supaState(s) {
  if (!s) return ["busy", "Checking"];
  if (!s.health) return ["", s.errStatus === 401 ? "Needs a token" : s.err ? "Couldn't check" : "Checking"];
  const st = s.health.status;
  if (st === "INACTIVE" || st === "PAUSED") return ["err", "Paused"];
  if (st === "UNREACHABLE") return ["err", "Not answering"];
  if (st && st !== "ACTIVE_HEALTHY") return ["busy", st === "COMING_UP" || st === "RESTORING" ? "Starting up" : st.toLowerCase().replace(/_/g, " ")];
  const bad = (s.health.services || []).filter((x) => !x.healthy);
  if (bad.length) return ["err", `${bad.map((x) => SERVICE[x.name] || x.name).join(", ")} not answering`];
  return ["ok", "Healthy"];
}
export const SERVICE = { db: "Database", auth: "Sign-in", realtime: "Live updates", rest: "Data API", storage: "Storage" };

/** What a project is used for, as rows: [{ key, title, note, meter?, service }]. Only what it really uses. */
export function supaUses(s) {
  const u = s?.usage;
  if (!u) return [];
  const mb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
  const rows = [{ key: "db", service: "db", title: "Database", note: `${mb(u.dbBytes)} of 500 MB`, meter: u.dbBytes / 500e6, more: `${u.tables} table${u.tables === 1 ? "" : "s"} · free plan limit` }];
  if (u.users > 0) {
    const how = [u.anon ? "anonymous" : null, ...(u.providers || []).map((p) => ({ email: "email", github: "GitHub", google: "Google", apple: "Apple" })[p] || p)].filter(Boolean);
    rows.push({ key: "auth", service: "auth", title: "Sign-in", note: `${u.active7} this week${how.length ? ` · ${how.join(", ")}` : ""}` });
  }
  if (u.realtime > 0) rows.push({ key: "rt", service: "realtime", title: "Live updates", note: `${u.realtime} table${u.realtime === 1 ? "" : "s"} streaming changes` });
  if (u.jobs) rows.push({ key: "cron", service: "db", title: "Scheduled jobs", note: u.jobs.ran ? `${u.jobs.ok} of ${u.jobs.ran} ran today` : `${u.jobs.jobs} job${u.jobs.jobs === 1 ? "" : "s"}, none ran today`, bad: u.jobs.ran > u.jobs.ok });
  if (u.functions > 0) rows.push({ key: "fn", service: "db", title: "Functions", note: `${u.functions} in the database` });
  if (u.edge > 0) rows.push({ key: "edge", service: "rest", title: "Edge functions", note: `${u.edge}` });
  if (u.buckets > 0) rows.push({ key: "st", service: "storage", title: "Storage", note: `${u.buckets} bucket${u.buckets === 1 ? "" : "s"}` });
  return rows;
}

// ------------------------------------------------------------------ polling

let timer, tick = 0;
/** Keep repository facts and Supabase health fresh while Bridge is open. */
export function watchSystems() {
  clearInterval(timer);
  const run = () => {
    if (document.visibilityState !== "visible") return;
    tick++;
    for (const d of S.data) loadSupabase(d.ref, { usage: tick % 10 === 0 });
    if (tick % 5 === 0) for (const full of S.repoInfo.keys()) loadRepo(full);
  };
  timer = setInterval(run, 60000);
}

// ------------------------------------------------------------------ digging in
// What the island's sections show beyond the canvas: a repository's code, runs and
// people; a Supabase project's tables, jobs, functions and storage.

const firstLine = (m) => String(m || "").split("\n")[0];

/** Recent commits, open pull requests and open issues (pull requests left out). */
export async function repoCode(full) {
  const [commits, pulls, issues] = await Promise.all([
    gh(`/repos/${full}/commits?per_page=10`).catch(() => []),
    gh(`/repos/${full}/pulls?state=open&per_page=20`).catch(() => []),
    gh(`/repos/${full}/issues?state=open&per_page=30`).catch(() => []),
  ]);
  return {
    commits: (commits || []).map((c) => ({ sha: c.sha?.slice(0, 7) || "", message: firstLine(c.commit?.message), author: c.author?.login || c.commit?.author?.name || "", at: c.commit?.author?.date || c.commit?.committer?.date, url: c.html_url })),
    pulls: (pulls || []).map((x) => ({ n: x.number, title: x.title, author: x.user?.login || "", at: x.created_at, url: x.html_url, draft: !!x.draft, head: x.head?.ref || "" })),
    issues: (issues || []).filter((x) => !x.pull_request).map((x) => ({ n: x.number, title: x.title, author: x.user?.login || "", at: x.created_at, url: x.html_url, comments: x.comments || 0 })),
  };
}

/** Recent workflow runs, across every workflow: [{ id, name, st, words, at, took, url, branch, event }]. */
export async function repoRuns(full) {
  const r = await gh(`/repos/${full}/actions/runs?per_page=15`);
  return (r.workflow_runs || []).map((x) => {
    const at = x.run_started_at || x.created_at;
    const done = x.status === "completed";
    const st = !done ? "busy" : x.conclusion === "success" ? "ok" : ["failure", "timed_out", "startup_failure"].includes(x.conclusion) ? "err" : "";
    const words = !done ? "Running" : { success: "Succeeded", failure: "Failed", cancelled: "Cancelled", skipped: "Skipped", timed_out: "Timed out", startup_failure: "Couldn't start" }[x.conclusion] || "Done";
    return { id: x.id, name: x.name || x.display_title || "Workflow", title: firstLine(x.display_title), st, words, at, took: done ? Math.max(0, Math.round((new Date(x.updated_at) - new Date(at)) / 1000)) : null, url: x.html_url, branch: x.head_branch || "", event: x.event };
  });
}

/** Run a finished workflow run again. */
export const rerun = (full, id) => gh(`/repos/${full}/actions/runs/${id}/rerun`, { method: "POST" });

const ROLE = { admin: "Admin", maintain: "Maintainer", write: "Can push", push: "Can push", triage: "Can triage", read: "Can read", pull: "Can read" };
const roleOf = (perm) => (perm?.admin ? "Admin" : perm?.maintain ? "Maintainer" : perm?.push ? "Can push" : perm?.triage ? "Can triage" : "Can read");

/** Who can work on a repository, and who has been invited: { people, invites }. */
export async function repoPeople(full) {
  const [people, invites] = await Promise.all([
    gh(`/repos/${full}/collaborators?affiliation=all&per_page=100`),
    gh(`/repos/${full}/invitations?per_page=100`).catch((err) => (err.status === 403 || err.status === 404 ? [] : Promise.reject(err))),
  ]);
  return {
    people: people.map((u) => ({ login: u.login, role: ROLE[u.role_name] || roleOf(u.permissions), url: u.html_url || `https://github.com/${u.login}` })),
    invites: invites.map((i) => ({ id: i.id, login: i.invitee?.login || i.email || "someone", at: i.created_at, role: ROLE[i.permissions] || "Can push" })),
  };
}

/** A GitHub username, as GitHub allows them. */
export const isUsername = (v) => /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(v);

/** Invite someone to push to a repository. Resolves "invited", or "already" when they're in. */
export async function invite(full, login) {
  const r = await gh(`/repos/${full}/collaborators/${encodeURIComponent(login)}`, { method: "PUT", body: { permission: "push" } });
  return r ? "invited" : "already";
}
export const cancelInvite = (full, id) => gh(`/repos/${full}/invitations/${id}`, { method: "DELETE" });

/** Plain words for what went wrong with people. */
export function peopleError(err, login) {
  if (err.status === 403) return "Only an admin of this repository can see and invite people. Ask its owner.";
  if (err.status === 404) return login ? `GitHub has no one called ${login}.` : "GitHub won't show who can work on this repository.";
  if (err.status === 422) return err.message.includes("already") ? `${login} is already invited.` : `GitHub said: ${err.message}`;
  return err.message;
}

/** A Supabase project's tables: [{ name, rows, bytes }], biggest first. */
export const supaTables = (ref) => supa("tables", ref);
/** Its pg_cron jobs: [{ jobid, name, schedule, active, last: { status, at }, failed, ran }]; [] without pg_cron. */
export const supaJobs = (ref) => supa("jobs", ref);
/** Its functions: { db: [name], edge: [{ name, status, updated }] }. */
export const supaFunctions = (ref) => supa("functions", ref);
/** Its storage buckets: [{ name, public }]. */
export const supaStorage = (ref) => supa("storage", ref);
