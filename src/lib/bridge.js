// Bridge's state, outside React: who is signed in, the connections found in their
// repositories, and what each is doing. Components read it with useBridge(); every
// change bumps a version so they render again.

import * as account from "./account.js";
import { gh, setToken, readConfig, readLinks, topLevel, friendly, sleep } from "./github.js";
import { loadStatus, loadLinkStatus, model } from "./status.js";
import { dispatch, dispatchPull, updateTools } from "./actions.js";
import { normalizeSiteUrl } from "./format.js";
import { setSaid, guessBuilder } from "./builders.js";
import { store } from "./store.js";
import { CONNECT_STORE } from "./connect.js";
import { watchSystems } from "./systems.js";

const TOKEN_KEY = "framer-bridge:token";
const CACHE_KEY = "framer-bridge:projects";
const LINKS_CACHE_KEY = "framer-bridge:links";
const SITES_KEY = "framer-bridge:sites";
const REPO_SOURCES_KEY = "framer-bridge:repo-sources";
const SYSTEMS_KEY = "framer-bridge:systems";
// The settings as this browser and the account last agreed on them (per GitHub account).
const SYNCED_KEY = "framer-bridge:synced";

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
  /** Site address -> "webflow" | "wordpress", for sites added as one of those (builders.js). */
  builders: {},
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
  /** Why Bridge couldn't open yet (GitHub not answering); it keeps trying. */
  startError: null,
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

let startTries = 0, startTimer;
export async function start() {
  clearTimeout(startTimer);
  let session = null;
  try { session = await account.currentSession(); } catch (err) { console.warn("Couldn't read the sign-in", err); }
  S.accountId = session?.user?.id || null;
  // GitHub hands over its token only on the way back from signing in.
  let token = session?.provider_token || store.get(TOKEN_KEY);
  if (token) {
    try { await signIn(token, null, Boolean(session?.provider_token)); S.startError = null; return; } catch (err) {
      // Only GitHub refusing the token means it's no good. Being offline, GitHub being
      // down or its hourly limit must not sign anyone out: keep the token and try again.
      if (err.status !== 401) {
        store.set(TOKEN_KEY, token);
        S.startError = err.status ? friendly(err) : "Can't reach GitHub";
        S.phase = "starting";
        changed();
        startTimer = setTimeout(start, Math.min(60000, 3000 * 2 ** startTries++));
        return;
      }
      store.del(TOKEN_KEY);
      token = null;
    }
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
  for (const k of [TOKEN_KEY, CACHE_KEY, LINKS_CACHE_KEY, "framer-bridge:supabase-token", "framer-bridge:vercel-token", ...CONNECT_STORE]) store.del(k);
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
  S.builders = systems.builders || {};
  setSaid(S.builders);
}

let pushTimer;
const settings = () => ({ sites: S.looseSites, repos: S.looseRepos, data: S.data, wires: S.wires, sizes: S.sizes, ai: S.ai, builders: S.builders });
export const saveSystems = () => saveSites();
function saveLocal() {
  if (owner) {
    store.set(own(SITES_KEY), JSON.stringify(S.looseSites));
    store.set(own(REPO_SOURCES_KEY), JSON.stringify(S.looseRepos));
    store.set(own(SYSTEMS_KEY), JSON.stringify({ data: S.data, wires: S.wires, sizes: S.sizes, ai: S.ai, builders: S.builders }));
  }
  changed();
}
function saveSites() {
  saveLocal();
  if (!S.accountId) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    const sent = settings(), text = JSON.stringify(sent);
    account.saveSettings(S.accountId, sent).then(() => store.set(own(SYNCED_KEY), text), (err) => console.warn("Couldn't save settings", err));
  }, 500);
}

/**
 * Bring a list from another device together with this one's. base is the list both last
 * agreed on: what was in it and is gone from one side was removed there, so it goes;
 * what is new on either side stays. Without a base (a first visit) everything is kept.
 */
export function merge(base, local, remote, key) {
  const has = (list) => new Set((list || []).map(key));
  const b = has(base), l = has(local), r = has(remote);
  const text = (x) => JSON.stringify(x);
  const was = new Map((base || []).map((x) => [key(x), text(x)]));
  const mine = new Map(local.map((x) => [key(x), x]));
  const out = [];
  for (const x of remote) {
    const k = key(x);
    if (base && b.has(k) && !l.has(k)) continue; // removed here
    // Changed here since the two agreed: this device's version.
    out.push(mine.has(k) && base && text(mine.get(k)) !== was.get(k) ? mine.get(k) : x);
  }
  for (const x of local) {
    const k = key(x);
    if (r.has(k)) continue;
    if (base && b.has(k)) continue; // removed on the other device
    out.push(x);
  }
  return out;
}

/** Brings in the sites saved on other devices. */
async function pullSettings() {
  if (!S.accountId) return;
  try {
    const remote = await account.loadSettings(S.accountId);
    // What this browser and the account last agreed on, so a block removed on one device
    // is removed here too instead of coming back.
    // (An account with nothing saved yet has agreed on nothing.)
    const base = Object.keys(remote).length ? store.json(own(SYNCED_KEY), null) : null;
    const same = (x) => x;
    const sizes = (o) => Object.entries(o || {}).map(([id, size]) => ({ id, size }));
    S.looseSites = merge(base?.sites, S.looseSites, remote.sites || [], same);
    S.looseRepos = merge(base?.repos, S.looseRepos, remote.repos || [], same);
    S.data = merge(base?.data, S.data, remote.data || [], (d) => d.ref);
    S.wires = merge(base?.wires, S.wires, remote.wires || [], (w) => `${w.from} ${w.to}`);
    S.ai = merge(base?.ai, S.ai, remote.ai || [], (a) => a.id);
    S.sizes = Object.fromEntries(merge(base && sizes(base.sizes), sizes(S.sizes), sizes(remote.sizes), (x) => x.id).map((x) => [x.id, x.size]));
    S.builders = Object.fromEntries(merge(base && sizes(base.builders), sizes(S.builders), sizes(remote.builders), (x) => x.id).map((x) => [x.id, x.size]));
    setSaid(S.builders);
    const now = JSON.stringify(settings());
    const theirs = JSON.stringify({ sites: remote.sites || [], repos: remote.repos || [], data: remote.data || [], wires: remote.wires || [], sizes: remote.sizes || {}, ai: remote.ai || [], builders: remote.builders || {} });
    if (now !== theirs) saveSites(); // saved here and sent; agreed once the account has it
    else { saveLocal(); store.set(own(SYNCED_KEY), now); }
  } catch (err) {
    console.warn("Couldn't load settings", err);
  }
}

export const isConnectedSite = (url) => [...S.projects.values()].some((p) => p.config.framerUrl === url);

/** Put a published site on the canvas. builder: what it was made with ("framer", "webflow", "wordpress"). */
export function addSite(v, builder = "framer") {
  const url = normalizeSiteUrl(v, builder);
  if (!isConnectedSite(url) && !S.looseSites.includes(url)) {
    S.looseSites.push(url);
    // Only what the address doesn't already say is kept.
    if (builder !== "framer" && guessBuilder(url) !== builder) S.builders[url] = builder; else delete S.builders[url];
    saveSites();
  }
  return url;
}
export function removeSite(url) { S.looseSites = S.looseSites.filter((u) => u !== url); delete S.builders[url]; saveSites(); }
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
    const batch = await gh(`/user/repos?per_page=100&page=${page}&sort=pushed&affiliation=owner,collaborator,organization_member`);
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  S.allRepos = repos.filter((r) => r.permissions?.push);
  changed();
  // Only what this scan looked at can be judged gone. A connection made while it ran, or
  // one in a repository the list doesn't reach, is asked about on its own below.
  const before = new Set(S.projects.keys()), beforeLinks = new Set(S.linkRepos.keys());
  const listed = new Set(repos.map((r) => r.full_name));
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
  // A repository the list left out (past its end, or shared another way): gone only when
  // GitHub says its files are.
  await Promise.all([...new Set([...before, ...beforeLinks])].filter((full) => !listed.has(full)).map(async (full) => {
    const names = await topLevel(full).catch(() => null);
    if (!names) { found.add(full); foundLinks.add(full); return; }
    const [config, links] = await Promise.all([readConfig(full, names).catch(() => undefined), readLinks(full, undefined, names).catch(() => undefined)]);
    if (config === undefined || config?.framerUrl) found.add(full);
    if (config?.framerUrl && S.projects.has(full)) S.projects.get(full).config = config;
    if (links === undefined || links?.pull.length || links?.push.length) foundLinks.add(full);
  }));
  for (const full of before) if (!found.has(full)) S.projects.delete(full);
  for (const full of beforeLinks) if (!foundLinks.has(full)) S.linkRepos.delete(full);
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

/** light: the regular look, which reads only what changes by itself (runs and deploys). */
export async function refreshProject(full, light = false) {
  const p = S.projects.get(full);
  if (!p) return;
  const before = p.loaded ? { ...p } : null;
  try { await loadStatus(p, { light: light === true }); } catch (err) { console.warn(full, err); }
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

export function refreshAll(light = false) {
  lastAll = Date.now();
  if (light !== true) lastFull = lastAll;
  return Promise.all([...[...S.projects.keys()].map((full) => refreshProject(full, light === true)), ...[...S.linkRepos.keys()].map(refreshLinks)]);
}

// GitHub allows 5,000 requests an hour. Everything is looked at every 30 seconds, less
// often past five connections so the total stays near 1,200 an hour however many there
// are; only what is running right now is looked at every 4 seconds.
const isRunning = (p) => p.runs?.[0] && p.runs[0].status !== "completed";
const idleEvery = () => Math.max(30000, (S.projects.size + S.linkRepos.size) * 6000);
let pollTimer, lastAll = 0, lastFull = 0;
function schedulePoll() {
  clearTimeout(pollTimer);
  const running = [...S.projects.values()].filter(isRunning), copying = [...S.linkRepos.values()].filter(isRunning);
  const busy = running.length + copying.length > 0;
  pollTimer = setTimeout(() => {
    if (document.visibilityState !== "visible") return schedulePoll();
    // Settings that only change by hand (Pages, the workflow being paused) every 5 minutes.
    if (Date.now() - lastAll >= idleEvery() - 1000) return refreshAll(Date.now() - lastFull < 300000);
    for (const p of running) refreshProject(p.full, true);
    for (const d of copying) refreshLinks(d.full);
    schedulePoll();
  }, busy ? 4000 : Math.max(1000, idleEvery() - (Date.now() - lastAll)));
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
const starting = new Set();
export async function sync(fulls, force = true) {
  // One press, one run: a second press while the first is still starting does nothing.
  fulls = fulls.filter((f) => !starting.has(f));
  if (!fulls.length) return;
  for (const f of fulls) starting.add(f);
  const before = new Map(fulls.map((f) => [f, S.projects.get(f)?.runs?.[0]?.id]));
  try {
    await Promise.all(fulls.map((f) => dispatch(S.projects.get(f), force)));
    say(force ? "Sync started" : fulls.length > 1 ? `Checking ${fulls.length} sites` : "Checking for a new publish", "busy");
    await waitForRun(fulls, refreshProject, before);
  } catch (err) {
    say(`Couldn't start a ${force ? "sync" : "check"}: ${friendly(err)}`, "err");
  } finally {
    for (const f of fulls) starting.delete(f);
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
