// What a block opens into, in the side panel (Panel.jsx). Each kind of block has an
// overview (its figures, a doorway per section, and its actions at the panel's foot) and
// the sections themselves, to dig in and act. plan(b, g, nav) says, per kind, which
// figures, actions and doorways the overview has; each doorway sums up its section in a
// line the canvas doesn't show, and opens it.

import { useEffect, useState } from "react";
import { S, say, changed, sync, pull, setProject, setLinks, addSite, removeSite, addRepoSource, removeRepoSource, allLinks, refreshProject, addWire, removeWire, addData, removeData, setImpact, setSize, signOut } from "../lib/bridge.js";
import { model, liveUrl, onVercel, vercelImportUrl, pub, linkState, activityItems, linkActivity } from "../lib/status.js";
import { setPaused, saveSettings, unlink, setLinkMode } from "../lib/actions.js";
import { secretNames, friendly, SECRET } from "../lib/github.js";
import { checkDomain, removeDomain, siteDomains, hasVercelToken, setVercelToken, domainError, vercelProjectFor, vercelDeploys, vercelRedeploy, vercelDomains, vercelEnvNames } from "../lib/domains.js";
import { loadRepo, loadSupabase, supaState, supaUses, hasSupabaseToken, setSupabaseToken, SERVICE, repoCode, repoRuns, rerun, repoPeople, invite, cancelInvite, peopleError, isUsername, supaTables, supaJobs, supaFunctions, supaStorage, supaChanges } from "../lib/systems.js";
import { offers, startConnect, NAMES } from "../lib/connect.js";
import { want, peek, again, drop } from "../lib/cache.js";
import { KINDS, domainChecks, defaultSize, SIZE_WORDS } from "../lib/graph.js";
import { ago, clock, dur, secs, host, nextCheck, normalizeSiteUrl, dayFmt, short, proposalBranch } from "../lib/format.js";
import { BUILDERS, isSite, builderOfProject, sourceName } from "../lib/builders.js";
import { store } from "../lib/store.js";
import { Dot, Btn, Actions, Link, Inline, Props, PropText, PropValue, PropSelect, PropSeg, Note, Err, Stat, Group, Rows, Figures, Chart, Sw, useNow } from "./masters.jsx";
import { I, kindIcon } from "./icons.jsx";
import { record } from "../lib/undo.js";
import { claudePlan } from "./aiViews.jsx";
import { removeAccount, restoreAccount } from "../lib/ai.js";

// ------------------------------------------------------------------ words and numbers

const countdown = () => clock((nextCheck() - Date.now()) / 1000);
const since = (iso) => clock(secs(iso, new Date()) || 0).replace(/^0/, "");
/** "30m ago", "Just now". */
export const agoShort = (iso) => { const s = short(iso); return s === "–" ? "Not yet" : s === "now" ? "Just now" : `${s} ago`; };
const n_ = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const mb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} kB` : `${b || 0} B`);
const copyText = (v, what = host(v)) => navigator.clipboard?.writeText(v).then(() => say(`Copied ${what}`), () => say(what, ""));
const SIZE_NAMES = { s: "Small", m: "Medium", l: "Large" };
/** A step you can take back: does it now, and records how to undo and redo it. */
const undoable = (label, doIt, undoIt) => { doIt(); record({ label, undo: undoIt, redo: doIt }); };
const dataOf = (g, x) => x && g.links.map((l) => l.to === x.id && g.blocks.get(l.from)).find((s) => s?.type === "supabase");
const isAdmin = (full) => S.allRepos.find((r) => r.full_name === full)?.permissions?.admin !== false;

// ------------------------------------------------------------------ what sections read

/** Everything a section asks for, by kind, each kept a while (lib/cache.js). */
const vproj = new Map();
const vercelProject = async (full) => (vproj.has(full) ? vproj.get(full) : vproj.set(full, await vercelProjectFor(full)).get(full));
const ASK = {
  code: repoCode, runs: repoRuns, people: repoPeople,
  secrets: secretNames,
  tables: supaTables, jobs: supaJobs, fns: supaFunctions, storage: supaStorage,
  vdeploys: async (full) => { const p = await vercelProject(full); return p && { project: p, list: await vercelDeploys(p) }; },
  vdomains: async (full) => { const p = await vercelProject(full); return p ? vercelDomains(p) : []; },
  venv: async (full) => { const p = await vercelProject(full); return p ? vercelEnvNames(p) : null; },
};
const key = (kind, arg) => `${kind}:${arg}`;
/** Ask for it (unless it's fresh), and say what's known so far. */
export const ask = (kind, arg, ttl) => want(key(kind, arg), () => ASK[kind](arg), ttl);
export const known = (kind, arg) => peek(key(kind, arg));
const reask = (kind, arg) => again(key(kind, arg), () => ASK[kind](arg));
/** In a section: ask when it opens, and render what's known. */
function useAsk(kind, arg) {
  useEffect(() => { if (arg) ask(kind, arg, 20000); }, [kind, arg]);
  return arg ? known(kind, arg) : {};
}
/** While it loads, or when it couldn't. */
function Loading({ k, what = "Reading from GitHub…" }) {
  if (k.err) return <Err>{k.err.message}</Err>;
  return <Group><Rows items={[{ st: "busy", title: what }]} /></Group>;
}

// ------------------------------------------------------------------ on the canvas

/** Size, what it's joined to (Disconnect for drawn cables), and taking it off the canvas. */
function CanvasSection({ b, g, nav }) {
  const sizes = KINDS[b.type].sizes;
  const disconnect = (l) => undoable(`Disconnected ${g.blocks.get(l.from)?.name} from ${g.blocks.get(l.to)?.name}`, () => removeWire(l.from, l.to), () => addWire(l.from, l.to));
  const rows = g.links.filter((l) => l.from === b.id || l.to === b.id).map((l) => {
    const out = l.from === b.id, o = g.blocks.get(out ? l.to : l.from);
    return o && {
      key: l.id, st: o.st, title: o.name, onClick: () => nav.block(o.id),
      note: `${l.wire && l.st === "drawn" ? "Drawn by you" : out ? "Sends to" : "Gets from"} · ${KINDS[o.type].name}`,
      end: l.wire ? <Inline onClick={() => disconnect(l)}>Disconnect</Inline> : undefined,
    };
  }).filter(Boolean);
  const wires = S.wires.filter((w) => w.from === b.id || w.to === b.id);
  const d = b.type === "supabase" && S.data.find((x) => x.ref === b.ref);
  const [rm, back] = isSite(b.type) && b.loose ? [() => removeSite(b.url), () => addSite(b.url, b.type)]
    : b.type === "repo" && b.loose ? [() => removeRepoSource(b.full), () => addRepoSource(b.full)]
    : d ? [() => removeData(b.ref), () => { addData(d); setImpact(d.ref, d.impact || ""); loadSupabase(d.ref, { usage: true }); }]
    : b.type === "claude" && !b.acc.repos.length ? [() => removeAccount(b.acc.id), () => restoreAccount(b.acc)] : [];
  // Its drawn cables go with it, and come back with it.
  const remove = rm && (() => undoable(`Removed ${b.name}`, () => { rm(); wires.forEach((w) => removeWire(w.from, w.to)); }, () => { back(); wires.forEach((w) => addWire(w.from, w.to)); }));
  return (
    <>
      {sizes.length > 1 && (
        <>
          <Props label="Size on the canvas"><PropSeg k="Size" items={sizes.map((x) => [x, SIZE_NAMES[x]])} value={b.size} onChange={(v) => setSize(b.id, v, defaultSize(b))} label="Size" /></Props>
          <Note>{SIZE_WORDS[b.size]}.</Note>
        </>
      )}
      <Group label="Connected" end={n_(rows.length, "cable")}>
        <Rows items={rows} empty="Nothing yet. Drag its port to another block to connect them." />
      </Group>
      {b.type === "claude" && b.acc.repos.length > 0 && <Note>To remove it, take it out of its repositories first.</Note>}
      {remove && <Actions><Btn quiet onClick={() => { remove(); nav.closeAll(); }}>Remove block</Btn></Actions>}
    </>
  );
}
const canvasDoor = (b, g) => {
  const n = g.links.filter((l) => l.from === b.id || l.to === b.id).length;
  return { key: "canvas", title: "On the canvas", icon: I.pages, value: SIZE_NAMES[b.size], label: n_(n, "cable"), Body: CanvasSection };
};

// ------------------------------------------------------------------ a site's repository

const STEP = { ok: "ok", busy: "busy", err: "err", idle: "", skip: "" };
const took = (j) => (j?.started_at && j.completed_at ? dur(secs(j.started_at, j.completed_at)) : null);
const jobWhen = (j) => (j?.started_at ? [ago(j.started_at), took(j) && `took ${took(j)}`].filter(Boolean).join(", ") : null);

function SyncSection({ b, nav }) {
  useNow();
  const p = S.projects.get(b.project);
  const [pausing, setPausing] = useState(false);
  const [starting, setStarting] = useState(false);
  const m = model(p), run = p.runs?.[0], cur = m.cur, url = liveUrl(p);
  // One press, one run: the buttons wait until the run they started shows up.
  const start = async (force) => { if (starting) return; setStarting(true); await sync([p.full], force); setStarting(false); };
  const togglePause = async () => {
    setPausing(true);
    try { await setPaused(p, !p.paused); say(p.paused ? "Auto-sync is back on" : "Auto-sync paused"); await refreshProject(p.full); } catch (e) { say(friendly(e), "err"); }
    setPausing(false);
  };
  const exportJob = m.branch === "yes" ? cur?.build : m.lastExport?.build;
  const deployJob = m.branch === "yes" ? cur?.deploy : m.lastShip?.deploy;
  const steps = [
    { key: "check", st: STEP[m.source], title: "Check", note: [m.source === "busy" ? "Looking for a new publish" : m.source === "err" ? `Couldn't reach the ${sourceName(p)} site` : p.paused ? "Auto-sync paused" : m.branch === "yes" ? "Found a new publish" : m.branch === "no" ? "No change since the last export" : "Waiting for the first check", jobWhen(cur?.check)].filter(Boolean).join(" · ") },
    { key: "export", st: STEP[m.export], title: "Export", note: [m.export === "busy" ? `Exporting · ${since(m.since)}` : m.export === "err" ? "Failed. The live site is unchanged." : p.report ? `${n_(p.report.pages.length, "page")} · ${p.report.files} files` : "Not yet", m.export !== "busy" && jobWhen(exportJob)].filter(Boolean).join(" · ") },
    { key: "deploy", st: STEP[m.deploy], title: "Deploy", note: [m.deploy === "busy" ? "Deploying" : m.deploy === "err" ? "Failed. The live site is unchanged." : p.lastDeploy ? `To ${onVercel(p) ? "Vercel" : "GitHub Pages"} · ${ago(p.lastDeploy)}` : onVercel(p) && !p.vercelLinked ? "Waiting for the repository to be linked to Vercel" : "Not yet", m.deploy !== "busy" && took(deployJob) && `took ${took(deployJob)}`].filter(Boolean).join(" · ") },
    { key: "live", st: STEP[m.live], title: "Live", href: url, note: [m.live === "ok" ? host(url) : m.live === "err" ? (p.pages?.missing ? "GitHub Pages is off" : "Not answering") : "Not yet", p.liveCheckedAt && `checked ${ago(p.liveCheckedAt)}`].filter(Boolean).join(" · "), end: <Inline onClick={() => copyText(url)}>Copy address</Inline> },
  ];
  return (
    <>
      {m.why && (
        <Group tone="err" label={m.why}>
          <Note>{m.source === "err" ? "Bridge couldn't reach the published site." : m.live === "err" && !m.why.includes("failed") ? "The live site isn't answering." : "Your live site still shows the last good version."} The run log says exactly what happened.</Note>
        </Group>
      )}
      <Group label="Sync" end={<Stat st={b.st}>{m.state[1]}</Stat>}
        figure={m.running ? since(m.since) : p.paused ? "Paused" : countdown()}
        note={m.running ? `${m.step}. The live site stays up until it's ready.` : p.paused ? "Auto-sync is off" : "until the next check, every 15 minutes"}>
        <Rows items={steps} />
      </Group>
      <Actions>
        <Btn primary onClick={() => start(true)} disabled={starting}>{m.why ? "Try again" : "Sync now"}</Btn>
        <Btn onClick={() => nav.timeline(p.full)}>Timeline</Btn>
        {m.why && run && <Link href={run.html_url}>Run log</Link>}
        <Btn onClick={() => start(false)} disabled={starting}>Check now</Btn>
        <Btn quiet onClick={togglePause} disabled={pausing}>{p.paused ? "Resume auto-sync" : "Pause"}</Btn>
      </Actions>
    </>
  );
}

/** One sync run, in a few words. */
function runWords(it, p) {
  if (it.running) return ["busy", it.changed ? "Shipping a new publish" : "Checking"];
  if (it.s.check === "err") return ["err", `Couldn't reach ${sourceName(p)}`];
  if (it.s.build === "err") return ["err", "Export failed"];
  if (it.s.deploy === "err") return ["err", "Deploy failed"];
  if (it.s.deploy === "ok") return ["ok", "Shipped a new publish"];
  if (it.changed === false) return ["", "No change"];
  return ["", it.run.conclusion === "cancelled" ? "Cancelled" : "Checked"];
}
const WHY = { workflow_dispatch: "Sync now", push: "After a change", schedule: "Scheduled" };

function HistorySection({ b }) {
  const p = S.projects.get(b.project);
  const m = model(p);
  const [busy, setBusy] = useState(null);
  const again_ = async (run) => {
    setBusy(run.id);
    try { await rerun(p.full, run.id); say("Running it again", "busy"); await refreshProject(p.full); } catch (e) { say(friendly(e), "err"); }
    setBusy(null);
  };
  const items = m.infos.map((it) => {
    const [st, words] = runWords(it, p);
    const at = it.run.run_started_at || it.run.created_at;
    const t = !it.running && secs(at, it.run.updated_at);
    return {
      key: it.run.id, st, title: words, href: it.run.html_url,
      note: [WHY[it.run.event] || "Check", dayFmt(at), t && `took ${dur(t)}`].filter(Boolean).join(" · "),
      end: st === "err" ? <Inline disabled={busy === it.run.id} onClick={() => again_(it.run)}>{busy === it.run.id ? "Starting…" : "Re-run"}</Inline> : short(at),
    };
  });
  const shipped = items.filter((x) => x.st === "ok").length, failed = items.filter((x) => x.st === "err").length;
  return (
    <>
      <Group label="Sync runs" end={`Last ${items.length}`}>
        <Figures items={[[String(items.length), "runs"], [String(shipped), "shipped"], [String(failed), "failed"]]} />
        <Rows items={items} empty="No syncs yet." />
      </Group>
      <Actions><Link href={`https://github.com/${p.full}/actions`}>All runs on GitHub</Link></Actions>
    </>
  );
}
function historyDoor(p) {
  const it = model(p).infos[0];
  const [st, words] = it ? runWords(it, p) : ["", "No syncs yet"];
  return { value: it ? agoShort(it.run.run_started_at || it.run.created_at) : "None", label: words.replace(" a new publish", ""), dot: st || undefined };
}

/** A page's address on the live site, from its file in the export. */
const pageUrl = (base, f) => base.replace(/\/?$/, "/") + String(f).replace(/^\/+/, "").replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "");
function PagesSection({ p }) {
  const r = p?.report, info = pub(r), url = p && liveUrl(p);
  if (!r) return <Group label="Pages"><Note>The pages show here after the first export.</Note></Group>;
  const pages = [...new Set(r.pages)].sort((a, b) => (a === "index.html" ? -1 : b === "index.html" ? 1 : a.localeCompare(b)));
  const shown = pages.slice(0, 60);
  return (
    <>
      <Group label="Exported" end={r.exportedAt ? ago(r.exportedAt) : ""}>
        <Figures items={[[String(r.pages.length), r.pages.length === 1 ? "page" : "pages"], [String(info?.cmsCollections ?? 0), "CMS collections"], [String(r.files), "files"]]} />
        {info?.cmsFiles > 0 && <Note>{n_(info.cmsCollections ?? 0, "collection")} in {n_(info.cmsFiles, "CMS file")}.</Note>}
      </Group>
      <Group label="On the live site" end={host(url)}>
        <Rows items={shown.map((f) => { const u = pageUrl(url, f); return { key: f, title: u.slice(url.replace(/\/?$/, "/").length - 1) || "/", href: u }; })} />
        {pages.length > shown.length && <Note>And {pages.length - shown.length} more.</Note>}
      </Group>
      {r.failures?.length > 0 && (
        <Group tone="err" label={`${n_(r.failures.length, "download")} failed`}>
          <Rows items={r.failures.slice(0, 10).map((x, i) => ({ key: i, st: "err", title: host(x.url || x) }))} />
        </Group>
      )}
    </>
  );
}

function SettingsSection({ b }) {
  const p = S.projects.get(b.project);
  const [framerUrl, setFramerUrl] = useState(p.config.framerUrl);
  const [hostSel, setHost] = useState(onVercel(p) ? "vercel" : "pages");
  const [vercelUrl, setVercelUrl] = useState(p.config.liveUrl || "");
  const [maxPages, setMaxPages] = useState(p.config.maxPages ? String(p.config.maxPages) : "");
  const builder = builderOfProject(p);
  const [project, setProject_] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const sec = useAsk("secrets", p.full);
  const secrets = sec.value || (sec.err ? new Set() : null);
  const saved = secrets && secrets.has(SECRET.project) && secrets.has(SECRET.key);
  const save = async () => {
    if (saving) return;
    setSaving(true); setErr("");
    try {
      const { config, next } = await saveSettings(p, { framerUrl: normalizeSiteUrl(framerUrl, builder), host: hostSel, vercelUrl, maxPages, project: project.trim(), apiKey: apiKey.trim(), secrets: secrets || new Set() });
      setProject(p.full, config);
      setProject_(""); setApiKey("");
      drop(key("secrets", p.full));
      say(next);
    } catch (e) { setErr(friendly(e)); }
    setSaving(false);
  };
  return (
    <>
      <Props label="The site">
        <PropText k={BUILDERS[builder].kind} value={framerUrl} onChange={setFramerUrl} name="framer-url" />
        <PropSelect k="Hosting" value={hostSel} onChange={setHost} name="host" options={[["pages", "GitHub Pages"], ["vercel", "Vercel"]]} />
        {hostSel === "vercel" && <PropText k="Address on Vercel" value={vercelUrl} onChange={setVercelUrl} placeholder="If Bridge can't find it" name="vercel-url" />}
        <PropText k="Page limit" value={maxPages} onChange={setMaxPages} placeholder="500" name="max-pages" />
      </Props>
      <Note>{hostSel === "vercel" ? "Vercel hosts private repositories too. It deploys the site folder after every sync, once the repository is linked." : "Free for public repositories. Domains are in this repository's Domains."}</Note>
      <Note>An export that finds more pages than the limit is stopped rather than published with pages missing: raise the limit here if a sync fails for that.</Note>
      {builder === "framer" && <>
      <Props label="Design project" end={<Stat st={saved ? "ok" : secrets ? "idle" : "busy"}>{secrets ? (saved ? "Saved" : "Not added") : "Checking…"}</Stat>}>
        <PropText k="Project link" value={project} onChange={setProject_} placeholder="framer.com/projects/…" name="project" />
        <PropText k="API key" type="password" value={apiKey} onChange={setApiKey} placeholder={saved ? "Paste to replace" : "Paste to add"} name="api-key" />
      </Props>
      <Note>Adds the whole Framer project to the repository on every sync. In Framer, open the project, then Settings, API Keys. Both are stored encrypted in the repository; Bridge can't read them back. Saving exports the site again.</Note>
      </>}
      <Err>{err}</Err>
      <Actions><Btn primary onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Btn></Actions>
    </>
  );
}

// ------------------------------------------------------------------ any repository

function CodeSection({ b }) {
  const full = b.full, i = b.info;
  const k = useAsk("code", full);
  const c = k.value;
  return (
    <>
      {!c ? <Loading k={k} /> : (
        <>
          <Group label={full} end={i?.private ? "Private" : i?.loaded ? "Public" : ""}>
            <Figures items={[[String(c.pulls.length), c.pulls.length === 1 ? "open pull request" : "open pull requests"], [String(c.issues.length), c.issues.length === 1 ? "open issue" : "open issues"], [i?.version || (i?.pushedAt ? short(i.pushedAt) : "–"), i?.version ? `version, pushed ${ago(i.pushedAt)}` : "since the last push"]]} />
          </Group>
          <Group label="Pull requests" end={c.pulls.length ? `${c.pulls.length} open` : ""}>
            <Rows items={c.pulls.map((x) => ({ key: x.n, st: "", title: x.title, href: x.url, note: `#${x.n} · ${x.author} · ${ago(x.at)}${x.draft ? " · draft" : ""}` }))} empty="None open." />
          </Group>
          <Group label="Issues" end={c.issues.length ? `${c.issues.length} open` : ""}>
            <Rows items={c.issues.map((x) => ({ key: x.n, st: "", title: x.title, href: x.url, note: `#${x.n} · ${x.author} · ${ago(x.at)}${x.comments ? ` · ${n_(x.comments, "comment")}` : ""}` }))} empty="None open." />
          </Group>
          <Group label="Recent commits" end={i?.branch || ""}>
            <Rows items={c.commits.map((x) => ({ key: x.sha, title: x.message || x.sha, href: x.url, note: [x.sha, x.author, x.at && ago(x.at)].filter(Boolean).join(" · ") }))} empty="No commits yet." />
          </Group>
        </>
      )}
      <Actions><Link href={`https://github.com/${full}`}>Open on GitHub</Link></Actions>
    </>
  );
}
function codeDoor(b) {
  const c = known("code", b.full).value;
  return {
    key: "code", title: "Code", icon: I.repo, Body: CodeSection, want: () => ask("code", b.full),
    value: c ? (c.pulls.length ? n_(c.pulls.length, "PR") : "No PRs") : "…",
    label: c ? (c.issues.length ? n_(c.issues.length, "issue") : c.commits[0]?.at ? `Commit ${agoShort(c.commits[0].at).replace(" ago", "")}` : "No issues") : "Reading",
  };
}

function ActionsSection({ b }) {
  const full = b.full;
  const k = useAsk("runs", full);
  const [busy, setBusy] = useState(null);
  const again_ = async (r) => {
    setBusy(r.id);
    try { await rerun(full, r.id); say(`Running ${r.name} again`, "busy"); reask("runs", full); } catch (e) { say(friendly(e), "err"); }
    setBusy(null);
  };
  const runs = k.value;
  const failed = runs?.filter((r) => r.st === "err").length || 0;
  return (
    <>
      {!runs ? <Loading k={k} /> : (
        <Group label="Workflow runs" end={runs.length ? (failed ? `${failed} failed` : "None failed") : ""}>
          <Rows items={runs.map((r) => ({
            key: r.id, st: r.st, title: r.name, href: r.url,
            note: [r.words, r.title && r.title !== r.name && r.title, r.branch, dayFmt(r.at), r.took != null && `took ${dur(r.took)}`].filter(Boolean).join(" · "),
            end: r.st === "err" ? <Inline disabled={busy === r.id} onClick={() => again_(r)}>{busy === r.id ? "Starting…" : "Re-run"}</Inline> : short(r.at),
          }))} empty="No workflow runs. GitHub Actions hasn't run anything here." />
        </Group>
      )}
      <Actions><Link href={`https://github.com/${full}/actions`}>All runs on GitHub</Link></Actions>
    </>
  );
}
function actionsDoor(b) {
  const runs = known("runs", b.full).value;
  const last = runs?.[0], failed = runs?.filter((r) => r.st === "err").length || 0;
  return {
    key: "actions", title: "Actions", icon: I.jobs, Body: ActionsSection, want: () => ask("runs", b.full),
    value: !runs ? "…" : last ? agoShort(last.at) : "None", label: !runs ? "Reading" : last ? (failed ? `${failed} failed` : last.words) : "No runs", dot: last ? last.st || undefined : undefined,
  };
}

/** The folders a repository copies in from others, or out to others, with Unlink. */
function LinksSection({ b, nav }) {
  const full = b.full;
  const into = allLinks().filter((l) => l.dest === full);
  const from = allLinks().filter((l) => l.repo === full);
  const d = S.linkRepos.get(full);
  const [armed, setArmed] = useState(null);
  const [busy, setBusy] = useState(false);
  const doUnlink = async (l) => {
    if (armed !== l.id) return setArmed(l.id);
    setBusy(true);
    try {
      const { links, srcLinks } = await unlink(l);
      setLinks(l.dest, links);
      if (srcLinks && S.linkRepos.has(l.repo)) setLinks(l.repo, srcLinks);
      // The source stays on the canvas as a block of its own.
      if (!allLinks().some((x) => x.repo === l.repo || x.dest === l.repo) && !S.projects.has(l.repo)) addRepoSource(l.repo);
      say(`Stopped copying. ${l.into}/ stays in ${l.dest.split("/")[1]}`);
    } catch (e) { say(`Couldn't unlink: ${friendly(e)}`, "err"); }
    setBusy(false); setArmed(null);
  };
  const setMode = async (l) => {
    if (busy) return;
    setBusy(true);
    try {
      setLinks(l.dest, await setLinkMode(l, !l.propose));
      say(l.propose ? `${l.into}/ now updates automatically` : `Changes to ${l.into}/ now arrive as a pull request`);
    } catch (e) { say(`Couldn't change it: ${friendly(e)}`, "err"); }
    setBusy(false);
  };
  // A link that asks first leaves its update as a pull request in the destination.
  const dests = [...new Set([...into, ...from].filter((l) => l.propose).map((l) => l.dest))];
  // Asked again each minute while the section is open, so an update shows up without reopening it.
  useEffect(() => { dests.forEach((f) => ask("code", f, 60000)); });
  const waitingOn = (l) => (l.propose && known("code", l.dest).value?.pulls.find((x) => x.head === proposalBranch(l.into))) || null;
  const waiting = [...into, ...from].map((l) => ({ l, pr: waitingOn(l) })).filter((x) => x.pr);
  const row = (l, dir) => {
    const ld = S.linkRepos.get(l.dest);
    const [st, words] = linkState(ld);
    const c = ld?.updates?.[l.i];
    const pr = waitingOn(l);
    return {
      key: l.id, st,
      title: dir === "in" ? `${l.repo}${l.path ? "/" + l.path : ""} → ${l.into}/` : `${l.path ? l.path + "/" : "Everything"} → ${l.dest}/${l.into}`,
      note: `${words} · ${l.branch || "default branch"} · ${pr ? `update waiting in #${pr.n}` : c ? `updated ${dayFmt(c.commit.committer.date)}` : "not copied yet"}${l.propose ? " · asks first" : ""}`,
      end: <Inline disabled={busy} onClick={() => doUnlink(l)}>{armed === l.id ? "Stop copying? The folder stays" : "Unlink"}</Inline>,
    };
  };
  const pulls = d?.links.pull.length > 0;
  return (
    <>
      {waiting.length > 0 && (
        <Group label="Updates waiting" end={`${waiting.length} to review`}>
          <Rows items={waiting.map(({ l, pr }) => ({ key: l.id, href: pr.url, title: `#${pr.n} ${pr.title}`, note: `Merge it in ${l.dest.split("/")[1]} to bring the update in. Its checks run first.` }))} />
        </Group>
      )}
      {into.length > 0 && <Group label="Copies in" end={linkState(d)[1]}><Rows items={into.map((l) => row(l, "in"))} /></Group>}
      {from.length > 0 && <Group label="Copied out"><Rows items={from.map((l) => row(l, "out"))} /></Group>}
      {into.length + from.length > 0 && (
        <>
          <Props label="When the source changes">
            {[...into, ...from].map((l) => (
              <PropSeg key={l.id} k={`${l.into}/ in ${l.dest.split("/")[1]}`} label={`Updates to ${l.into} in ${l.dest}`}
                items={[["ask", "Ask first"], ["auto", "Copy"]]} value={l.propose ? "ask" : "auto"} onChange={(v) => (v === "ask") !== !!l.propose && setMode(l)} />
            ))}
          </Props>
          <Note>Ask first: the change arrives in the destination as a pull request, so its own checks run before you merge it. Copy: it goes straight in.</Note>
        </>
      )}
      {!into.length && !from.length && <Group label="Links"><Note>Not linked yet. Copy a folder from here into another repository: every push copies it over, or proposes the change there if the link asks first.</Note></Group>}
      <Actions>
        {pulls && <Btn primary onClick={() => pull(full)}>Copy now</Btn>}
        <Btn primary={!pulls} onClick={() => nav.newFrom(b, "repo")}>Copy a folder to…</Btn>
      </Actions>
    </>
  );
}
function linksDoor(b) {
  const into = allLinks().filter((l) => l.dest === b.full).length, out = allLinks().filter((l) => l.repo === b.full).length;
  const [st, words] = linkState(S.linkRepos.get(b.full));
  return { key: "links", title: "Links", icon: I.copy, Body: LinksSection, value: into || out ? [into && `${into} in`, out && `${out} out`].filter(Boolean).join(", ") : "None", label: into ? words : out ? "Copied out" : "Copy a folder", dot: into ? st || undefined : undefined };
}

/** Who can work on a repository: collaborators, invitations, and inviting someone. */
function PeopleSection({ b }) {
  const full = b.full;
  const k = useAsk("people", full);
  const [login, setLogin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(null);
  const go = async () => {
    const who = login.trim().replace(/^@/, "");
    if (busy) return;
    setErr("");
    if (!who) return;
    if (!isUsername(who)) return setErr("That isn't a GitHub username: letters, numbers and single dashes.");
    setBusy(true);
    try {
      const r = await invite(full, who);
      setLogin("");
      say(r === "already" ? `${who} can already push here` : `Invited ${who}`);
      reask("people", full);
    } catch (e) { setErr(peopleError(e, who)); }
    setBusy(false);
  };
  const cancel = async (i) => {
    if (armed !== i.id) return setArmed(i.id);
    try { await cancelInvite(full, i.id); say(`Cancelled ${i.login}'s invitation`); reask("people", full); } catch (e) { setErr(peopleError(e)); }
    setArmed(null);
  };
  const v = k.value;
  const me = S.me?.login;
  return (
    <>
      {!v && k.err ? <Group label="People"><Note>{peopleError(k.err)}</Note></Group>
        : !v ? <Loading k={k} />
        : (
          <>
            <Group label="Can work on it" end={String(v.people.length)}>
              <Rows items={v.people.map((u) => ({ key: u.login, st: "", title: u.login, href: u.url, note: u.role, end: u.login === me ? "You" : "" }))} empty="No one yet." />
            </Group>
            {v.invites.length > 0 && (
              <Group label="Invited" end={String(v.invites.length)}>
                <Rows items={v.invites.map((i) => ({ key: i.id, st: "busy", title: i.login, note: `${i.role} · invited ${ago(i.at)} · waiting for them to accept`, end: <Inline onClick={() => cancel(i)}>{armed === i.id ? "Cancel invitation?" : "Cancel"}</Inline> }))} />
              </Group>
            )}
          </>
        )}
      <Props label="Invite someone"><PropText k="GitHub username" value={login} onChange={setLogin} onEnter={go} placeholder="their-username" name="invite" /></Props>
      <Note>They can push to {full.split("/")[1]}. They'll get an email from GitHub to accept.</Note>
      <Err>{err}</Err>
      <Actions><Btn primary onClick={go} disabled={busy || !login.trim()}>{busy ? "Inviting…" : "Invite"}</Btn></Actions>
    </>
  );
}
function peopleDoor(b) {
  const admin = isAdmin(b.full);
  const k = known("people", b.full), v = k.value;
  return {
    key: "people", title: "People", icon: I.user, Body: PeopleSection, want: admin ? () => ask("people", b.full) : null,
    value: v ? String(v.people.length) : k.err || !admin ? "Invite" : "…", label: v ? (v.invites.length ? `${v.invites.length} invited` : v.people.length === 1 ? "Just you" : "Can push") : k.err || !admin ? "Someone" : "Reading",
  };
}

/** Where a plain repository is hosted, from the deploys GitHub records. */
function HostingSection({ b, g, nav }) {
  const i = b.info, h = g.blocks.get(`h:${b.full}`);
  if (!i?.host) return <Group label="Hosting"><Note>No production deploys from Vercel or GitHub Pages are recorded on GitHub for this repository.</Note></Group>;
  const url = i.liveUrl || i.deploys?.find((d) => d.state === "success")?.url;
  return (
    <>
      <Group label={KINDS[i.host].name} end={url ? host(url) : ""}><Rows items={deployLines(i)} empty="No deploys yet." /></Group>
      <Actions>
        {url && <Link primary href={url}>View site</Link>}
        {h && <Btn onClick={() => nav.block(h.id)}>Open {KINDS[i.host].name}</Btn>}
      </Actions>
    </>
  );
}
const deployLines = (i) => (i?.deploys || []).slice(0, 10).map((d) => ({
  key: d.id, st: d.state === "success" ? "ok" : ["failure", "error"].includes(d.state) ? "err" : d.state === "inactive" ? "" : "busy",
  title: d.state === "success" ? "Deployed" : d.state === "inactive" ? "Replaced by a newer deploy" : d.state[0].toUpperCase() + d.state.slice(1),
  href: d.url || undefined, note: [d.sha, d.sha && d.sha === i.sha && i.message].filter(Boolean).join(" · ") || undefined, end: ago(d.at),
}));

/** The Supabase project an app reads, or connecting one. */
function DataSection({ b, g, nav }) {
  const target = b.type === "repo" ? g.blocks.get(`h:${b.full}`) || b : b;
  const d = dataOf(g, target);
  if (d) {
    const rows = supaUses(d.s).map((r) => ({ key: r.key, st: d.st === "err" ? "err" : r.bad ? "busy" : "ok", title: r.title, note: r.note }));
    return (
      <>
        <Group label={d.name} end={<Stat st={d.st}>{d.words}</Stat>}><Rows items={rows} empty="Bridge reads what it's used for once it answers." /></Group>
        <Actions><Btn primary onClick={() => nav.block(d.id)}>Open {d.name}</Btn></Actions>
      </>
    );
  }
  const uses = b.info?.supabase;
  return (
    <>
      <Group label="Data"><Note>{uses ? "It uses Supabase. Add its Supabase project as a block to see what it's used for, and whether it's answering." : "No Supabase project feeds it. Connect one to see whether its data is answering."}</Note></Group>
      <Actions><Btn primary onClick={() => nav.dataFor(target)}>{uses ? "Add its Supabase" : "Connect Supabase"}</Btn></Actions>
    </>
  );
}
function dataDoor(b, g) {
  const target = b.type === "repo" ? g.blocks.get(`h:${b.full}`) || b : b;
  const d = dataOf(g, target);
  return { key: "data", title: "Data", icon: I.data, Body: DataSection, dot: d?.st, value: d ? d.name : b.info?.supabase ? "Add" : "None", label: d ? d.words : b.info?.supabase ? "Uses Supabase" : "Connect it" };
}

// ------------------------------------------------------------------ domains

/** The records to set for a domain that doesn't point here yet, each with Copy. */
function Records({ c }) {
  return (
    <>
      <Note>At {c.provider}, for {c.root}, {c.replace ? <>replace the records for {c.name} with:</> : <>add these records for {c.name}:</>}</Note>
      <div className="records">
        {c.records.map((r, i) => (
          <span key={i} style={{ display: "contents" }}><span className="s mu">{r.type}</span><span className="clip">{c.name}</span><span className="clip">{r.value}</span><Inline onClick={() => copyText(r.value, r.value)}>Copy</Inline></span>
        ))}
      </div>
      <Note>Now: {c.now}. Email records stay as they are.</Note>
    </>
  );
}
const checkWords = (c) => (!c ? "Checking" : c.ok ? "Points here" : c.serves ? `Points to ${c.serves}` : "Not set up yet");
const recheck = (p, d) => {
  const k = `${p.full} ${d}`;
  say("Checking its DNS", "busy");
  return checkDomain(p, d).then((r) => { domainChecks.set(k, r); changed(); say(r.ok ? `${d} points here` : `${d} isn't set up yet`, r.ok ? "ok" : ""); }, (e) => say(e.message, "err"));
};

/** A site's domains: their DNS, the records to set, adding and removing. */
function SiteDomains({ p, hb, nav }) {
  const [armed, setArmed] = useState(null);
  const [err, setErr] = useState("");
  const list = siteDomains(p);
  const remove = async (d) => {
    if (armed !== d) return setArmed(d);
    try { const config = await removeDomain(p, d); setProject(p.full, config); say(`Removed ${d}`); } catch (e) { setErr(domainError(e)); }
    setArmed(null);
  };
  const rows = list.map((d) => {
    const c = domainChecks.get(`${p.full} ${d}`);
    return { key: d, st: !c ? "busy" : c.ok ? "ok" : c.serves ? "err" : "", title: d, onClick: () => nav.block(`d:${p.full}:${d}`), note: `${checkWords(c)}${c?.at ? ` · checked ${ago(c.at)}` : ""}`, end: <Inline onClick={() => remove(d)}>{armed === d ? `Remove ${d}?` : "Remove"}</Inline> };
  });
  return (
    <>
      <Group label="Domains" end={onVercel(p) ? "On Vercel" : "On GitHub Pages"}>
        <Rows items={rows} empty={`None yet. The site is at ${host(liveUrl(p))}.`} />
      </Group>
      {list.map((d) => { const c = domainChecks.get(`${p.full} ${d}`); return c && !c.ok && <Group key={d} label={`Records for ${d}`}><Records c={c} /></Group>; })}
      <Err>{err}</Err>
      <Actions>
        {hb && <Btn primary onClick={() => nav.newFrom(hb, "domain")}>Add a domain</Btn>}
        {list.length > 0 && <Btn onClick={() => Promise.all(list.map((d) => recheck(p, d)))}>Check again</Btn>}
      </Actions>
    </>
  );
}
function siteDomainsDoor(p, hb) {
  const list = siteDomains(p);
  const cs = list.map((d) => domainChecks.get(`${p.full} ${d}`));
  const bad = cs.filter((c) => c && !c.ok).length;
  return {
    key: "domains", title: "Domains", icon: I.domain, Body: SiteDomains, props: { p, hb },
    value: list.length ? n_(list.length, "domain") : "None", label: !list.length ? "Add one" : bad ? `${bad} to set up` : !cs.every(Boolean) ? "Checking" : list.length === 1 ? "Points here" : "All point here",
    dot: list.length ? (bad ? "err" : cs.every((c) => c?.ok) ? "ok" : "busy") : undefined,
  };
}

function RecordsSection({ b, nav }) {
  const p = S.projects.get(b.project);
  const c = domainChecks.get(`${b.project} ${b.domain}`);
  const [armed, setArmed] = useState(false);
  const [err, setErr] = useState("");
  const remove = async () => {
    if (!armed) return setArmed(true);
    try { const config = await removeDomain(p, b.domain); setProject(p.full, config); say(`Removed ${b.domain}`); nav.block(`h:${p.full}`); } catch (e) { setErr(domainError(e)); }
  };
  return (
    <>
      <Group label={b.domain} end={<Stat st={b.st}>{checkWords(c)}</Stat>}>
        {!c ? <Rows items={[{ st: "busy", title: "Checking its DNS…" }]} />
          : c.ok ? <Rows items={[{ st: "ok", title: c.now, note: `${onVercel(p) ? "Vercel" : "GitHub Pages"} answers for it. Nothing to change.` }]} />
          : <Records c={c} />}
      </Group>
      <Err>{err}</Err>
      <Actions>
        <Btn primary onClick={() => recheck(p, b.domain)}>Check again</Btn>
        <Btn quiet onClick={remove}>{armed ? `Remove ${b.domain}?` : "Remove domain"}</Btn>
      </Actions>
    </>
  );
}

function ChecksSection({ b }) {
  const p = b.project && S.projects.get(b.project);
  const c = p && domainChecks.get(`${b.project} ${b.domain}`);
  if (!p) {
    return (
      <>
        <Group label={b.domain} end={<Stat st={b.st}>{b.st === "ok" ? "Answering" : "Not answering"}</Stat>}>
          <Rows items={[
            { st: b.st === "ok" ? "ok" : "err", title: "The address", note: b.st === "ok" ? "Its hosting's latest deploy is live here" : "No live deploy answers here yet" },
            { st: b.dataDown ? "busy" : b.st === "ok" ? "ok" : "", title: "Its data", note: b.dataDown ? `${b.dataDown} isn't answering, so parts that need data are down` : "Nothing's wrong with what it reads" },
            { st: "", title: "Where it's set", note: `The repository's homepage, ${b.full}` },
          ]} />
        </Group>
        <Actions><Btn primary onClick={() => loadRepo(b.full).then(() => say(`Checked ${b.domain}`))}>Check again</Btn></Actions>
      </>
    );
  }
  return (
    <>
      <Group label="Checks" end={c?.at ? `Checked ${ago(c.at)}` : "Checking"}>
        <Rows items={[
          { st: !c ? "busy" : c.ok ? "ok" : c.serves ? "err" : "", title: "DNS", note: !c ? "Asking the world's DNS…" : `${checkWords(c)} · ${c.now}` },
          { st: c?.ok ? "ok" : "", title: "HTTPS", note: c?.ok ? `${onVercel(p) ? "Vercel" : "GitHub Pages"} sets up its certificate within the hour of DNS pointing here.` : "Follows once DNS points here; nothing to do." },
          { st: "", title: "DNS is managed at", note: c?.provider || "Checking" },
        ]} />
      </Group>
      <Actions><Btn primary onClick={() => recheck(p, b.domain)}>Check again</Btn></Actions>
    </>
  );
}

// ------------------------------------------------------------------ hosting

function DeploysSection({ b, g }) {
  const proj = b.project && S.projects.get(b.project);
  const i = b.info;
  const vercel = b.type === "vercel";
  const token = vercel && hasVercelToken();
  const k = useAsk("vdeploys", token ? b.full : null);
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const url = proj?.loaded ? liveUrl(proj) : i?.liveUrl || i?.deploys?.find((d) => d.state === "success")?.url;
  const v = k.value;
  const latest = v?.list.find((d) => d.target === "production" && d.st === "ok");
  const redeploy = async () => {
    if (!armed) return setArmed(true);
    setBusy(true);
    try { await vercelRedeploy(v.project, latest.uid); say(`Redeploying ${v.project.name}`, "busy"); reask("vdeploys", b.full); } catch (e) { say(domainError(e), "err"); }
    setBusy(false); setArmed(false);
  };
  let lines, from;
  if (v) { from = "From Vercel"; lines = v.list.map((d) => ({ key: d.uid, st: d.st, title: d.message || d.words, href: d.url || undefined, note: [d.words, d.target === "production" ? "Production" : "Preview", d.sha].filter(Boolean).join(" · "), end: ago(d.at) })); }
  else if (proj && vercel) { from = "Vercel, as GitHub records it"; lines = (proj.vercelDeploys || []).map((s, n) => ({ key: n, st: s.state === "success" ? "ok" : s.state === "pending" ? "busy" : "err", title: s.description || "Deploy", href: s.target_url || undefined, note: s.target_url ? host(s.target_url) : undefined, end: ago(s.updated_at || s.created_at) })); }
  else { from = "As GitHub records them"; lines = deployLines(i); if (!lines.length && proj?.lastDeploy) lines = [{ key: 0, st: "ok", title: "Deployed", note: "GitHub Pages", end: ago(proj.lastDeploy) }]; }
  return (
    <>
      {proj && vercel && !proj.vercelLinked && (
        <Group label="Link the repository to Vercel">
          <Note>Once, on Vercel: set Root Directory to site (Vercel may suggest app) and click Deploy. From then on Vercel deploys every sync.</Note>
        </Group>
      )}
      {proj && vercel && proj.vercelLinked && proj.lastDeploy && proj.vercelOtherFolder && <Group tone="err" label="Vercel is serving another folder"><Note>In the project's settings on Vercel, set Root Directory to site and Framework Preset to Other, then redeploy.</Note></Group>}
      {proj && vercel && proj.vercelLinked && proj.lastDeploy && !proj.liveUp && !proj.vercelOtherFolder && <Group label="Can't find the site on Vercel"><Note>If Vercel gave it another address, add it in the repository's Settings.</Note></Group>}
      {b.dataDown && <Group tone="err" label={`Up, but ${b.dataDown} isn't answering`}><Note>The site loads; anything that needs its data doesn't work until it's back.</Note></Group>}
      {token && !v && k.loading ? <Loading k={k} what="Reading from Vercel…" /> : (
        <Group label="Deploys" end={from}>
          <Rows items={lines} empty={proj ? "None yet. The first sync deploys it." : "No deploys yet."} />
          {k.err && <Note>Vercel didn't answer: {domainError(k.err)}</Note>}
        </Group>
      )}
      <Actions>
        {proj && vercel && !proj.vercelLinked && <Link primary href={vercelImportUrl(proj.full)}>Link to Vercel</Link>}
        {url && <Link href={url} primary={!(proj && vercel && !proj.vercelLinked)}>View site</Link>}
        {latest && <Btn onClick={redeploy} disabled={busy}>{busy ? "Redeploying…" : armed ? "Redeploy the latest now?" : "Redeploy"}</Btn>}
        <Link quiet href={`https://github.com/${b.full}/deployments`}>All deploys on GitHub</Link>
      </Actions>
    </>
  );
}
function deploysDoor(b) {
  const i = b.info, proj = b.project && S.projects.get(b.project);
  const failed = (i?.deploys || []).filter((d) => ["failure", "error"].includes(d.state)).length;
  const lastAt = i?.deploys?.[0]?.at || proj?.lastDeploy;
  return { key: "deploys", title: "Deploys", icon: I.clock, Body: DeploysSection, value: lastAt ? agoShort(lastAt) : "None yet", label: failed ? `${failed} failed` : lastAt ? "Last deploy" : "After a sync" };
}

/** A Vercel project's domains, with a token. */
function VercelDomains({ b }) {
  const k = useAsk("vdomains", b.full);
  return k.value ? (
    <Group label="Domains on Vercel" end={String(k.value.length)}>
      <Rows items={k.value.map((d) => ({ key: d.name, st: d.verified ? "ok" : "busy", title: d.name, href: `https://${d.name}`, note: d.redirect ? `Sends visitors to ${d.redirect}` : d.verified ? "Verified" : "Waiting to be verified" }))} empty="None. Vercel serves it at its vercel.app address." />
    </Group>
  ) : k.err ? <Err>{domainError(k.err)}</Err> : <Loading k={k} what="Reading from Vercel…" />;
}

/** A Vercel project's environment variables: names and where they apply, never values. */
function EnvSection({ b }) {
  const k = useAsk("venv", b.full);
  const T = { production: "Production", preview: "Preview", development: "Development" };
  return (
    <>
      {k.value ? (
        <Group label="Environment variables" end={String(k.value.length)}>
          <Rows items={k.value.map((e, n) => ({ key: `${e.key}${n}`, st: "", title: e.key, note: e.target.map((t) => T[t] || t).join(", ") || "Nowhere yet" }))} empty="None set." />
        </Group>
      ) : k.value === null ? <Group label="Settings"><Note>Bridge couldn't find this repository's project on your Vercel account.</Note></Group>
        : k.err ? <Err>{domainError(k.err)}</Err> : <Loading k={k} what="Reading from Vercel…" />}
      <Note>Names and where each applies. Bridge never reads their values.</Note>
    </>
  );
}

// ------------------------------------------------------------------ Supabase

function HealthSection({ b, g }) {
  const s = b.s;
  const [st, words] = supaState(s);
  const [checking, setChecking] = useState(false);
  const check = async () => { setChecking(true); await loadSupabase(b.ref, { usage: true }); setChecking(false); };
  const feeds = g.links.filter((l) => l.from === b.id).map((l) => g.blocks.get(l.to)).filter(Boolean);
  const services = s?.health?.services || [];
  return (
    <>
      {st === "err" && (
        <Group tone="err" label={words}>
          <Note>{b.impact || "Anything that reads or writes its data stops until it's back."}</Note>
          {feeds.length > 0 && <Note>{feeds.map((f) => f.name).join(", ")} {feeds.length === 1 ? "stays" : "stay"} up, but can't reach their data.</Note>}
          {words === "Paused" && <Note>Supabase pauses free projects after a week without use. Restore it on Supabase; it takes a few minutes.</Note>}
        </Group>
      )}
      <Group label={s?.health?.region ? `Supabase · ${s.health.region}` : "Supabase"} end={s?.checkedAt ? `Checked ${ago(s.checkedAt)}` : "Checking"}>
        <Rows items={services.map((x) => ({ key: x.name, st: x.healthy ? "ok" : "err", title: SERVICE[x.name] || x.name, note: x.healthy ? "Answering" : `Not answering${x.status ? ` · ${x.status.toLowerCase().replace(/_/g, " ")}` : ""}` }))}
          empty={st === "err" ? "None of its services answer." : "Checking each service…"} />
        <Note>Checked every minute while Bridge is open.</Note>
      </Group>
      {s?.err && <Err>{s.err}</Err>}
      <Actions>
        <Btn primary onClick={check} disabled={checking}>{checking ? "Checking…" : "Check now"}</Btn>
        <Link href={`https://supabase.com/dashboard/project/${b.ref}`}>Open in Supabase</Link>
      </Actions>
    </>
  );
}

function TablesSection({ b }) {
  const k = useAsk("tables", b.ref);
  const t = k.value;
  const dash = `https://supabase.com/dashboard/project/${b.ref}`;
  return (
    <>
      {!t ? <Loading k={k} what="Reading its tables…" /> : (
        <Group label="Tables" end={t.length ? `${t.length} in public` : ""}>
          <Rows items={t.map((x) => ({ key: x.name, st: "", title: x.name, href: `${dash}/editor`, note: x.rows >= 0 ? `About ${Number(x.rows).toLocaleString()} ${x.rows === 1 ? "row" : "rows"}` : "Not counted yet", end: mb(x.bytes) }))} empty="No tables in the public schema." />
        </Group>
      )}
      <Actions><Link href={`${dash}/editor`}>Open the table editor</Link></Actions>
    </>
  );
}

/** New people per day, from the running total at the end of each day. */
const newPerDay = (daily) => (daily || []).slice(1).map((n, i) => Math.max(0, n - daily[i]));
const PROVIDER = { email: "Email", github: "GitHub", google: "Google", apple: "Apple", phone: "Phone", anonymous: "Anonymous" };
function SignInSection({ b }) {
  const u = b.s?.usage;
  const dash = `https://supabase.com/dashboard/project/${b.ref}`;
  if (!u) return <Loading k={{}} what="Reading who signs in…" />;
  const per = newPerDay(u.daily);
  const methods = (u.providers || []).map((p) => PROVIDER[p] || p);
  return (
    <>
      <Group label="People">
        <Figures items={[[String(u.users), u.users === 1 ? "person" : "people"], [String(u.active7), "signed in this week"], [String(u.new7), "new this week"]]} />
        {per.length > 1 && <Chart bars={per} axis={[`${per.length} days ago`, "Today"]} />}
        {per.length > 1 && <Note>New people per day</Note>}
      </Group>
      <Group label="Ways to sign in">
        <Rows items={[...methods.map((m) => ({ key: m, st: "ok", title: m })), ...(u.anon ? [{ key: "anon", st: "ok", title: "Anonymous", note: `${u.anon} of ${u.users} never gave an address` }] : [])]} empty="No one has signed in yet." />
      </Group>
      <Actions><Link href={`${dash}/auth/users`}>See everyone on Supabase</Link></Actions>
    </>
  );
}

/** A cron schedule, in words where it's a common one. */
export function every(s) {
  const f = String(s || "").trim().split(/\s+/);
  if (f.length !== 5) return s;
  const [mi, h, dom, mo, dow] = f;
  const rest = dom === "*" && mo === "*" && dow === "*";
  if (f.every((x) => x === "*")) return "Every minute";
  if (/^\*\/\d+$/.test(mi) && h === "*" && rest) return `Every ${mi.slice(2)} minutes`;
  if (/^\d+$/.test(mi) && h === "*" && rest) return mi === "0" ? "Every hour" : `Every hour at :${mi.padStart(2, "0")}`;
  if (/^\d+$/.test(mi) && /^\*\/\d+$/.test(h) && rest) return `Every ${h.slice(2)} hours`;
  if (/^\d+$/.test(mi) && /^\d+$/.test(h) && rest) return `Every day at ${h.padStart(2, "0")}:${mi.padStart(2, "0")} UTC`;
  return s;
}
function JobsSection({ b }) {
  const k = useAsk("jobs", b.ref);
  const j = k.value;
  const failed = (j || []).reduce((a, x) => a + Number(x.failed || 0), 0);
  return (
    <>
      {!j ? <Loading k={k} what="Reading its scheduled jobs…" /> : (
        <Group label="Scheduled jobs" end={j.length ? `${failed ? `${failed} failed` : "None failed"} in 24 hours` : ""}>
          <Rows items={j.map((x) => {
            const ls = x.last?.status;
            return {
              key: x.jobid, st: !x.active ? "" : ls === "succeeded" ? "ok" : ls === "failed" ? "err" : ls === "running" || ls === "starting" ? "busy" : "",
              title: x.name || `Job ${x.jobid}`,
              note: [every(x.schedule), !x.active && "paused", x.last?.at ? `last ran ${ago(x.last.at)}${ls && ls !== "succeeded" ? `, ${ls}` : ""}` : "hasn't run yet"].filter(Boolean).join(" · "),
              end: Number(x.failed) ? `${x.failed} failed` : `${x.ran || 0} today`,
            };
          })} empty="No scheduled jobs. Supabase runs them with pg_cron." />
        </Group>
      )}
      <Actions><Link href={`https://supabase.com/dashboard/project/${b.ref}/integrations/cron/jobs`}>Open jobs in Supabase</Link></Actions>
    </>
  );
}

function FunctionsSection({ b }) {
  const k = useAsk("fns", b.ref);
  const f = k.value;
  const dash = `https://supabase.com/dashboard/project/${b.ref}`;
  return (
    <>
      {!f ? <Loading k={k} what="Reading its functions…" /> : (
        <>
          <Group label="In the database" end={f.db.length ? String(f.db.length) : ""}>
            <Rows items={f.db.map((name) => ({ key: name, st: "", title: name }))} empty="None in the public schema." />
          </Group>
          <Group label="Edge functions" end={f.edge.length ? String(f.edge.length) : ""}>
            <Rows items={f.edge.map((x) => ({ key: x.name, st: x.status === "ACTIVE" ? "ok" : "", title: x.name, note: x.status ? x.status[0] + x.status.slice(1).toLowerCase() : "", end: x.updated ? ago(new Date(x.updated).toISOString()) : "" }))} empty="None deployed." />
          </Group>
        </>
      )}
      <Actions><Link href={`${dash}/database/functions`}>Database functions</Link><Link href={`${dash}/functions`}>Edge functions</Link></Actions>
    </>
  );
}

function StorageSection({ b }) {
  const k = useAsk("storage", b.ref);
  return (
    <>
      {!k.value ? <Loading k={k} what="Reading its buckets…" /> : (
        <Group label="Storage buckets" end={k.value.length ? String(k.value.length) : ""}>
          <Rows items={k.value.map((x) => ({ key: x.name, st: "", title: x.name, note: x.public ? "Public: anyone with a file's link can see it" : "Private: only signed-in people with access" }))} empty="No buckets. Nothing is stored in Supabase Storage." />
        </Group>
      )}
      <Actions><Link href={`https://supabase.com/dashboard/project/${b.ref}/storage/buckets`}>Open storage</Link></Actions>
    </>
  );
}

function ImpactSection({ b, g }) {
  const [impact, setImpact_] = useState(b.impact || "");
  const feeds = g.links.filter((l) => l.from === b.id).map((l) => g.blocks.get(l.to)).filter(Boolean);
  const save = () => { if (impact !== (b.impact || "")) { setImpact(b.ref, impact.trim()); say("Saved"); } };
  return (
    <>
      <Group label="If it stops" end={feeds.length ? `Feeds ${n_(feeds.length, "app")}` : ""}>
        <Rows items={feeds.map((f) => ({ key: f.id, st: f.st, title: f.name, note: `${KINDS[f.type].name}: partly up while it's down` }))} empty="Nothing reads it yet. Drag its dot to the hosting block of the app that uses it." />
      </Group>
      <Props><PropText k="If it stops" value={impact} onChange={setImpact_} onEnter={save} placeholder="What stops working, in a line" name="impact" /></Props>
      <Note>Shown on the canvas when it isn't answering, so you know what's affected.</Note>
      <Actions><Btn primary onClick={save} disabled={impact === (b.impact || "")}>Save</Btn></Actions>
    </>
  );
}

function SupabaseConnectSection({ b }) {
  return <><Note>Connect Supabase to see this project.</Note><SupabaseConnect onDone={() => { loadSupabase(b.ref, { usage: true }); changed(); }} /></>;
}

// ------------------------------------------------------------------ tokens

/**
 * Connect with a click, where Bridge's server is set up for it (lib/connect.js): off to
 * the service's own page to allow Bridge, and back. A token can still be pasted instead.
 */
export function ConnectButton({ service }) {
  const [busy, setBusy] = useState(false);
  const go = () => { setBusy(true); startConnect(service).catch((e) => { setBusy(false); say(e.message, "err"); }); };
  return <Inline onClick={go} disabled={busy} aria-label={`Connect ${NAMES[service]}`}>{busy ? "Opening…" : "Connect"}</Inline>;
}
/** Use a token instead: a line of text to click, under what it's the other way to. */
const TokenInstead = ({ onClick, children }) => <Note>{children}{children ? " " : ""}<button type="button" className="go" onClick={onClick}>Use a token instead</button></Note>;
function OneClick({ service, children, onToken }) {
  return (
    <>
      <Group><Rows items={[{ key: service, title: NAMES[service], note: children, end: <ConnectButton service={service} /> }]} /></Group>
      <TokenInstead onClick={onToken} />
    </>
  );
}

/** Supabase: connected with a click, or with an access token. Either stays in this browser. */
export function SupabaseConnect({ onDone, token = false }) {
  const [t, setT] = useState("");
  const [byToken, setByToken] = useState(token);
  const [, bump] = useState(0);
  if (hasSupabaseToken()) {
    return <Props><div className="p-row"><span className="k">Supabase</span><span className="v"><Dot st="ok" />Connected<Inline onClick={() => { setSupabaseToken(null); bump((x) => x + 1); }}>Forget</Inline></span></div></Props>;
  }
  const save = () => {
    const v = t.trim();
    if (!v) return;
    if (!v.startsWith("sbp_")) return say("A Supabase access token starts with sbp_", "err");
    setSupabaseToken(v); setT(""); bump((x) => x + 1); say("Supabase connected"); onDone?.();
  };
  if (offers("supabase") && !byToken) return <OneClick service="supabase" onToken={() => setByToken(true)}>You allow Bridge on Supabase and come straight back. Bridge only reads status, counts and names.</OneClick>;
  return (
    <>
      <Props><PropText k="Supabase token" type="password" value={t} onChange={setT} placeholder="sbp_… paste to connect" onEnter={save} name="supabase-token" /></Props>
      <Note>Create one at <a href="https://supabase.com/dashboard/account/tokens" target="_blank" rel="noopener noreferrer">supabase.com/dashboard/account/tokens</a>. It stays in this browser; Bridge only reads status, counts and names with it. {t && <Inline onClick={save}>Save</Inline>}</Note>
    </>
  );
}

/** Vercel, for managing a site's domains and deploys there: connected with a click, or with an access token. */
export function VercelConnect({ token = false }) {
  const [t, setT] = useState("");
  const [byToken, setByToken] = useState(token);
  const [, bump] = useState(0);
  if (hasVercelToken()) {
    return <Props><div className="p-row"><span className="k">Vercel</span><span className="v"><Dot st="ok" />Connected<Inline onClick={() => { setVercelToken(null); vproj.clear(); bump((x) => x + 1); changed(); }}>Forget</Inline></span></div></Props>;
  }
  const save = () => { if (!t.trim()) return; setVercelToken(t.trim()); setT(""); bump((x) => x + 1); changed(); say("Vercel connected"); };
  if (offers("vercel") && !byToken) return <OneClick service="vercel" onToken={() => setByToken(true)}>You add Bridge to your account or team on Vercel and come straight back.</OneClick>;
  return (
    <>
      <Props><PropText k="Vercel token" type="password" value={t} onChange={setT} placeholder="Paste to connect" onEnter={save} name="vercel-token" /></Props>
      <Note>Create one at <a href="https://vercel.com/account/tokens" target="_blank" rel="noopener noreferrer">vercel.com/account/tokens</a>. It stays in this browser. {t && <Inline onClick={save}>Save</Inline>}</Note>
    </>
  );
}

// ------------------------------------------------------------------ Framer

function PublishSection({ b, nav }) {
  const p = b.projects.map((f) => S.projects.get(f)).find((x) => x?.report) || S.projects.get(b.projects[0]);
  const r = p?.report, info = pub(r);
  return (
    <>
      {b.loose ? (
        <Group label="Not connected yet"><Note>Connect it to a repository and Bridge exports the site there whenever you publish, then hosts it.</Note></Group>
      ) : (
        <Group label={BUILDERS[b.type].last} end={info?.build ? `Build ${info.build}` : ""}>
          <Rows items={[
            { key: "pub", st: info?.publishedAt ? "ok" : "", title: BUILDERS[b.type].stamped, note: info?.publishedAt ? dayFmt(info.publishedAt) : "Waiting for the first export", end: info?.publishedAt ? ago(info.publishedAt) : "" },
            { key: "exp", st: r ? "ok" : "", title: "Exported", note: r ? `${n_(r.pages.length, "page")} · ${r.files} files${b.type === "framer" ? ` · ${n_(info?.cmsCollections ?? 0, "CMS collection")}` : ""}` : "Not yet", end: r?.exportedAt ? ago(r.exportedAt) : "" },
            ...b.projects.map((f) => ({ key: f, st: g_st(f), title: f.split("/")[1], onClick: () => nav.block(`r:${f}`), note: "Exports into this repository" })),
          ]} />
        </Group>
      )}
      {!b.loose && r?.notes?.length > 0 && (
        <Group label="Won't work in the copy">
          {r.notes.map((text, i) => <Note key={i}>{text}</Note>)}
        </Group>
      )}
      <Actions>
        <Btn primary onClick={() => nav.newFrom(b, "repo")}>Connect to a repository</Btn>
        <Link href={b.url}>View site</Link>
      </Actions>
    </>
  );
}
const g_st = (full) => { const p = S.projects.get(full); return p?.loaded ? model(p).state[0] : "busy"; };

// ------------------------------------------------------------------ Home

/** Everything that happened lately, across every project, newest first. */
export function activity(g) {
  const loaded = [...S.projects.values()].filter((p) => p.loaded);
  const items = [
    ...loaded.flatMap((p) => activityItems(p, model(p)).map((i) => ({ ...i, type: "repo", meta: `${p.full.split("/")[1]} · ${i.meta}` }))),
    ...[...S.linkRepos.values()].filter((d) => d.loaded).flatMap(linkActivity).map((i) => ({ ...i, type: "repo" })),
    ...[...S.repoInfo.values()].filter((i) => i.loaded && !S.projects.has(i.full)).flatMap((i) => (i.deploys || []).slice(0, 3).map((d) => ({
      when: d.at, type: i.host || "repo", dot: d.state === "success" ? "ok" : ["failure", "error"].includes(d.state) ? "err" : d.state === "inactive" ? "" : "busy",
      title: d.state === "success" || d.state === "inactive" ? `${i.full.split("/")[1]} deployed` : `${i.full.split("/")[1]} deploy ${d.state === "failure" || d.state === "error" ? "failed" : d.state}`,
      meta: `${i.host === "vercel" ? "Vercel" : "GitHub Pages"} · ${dayFmt(d.at)}`, href: d.url || undefined,
    }))),
    ...supaChanges.map((c) => ({ when: c.at, type: "supabase", dot: c.st, title: `${g.blocks.get(`s:${c.ref}`)?.name || "Supabase"}: ${c.words.toLowerCase()}`, meta: `Was ${c.was.toLowerCase()} · ${dayFmt(c.at)}` })),
  ];
  return items.filter((x) => x.when).sort((a, b) => (a.dot === "busy" ? -1 : b.dot === "busy" ? 1 : new Date(b.when) - new Date(a.when))).slice(0, 20);
}

export function ActivitySection({ g }) {
  useNow();
  const items = activity(g);
  return (
    <>
      <Group label="Latest" end={`Next check in ${countdown()}`}>
        <Rows items={items.map((i, k) => ({ key: k, st: i.dot, title: i.title, note: i.meta, href: i.href }))} empty="Nothing yet. Connect a site and its first sync shows here." />
      </Group>
    </>
  );
}

const THEME_KEY = "framer-bridge:theme";
export function applyTheme(t = store.get(THEME_KEY)) {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

/** Who you are, what Bridge can reach, and how it looks. */
export function ConnectionsSection() {
  const [theme, setTheme] = useState(store.get(THEME_KEY) || "auto");
  const [byToken, setByToken] = useState(false);
  const [, bump] = useState(0);
  // Not connected, and it can be with a click: the button is on its row, and the field for a token is behind Use a token instead.
  const click = (service, on) => !on && offers(service) && !byToken;
  const pick = (t) => { setTheme(t); if (t === "auto") store.del(THEME_KEY); else store.set(THEME_KEY, t); applyTheme(t); };
  const sw = (k, t, n) => ({ key: k, title: t, note: n, swatch: k });
  const forget = (f) => <Inline onClick={() => { f(); bump((x) => x + 1); changed(); }}>Forget</Inline>;
  return (
    <>
      <Group label="Logins" end={`${1 + hasVercelToken() + hasSupabaseToken()} connected`}>
        <Rows items={[
          { key: "gh", st: "ok", title: `GitHub · ${S.me?.login}`, note: S.accountId ? "Signed in with GitHub. Your blocks follow you to every device." : "Signed in with GitHub using a token, kept in this browser." },
          { key: "v", st: hasVercelToken() ? "ok" : "", title: "Vercel", note: hasVercelToken() ? "Connected: deploys, domains, variable names" : "Not connected. Its deploys still show from GitHub.", end: hasVercelToken() ? forget(() => { setVercelToken(null); vproj.clear(); }) : click("vercel") ? <ConnectButton service="vercel" /> : undefined },
          { key: "s", st: hasSupabaseToken() ? "ok" : "", title: "Supabase", note: hasSupabaseToken() ? "Connected: health, counts, tables, jobs" : "Not connected", end: hasSupabaseToken() ? forget(() => setSupabaseToken(null)) : click("supabase") ? <ConnectButton service="supabase" /> : undefined },
        ]} />
      </Group>
      {(click("vercel", hasVercelToken()) || click("supabase", hasSupabaseToken())) && <TokenInstead onClick={() => setByToken(true)}>Connect opens the service, where you allow Bridge, and brings you back here.</TokenInstead>}
      {!hasVercelToken() && !click("vercel") && <VercelConnect token />}
      {!hasSupabaseToken() && !click("supabase") && <SupabaseConnect token onDone={() => bump((x) => x + 1)} />}
      <Props><PropSeg k="Appearance" items={[["light", "Light"], ["dark", "Dark"], ["auto", "Auto"]]} value={theme} onChange={pick} label="Appearance" /></Props>
      <Group label="Cables: the colour of what flows through them">
        <div className="p-rows">
          {[sw("design", "Design", "Framer, Webflow or WordPress, into code"), sw("code", "Code", "GitHub, into hosting or another repository"), sw("host", "Hosting", "Vercel and GitHub Pages, out to an address"), sw("data", "Data", "Supabase, into the app that reads it"), { key: "tie", title: "Tie", note: "Drag across cables to tie them. Drag a tie to slide it. Double-click to cut.", tie: true }].map((r) => (
            <div className="p-row two" key={r.key}>
              <span className="k"><span className="clip"><i className={r.tie ? "swatch tie" : `swatch k-${r.swatch}`} />{r.title}</span><span className="s">{r.note}</span></span>
            </div>
          ))}
        </div>
      </Group>
      <Note>Solid with moving dots: working. Dashed: idle or waiting. The out port shows how the last run went.</Note>
      <Note>On the canvas: scroll to move, pinch or ⌘-scroll to zoom, F to fit, ⌘Z to undo, ⌘K to search.</Note>
      <Actions><Btn quiet onClick={signOut}>Sign out</Btn></Actions>
    </>
  );
}

// ------------------------------------------------------------------ the plan per kind
// Each plan: figs (the overview's figure pair), actions (what you'd do, the main one first:
// { key, label, icon, primary, tone, onClick | href, disabled }) and doors (its sections).

const act = (key, label, icon, more = {}) => ({ key, label, icon, ...more });

/** A Bridge site's repository. */
function siteRepoPlan(b, g, nav) {
  const p = S.projects.get(b.project), m = b.m, run = p?.runs?.[0];
  const gh = `https://github.com/${b.project}`;
  if (!p?.loaded || !m) return { actions: [act("load", "Reading from GitHub…", I.sync, { disabled: true, tone: "run" }), act("gh", "Open on GitHub", I.repo, { href: gh })], doors: [canvasDoor(b, g)] };
  const url = liveUrl(p);
  const hb = g.blocks.get(`h:${p.full}`);
  const h = historyDoor(p);
  const r = p.report;
  const at = run && (run.run_started_at || run.created_at);
  const actions = [
    // While it runs, the running button opens its timeline, to watch it step by step.
    m.running ? act("sync", <>{`${m.step.split(" ")[0]}…`} <Sw className="">{m.since ? since(m.since) : "0:00"}</Sw></>, null, { tone: "run", name: `Syncing: ${m.step}. Open its timeline`, onClick: () => nav.timeline(p.full) })
      : m.why ? act("sync", "Try again", I.sync, { primary: true, tone: "err", onClick: () => sync([p.full]) })
      : act("sync", "Sync now", I.sync, { primary: true, onClick: () => sync([p.full]) }),
    m.why && run ? act("log", "Run log", I.log, { href: run.html_url }) : act("view", "View site", I.out, { href: url }),
    m.running ? null : act("timeline", "Timeline", I.timeline, { onClick: () => nav.timeline(p.full) }),
  ].filter(Boolean);
  const figs = [[at ? short(at) : "–", at ? "since the last sync" : "no syncs yet"], [p.paused ? "Paused" : m.running ? since(m.since) : countdown(), p.paused ? "auto-sync is off" : m.running ? m.step.toLowerCase() : "until the next check", true]];
  const doors = [
    { key: "sync", title: "Sync", icon: I.clock, Body: SyncSection, value: p.paused ? "Paused" : m.running ? m.step.split(" ")[0] : countdown(), label: p.paused ? "Auto-sync off" : m.running ? "Live stays up" : "Next check", dot: m.state[0] === "ok" ? undefined : m.state[0] || undefined, name: `Sync: ${p.paused ? "paused" : m.running ? m.step : `next check in ${countdown()}`}` },
    { key: "history", title: "History", icon: I.log, Body: HistorySection, ...h },
    { key: "pages", title: "Pages", icon: I.pages, Body: PagesSection, props: { p }, value: r ? n_(r.pages.length, "page") : "–", label: r ? `${pub(r)?.cmsCollections ?? 0} CMS` : "After export" },
    codeDoor(b),
    linksDoor(b),
    hb ? siteDomainsDoor(p, hb) : null,
    { key: "settings", title: "Settings", icon: I.key, Body: SettingsSection, value: onVercel(p) ? "Vercel" : "GitHub Pages", label: "Host, project" },
    peopleDoor(b),
    canvasDoor(b, g),
  ];
  return { figs, actions, doors };
}

/** Any other repository. */
function repoPlan(b, g, nav) {
  const i = b.info, h = g.blocks.get(`h:${b.full}`);
  const d = S.linkRepos.get(b.full);
  const url = i?.liveUrl || i?.deploys?.find((x) => x.state === "success")?.url;
  const actions = [];
  if (!i?.loaded) actions.push(act("load", "Reading from GitHub…", I.sync, { disabled: true, tone: "run" }));
  if (d?.links.pull.length > 0) actions.push(act("pull", "Copy now", I.sync, { onClick: () => pull(b.full) }));
  actions.push(url ? act("view", "View site", I.out, { href: url, primary: true }) : act("gh", "Open on GitHub", I.repo, { href: `https://github.com/${b.full}`, primary: true }));
  const figs = i?.loaded && !i.err ? [[i.version || short(i.pushedAt), i.version ? "version" : "since the last push"], [i.private ? "Private" : "Public", i.branch ? `on ${i.branch}` : "repository"]] : null;
  const doors = [
    codeDoor(b),
    actionsDoor(b),
    { key: "hosting", title: "Hosting", icon: i?.host ? kindIcon(i.host) : I.globe, Body: HostingSection, dot: h?.st, value: !i?.loaded ? "…" : i.host === "vercel" ? "Vercel" : i.host === "pages" ? "GitHub Pages" : "None", label: url ? host(url) : i?.loaded ? "Not hosted" : "Reading" },
    dataDoor(b, g),
    linksDoor(b),
    peopleDoor(b),
    canvasDoor(b, g),
  ];
  return { figs, actions, doors };
}

function framerPlan(b, g, nav) {
  const p = b.projects.map((f) => S.projects.get(f)).find((x) => x?.report) || S.projects.get(b.projects[0]);
  const r = p?.report, info = pub(r);
  const actions = [];
  if (b.loose) actions.push(act("connect", "Connect to a repository", I.repo, { onClick: () => nav.newFrom(b, "repo") }));
  else if (p) actions.push(act("repo", `Open ${p.full.split("/")[1]}`, I.repo, { onClick: () => nav.block(`r:${p.full}`) }));
  actions.push(act("view", "View site", I.out, { href: b.url, primary: true }));
  const figs = !b.loose && r ? [[info?.publishedAt ? short(info.publishedAt) : "–", BUILDERS[b.type].since], [String(r.pages.length), r.pages.length === 1 ? "page" : "pages"]] : null;
  const doors = [
    { key: "publish", title: "Publish", icon: I.clock, Body: PublishSection, value: b.loose ? "Not yet" : info?.build ? `Build ${info.build}` : "–", label: b.loose ? "Connect first" : r?.exportedAt ? `Exported ${agoShort(r.exportedAt).toLowerCase()}` : "Waiting" },
    b.loose ? null : { key: "pages", title: "Pages", icon: I.pages, Body: PagesSection, props: { p }, value: r ? n_(r.pages.length, "page") : "–", label: r ? `${r.files} files` : "After export" },
    canvasDoor(b, g),
  ];
  return { figs, actions, doors };
}

function hostPlan(b, g, nav) {
  const proj = b.project && S.projects.get(b.project);
  const i = b.info;
  const url = proj?.loaded ? liveUrl(proj) : i?.liveUrl || i?.deploys?.find((d) => d.state === "success")?.url || (b.sub && `https://${b.sub}`);
  const vercel = b.type === "vercel";
  const link = proj?.loaded && vercel && !proj.vercelLinked;
  const actions = [];
  actions.push(act("check", "Check now", I.sync, { onClick: () => (proj ? refreshProject(proj.full) : loadRepo(b.full)).then(() => say(`Checked ${b.name}`)) }));
  if (url) actions.push(act("copy", "Copy address", I.copy, { onClick: () => copyText(url) }));
  if (url) actions.push(act("view", "View site", I.out, { href: url, primary: !link }));
  if (link) actions.push(act("link", "Link to Vercel", I.vercel, { href: vercelImportUrl(proj.full), primary: true }));
  const deploys = i?.deploys || [];
  const days = (b.perDay || []).reduce((a, n) => a + n, 0);
  const figs = deploys.length || days ? [[String(days), "deploys in 14 days"], [`${deploys.filter((d) => d.state === "success" || d.state === "inactive").length} of ${deploys.length}`, "succeeded"]] : null;
  const token = vercel && hasVercelToken();
  const vd = token && known("vdomains", b.full).value, ve = token && known("venv", b.full);
  const doors = [
    deploysDoor(b),
    proj ? siteDomainsDoor(proj, b)
      : token ? { key: "domains", title: "Domains", icon: I.domain, Body: VercelDomains, want: () => ask("vdomains", b.full), value: vd ? String(vd.length) : "…", label: vd ? (vd.length === 1 ? "domain" : "domains") : "Reading" } : null,
    token ? { key: "settings", title: "Settings", icon: I.key, Body: EnvSection, want: () => ask("venv", b.full), value: ve.value ? String(ve.value.length) : ve.value === null ? "–" : "…", label: "Variables" } : null,
    dataDoor(b, g),
    canvasDoor(b, g),
  ];
  return { figs, actions, doors };
}

function domainPlan(b, g, nav) {
  const url = `https://${b.domain}`;
  const actions = [];
  if (b.plain) {
    actions.push(act("check", "Check now", I.sync, { onClick: () => loadRepo(b.full).then(() => say(`Checked ${b.domain}`)) }));
    actions.push(act("view", "View site", I.out, { href: url, primary: true }));
    return { actions, doors: [{ key: "checks", title: "Checks", icon: I.heart, Body: ChecksSection, value: b.dataDown ? "Partly" : b.st === "ok" ? "Answering" : "Not yet", label: b.dataDown ? "Data is down" : "Its homepage" }, canvasDoor(b, g)] };
  }
  const p = S.projects.get(b.project), c = domainChecks.get(`${b.project} ${b.domain}`);
  actions.push(act("check", "Check its DNS", I.sync, { onClick: () => recheck(p, b.domain) }));
  actions.push(act("view", "View site", I.out, { href: url, primary: true }));
  const doors = [
    { key: "records", title: "Records", icon: I.domain, Body: RecordsSection, value: !c ? "…" : c.ok ? "All set" : n_(c.records.length, "record"), label: !c ? "Checking" : c.ok ? "Nothing to do" : `At ${c.provider}`.replace("your domain's DNS provider", "your DNS") },
    { key: "checks", title: "Checks", icon: I.lock, Body: ChecksSection, value: c?.ok ? "HTTPS" : "DNS", label: !c ? "Checking" : c.ok ? "Follows DNS" : "Not set up" },
    canvasDoor(b, g),
  ];
  return { actions, doors };
}

function supabasePlan(b, g, nav) {
  const s = b.s, u = s?.usage;
  const dash = `https://supabase.com/dashboard/project/${b.ref}`;
  const open = act("open", "Open in Supabase", I.out, { href: dash });
  if (!hasSupabaseToken()) return { actions: [open], doors: [{ key: "connect", title: "Connect", icon: I.key, Body: SupabaseConnectSection, value: offers("supabase") ? "One click" : "Token", label: "To see it" }, canvasDoor(b, g)] };
  const svc = s?.health?.services || [];
  const up = svc.filter((x) => x.healthy).length;
  const t = known("tables", b.ref).value;
  const actions = [open, act("check", "Check now", I.sync, { primary: true, onClick: () => { loadSupabase(b.ref, { usage: true }); say("Checking", "busy"); } })];
  const figs = u ? [[String(u.users), u.users === 1 ? "person" : "people"], [String(u.active7), "active this week"]] : null;
  const doors = [
    { key: "health", title: "Health", icon: I.heart, Body: HealthSection, dot: b.st, value: svc.length ? `${up} of ${svc.length}` : b.words, label: svc.length ? "answering" : "Services" },
    u && { key: "tables", title: "Tables", icon: I.data, Body: TablesSection, want: () => ask("tables", b.ref), value: n_(u.tables, "table"), label: t?.[0] ? `Most: ${t[0].name}` : "In public" },
    u && { key: "signin", title: "Sign-in", icon: I.key, Body: SignInSection, value: String(u.active7), label: "this week" },
    u && { key: "jobs", title: "Jobs", icon: I.jobs, Body: JobsSection, dot: u.jobs ? (u.jobs.ran > u.jobs.ok ? "err" : "ok") : undefined, value: u.jobs ? n_(u.jobs.jobs, "job") : "None", label: u.jobs ? (u.jobs.ran > u.jobs.ok ? `${u.jobs.ran - u.jobs.ok} failed` : "None failed") : "No pg_cron" },
    u && { key: "functions", title: "Functions", icon: I.bolt, Body: FunctionsSection, value: String((u.functions || 0) + (u.edge || 0)), label: `${u.edge || 0} edge` },
    u && { key: "storage", title: "Storage", icon: I.pages, Body: StorageSection, value: n_(u.buckets || 0, "bucket"), label: u.buckets ? "Files" : "Nothing stored" },
    { key: "impact", title: "If it stops", icon: I.bolt, Body: ImpactSection, value: b.impact ? "Written" : "Not yet", label: b.impact ? "What stops" : "Say what stops" },
    canvasDoor(b, g),
  ];
  return { figs, actions, doors };
}

/** The overview's figures, actions and doorways, for block b. */
export function plan(b, g, nav) {
  const f = isSite(b.type) ? framerPlan
    : b.type === "repo" ? (b.project ? siteRepoPlan : repoPlan)
    : b.type === "vercel" || b.type === "pages" ? hostPlan
    : b.type === "domain" ? domainPlan
    : b.type === "supabase" ? supabasePlan
    : b.type === "claude" ? (b2, g2, nav2) => claudePlan(b2, g2, nav2, canvasDoor) : null;
  const r = f ? f(b, g, nav) : { actions: [], doors: [] };
  return { figs: r.figs || null, actions: r.actions, doors: r.doors.filter(Boolean) };
}
