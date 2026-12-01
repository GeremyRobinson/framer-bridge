// Everything on the canvas beyond the Framer pipeline: what any repository is (its last
// push, version, deploys per day, whether it uses Supabase), and Supabase projects with
// what each is used for and whether it is answering.
//
// GitHub tells Bridge about deploys: Vercel and GitHub Pages both record theirs there,
// so hosting needs no extra login. Supabase does: its account API only answers its own
// website, so Bridge asks through its one server function (api/supabase.js), passing
// along the access token kept in this browser.

import { S, changed } from "./bridge.js";
import { gh, b64decode } from "./github.js";
import { store } from "./store.js";

export const SUPA_TOKEN_KEY = "framer-bridge:supabase-token";
const PROD = "https://framer-bridge-khaki.vercel.app";
// The GitHub Pages copy of Bridge has no server, so it asks the Vercel copy's.
const supaBase = () => (location.hostname.endsWith("github.io") ? PROD : "");
export const hasSupabaseToken = () => Boolean(store.get(SUPA_TOKEN_KEY));
export function setSupabaseToken(t) { if (t) store.set(SUPA_TOKEN_KEY, t); else store.del(SUPA_TOKEN_KEY); S.supa.clear(); changed(); }

export async function supa(op, ref = "") {
  const token = store.get(SUPA_TOKEN_KEY);
  if (!token) throw Object.assign(new Error("Add a Supabase access token."), { status: 401 });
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
  const st = { state: s?.state || "pending", url: s?.environment_url || s?.target_url || "", at: s?.created_at || d.created_at };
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
    const [repo, root, commits] = await Promise.all([
      gh(`/repos/${full}`),
      gh(`/repos/${full}/contents/`).catch(() => []),
      gh(`/repos/${full}/commits?per_page=1`).catch(() => []),
    ]);
    const names = new Set((root || []).map((f) => f.name));
    let pkg = null;
    if (names.has("package.json")) pkg = await gh(`/repos/${full}/contents/package.json`).then((f) => JSON.parse(b64decode(f.content)), () => null);
    const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
    Object.assign(info, {
      pushedAt: repo.pushed_at, private: repo.private, homepage: repo.homepage || "", branch: repo.default_branch,
      sha: commits[0]?.sha?.slice(0, 7) || "", message: commits[0]?.commit?.message?.split("\n")[0] || "",
      version: pkg?.version && pkg.version !== "0.0.0" ? pkg.version : "",
      supabase: names.has("supabase") || Object.keys(deps).some((k) => k.startsWith("@supabase/")),
    });
    // Production deploys: Vercel records them as "Production", GitHub Pages as "github-pages".
    const [vercel, pages] = await Promise.all([
      gh(`/repos/${full}/deployments?environment=Production&per_page=30`).catch(() => []),
      gh(`/repos/${full}/deployments?environment=github-pages&per_page=30`).catch(() => []),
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
  } catch (err) {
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
    const [health, u] = await Promise.all([supa("health", ref), usage || !s.usage ? supa("usage", ref).catch((e) => (s.usage ? s.usage : Promise.reject(e))) : s.usage]);
    s.health = health;
    s.usage = u;
    s.err = null;
  } catch (err) {
    s.err = err.message;
    s.errStatus = err.status;
    // Bridge's server answered but Supabase didn't: count it as not answering.
    if (err.status && err.status !== 401) s.health = { ...(s.health || {}), status: "UNREACHABLE", services: [] };
  }
  s.checkedAt = new Date().toISOString();
  changed();
  return s;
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
