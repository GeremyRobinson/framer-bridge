// Everything the bar opens into. Each view gets the canvas graph (g) and nav, the
// functions that move between views; all reading and writing goes through lib/.

import { useEffect, useMemo, useState } from "react";
import {
  S, say, changed, sync, pull, checkAll, setProject, setLinks, addRepo, addSite, removeSite, addRepoSource, removeRepoSource,
  allLinks, signOut, refreshProject, oneClick, signInWithGitHub, signInWithToken, parseRepo, addWire, removeWire,
} from "../lib/bridge.js";
import { model, activityItems, linkActivity, linkState, liveUrl, onVercel, vercelImportUrl, pub } from "../lib/status.js";
import { connectSite, createLink, checkLink, saveSettings, setPaused, unlink } from "../lib/actions.js";
import { gh, secretNames, friendly, SECRET } from "../lib/github.js";
import { checkDomain, addDomains, removeDomain, framerDomain, listDomains, hasVercelToken, setVercelToken, domainError, vercelApi } from "../lib/domains.js";
import { KINDS, CATS, cableKind, domainChecks } from "../lib/graph.js";
import { ago, clock, host, nextCheck, normalizeFramerUrl, normalizeDomain, suggestName, dayFmt, secs } from "../lib/format.js";
import { store } from "../lib/store.js";
import {
  Dot, Ring, Btn, Actions, Link, Inline, Tabs, Widget, Card, Section, Callout, Stats, Stat, Expand, Props, PropText, PropValue, PropSelect, PropToggle, PropTabs,
  Rows, Item, Pick, Icon, Field, Note, Err, View, Head, useSteps,
} from "./masters.jsx";
import { I, kindIcon } from "./icons.jsx";
import { Chip } from "./Widgets.jsx";
import { SizePicker, SupabaseConnect, SupabasePick, SupabaseBlock, RepoFacts, PlainHost, PlainDomain } from "./systemViews.jsx";
import { Kinds } from "./controls.jsx";
import { loadRepo } from "../lib/systems.js";

const countdown = () => clock((nextCheck() - Date.now()) / 1000);
const since = (iso) => clock(secs(iso, new Date()) || 0).replace(/^0/, "");
/** A view's head with Back (to Home, unless onBack) and Close. */
const BackHead = ({ title, note, onBack, nav }) => <Head back={onBack || nav.home} title={title} note={note} onClose={nav.close} />;
/** The head while a long action runs: its progress in the lead, and Hide. */
const RunHead = ({ title, state, nav }) => (
  <Head lead={state === "running" ? <Ring spin sm c="busy" /> : <Dot st={state === "failed" ? "err" : "ok"} />} title={title} onClose={nav.close} closeLabel="Hide" />
);

// ------------------------------------------------------------------ signing in

export function SignIn() {
  const [token, setToken] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [useToken, setUseToken] = useState(!oneClick());
  const go = async () => {
    if (!token.trim()) return setErr("Paste a GitHub token first.");
    setBusy(true); setErr("");
    try { await signInWithToken(token.trim()); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="signin">
      <Widget className="hero">
        <div className="lead">{I.mark}</div>
        <p className="t-figure">Bridge</p>
        <p className="muted" style={{ marginTop: 6 }}>Connect your sites, code and hosting, and keep them in sync.</p>
      </Widget>
      {oneClick() && <Btn wide primary={!useToken} onClick={() => signInWithGitHub().catch((e) => setErr(e.message))}>{I.github}Sign in with GitHub</Btn>}
      {useToken ? (
        <>
          <Props><PropText k="GitHub token" icon={I.github} type="password" value={token} onChange={setToken} placeholder="ghp_…" onEnter={go} name="token" /></Props>
          <Note>Create a token at <a href="https://github.com/settings/tokens/new?scopes=repo,workflow&description=Bridge" target="_blank" rel="noopener noreferrer">github.com</a> with repo and workflow. It stays in this browser.</Note>
          <Btn wide primary onClick={go} disabled={busy}>{busy ? "Checking…" : "Continue"}</Btn>
        </>
      ) : (
        <Note>
          Bridge asks GitHub for your repositories and workflows. Your sign-in stays in this browser, and your blocks follow you to every device.{" "}
          <Inline onClick={() => setUseToken(true)}>Use a token instead</Inline>
        </Note>
      )}
      <Err>{err}</Err>
    </div>
  );
}

export function Welcome({ nav }) {
  return (
    <div className="signin">
      <Widget className="hero">
        <div className="lead">{I.github}</div>
        <p className="t-figure">You're in</p>
        <p className="muted" style={{ marginTop: 6 }}>Signed in as {S.me?.login}. Do you use Vercel too? Bridge can manage your sites' domains there.</p>
      </Widget>
      <VercelConnect />
      <Btn wide primary onClick={nav.close}>{hasVercelToken() ? "Continue" : "Not now"}</Btn>
      <Note>You can connect Vercel later from Account.</Note>
    </div>
  );
}

/** Vercel, for managing a site's domains there. For now it takes an access token. */
function VercelConnect() {
  const [t, setT] = useState("");
  const [, bump] = useState(0);
  if (hasVercelToken()) {
    return <Props><PropValue k="Vercel" icon={I.vercel}><span className="m-status"><Dot st="ok" />Connected<Inline onClick={() => { setVercelToken(null); bump((x) => x + 1); changed(); }}>Forget</Inline></span></PropValue></Props>;
  }
  const save = () => { if (!t.trim()) return; setVercelToken(t.trim()); setT(""); bump((x) => x + 1); changed(); say("Vercel connected"); };
  return (
    <>
      <Props><PropText k="Vercel token" icon={I.vercel} type="password" value={t} onChange={setT} placeholder="Paste to connect" onEnter={save} name="vercel-token" /></Props>
      <Note>Create one at <a href="https://vercel.com/account/tokens" target="_blank" rel="noopener noreferrer">vercel.com/account/tokens</a>. It stays in this browser. {t && <Inline onClick={save}>Save</Inline>}</Note>
    </>
  );
}

// ------------------------------------------------------------------ one block

/** Everything about a block, for More under its widgets. */
export function BlockDetails({ b, g, ui, nav }) {
  const plain = b.plain;
  const body = {
    framer: FramerBlock, repo: b.project ? SiteRepo : RepoBlock, pages: plain ? PlainHost : HostBlock, vercel: plain ? PlainHost : HostBlock,
    domain: plain ? PlainDomain : DomainBlock, supabase: SupabaseBlock,
  }[b.type];
  return body ? <BlockBody key={b.id} Body={body} b={b} g={g} nav={nav} ui={ui} Connected={<Connected b={b} g={g} nav={nav} />} /> : null;
}
const BlockBody = ({ Body, ...rest }) => <Body {...rest} />;

/** What a block is connected to, as rows. */
function Connected({ b, g, nav }) {
  const rows = g.links.filter((l) => l.from === b.id || l.to === b.id).map((l) => {
    const out = l.from === b.id, o = g.blocks.get(out ? l.to : l.from);
    return o && {
      key: l.id, st: o.st, title: <a href="#" onClick={(e) => { e.preventDefault(); nav.block(o.id); }}>{o.name}</a>,
      note: `${l.wire && l.st === "drawn" ? "Drawn by you" : out ? "Sends to" : "Gets from"} · ${KINDS[o.type].name}`,
      end: l.wire ? <Inline onClick={() => removeWire(l.from, l.to)}>Disconnect</Inline> : undefined,
    };
  }).filter(Boolean);
  if (!rows.length) return null;
  return <Section label="Connected"><Rows items={rows} /></Section>;
}

function FramerBlock({ b, g, nav }) {
  const p = b.projects.map((f) => S.projects.get(f)).find((x) => x?.report) || S.projects.get(b.projects[0]);
  const r = p && pub(p.report);
  return (
    <>
      {b.loose ? (
        <Callout title="Not connected yet">Connect it to a repository and Bridge exports the site there whenever you publish, then hosts it.</Callout>
      ) : (
        <Stats>
          <Stat label="Published" figure={r?.publishedAt ? ago(r.publishedAt) : "–"} note={r?.build ? `Build ${r.build}` : "Waiting for the first export"} />
          <Stat label="Pages" figure={p?.report ? p.report.pages.length : "–"} note={r ? `${r.cmsCollections ?? 0} CMS collections` : ""} />
        </Stats>
      )}
      <Connected b={b} g={g} nav={nav} />
      <Actions>
        <Btn primary onClick={() => nav.newFrom(b, "repo")}>Connect to a repository</Btn>
        <Link href={b.url}>View site</Link>
        {b.loose && <Btn quiet onClick={() => { removeSite(b.url); nav.close(); }}>Remove block</Btn>}
      </Actions>
    </>
  );
}

const TABS = [["overview", "Overview"], ["pipeline", "Pipeline"], ["activity", "Activity"], ["settings", "Settings"]];

function SiteRepo({ b, g, nav, ui }) {
  const p = S.projects.get(b.project);
  const [tab, setTab] = useState(ui.tab || "overview");
  return (
    <>
      <Tabs items={TABS} value={tab} onChange={setTab} label="Show" fill />
      {tab === "overview" && <SiteOverview p={p} b={b} g={g} nav={nav} />}
      {tab === "pipeline" && <Pipeline p={p} />}
      {tab === "activity" && <SiteActivity p={p} />}
      {tab === "settings" && <SiteSettings p={p} />}
    </>
  );
}

function SiteOverview({ p, b, g, nav }) {
  const [pausing, setPausing] = useState(false);
  if (!p.loaded) return <Callout lead={<Ring spin sm />} title={`Reading ${p.full} from GitHub…`} />;
  const m = model(p);
  const run = p.runs?.[0];
  const togglePause = async () => {
    setPausing(true);
    try { await setPaused(p, !p.paused); say(p.paused ? "Auto-sync is back on" : "Auto-sync paused"); await refreshProject(p.full); } catch (e) { say(friendly(e), "err"); }
    setPausing(false);
  };
  const copy = () => navigator.clipboard?.writeText(liveUrl(p)).then(() => say(`Copied ${host(liveUrl(p))}`), () => say(host(liveUrl(p)), ""));
  return (
    <>
      {m.why && (
        <Callout tone="err" st="err" title={m.why}>
          {m.source === "err" ? "Bridge couldn't reach the published site." : m.live === "err" && !m.why.includes("failed") ? "The live site isn't answering." : "Your live site still shows the last good version."} The run log says exactly what happened.
        </Callout>
      )}
      {m.running && (
        <Callout lead={<Ring spin sm c="busy" />} title={m.step}>
          The live site stays up until the new version is ready.{m.since && ` ${since(m.since)}`}
        </Callout>
      )}
      <Stats>
        <Stat label="Pages" figure={p.report ? p.report.pages.length : "–"} note={p.report ? `${p.report.files} files · ${pub(p.report)?.cmsCollections ?? 0} CMS` : "After the first export"} />
        <Stat label="Next check" figure={p.paused ? "Paused" : m.running ? "–" : countdown()} note={p.paused ? "Auto-sync is off" : "Every 15 min"} />
      </Stats>
      <Connected b={b} g={g} nav={nav} />
      <RepoLinks full={p.full} />
      <Actions>
        {/* Failed: trying again is the sync, so it takes Sync now's place. */}
        {m.why ? <Btn primary onClick={() => sync([p.full])}>Try again</Btn> : <Btn primary onClick={() => sync([p.full])}>Sync now</Btn>}
        {m.why && run && <Link href={run.html_url}>Run log</Link>}
        <Btn onClick={() => sync([p.full], false)}>Check now</Btn>
        <Btn quiet onClick={togglePause} disabled={pausing}>{p.paused ? "Resume auto-sync" : "Pause"}</Btn>
        <Btn quiet onClick={copy}>Copy address</Btn>
        <Link href={`https://github.com/${p.full}`} quiet>Open on GitHub</Link>
        <Btn quiet onClick={() => nav.newFrom(b, "repo")}>Copy a folder to…</Btn>
      </Actions>
    </>
  );
}

function Pipeline({ p }) {
  if (!p.loaded) return null;
  const m = model(p), r = p.report, run = p.runs?.[0];
  const t = (iso) => (iso ? ago(iso) : "–");
  const rows = [
    { st: m.source, title: "Framer site", note: m.source === "busy" ? "Checking for a new publish" : m.source === "err" ? "Couldn't reach it" : p.paused ? "Paused" : `Watching · next check in ${countdown()}` },
    { st: m.source === "busy" ? "busy" : m.branch ? "ok" : "", title: "New publish?", note: m.branch === "yes" ? "Yes, the build changed" : m.branch === "no" ? "No change since the last export" : "Waiting for the first check" },
    { st: m.export, title: "Export", note: m.export === "busy" ? `Exporting${m.since ? ` · ${since(m.since)}` : ""}` : m.export === "err" ? "Failed. The live site is unchanged." : r ? `${r.pages.length} pages · ${r.files} files · ${t(r.exportedAt)}` : "Not yet" },
    { st: m.deploy, title: "Deploy", note: m.deploy === "busy" ? "Deploying" : m.deploy === "err" ? "Failed. The live site is unchanged." : p.lastDeploy ? `To ${onVercel(p) ? "Vercel" : "GitHub Pages"} · ${t(p.lastDeploy)}` : onVercel(p) && !p.vercelLinked ? "Waiting for the repository to be linked to Vercel" : "Not yet" },
    { st: m.live, title: "Live site", note: m.live === "ok" ? host(liveUrl(p)) : m.live === "err" ? (p.pages?.missing ? "GitHub Pages is off" : "Not answering") : "Not yet" },
  ];
  return (
    <>
      <Card><Rows items={rows} /></Card>
      <Actions><Btn primary onClick={() => sync([p.full])}>Sync now</Btn>{run && <Link href={run.html_url}>Run log</Link>}</Actions>
    </>
  );
}

function SiteActivity({ p }) {
  if (!p.loaded) return null;
  const m = model(p);
  const items = [
    ...(p.paused ? [{ st: "", title: "Auto-sync paused" }] : m.running ? [] : [{ st: "", title: `Next check in ${countdown()}` }]),
    ...activityItems(p, m).map((i) => ({ st: i.dot, title: i.title, note: i.meta, href: i.href })),
  ];
  return (
    <>
      <Card><Rows items={items} /></Card>
      <Actions><Link href={`https://github.com/${p.full}/actions`}>All runs on GitHub</Link></Actions>
    </>
  );
}

function SiteSettings({ p }) {
  const [framerUrl, setFramerUrl] = useState(p.config.framerUrl);
  const [hostSel, setHost] = useState(onVercel(p) ? "vercel" : "pages");
  const [vercelUrl, setVercelUrl] = useState(p.config.liveUrl || "");
  const [project, setProject_] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [secrets, setSecrets] = useState(null);
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { secretNames(p.full).then(setSecrets, () => setSecrets(new Set())); }, [p.full]);
  const saved = secrets && secrets.has(SECRET.project) && secrets.has(SECRET.key);
  const save = async () => {
    setSaving(true); setErr("");
    try {
      const { config, next } = await saveSettings(p, { framerUrl: normalizeFramerUrl(framerUrl), host: hostSel, vercelUrl, project: project.trim(), apiKey: apiKey.trim(), secrets: secrets || new Set() });
      setProject(p.full, config);
      setProject_(""); setApiKey("");
      say(next);
    } catch (e) { setErr(friendly(e)); }
    setSaving(false);
  };
  return (
    <>
      <Props label="The site">
        <PropText k="Framer site" icon={I.framer} value={framerUrl} onChange={setFramerUrl} name="framer-url" />
        <PropSelect k="Hosting" icon={hostSel === "vercel" ? I.vercel : I.globe} value={hostSel} onChange={setHost} name="host" options={[["pages", "GitHub Pages"], ["vercel", "Vercel"]]} />
        {hostSel === "vercel" && <PropText k="Address on Vercel" value={vercelUrl} onChange={setVercelUrl} placeholder="If Bridge can't find it" name="vercel-url" />}
      </Props>
      <Note>{hostSel === "vercel" ? "Vercel hosts private repositories too. It deploys the site folder after every sync, once the repository is linked." : "Free for public repositories. Domains are on the GitHub Pages block."}</Note>
      <Props label="Design project" end={<span className="m-status"><Dot st={saved ? "ok" : ""} />{secrets ? (saved ? "Saved" : "Not added") : "Checking…"}</span>}>
        <PropText k="Project link" value={project} onChange={setProject_} placeholder="framer.com/projects/…" name="project" />
        <PropText k="API key" type="password" value={apiKey} onChange={setApiKey} placeholder={saved ? "Paste to replace" : "Paste to add"} name="api-key" />
      </Props>
      <Note>Adds the whole Framer project to the repository on every sync. In Framer, open the project, then Settings, API Keys. Both are stored encrypted in the repository; Bridge can't read them back. Saving exports the site again.</Note>
      <Err>{err}</Err>
      <Actions><Btn primary onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Btn></Actions>
    </>
  );
}

/** The folders a repository copies in from others, or out to others, with Unlink. */
function RepoLinks({ full }) {
  const into = allLinks().filter((l) => l.dest === full);
  const from = allLinks().filter((l) => l.repo === full);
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
  const row = (l, dir) => {
    const ld = S.linkRepos.get(l.dest);
    const [st, words] = linkState(ld);
    const c = ld?.updates?.[l.i];
    return {
      key: l.id, st,
      title: dir === "in" ? `${l.repo}${l.path ? "/" + l.path : ""} → ${l.into}/` : `${l.path ? l.path + "/" : "Everything"} → ${l.dest}/${l.into}`,
      note: `${words} · ${l.branch || "default branch"} · ${c ? `updated ${dayFmt(c.commit.committer.date)}` : "not copied yet"}`,
      end: <Inline disabled={busy} onClick={() => doUnlink(l)}>{armed === l.id ? "Stop copying? The folder stays" : "Unlink"}</Inline>,
    };
  };
  return (
    <>
      {into.length > 0 && <Section label="Copies in"><Rows items={into.map((l) => row(l, "in"))} /></Section>}
      {from.length > 0 && <Section label="Copied out"><Rows items={from.map((l) => row(l, "out"))} /></Section>}
    </>
  );
}

/** A repository that isn't a site: it copies folders from others, or into others, or neither yet. */
function RepoBlock({ b, g, nav }) {
  const d = S.linkRepos.get(b.full);
  const linked = allLinks().some((l) => l.dest === b.full || l.repo === b.full);
  return (
    <>
      <RepoFacts b={b} g={g} nav={nav} />
      {!linked && !b.info?.host && (
        <Callout title="Not linked yet">Drag its dot to another repository to copy a folder there on every push.</Callout>
      )}
      <Connected b={b} g={g} nav={nav} />
      <RepoLinks full={b.full} />
      <Actions>
        {d?.links.pull.length > 0 && <Btn primary onClick={() => pull(b.full)}>Copy now</Btn>}
        <Btn primary={!(d?.links.pull.length > 0)} onClick={() => nav.newFrom(b, "repo")}>Copy a folder to…</Btn>
        <Link href={`https://github.com/${b.full}`}>Open on GitHub</Link>
        {b.loose && <Btn quiet onClick={() => { removeRepoSource(b.full); nav.close(); }}>Remove block</Btn>}
      </Actions>
    </>
  );
}

function HostBlock({ b, g, nav }) {
  const p = S.projects.get(b.project);
  const [open, setOpen] = useState(false);
  if (!p?.loaded) return <Callout lead={<Ring spin sm />} title="Reading from GitHub…" />;
  const m = model(p), url = liveUrl(p), vercel = onVercel(p);
  const deploys = vercel
    ? (p.vercelDeploys || []).map((s, i) => ({ key: i, st: s.state === "success" ? "ok" : s.state === "pending" ? "busy" : "err", title: s.description || "Deploy", note: s.target_url ? host(s.target_url) : "", end: ago(s.updated_at || s.created_at) }))
    : p.lastDeploy ? [{ key: 0, st: "ok", title: "Deployed", note: "GitHub Pages", end: ago(p.lastDeploy) }] : [];
  return (
    <>
      {vercel && !p.vercelLinked && (
        <>
          <Callout lead={<Icon>{I.vercel}</Icon>} title="Link the repository to Vercel">Once, on Vercel: set Root Directory to site (Vercel may suggest app) and click Deploy. From then on Vercel deploys every sync.</Callout>
          <Actions><Link primary href={vercelImportUrl(p.full)}>Link to Vercel</Link></Actions>
        </>
      )}
      {vercel && p.vercelLinked && p.lastDeploy && p.vercelOtherFolder && (
        <Callout tone="err" st="err" title="Vercel is serving another folder">In the project's settings on Vercel, set Root Directory to site and Framework Preset to Other, then redeploy.</Callout>
      )}
      {vercel && p.vercelLinked && p.lastDeploy && !p.liveUp && !p.vercelOtherFolder && (
        <Callout st="busy" title="Can't find the site on Vercel">If Vercel gave it another address, add it in the repository's Settings.</Callout>
      )}
      {b.dataDown && <Callout tone="err" st="err" title={`Up, but ${b.dataDown} isn't answering`}>The site loads; anything that needs its data doesn't work until it's back.</Callout>}
      <Stats><Stat label="Serving at" figure={host(url)} note={m.live === "ok" ? "Online" : m.live === "err" ? (p.pages?.missing ? "GitHub Pages is off" : "Not answering") : m.live === "busy" ? "Updating" : "Not yet"} /></Stats>
      <Expand label="Deploys" figure={m.deploy === "busy" ? "Deploying" : p.lastDeploy ? "Ready" : "None yet"} note={p.lastDeploy ? `Last one ${ago(p.lastDeploy)} · after every sync` : "After the first sync"} open={open} onToggle={() => setOpen((o) => !o)}>
        {deploys.length ? <Rows items={deploys} /> : <Rows items={[{ title: "No deploys yet." }]} />}
      </Expand>
      <Connected b={b} g={g} nav={nav} />
      <Actions>
        <Btn primary={!(vercel && !p.vercelLinked)} onClick={() => nav.newFrom(b, "domain")}>Add a domain</Btn>
        <Link href={url}>View site</Link>
        {!g.links.some((l) => l.to === b.id && g.blocks.get(l.from)?.type === "supabase") && <Btn quiet onClick={() => nav.dataFor(b)}>Connect Supabase</Btn>}
      </Actions>
    </>
  );
}

function DomainBlock({ b, g, nav }) {
  const p = S.projects.get(b.project);
  const key = `${b.project} ${b.domain}`;
  const [c, setC] = useState(domainChecks.get(key) || null);
  const [armed, setArmed] = useState(false);
  const [err, setErr] = useState("");
  const check = () => { setC(null); checkDomain(p, b.domain).then((r) => { domainChecks.set(key, r); setC(r); changed(); }, (e) => setErr(e.message)); };
  useEffect(check, [key]);
  const remove = async () => {
    if (!armed) return setArmed(true);
    try { const config = await removeDomain(p, b.domain); setProject(p.full, config); say(`Removed ${b.domain}`); nav.close(); } catch (e) { setErr(domainError(e)); }
  };
  const copy = (v) => navigator.clipboard?.writeText(v).then(() => say("Copied"), () => {});
  return (
    <>
      {!c ? <Callout lead={<Ring spin sm />} title="Checking its DNS…" />
        : c.ok ? <Stats><Stat label="DNS" figure="Points here" note={`HTTPS follows within the hour · ${onVercel(p) ? "Vercel" : "GitHub Pages"}`} /></Stats>
        : (
          <Callout st={b.st} title={c.serves ? `Points to ${c.serves}` : "Not set up yet"}
            more={<>
              <div className="records">
                {c.records.map((r, i) => (
                  <span key={i} style={{ display: "contents" }}><span className="t-note">{r.type}</span><span>{c.name}</span><span className="clip">{r.value}</span><Inline onClick={() => copy(r.value)}>Copy</Inline></span>
                ))}
              </div>
              <p className="t-note">Now: {c.now}. Email records stay as they are.</p>
            </>}>
            At {c.provider}, for {c.root}, {c.replace ? <>replace the records for {c.name} with</> : <>add these records for {c.name}</>}:
          </Callout>
        )}
      <Connected b={b} g={g} nav={nav} />
      <Err>{err}</Err>
      <Actions>
        <Btn primary onClick={check}>Check again</Btn>
        <Btn quiet onClick={remove}>{armed ? `Remove ${b.domain}?` : "Remove domain"}</Btn>
      </Actions>
    </>
  );
}

// ------------------------------------------------------------------ making a new block

const KIND_ORDER = ["framer", "repo", "vercel", "supabase", "domain"];
/** What a new block can be, given what its cable comes from. */
export function allowedFor(from) {
  const any = ["framer", "repo", "supabase"];
  if (from?.type === "pages" || from?.type === "vercel") return from.project ? ["domain", ...any] : any;
  if (from?.type === "framer") return ["repo", "framer", "supabase"];
  return any;
}

export function Choose({ ui, nav, g, phone }) {
  const pend = ui.pending;
  const from = pend?.from ? g.blocks.get(pend.from) : null;
  const allowed = pend?.allowed || allowedFor(from);
  const [kind, setKind] = useState(pend?.kind || (allowed.length === 1 ? allowed[0] : null));
  const [q, setQ] = useState("");
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const back = kind && allowed.length > 1 ? () => setKind(null) : nav.cancelNew;
  // What it can be, as widgets. Vercel comes in through its repository.
  if (!kind) {
    const kinds = KIND_ORDER.filter((t) => allowed.includes(t) || (t === "vercel" && !from && allowed.includes("repo")));
    return <Kinds kinds={kinds} from={from} nav={nav} onPick={(t) => nav.pickKind(t)} />;
  }
  if (kind === "vercel") {
    return (
      <View head={<BackHead title="Vercel" note={hasVercelToken() ? "Your projects" : "New block"} onBack={back} nav={nav} />}>
        <VercelPick g={g} nav={nav} />
      </View>
    );
  }
  if (kind === "supabase") {
    return (
      <View head={<BackHead title="Supabase" note="New block" onBack={back} nav={nav} />}>
        <SupabasePick to={pend?.to} from={from} nav={nav} g={g} />
      </View>
    );
  }
  const query = q.trim().toLowerCase();
  const fromSite = from?.type === "framer";
  // A Framer site connects to a repository that isn't a site yet; a repository copies into any other.
  const repos = S.allRepos.filter((r) => (fromSite ? !S.projects.has(r.full_name) : r.full_name !== from?.full) && (!query || r.full_name.toLowerCase().includes(query)));
  const pickRepo = (full, isNew = false) => {
    if (fromSite) return nav.to("setup", { setup: { framerUrl: from.url, full, isNew } });
    if (from?.type === "repo") return nav.to("link", { link: { src: from.full, dest: full, isNew } });
    addRepoSource(full);
    if (from) addWire(from.id, `r:${full}`);
    nav.block(`r:${full}`);
  };
  const addTyped = async () => {
    setErr("");
    try {
      if (kind === "framer") { const url = addSite(typed); if (from) addWire(from.id, `f:${url}`); return nav.block(`f:${url}`); }
      if (kind === "domain") {
        const p = S.projects.get(from.project);
        setBusy(true);
        const config = await addDomains(p, [normalizeDomain(typed)]);
        setProject(p.full, config);
        say(onVercel(p) && !hasVercelToken() ? "Saved. Also add it in the project's Domains on Vercel." : `Added ${normalizeDomain(typed)}`);
        return nav.block(`d:${p.full}:${normalizeDomain(typed)}`);
      }
    } catch (e) { setErr(kind === "domain" ? domainError(e) : e.message); setBusy(false); }
  };
  return (
    <View head={<BackHead title={KINDS[kind].name} note={from ? `From ${from.name}` : "New block"} onBack={back} nav={nav} />}>
      {kind === "framer" || kind === "domain" ? (
        <>
          <Props><PropText k={kind === "framer" ? "Published site" : "Domain"} icon={kindIcon(kind)} value={typed} onChange={setTyped} placeholder={kind === "framer" ? "yoursite.framer.website" : "www.example.com"} autoFocus onEnter={addTyped} name="typed" /></Props>
          <Note>{kind === "framer" ? "The address visitors see, not the editor link." : "Bridge then shows the DNS records to add where your domain is managed, and checks them."}</Note>
          {kind === "domain" && <DomainSuggest p={S.projects.get(from?.project)} onPick={setTyped} />}
          <Err>{err}</Err>
          <Actions><Btn primary onClick={addTyped} disabled={busy}>{busy ? "Adding…" : "Add"}</Btn></Actions>
        </>
      ) : (
        <>
          <Field icon={I.search} value={q} onChange={setQ} placeholder="Search your repositories" autoFocus label="Search your repositories" />
          <div className="m-list">
            {(fromSite || from?.type === "repo") && <Pick icon={I.plus} note={fromSite ? suggestName(from.url) : "Private"} onClick={() => pickRepo(null, true)}>New repository</Pick>}
            {repos.slice(0, 30).map((r) => <Pick key={r.id || r.full_name} icon={I.repo} note={r.private ? "Private" : "Public"} onClick={() => pickRepo(r.full_name)}>{r.full_name}</Pick>)}
            {!S.allRepos.length && <Note>{S.scanning ? "Loading your repositories…" : "No repositories found."}</Note>}
            {!fromSite && !from && query.includes("/") && (
              <Pick icon={I.repo} note="Someone else's" onClick={async () => { try { const full = (await gh(`/repos/${parseRepo(q)}`)).full_name; pickRepo(full); } catch (e) { setErr(e.status === 404 ? `Couldn't find ${q}` : friendly(e)); } }}>{q.trim()}</Pick>
            )}
          </div>
          <Err>{err}</Err>
        </>
      )}
    </View>
  );
}

function DomainSuggest({ p, onPick }) {
  const [d, setD] = useState(null);
  useEffect(() => { if (p) framerDomain(p, []).then(setD, () => {}); }, [p?.full]);
  if (!d) return null;
  return <Note>The Framer site is published on {d[0]}. <Inline onClick={() => onPick(d[0])}>Use it</Inline></Note>;
}

const FRAMEWORKS = { nextjs: "Next.js", vite: "Vite", astro: "Astro", remix: "Remix", sveltekit: "SvelteKit", "sveltekit-1": "SvelteKit", nuxtjs: "Nuxt", gatsby: "Gatsby", "create-react-app": "React" };
/** A Vercel project's GitHub repository, as GitHub spells it. */
function repoOf(p) {
  const l = p.link;
  if (!l || l.type !== "github" || !l.repo) return null;
  const full = l.repo.includes("/") ? l.repo : l.org ? `${l.org}/${l.repo}` : null;
  return full && (S.allRepos.find((r) => r.full_name.toLowerCase() === full.toLowerCase())?.full_name || full);
}

/**
 * A Vercel block: Bridge adds the project's GitHub repository, and its Vercel block comes
 * with it from the deploys GitHub records. With a Vercel token it lists your Vercel
 * projects; without one, your repositories.
 */
function VercelPick({ g, nav }) {
  const token = hasVercelToken();
  const [list, setList] = useState(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(null);
  const [none, setNone] = useState(null);
  useEffect(() => {
    if (!token) return;
    setList(null); setErr("");
    vercelApi("/v9/projects?limit=100").then((r) => setList(r.projects || []), (e) => { setList([]); setErr(e.status === 401 || e.status === 403 ? "Vercel refused the token. Forget it in Account and paste a new one." : e.message); });
  }, [token]);
  const there = (full) => g.blocks.get(`h:${full}`) || g.blocks.get(`r:${full}`);
  const add = async (full, label) => {
    const b = there(full);
    if (b) { say(`${label} is already on the canvas`, ""); return nav.block(b.id, true); }
    setBusy(full); setNone(null);
    addRepoSource(full);
    const info = await loadRepo(full);
    setBusy(null);
    if (info.err) { say(`Couldn't read ${full} on GitHub`, "err"); return nav.block(`r:${full}`, true); }
    if (info.host === "vercel") { say(`Added ${label}: its repository and Vercel, joined`); return nav.block(`h:${full}`, true); }
    // Nothing on Vercel: say so plainly, here, with the repository it added.
    setNone({ full, label, pages: info.host === "pages" });
  };
  const noDeploys = none && (
    <Callout st="" title={`No Vercel deploys found for ${none.label}`}
      more={<p className="t-note"><Inline onClick={() => nav.block(none.pages ? `h:${none.full}` : `r:${none.full}`, true)}>Open {none.pages ? "its GitHub Pages" : "the repository"}</Inline></p>}>
      {none.pages ? "It's hosted on GitHub Pages instead. " : ""}Its repository is on the canvas now; its Vercel block appears once GitHub records a production deploy from Vercel.
    </Callout>
  );
  const query = q.trim().toLowerCase();
  if (token) {
    const shown = (list || []).filter((p) => !query || `${p.name} ${repoOf(p) || ""}`.toLowerCase().includes(query));
    return (
      <>
        <Field icon={I.search} value={q} onChange={setQ} placeholder="Search your Vercel projects" autoFocus label="Search your Vercel projects" />
        <div className="m-list">
          {!list && <Note>Loading your Vercel projects…</Note>}
          {shown.map((p) => {
            const full = repoOf(p);
            return (
              <Item key={p.id || p.name} under lead={<span className="c-host"><Chip type="vercel" /></span>} title={p.name}
                note={busy && busy === full ? "Adding…" : [FRAMEWORKS[p.framework] || null, full || "Not connected to GitHub", full && there(full) && "on the canvas"].filter(Boolean).join(" · ")}
                onClick={() => (full ? add(full, p.name) : setErr(`${p.name} isn't connected to a GitHub repository on Vercel, so Bridge can't follow its deploys.`))} />
            );
          })}
          {list && !list.length && !err && <Note>No projects on this Vercel account.</Note>}
        </div>
        {noDeploys}
        <Err>{err}</Err>
        <Note>From your Vercel account. Bridge adds the project's repository; its Vercel block comes from the deploys GitHub records.</Note>
      </>
    );
  }
  const repos = S.allRepos.filter((r) => !query || r.full_name.toLowerCase().includes(query));
  return (
    <>
      {noDeploys || <Note>Pick the repository Vercel deploys. Bridge finds its Vercel deploys on GitHub, or connect Vercel to list your projects.</Note>}
      <Field icon={I.search} value={q} onChange={setQ} placeholder="Search your repositories" autoFocus label="Search your repositories" />
      <div className="m-list">
        {repos.slice(0, 30).map((r) => <Pick key={r.id || r.full_name} icon={I.repo} note={busy === r.full_name ? "Adding…" : there(r.full_name) ? "On the canvas" : r.private ? "Private" : "Public"} onClick={() => add(r.full_name, r.full_name.split("/")[1])}>{r.full_name}</Pick>)}
        {!S.allRepos.length && <Note>{S.scanning ? "Loading your repositories…" : "No repositories found."}</Note>}
      </div>
      <VercelConnect />
    </>
  );
}

/** Connect a published site to a repository: the details, then the steps as they run. */
export function Setup({ ui, nav }) {
  const s = ui.setup;
  const [name, setName] = useState(s.isNew ? suggestName(s.framerUrl) : "");
  const [priv, setPriv] = useState(false);
  const [domain, setDomain] = useState("");
  const [err, setErr] = useState("");
  const [state, setState] = useState("form");
  const steps = useSteps();
  const repo = S.allRepos.find((r) => r.full_name === s.full);
  const vercel = s.isNew ? priv : !!repo?.private;
  const go = async () => {
    setErr("");
    let full = s.full;
    if (s.isNew) {
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return setErr("Give the new repository a name: letters, numbers and dashes.");
      full = `${S.me.login}/${name}`;
    }
    setState("running");
    try {
      const { config } = await connectSite({ framerUrl: s.framerUrl, full, isNew: s.isNew, private: priv, domain: normalizeDomain(domain), vercel }, steps.step);
      if (s.isNew) addRepo({ full_name: full, private: priv, permissions: { push: true }, created_at: new Date().toISOString() });
      setProject(full, config);
      steps.step(vercel ? "Connected. When the first sync finishes, link the repository to Vercel from its Vercel block." : domain ? `Connected. Now point ${normalizeDomain(domain)} at ${S.me.login.toLowerCase()}.github.io: its block shows how.` : "Connected. The first sync is running.").done();
      setState(`done:${full}`);
    } catch { setState("failed"); }
  };
  if (state !== "form") {
    return (
      <View head={<RunHead title={`Connecting ${host(s.framerUrl)}`} state={state === "running" || state === "failed" ? state : "done"} nav={nav} />}>
        {steps.view}
        {state.startsWith("done:") && <Actions><Btn primary onClick={() => nav.block(`r:${state.slice(5)}`)}>Done</Btn></Actions>}
        {state === "failed" && <Actions><Btn primary onClick={() => { steps.reset(); setState("form"); }}>Back</Btn></Actions>}
      </View>
    );
  }
  return (
    <View head={<BackHead title="Connect a site" onBack={() => nav.back()} nav={nav} />}>
      <Props>
        <PropValue k="Framer site" icon={I.framer}>{host(s.framerUrl)}</PropValue>
        {s.isNew ? <PropText k="New repository" icon={I.repo} value={name} onChange={setName} name="repo-name" /> : <PropValue k="Repository" icon={I.repo}>{s.full}</PropValue>}
        {s.isNew && <PropToggle k="Private" on={priv} onChange={setPriv} />}
        {!vercel && <PropText k="Custom domain" icon={I.domain} value={domain} onChange={setDomain} placeholder="Optional" name="domain" />}
      </Props>
      <Note>{vercel ? "A private repository is hosted on Vercel, since GitHub Pages on a private repository needs a paid GitHub plan. After the first sync, link it to Vercel with one click." : `Hosted free on GitHub Pages${domain ? "" : `, at ${S.me?.login?.toLowerCase()}.github.io/${s.isNew ? name || "…" : s.full?.split("/")[1]}`}. Bridge commits a sync workflow that checks for a new publish every 15 minutes.`}</Note>
      <Err>{err}</Err>
      <Actions><Btn primary onClick={go}>Connect</Btn><Btn quiet onClick={nav.cancelNew}>Cancel</Btn></Actions>
    </View>
  );
}

/** Copy a folder from one repository into another on every push. */
export function LinkSetup({ ui, nav }) {
  const s = ui.link;
  const [name, setName] = useState("");
  const [priv, setPriv] = useState(true);
  const [branches, setBranches] = useState(null);
  const [branch, setBranch] = useState("");
  const [from, setFrom] = useState("");
  const [into, setInto] = useState(s.src.split("/")[1]);
  const [touched, setTouched] = useState(false);
  const [err, setErr] = useState("");
  const [state, setState] = useState("form");
  const steps = useSteps();
  useEffect(() => {
    Promise.all([gh(`/repos/${s.src}`), gh(`/repos/${s.src}/branches?per_page=100`)]).then(([repo, bs]) => {
      setBranches(bs.map((x) => x.name)); setBranch(repo.default_branch);
    }, () => setBranches([]));
  }, [s.src]);
  const onFrom = (v) => { setFrom(v); if (!touched) setInto(v.trim().replace(/\/+$/, "").split("/").pop() || s.src.split("/")[1]); };
  const go = async () => {
    setErr("");
    let dest = s.dest, checked;
    try {
      if (!branch) throw new Error("Pick a branch to copy from.");
      if (s.isNew) {
        if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error("Give the new repository a name: letters, numbers and dashes.");
        dest = `${S.me.login}/${name}`;
      }
      checked = checkLink({ src: s.src, dest, from, into, destIsSite: S.projects.has(dest), existing: S.linkRepos.get(dest)?.links });
    } catch (e) { return setErr(e.message); }
    setState("running");
    try {
      const r = await createLink({ src: s.src, dest, isNew: s.isNew, private: priv, branch, ...checked }, steps.step);
      if (s.isNew) addRepo(r.destRepo);
      removeRepoSource(s.src);
      setLinks(dest, r.links);
      if (r.srcLinks) setLinks(s.src, r.srcLinks);
      steps.step(`Linked. Pushes to ${branch} now copy over to ${dest.split("/")[1]}/${checked.into}.`).done();
      setState(`done:${dest}`);
    } catch { setState("failed"); }
  };
  if (state !== "form") {
    return (
      <View head={<RunHead title={`Linking ${s.src.split("/")[1]}`} state={state === "running" || state === "failed" ? state : "done"} nav={nav} />}>
        {steps.view}
        {state.startsWith("done:") && <Actions><Btn primary onClick={() => nav.block(`r:${state.slice(5)}`)}>Done</Btn></Actions>}
        {state === "failed" && <Actions><Btn primary onClick={() => { steps.reset(); setState("form"); }}>Back</Btn></Actions>}
      </View>
    );
  }
  return (
    <View head={<BackHead title="Copy a folder" onBack={() => nav.back()} nav={nav} />}>
      <Props>
        <PropValue k="From" icon={I.repo}>{s.src}</PropValue>
        {branches === null ? <PropValue k="Branch">Loading…</PropValue>
          : <PropSelect k="Branch" value={branch} onChange={setBranch} name="branch" options={(branches.length ? branches : [""]).map((x) => [x, x || "Couldn't load branches"])} />}
        <PropText k="Folder to copy" value={from} onChange={onFrom} placeholder="Whole repository" name="path" />
        {s.isNew ? <PropText k="New repository" icon={I.repo} value={name} onChange={setName} placeholder="new-repository" name="dest-name" /> : <PropValue k="To" icon={I.repo}>{s.dest}</PropValue>}
        {s.isNew && <PropToggle k="Private" on={priv} onChange={setPriv} />}
        <PropText k="Into folder" value={into} onChange={(v) => { setTouched(true); setInto(v); }} name="into" />
      </Props>
      <Note>Every push to the branch copies the folder over, replacing what's in the destination folder. Bridge stores your GitHub access as an encrypted secret in both repositories so they can reach each other.</Note>
      <Err>{err}</Err>
      <Actions><Btn primary onClick={go}>Link</Btn><Btn quiet onClick={nav.cancelNew}>Cancel</Btn></Actions>
    </View>
  );
}

// ------------------------------------------------------------------ activity and account

export function Activity({ nav }) {
  const loaded = [...S.projects.values()].filter((p) => p.loaded);
  const items = [
    ...loaded.flatMap((p) => activityItems(p, model(p)).map((i) => ({ ...i, meta: `${p.full.split("/")[1]} · ${i.meta}` }))),
    ...[...S.linkRepos.values()].filter((d) => d.loaded).flatMap(linkActivity),
  ].sort((a, b) => (a.dot === "busy" ? -1 : b.dot === "busy" ? 1 : new Date(b.when) - new Date(a.when))).slice(0, 12);
  return (
    <View head={<BackHead title="Activity" note="Every project" nav={nav} />}>
      <Card>
        <Rows items={[
          { st: "", title: `Next check in ${countdown()}` },
          ...items.map((i, k) => ({ key: k, st: i.dot, title: i.title, note: i.meta, href: i.href })),
        ]} />
      </Card>
      {!items.length && <Note>Nothing yet. Connect a site and its first sync shows here.</Note>}
    </View>
  );
}

const THEME_KEY = "framer-bridge:theme";
export function applyTheme(t = store.get(THEME_KEY)) {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}

export function Account({ nav }) {
  const [theme, setTheme] = useState(store.get(THEME_KEY) || "auto");
  const pick = (t) => { setTheme(t); if (t === "auto") store.del(THEME_KEY); else store.set(THEME_KEY, t); applyTheme(t); };
  const sw = (k, t, n) => ({ lead: <i className="m-swatch" style={{ background: `var(--k-${k})` }} />, title: t, note: n });
  return (
    <View head={<BackHead title="Account" note={S.me?.login} nav={nav} />}>
      <Stats><Stat label="Signed in with GitHub" figure={S.me?.login} note={S.accountId ? "Your blocks follow you to every device." : "Signed in with a token, kept in this browser."} /></Stats>
      <Props><PropTabs k="Appearance" items={[["light", "Light"], ["dark", "Dark"], ["auto", "Auto"]]} value={theme} onChange={pick} label="Appearance" /></Props>
      <VercelConnect />
      <SupabaseConnect />
      <Section label="Cables: the colour of what flows through them">
        <Rows items={[
          sw("design", "Design", "Framer, into code"), sw("code", "Code", "GitHub, into hosting or another repository"), sw("host", "Hosting", "Vercel and GitHub Pages, out to an address"), sw("data", "Data", "Supabase, into the app that reads it"),
          { lead: <i className="m-swatch tie" />, title: "Tie", note: "Drag across cables to tie them. Drag a tie to slide it. Double-click to cut." },
        ]} />
      </Section>
      <Note>On the canvas: scroll to move, pinch or ⌘-scroll to zoom, F to fit, ⌘K opens this bar.</Note>
      <Actions><Btn quiet onClick={signOut}>Sign out</Btn></Actions>
    </View>
  );
}
