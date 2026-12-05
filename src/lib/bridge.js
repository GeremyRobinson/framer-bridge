// Bridge's state, outside React: who is signed in, the connections found in their
// repositories, and what each is doing. Components read it with useBridge(); every
// change bumps a version so they render again.

import * as account from "./account.js";
import { gh, setToken, readConfig, readLinks, topLevel, friendly, sleep } from "./github.js";
import { loadStatus, loadLinkStatus, model } from "./status.js";
import { dispatch, dispatchPull, updateTools } from "./actions.js";
import { normalizeFramerUrl } from "./format.js";
import { store } from "./store.js";
import { watchSystems } from "./systems.js";

const TOKEN_KEY = "framer-bridge:token";
const CACHE_KEY = "framer-bridge:projects";
const LINKS_CACHE_KEY = "framer-bridge:links";
const SITES_KEY = "framer-bridge:sites";
const REPO_SOURCES_KEY = "framer-bridge:repo-sources";
const SYSTEMS_KEY = "framer-bridge:systems";

export const S = {
  phase: "starting", // "starting" | "signedOut" | "in"
  me: null,
  accountId: null,
  /** full_name -> project: { full, config, runs, jobs, pages, report, loaded, … } */
  projects: new Map(),
  /** full_name -> { full, links: { pull, push }, runs, updates, loaded }, for repos with a .links.json */
  linkRepos: new Map(),
  /** Repositories the user can push to, from the last scan. */
  allRepos: [],
  /** Framer sites and repositories added on the canvas but not connected yet. */
  looseSites: [],
  looseRepos: [],
  /** Supabase projects on the canvas: [{ ref, name, impact }]. impact: what stops when it stops. */
  data: [],
  /** Cables drawn by hand to a Supabase block's app: [{ from, to }] as block ids. */
  wires: [],
  /** Block id -> "s" | "m" | "l", where it was changed from the default. */
  sizes: {},
  /** Claude accounts on the canvas: [{ id, name, trigger, repos }] (ai.js). */
  ai: [],
  /** Account id -> its runs, per repository (ai.js loadAccount). */
  aiRuns: new Map(),
  /** full_name -> what the repository is (systems.js loadRepo). */
  repoInfo: new Map(),
  /** Supabase ref -> health and usage (systems.js loadSupabase). */
  supa: new Map(),
  scanning: false,
  scanError: null,
  /** A short message the bar shows for a moment: { text, state }. */
  note: null,
  version: 0,
};

const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function changed() { S.version++; for (const fn of listeners) fn(); }

let noteTimer;
/** Say something in the bar for a few seconds. state: "ok" | "err" | "busy" | "". */
export function say(text, state = "ok") {
  S.note = { text, state, at: Date.now() };
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { S.note = null; changed(); }, 3200);
  changed();
}

// ------------------------------------------------------------------ signing in

export async function start() {
  let session = null;
  try { session = await account.currentSession(); } catch (err) { console.warn("Couldn't read the sign-in", err); }
  S.accountId = session?.user?.id || null;
  // GitHub hands over its token only on the way back from signing in.
  let token = session?.provider_token || store.get(TOKEN_KEY);
  if (token) {
    try { await signIn(token, null, Boolean(session?.provider_token)); return; } catch { store.del(TOKEN_KEY); token = null; }
  }
  if (session && !token) { S.accountId = null; await account.signOut(); }
  S.phase = "signedOut";
  changed();
}

export const oneClick = () => account.enabled();
export const signInWithGitHub = () => account.signInWithGitHub();

/** Sign in with a GitHub token. fresh: just back from GitHub, so show the welcome step. */
export async function signIn(token, user = null, fresh = false) {
  setToken(token);
  S.me = user || (await gh("/user"));
  store.set(TOKEN_KEY, token);
  loadCanvas(S.me.login);
  for (const c of store.json(`${CACHE_KEY}`, [])) S.projects.set(c.full, c);
  for (const c of store.json(`${LINKS_CACHE_KEY}`, [])) S.linkRepos.set(c.full, c);
  S.phase = "in";
  S.fresh = fresh;
  changed();
  refreshAll();
  pullSettings();
  scan().then(updateAllTools).catch((err) => { S.scanError = friendly(err); S.scanning = false; changed(); });
  setInterval(changed, 1000); // countdowns and timers
  watchSystems();
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshAll(); });
}

/** With a token typed in: check it with GitHub first. */
export async function signInWithToken(token) {
  setToken(token);
  let user;
  try { user = await gh("/user"); } catch (err) { setToken(null); throw new Error(err.status === 401 ? "GitHub didn't accept that token." : err.message); }
  await signIn(token, user, true);
}

/** Signing out leaves no access behind in this browser: not GitHub's, Vercel's or Supabase's. */
export async function signOut() {
  await account.signOut();
  for (const k of [TOKEN_KEY, CACHE_KEY, LINKS_CACHE_KEY, "framer-bridge:supabase-token", "framer-bridge:vercel-token"]) store.del(k);
  location.reload();
}

// ------------------------------------------------------------------ sites added on the canvas

// What's on the canvas is kept per GitHub account, like its positions and ties, so the
// next person to sign in on this browser never sees, or uploads, someone else's canvas.
let owner = null;
const own = (key) => `${key}:${owner}`;
function loadCanvas(login) {
  owner = login;
  const read = (key, fallback) => {
    // There used to be one copy for everyone: whoever signs in first keeps it.
    const old = store.get(key);
    if (old != null && store.get(own(key)) == null) store.set(own(key), old);
    store.del(key);
    return store.json(own(key), fallback);
  };
  S.looseSites = read(SITES_KEY, []);
  S.looseRepos = read(REPO_SOURCES_KEY, []);
  const systems = read(SYSTEMS_KEY, {});
  S.data = systems.data || [];
  S.wires = systems.wires || [];
  S.sizes = systems.sizes || {};
  S.ai = systems.ai || [];
}

let pushTimer;
const settings = () => ({ sites: S.looseSites, repos: S.looseRepos, data: S.data, wires: S.wires, sizes: S.sizes, ai: S.ai });
export const saveSystems = () => saveSites();
function saveSites() {
  if (owner) {
    store.set(own(SITES_KEY), JSON.stringify(S.looseSites));
    store.set(own(REPO_SOURCES_KEY), JSON.stringify(S.looseRepos));
    store.set(own(SYSTEMS_KEY), JSON.stringify({ data: S.data, wires: S.wires, sizes: S.sizes, ai: S.ai }));
  }
  changed();
  if (!S.accountId) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => account.saveSettings(S.accountId, settings()).catch((err) => console.warn("Couldn't save settings", err)), 500);
}

/** Brings in the sites saved on other devices. */
async function pullSettings() {
  if (!S.accountId) return;
  try {
    const remote = await account.loadSettings(S.accountId);
    const sites = [...new Set([...(remote.sites || []), ...S.looseSites])];
    const repos = [...new Set([...(remote.repos || []), ...S.looseRepos])];
    const data = [...(remote.data || [])];
    for (const d of S.data) if (!data.some((x) => x.ref === d.ref)) data.push(d);
    const wires = [...(remote.wires || [])];
    for (const w of S.wires) if (!wires.some((x) => x.from === w.from && x.to === w.to)) wires.push(w);
    const ai = [...(remote.ai || [])];
    for (const a of S.ai) if (!ai.some((x) => x.id === a.id)) ai.push(a);
    const more = sites.length !== (remote.sites || []).length || repos.length !== (remote.repos || []).length
      || data.length !== (remote.data || []).length || wires.length !== (remote.wires || []).length || ai.length !== (remote.ai || []).length;
    S.looseSites = sites;
    S.looseRepos = repos;
    S.data = data;
    S.wires = wires;
    S.ai = ai;
    S.sizes = { ...S.sizes, ...(remote.sizes || {}) };
    if (more) saveSites(); else changed();
  } catch (err) {
    console.warn("Couldn't load settings", err);
  }
}

export const isConnectedSite = (url) => [...S.projects.values()].some((p) => p.config.framerUrl === url);

export function addSite(v) {
  const url = normalizeFramerUrl(v);
  if (!isConnectedSite(url) && !S.looseSites.includes(url)) { S.looseSites.push(url); saveSites(); }
  return url;
}
export function removeSite(url) { S.looseSites = S.looseSites.filter((u) => u !== url); saveSites(); }
export function addRepoSource(full) {
  if (!S.looseRepos.includes(full) && !allLinks().some((l) => l.repo === full)) { S.looseRepos.push(full); saveSites(); }
}
export function removeRepoSource(full) { S.looseRepos = S.looseRepos.filter((r) => r !== full); saveSites(); }

/** A Supabase project on the canvas, optionally wired straight to the block it feeds. */
export function addData({ ref, name }, to = null) {
  if (!S.data.some((d) => d.ref === ref)) S.data.push({ ref, name, impact: "" });
  if (to) addWire(`s:${ref}`, to, false);
  saveSites();
}
export function removeData(ref) {
  S.data = S.data.filter((d) => d.ref !== ref);
  S.wires = S.wires.filter((w) => w.from !== `s:${ref}`);
  S.supa.delete(ref);
  saveSites();
}
export function setImpact(ref, impact) {
  const d = S.data.find((x) => x.ref === ref);
  if (d) { d.impact = impact; saveSites(); }
}
export function addWire(from, to, save = true) {
  if (!S.wires.some((w) => w.from === from && w.to === to)) S.wires.push({ from, to });
  if (save) saveSites();
}
export function removeWire(from, to) { S.wires = S.wires.filter((w) => !(w.from === from && w.to === to)); saveSites(); }
/** A block's widget size. Back to the default when it's the default. */
export function setSize(id, size, fallback) {
  if (size === fallback) delete S.sizes[id]; else S.sizes[id] = size;
  saveSites();
}

/** "owner/name", a github.com link, or just a name in your own account. */
export function parseRepo(v) {
  v = String(v).trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "").replace(/\.git$/, "").replace(/\/+$/, "");
  if (/^[\w.-]+$/.test(v) && S.me) v = `${S.me.login}/${v}`;
  const m = v.match(/^([\w.-]+)\/([\w.-]+)/);
  if (!m) throw new Error("Enter a repository as owner/name.");
  return `${m[1]}/${m[2]}`;
}

// ------------------------------------------------------------------ finding and watching connections

function saveCache() {
  store.set(CACHE_KEY, JSON.stringify([...S.projects.values()].map((p) => ({ full: p.full, config: p.config }))));
  store.set(LINKS_CACHE_KEY, JSON.stringify([...S.linkRepos.values()].map((d) => ({ full: d.full, links: d.links }))));
}

/** Every repo-to-repo link, one per folder copied. */
export function allLinks() {
  return [...S.linkRepos.values()].flatMap((d) => d.links.pull.map((l, i) => ({ ...l, dest: d.full, d, i, id: `${d.full}#${i}` })));
}

/** Track a repo's links, refreshing their status when they're new or changed. */
export function setLinks(full, links) {
  const d = S.linkRepos.get(full);
  if (d && JSON.stringify(d.links) === JSON.stringify(links)) return;
  if (!links.pull.length && !links.push.length) { S.linkRepos.delete(full); saveCache(); changed(); return; }
  S.linkRepos.set(full, { ...(d || {}), full, links });
  saveCache();
  changed();
  refreshLinks(full);
}

/** Look through the user's repositories for connections. */
export async function scan() {
  S.scanning = true;
  S.scanError = null;
  changed();
  const repos = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await gh(`/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator`);
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  S.allRepos = repos.filter((r) => r.permissions?.push);
  changed();
  const found = new Set(), foundLinks = new Set();
  let i = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < repos.length) {
      const r = repos[i++];
      if (!r.permissions?.push) continue;
      // GitHub failing to answer isn't the files being gone: keep what was there until a
      // scan can read it again, so a hiccup never wipes a site or its links off the canvas.
      const keep = () => { if (S.projects.has(r.full_name)) found.add(r.full_name); if (S.linkRepos.has(r.full_name)) foundLinks.add(r.full_name); };
      const names = await topLevel(r.full_name).catch(() => null);
      if (!names) { keep(); continue; }
      const failed = Symbol("failed");
      const [config, links] = await Promise.all([readConfig(r.full_name, names).catch(() => failed), readLinks(r.full_name, undefined, names).catch(() => failed)]);
      if (config === failed || links === failed) { keep(); if (config === failed) continue; }
      if (links && links !== failed && (links.pull.length || links.push.length)) { foundLinks.add(r.full_name); setLinks(r.full_name, links); }
      if (!config?.framerUrl) continue;
      found.add(r.full_name);
      if (!S.projects.has(r.full_name)) {
        S.projects.set(r.full_name, { full: r.full_name, config });
        changed();
        refreshProject(r.full_name);
      } else {
        S.projects.get(r.full_name).config = config;
      }
    }
  }));
  for (const full of [...S.projects.keys()]) if (!found.has(full)) S.projects.delete(full);
  for (const full of [...S.linkRepos.keys()]) if (!foundLinks.has(full)) S.linkRepos.delete(full);
  saveCache();
  S.scanning = false;
  S.scanned = true;
  changed();
}

/**
 * Keeps every connected site on Bridge's current workflow and tools: any site
 * whose copies differ gets the new ones in one commit, which re-exports it.
 * Runs once per visit, after the scan; a site that can't be updated now
 * (another commit landed at the same moment, say) is tried again next visit.
 */
let toolsChecked = false;
export async function updateAllTools() {
  if (toolsChecked) return;
  toolsChecked = true;
  const updated = [];
  for (const p of [...S.projects.values()]) {
    try {
      if (await updateTools(p.full, p.config)) {
        updated.push(p.full.split("/")[1]);
        refreshProject(p.full);
      }
    } catch (err) {
      console.warn(`Couldn't update ${p.full}'s tools`, err);
    }
  }
  if (updated.length) say(`Updated Bridge's tools on ${updated.join(", ")}`, "ok");
}

/** Mark the moments that matter as they happen. */
function celebrate(p, before) {
  if (!before?.loaded) return;
  const was = model(before), now = model(p);
  const name = p.full.split("/")[1];
  if (was.deploy === "busy" && now.deploy === "ok") say(`${name} is live`, "ok");
  else if (was.export === "busy" && now.export === "err") say(`${name}: export failed. The live site wasn't touched.`, "err");
  else if (was.source === "busy" && now.branch === "yes") say(`${name}: new publish found, exporting it now`, "busy");
}

export async function refreshProject(full) {
  const p = S.projects.get(full);
  if (!p) return;
  const before = p.loaded ? { ...p } : null;
  try { await loadStatus(p); } catch (err) { console.warn(full, err); }
  if (!document.hidden) celebrate(p, before);
  changed();
  schedulePoll();
}

export async function refreshLinks(full) {
  const d = S.linkRepos.get(full);
  if (!d) return;
  try { await loadLinkStatus(d); } catch (err) { console.warn(full, err); }
  changed();
  schedulePoll();
}

export function refreshAll() {
  return Promise.all([...[...S.projects.keys()].map(refreshProject), ...[...S.linkRepos.keys()].map(refreshLinks)]);
}

let pollTimer;
function schedulePoll() {
  clearTimeout(pollTimer);
  const running = [...S.projects.values(), ...S.linkRepos.values()].some((p) => p.runs?.[0] && p.runs[0].status !== "completed");
  pollTimer = setTimeout(() => (document.visibilityState === "visible" ? refreshAll() : schedulePoll()), running ? 4000 : 30000);
}

/** After starting a run, look until it shows up. */
async function waitForRun(fulls, refresh, before) {
  for (let i = 0; i < 8; i++) {
    await sleep(2000);
    await Promise.all(fulls.map(refresh));
    if (fulls.every((f) => (S.projects.get(f) || S.linkRepos.get(f))?.runs?.[0]?.id !== before.get(f))) break;
  }
}

/** Sync now (force) or check for a new publish, for one or more connections. */
export async function sync(fulls, force = true) {
  const before = new Map(fulls.map((f) => [f, S.projects.get(f)?.runs?.[0]?.id]));
  try {
    await Promise.all(fulls.map((f) => dispatch(S.projects.get(f), force)));
    say(force ? "Sync started" : fulls.length > 1 ? `Checking ${fulls.length} sites` : "Checking for a new publish", "busy");
    await waitForRun(fulls, refreshProject, before);
  } catch (err) {
    say(`Couldn't start a ${force ? "sync" : "check"}: ${friendly(err)}`, "err");
  }
}

/** Copy now, for a repo that copies folders from others. */
export async function pull(full) {
  const before = new Map([[full, S.linkRepos.get(full)?.runs?.[0]?.id]]);
  try {
    await dispatchPull(full);
    say("Copying now", "busy");
    await waitForRun([full], refreshLinks, before);
  } catch (err) {
    say(`Couldn't start copying: ${friendly(err)}`, "err");
  }
}

/** Check every site, and copy into every linked repo. */
export function checkAll() {
  const fulls = [...S.projects.keys()];
  const pulls = [...S.linkRepos.values()].filter((d) => d.links.pull.length).map((d) => d.full);
  for (const full of pulls) dispatchPull(full).then(() => sleep(3000)).then(() => refreshLinks(full)).catch(() => {});
  if (fulls.length) return sync(fulls, false);
  say(pulls.length ? `Copying into ${pulls.length} linked repo${pulls.length > 1 ? "s" : ""}` : "Nothing connected yet", pulls.length ? "busy" : "");
}

/** A connection was made or changed here: remember it and start watching it. */
export function setProject(full, config) {
  const p = S.projects.get(full) || { full };
  p.config = config;
  S.projects.set(full, p);
  S.looseSites = S.looseSites.filter((u) => u !== config.framerUrl);
  saveSites();
  saveCache();
  refreshProject(full);
}
export function addRepo(repo) {
  if (repo && !S.allRepos.some((r) => r.full_name === repo.full_name)) S.allRepos.unshift(repo);
  changed();
}
