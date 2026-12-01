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
import { checkDomain, addDomains, removeDomain, framerDomain, listDomains, hasVercelToken, setVercelToken, domainError } from "../lib/domains.js";
import { KINDS, CATS, cableKind, domainChecks } from "../lib/graph.js";
import { ago, clock, host, nextCheck, normalizeFramerUrl, normalizeDomain, suggestName, dayFmt, secs } from "../lib/format.js";
import { store } from "../lib/store.js";
import {
  Dot, Ring, Btn, Btns, Link, Round, Close, Tabs, Widget, Stat, Expand, Props, PropText, PropValue, PropSelect, PropToggle, Rows, Pick, Thumb, useSteps,
} from "./masters.jsx";
import { I, kindIcon } from "./icons.jsx";
import { SizePicker, SupabaseConnect, SupabasePick, SupabaseBlock, RepoFacts, PlainHost, PlainDomain } from "./systemViews.jsx";

const countdown = () => clock((nextCheck() - Date.now()) / 1000);
const since = (iso) => clock(secs(iso, new Date()) || 0).replace(/^0/, "");
const Note = ({ children, style }) => <p className="t-note" style={{ padding: "0 10px", ...style }}>{children}</p>;
const Err = ({ children }) => (children ? <p className="t-note err-text" style={{ padding: "0 10px" }} role="alert">{children}</p> : null);

function Head({ label, onBack, nav }) {
  return (
    <div className="vhead">
      <button type="button" className="back" onClick={onBack || nav.home}><i className="chev" /><span className="clip">{label}</span></button>
      <span style={{ flex: 1 }} />
      <Close onClick={nav.close} />
    </div>
  );
}

// ------------------------------------------------------------------ the resting bar

export function Pill({ g, ui, nav, phone }) {
  const loaded = [...S.projects.values()].filter((p) => p.loaded);
  const busy = loaded.find((p) => model(p).running);
  const err = loaded.find((p) => model(p).state[0] === "err");
  const sel = ui.sel && g.blocks.get(ui.sel);
  const n = S.projects.size;
  const dataDown = [...g.blocks.values()].find((b) => b.type === "supabase" && b.st === "err");
  let lead = I.mark, say_, chip = null, track = false;
  if (S.note) {
    const st = S.note.state;
    if (st === "busy") lead = <Ring spin sm c="busy" />;
    if (st === "err") lead = <Ring sm c="err" />;
    say_ = <>{st === "ok" && <Dot st="ok" ping />}<span>{S.note.text}</span></>;
  } else if (dataDown) {
    lead = <Ring sm c="err" />;
    const fed = g.links.filter((l) => l.from === dataDown.id).map((l) => g.blocks.get(l.to)?.name).filter(Boolean);
    say_ = <><span>{fed[0] || dataDown.name}: Supabase {dataDown.words === "Paused" ? "is paused" : "isn't answering"}</span></>;
    chip = <Btn onClick={(e) => { e.stopPropagation(); nav.block(dataDown.id); }}>Look</Btn>;
  } else if (busy) {
    const m = model(busy);
    lead = <Ring spin sm c="busy" />;
    say_ = <><span>Syncing {busy.full.split("/")[1]}</span>{!phone && <span className="muted">{m.step}</span>}</>;
    if (m.since) chip = <span className="chip">{since(m.since)}</span>;
    track = true;
  } else if (err) {
    lead = <Ring sm c="err" />;
    say_ = <><span>{err.full.split("/")[1]}</span><span className="muted">{model(err).why}</span></>;
    chip = <Btn onClick={(e) => { e.stopPropagation(); sync([err.full]); }}>Try again</Btn>;
  } else if (sel) {
    say_ = <><Dot st={sel.st} /><span>{sel.name}</span>{!phone && <span className="muted">{KINDS[sel.type]?.name}</span>}</>;
  } else if (S.scanning && !n) {
    lead = <Ring spin sm />;
    say_ = <span>Looking through your repositories</span>;
  } else if (!n) {
    say_ = <span>Nothing connected yet</span>;
  } else {
    const ok = loaded.filter((p) => model(p).state[0] === "ok").length;
    say_ = <><Dot st={ok === n ? "ok" : ""} /><span>{n} site{n > 1 ? "s" : ""}{ok === n ? " in sync" : ""}</span></>;
    chip = <span className="chip" title="Next check">{countdown()}</span>;
  }
  return (
    <div className="pill" onClick={nav.open} role="button" tabIndex={0} aria-label="Open the bar" onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && nav.open()}>
      <span className="lead">{lead}</span>
      <span className="say">{say_}</span>
      {chip}
      <Round label="Add a block" onClick={(e) => { e.stopPropagation(); nav.add(); }} style={{ marginLeft: 4 }}>{I.plus}</Round>
      <Round label="Account" onClick={(e) => { e.stopPropagation(); nav.to("account"); }}>
        {S.me?.avatar_url ? <img src={S.me.avatar_url} alt="" style={{ width: 40, height: 40, borderRadius: "50%", filter: "grayscale(1)" }} /> : <span className="t-note">{S.me?.login?.[0]?.toUpperCase()}</span>}
      </Round>
      {track && <i className="track"><i /></i>}
    </div>
  );
}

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
      {oneClick() && <Btn wide onClick={() => signInWithGitHub().catch((e) => setErr(e.message))}>{I.github}Sign in with GitHub</Btn>}
      {useToken ? (
        <>
          <Props><PropText k="GitHub token" type="password" value={token} onChange={setToken} placeholder="ghp_…" onEnter={go} name="token" /></Props>
          <Note>Create a token at <a href="https://github.com/settings/tokens/new?scopes=repo,workflow&description=Bridge" target="_blank" rel="noopener noreferrer">github.com</a> with repo and workflow. It stays in this browser.</Note>
          <Btn wide onClick={go} disabled={busy}>{busy ? "Checking…" : "Continue"}</Btn>
        </>
      ) : (
        <Note style={{ paddingBottom: 6 }}>
          Bridge asks GitHub for your repositories and workflows. Your sign-in stays in this browser, and your blocks follow you to every device.{" "}
          <button type="button" className="copy" onClick={() => setUseToken(true)}>Use a token instead</button>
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
      <Btn wide onClick={nav.close}>{hasVercelToken() ? "Continue" : "Not now"}</Btn>
      <Note style={{ paddingBottom: 6 }}>You can connect Vercel later from Account.</Note>
    </div>
  );
}

/** Vercel, for managing a site's domains there. For now it takes an access token. */
function VercelConnect() {
  const [t, setT] = useState("");
  const [, bump] = useState(0);
  if (hasVercelToken()) {
    return <Props><PropValue k="Vercel" lead={<span style={{ color: "var(--muted)", display: "grid" }} className="sm-icon">{I.vercel}</span>}><span className="muted" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Dot st="ok" />Connected <button type="button" className="copy" onClick={() => { setVercelToken(null); bump((x) => x + 1); changed(); }}>Forget</button></span></PropValue></Props>;
  }
  const save = () => { if (!t.trim()) return; setVercelToken(t.trim()); setT(""); bump((x) => x + 1); changed(); say("Vercel connected"); };
  return (
    <>
      <Props><PropText k="Vercel token" type="password" value={t} onChange={setT} placeholder="Paste to connect" onEnter={save} name="vercel-token" /></Props>
      <Note>Create one at <a href="https://vercel.com/account/tokens" target="_blank" rel="noopener noreferrer">vercel.com/account/tokens</a>. It stays in this browser. {t && <button type="button" className="copy" onClick={save}>Save</button>}</Note>
    </>
  );
}

// ------------------------------------------------------------------ home

export function Home({ g, nav, phone }) {
  const [q, setQ] = useState("");
  const projects = [...S.projects.values()];
  const loaded = projects.filter((p) => p.loaded);
  const n = projects.length;
  const busy = loaded.find((p) => model(p).running), err = loaded.find((p) => model(p).state[0] === "err");
  // The last 47 runs across every site: shipped, failed or quiet. A ring marks the next one.
  const dots = loaded.flatMap((p) => model(p).infos.map((i) => ({ when: i.run.run_started_at || i.run.created_at, c: i.running ? "now" : i.s.deploy === "ok" ? "ok" : [i.s.check, i.s.build, i.s.deploy].includes("err") ? "err" : i.changed === false ? "" : "soft" })))
    .sort((a, b) => new Date(b.when) - new Date(a.when)).slice(0, 47).reverse();
  const query = q.trim().toLowerCase();
  const hits = query ? [...g.blocks.values()].filter((b) => `${b.name} ${b.sub} ${KINDS[b.type]?.name}`.toLowerCase().includes(query)) : [];
  const actions = [["Add a block", nav.add], ["Check every site now", checkAll], ["Activity", () => nav.to("activity")], ["Account", () => nav.to("account")], ["Sign out", signOut]]
    .filter(([t]) => query && t.toLowerCase().includes(query));
  const chain = (p) => {
    const bs = [g.blocks.get(`f:${p.config.framerUrl}`), g.blocks.get(`r:${p.full}`), g.blocks.get(`h:${p.full}`), ...[...g.blocks.values()].filter((b) => b.type === "domain" && b.project === p.full)].filter(Boolean);
    return bs;
  };
  const siteWidget = (p) => {
    const r = g.blocks.get(`r:${p.full}`), bs = chain(p);
    const m = p.loaded ? model(p) : null;
    const domain = bs.find((b) => b.type === "domain")?.name;
    return (
      <div key={p.full} className="m-widget click m-site" role="button" tabIndex={0} onClick={() => nav.block(r.id)} onKeyDown={(e) => e.key === "Enter" && nav.block(r.id)}>
        <div className="meta">
          <p className="t-note path">{bs.map((b, i) => <span key={b.id} style={{ display: "contents" }}>{i > 0 && <i style={{ background: `var(--k-${cableKind(bs[i - 1], b)})` }} />}<span>{b.type === "repo" ? "GitHub" : KINDS[b.type].name}</span></span>)}</p>
          <p className="t-text clip">{domain || host(p.config.framerUrl)}</p>
          <p className="foot t-note"><Dot st={r?.st} />{m ? m.state[1] : "Loading"}{pub(p.report)?.publishedAt ? ` · published ${ago(pub(p.report).publishedAt)}` : ""}</p>
        </div>
        <Thumb st={r?.st || ""} />
      </div>
    );
  };
  const dests = [...S.linkRepos.values()].filter((d) => d.links.pull.length);
  return (
    <div className="v">
      <div className="vhead">
        <label className="search">{I.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search blocks and actions" autoFocus={!phone} aria-label="Search" /></label>
        <Close onClick={nav.close} />
      </div>
      {query ? (
        <div className="stack">
          {hits.map((b) => <Pick key={b.id} icon={kindIcon(b.type)} note={KINDS[b.type].name} onClick={() => nav.block(b.id)}>{b.name}</Pick>)}
          {actions.map(([t, f]) => <Pick key={t} note="Action" onClick={f}>{t}</Pick>)}
          {!hits.length && !actions.length && <Note style={{ padding: "14px 18px" }}>Nothing matches “{q}”.</Note>}
        </div>
      ) : (
        <div className="stack">
          <Widget label="Status" icon={I.clock}>
            <p className="t-figure" style={{ marginTop: 22 }}>{n} site{n === 1 ? "" : "s"}</p>
            <p className="t-note" style={{ marginTop: 4 }}>
              {S.scanning ? "Looking through your repositories" : busy ? `${busy.full.split("/")[1]} is syncing` : err ? `${err.full.split("/")[1]} needs a look` : n ? "All in sync" : "Nothing connected yet"}
              {n > 0 && <> · next check in {countdown()}</>}
            </p>
            {dots.length > 0 && <div className="matrix" aria-hidden="true">{dots.map((d, i) => <i key={i} className={d.c} />)}</div>}
          </Widget>
          {S.scanError && <Err>Couldn't look through your repositories: {S.scanError}</Err>}
          {projects.map(siteWidget)}
          {dests.map((d) => {
            const [st, words] = linkState(d);
            return (
              <Widget key={d.full} onClick={() => nav.block(`r:${d.full}`)}>
                <p className="t-note path"><span>GitHub</span><i style={{ background: "var(--k-content)" }} /><span>GitHub</span></p>
                <p className="t-text clip" style={{ marginTop: 4 }}>{[...new Set(d.links.pull.map((l) => l.repo.split("/")[1]))].join(", ")} → {d.full.split("/")[1]}</p>
                <p className="t-note" style={{ marginTop: 14, display: "flex", gap: 8, alignItems: "center" }}><Dot st={st} />{words}</p>
              </Widget>
            );
          })}
        </div>
      )}
      <Btns>
        <Btn onClick={nav.add}>Add a block</Btn>
        {n > 0 && <Btn onClick={checkAll}>Check all now</Btn>}
        <Btn quiet onClick={() => nav.to("activity")}>Activity</Btn>
      </Btns>
    </div>
  );
}

// ------------------------------------------------------------------ one block

export function BlockView({ g, ui, nav }) {
  const b = g.blocks.get(ui.sel);
  if (!b) return <div className="v"><Head label="All blocks" nav={nav} /><Note>This block is gone.</Note></div>;
  const plain = b.plain;
  const body = {
    framer: FramerBlock, repo: b.project ? SiteRepo : RepoBlock, pages: plain ? PlainHost : HostBlock, vercel: plain ? PlainHost : HostBlock,
    domain: plain ? PlainDomain : DomainBlock, supabase: SupabaseBlock,
  }[b.type];
  return (
    <div className="v">
      <Head label="All blocks" nav={nav} />
      <div className="title"><Dot st={b.st} /><h2 className="t-figure clip" style={{ flex: 1 }}>{b.name}</h2><span className="t-note">{KINDS[b.type].name}</span></div>
      {body && <BlockBody key={b.id} Body={body} b={b} g={g} nav={nav} ui={ui} Connected={<Connected b={b} g={g} nav={nav} />} />}
      <SizePicker b={b} />
    </div>
  );
}
const BlockBody = ({ Body, ...rest }) => <Body {...rest} />;

/** What a block is connected to, as rows. */
function Connected({ b, g, nav }) {
  const rows = g.links.filter((l) => l.from === b.id || l.to === b.id).map((l) => {
    const out = l.from === b.id, o = g.blocks.get(out ? l.to : l.from);
    return o && {
      key: l.id, st: o.st, title: <a href="#" onClick={(e) => { e.preventDefault(); nav.block(o.id); }}>{o.name}</a>,
      note: `${l.wire && l.st === "drawn" ? "Drawn by you" : out ? "Sends to" : "Gets from"} · ${KINDS[o.type].name}`,
      end: l.wire ? <button type="button" className="copy" onClick={() => removeWire(l.from, l.to)}>Disconnect</button> : undefined,
    };
  }).filter(Boolean);
  if (!rows.length) return null;
  return <Widget label="Connected"><div style={{ marginTop: 10 }}><Rows items={rows} /></div></Widget>;
}

function FramerBlock({ b, g, nav }) {
  const p = b.projects.map((f) => S.projects.get(f)).find((x) => x?.report) || S.projects.get(b.projects[0]);
  const r = p && pub(p.report);
  return (
    <>
      {b.loose ? (
        <Widget label="Not connected yet"><p style={{ marginTop: 8 }}>Connect it to a repository and Bridge exports the site there whenever you publish, then hosts it.</p></Widget>
      ) : (
        <div className="grid2">
          <Stat label="Published" figure={r?.publishedAt ? ago(r.publishedAt) : "–"} note={r?.build ? `Build ${r.build}` : "Waiting for the first export"} icon={I.clock} />
          <Stat label="Pages" figure={p?.report ? p.report.pages.length : "–"} note={r ? `${r.cmsCollections ?? 0} CMS collections` : ""} icon={I.pages} />
        </div>
      )}
      <Connected b={b} g={g} nav={nav} />
      <Btns>
        <Btn onClick={() => nav.newFrom(b, "repo")}>Connect to a repository</Btn>
        <Link href={b.url}>View site</Link>
        {b.loose && <Btn quiet onClick={() => { removeSite(b.url); nav.home(); }}>Remove block</Btn>}
      </Btns>
    </>
  );
}

const TABS = [["overview", "Overview"], ["pipeline", "Pipeline"], ["activity", "Activity"], ["settings", "Settings"]];

function SiteRepo({ b, g, nav, ui }) {
  const p = S.projects.get(b.project);
  const [tab, setTab] = useState(ui.tab || "overview");
  return (
    <>
      <div><Tabs items={TABS} value={tab} onChange={setTab} label="Show" /></div>
      <div className="body">
        {tab === "overview" && <SiteOverview p={p} b={b} g={g} nav={nav} />}
        {tab === "pipeline" && <Pipeline p={p} />}
        {tab === "activity" && <SiteActivity p={p} />}
        {tab === "settings" && <SiteSettings p={p} />}
      </div>
    </>
  );
}

function SiteOverview({ p, b, g, nav }) {
  const [pausing, setPausing] = useState(false);
  if (!p.loaded) return <Widget><div className="busy-note"><Ring spin /><p>Reading {p.full} from GitHub…</p></div></Widget>;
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
      <div className="grid2">
        {m.why && (
          <Widget label={m.why} className="alert span2">
            <div className="busy-note" style={{ marginTop: 8 }}>
              <p style={{ flex: 1 }}>{m.source === "err" ? "Bridge couldn't reach the published site." : m.live === "err" && !m.why.includes("failed") ? "The live site isn't answering." : "Your live site still shows the last good version."} The run log says exactly what happened.</p>
              <Ring c="err" />
            </div>
            <div style={{ marginTop: 14 }}><Btns><Btn onClick={() => sync([p.full])}>Try again</Btn>{run && <Link href={run.html_url}>Run log</Link>}</Btns></div>
          </Widget>
        )}
        {m.running && (
          <Widget label={m.step} className="span2">
            <div className="busy-note" style={{ marginTop: 8 }}><p style={{ flex: 1 }}>The live site stays up until the new version is ready.</p><Ring spin c="busy" /></div>
            {m.since && <p className="t-note" style={{ marginTop: 10 }}>{since(m.since)}</p>}
          </Widget>
        )}
        <Stat label="Pages" figure={p.report ? p.report.pages.length : "–"} note={p.report ? `${p.report.files} files · ${pub(p.report)?.cmsCollections ?? 0} CMS` : "After the first export"} icon={I.pages} />
        <Stat label="Next check" figure={p.paused ? "Paused" : m.running ? "–" : countdown()} note={p.paused ? "Auto-sync is off" : "Every 15 min"} icon={I.clock} />
      </div>
      <Connected b={b} g={g} nav={nav} />
      <RepoLinks full={p.full} />
      <Btns>
        <Btn onClick={() => sync([p.full])}>Sync now</Btn>
        <Btn onClick={() => sync([p.full], false)}>Check now</Btn>
        <Btn quiet onClick={togglePause} disabled={pausing}>{p.paused ? "Resume auto-sync" : "Pause"}</Btn>
        <Btn quiet onClick={copy}>Copy address</Btn>
        <Link href={`https://github.com/${p.full}`}>Open on GitHub</Link>
        <Btn quiet onClick={() => nav.newFrom(b, "repo")}>Copy a folder to…</Btn>
      </Btns>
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
      <Widget><Rows items={rows} /></Widget>
      <Btns><Btn onClick={() => sync([p.full])}>Sync now</Btn>{run && <Link href={run.html_url}>Run log</Link>}</Btns>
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
      <Widget><Rows items={items} /></Widget>
      <Btns><Link href={`https://github.com/${p.full}/actions`}>All runs on GitHub</Link></Btns>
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
      <Props>
        <PropText k="Framer site" value={framerUrl} onChange={setFramerUrl} name="framer-url" />
        <PropSelect k="Hosting" value={hostSel} onChange={setHost} name="host" options={[["pages", "GitHub Pages"], ["vercel", "Vercel"]]} />
        {hostSel === "vercel" && <PropText k="Address on Vercel" value={vercelUrl} onChange={setVercelUrl} placeholder="If Bridge can't find it" name="vercel-url" />}
      </Props>
      <Note>{hostSel === "vercel" ? "Vercel hosts private repositories too. It deploys the site folder after every sync, once the repository is linked." : "Free for public repositories. Domains are on the GitHub Pages block."}</Note>
      <p className="t-note" style={{ padding: "6px 10px 0", display: "flex", gap: 8, alignItems: "center" }}>Design project <Dot st={saved ? "ok" : ""} />{secrets ? (saved ? "Saved" : "Not added") : "Checking…"}</p>
      <Props>
        <PropText k="Project link" value={project} onChange={setProject_} placeholder="framer.com/projects/…" name="project" />
        <PropText k="API key" type="password" value={apiKey} onChange={setApiKey} placeholder={saved ? "Paste to replace" : "Paste to add"} name="api-key" />
      </Props>
      <Note>Adds the whole Framer project to the repository on every sync. In Framer, open the project, then Settings, API Keys. Both are stored encrypted in the repository; Bridge can't read them back. Saving exports the site again.</Note>
      <Err>{err}</Err>
      <Btns><Btn onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Btn></Btns>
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
      end: <button type="button" className="copy" disabled={busy} onClick={() => doUnlink(l)}>{armed === l.id ? "Stop copying? The folder stays" : "Unlink"}</button>,
    };
  };
  return (
    <>
      {into.length > 0 && <Widget label="Copies in"><div style={{ marginTop: 10 }}><Rows items={into.map((l) => row(l, "in"))} /></div></Widget>}
      {from.length > 0 && <Widget label="Copied out"><div style={{ marginTop: 10 }}><Rows items={from.map((l) => row(l, "out"))} /></div></Widget>}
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
        <Widget label="Not linked yet"><p style={{ marginTop: 8 }}>Drag its dot to another repository to copy a folder there on every push.</p></Widget>
      )}
      <Connected b={b} g={g} nav={nav} />
      <RepoLinks full={b.full} />
      <Btns>
        {d?.links.pull.length > 0 && <Btn onClick={() => pull(b.full)}>Copy now</Btn>}
        <Btn onClick={() => nav.newFrom(b, "repo")}>Copy a folder to…</Btn>
        <Link href={`https://github.com/${b.full}`}>Open on GitHub</Link>
        {b.loose && <Btn quiet onClick={() => { removeRepoSource(b.full); nav.home(); }}>Remove block</Btn>}
      </Btns>
    </>
  );
}

function HostBlock({ b, g, nav }) {
  const p = S.projects.get(b.project);
  const [open, setOpen] = useState(false);
  if (!p?.loaded) return <Widget><div className="busy-note"><Ring spin /><p>Reading from GitHub…</p></div></Widget>;
  const m = model(p), url = liveUrl(p), vercel = onVercel(p);
  const deploys = vercel
    ? (p.vercelDeploys || []).map((s, i) => ({ key: i, st: s.state === "success" ? "ok" : s.state === "pending" ? "busy" : "err", title: s.description || "Deploy", note: s.target_url ? host(s.target_url) : "", end: ago(s.updated_at || s.created_at) }))
    : p.lastDeploy ? [{ key: 0, st: "ok", title: "Deployed", note: "GitHub Pages", end: ago(p.lastDeploy) }] : [];
  return (
    <>
      {vercel && !p.vercelLinked && (
        <Widget label="Link the repository to Vercel">
          <p style={{ marginTop: 8 }}>Once, on Vercel: set Root Directory to <b style={{ fontWeight: 400 }}>site</b> (Vercel may suggest app) and click Deploy. From then on Vercel deploys every sync.</p>
          <div style={{ marginTop: 14 }}><Btns><Link href={vercelImportUrl(p.full)} quiet={false}>Link to Vercel</Link></Btns></div>
        </Widget>
      )}
      {vercel && p.vercelLinked && p.lastDeploy && p.vercelOtherFolder && (
        <Widget label="Vercel is serving another folder" className="alert"><p style={{ marginTop: 8 }}>In the project's settings on Vercel, set Root Directory to site and Framework Preset to Other, then redeploy.</p></Widget>
      )}
      {vercel && p.vercelLinked && p.lastDeploy && !p.liveUp && !p.vercelOtherFolder && (
        <Widget label="Can't find the site on Vercel"><p style={{ marginTop: 8 }}>If Vercel gave it another address, add it in the repository's Settings.</p></Widget>
      )}
      {b.dataDown && <Widget label={`Up, but ${b.dataDown} isn't answering`} className="alert"><p style={{ marginTop: 8 }}>The site loads; anything that needs its data doesn't work until it's back.</p></Widget>}
      <div className="stack">
        <Stat label="Serving at" figure={host(url)} note={m.live === "ok" ? "Online" : m.live === "err" ? (p.pages?.missing ? "GitHub Pages is off" : "Not answering") : m.live === "busy" ? "Updating" : "Not yet"} icon={I.globe} />
        <Expand label="Deploys" figure={m.deploy === "busy" ? "Deploying" : p.lastDeploy ? "Ready" : "None yet"} note={p.lastDeploy ? `Last one ${ago(p.lastDeploy)} · after every sync` : "After the first sync"} open={open} onToggle={() => setOpen((o) => !o)}>
          {deploys.length ? <Rows items={deploys} /> : <p className="t-note">No deploys yet.</p>}
        </Expand>
      </div>
      <Connected b={b} g={g} nav={nav} />
      <Btns>
        <Btn onClick={() => nav.newFrom(b, "domain")}>Add a domain</Btn>
        <Link href={url}>View site</Link>
        {!g.links.some((l) => l.to === b.id && g.blocks.get(l.from)?.type === "supabase") && <Btn quiet onClick={() => nav.dataFor(b)}>Connect Supabase</Btn>}
      </Btns>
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
    try { const config = await removeDomain(p, b.domain); setProject(p.full, config); say(`Removed ${b.domain}`); nav.home(); } catch (e) { setErr(domainError(e)); }
  };
  const copy = (v) => navigator.clipboard?.writeText(v).then(() => say("Copied"), () => {});
  return (
    <>
      {!c ? <Widget><div className="busy-note"><Ring spin /><p>Checking its DNS…</p></div></Widget>
        : c.ok ? <Stat label="DNS" figure="Points here" note={`HTTPS follows within the hour · ${onVercel(p) ? "Vercel" : "GitHub Pages"}`} icon={I.domain} />
        : (
          <Widget label={c.serves ? `Points to ${c.serves}` : "Not set up yet"} icon={I.domain}>
            <p style={{ marginTop: 8 }}>At {c.provider}, for {c.root}, {c.replace ? <>replace the records for <b style={{ fontWeight: 400 }}>{c.name}</b> with</> : <>add these records for <b style={{ fontWeight: 400 }}>{c.name}</b></>}:</p>
            <div className="records">
              {c.records.map((r, i) => (
                <span key={i} style={{ display: "contents" }}><span className="t-note">{r.type}</span><span>{c.name}</span><span className="clip">{r.value}</span><button type="button" className="copy" onClick={() => copy(r.value)}>Copy</button></span>
              ))}
            </div>
            <p className="t-note" style={{ marginTop: 10 }}>Now: {c.now}. Email records stay as they are.</p>
          </Widget>
        )}
      <Connected b={b} g={g} nav={nav} />
      <Err>{err}</Err>
      <Btns>
        <Btn onClick={check}>Check again</Btn>
        <Btn quiet onClick={remove}>{armed ? `Remove ${b.domain}?` : "Remove domain"}</Btn>
      </Btns>
    </>
  );
}

// ------------------------------------------------------------------ making a new block

/** What a new block can be, given what its cable comes from. */
export function allowedFor(from) {
  const any = ["framer", "repo", "supabase"];
  if (from?.type === "pages" || from?.type === "vercel") return from.project ? ["domain", ...any] : any;
  if (from?.type === "framer") return ["repo", "framer", "supabase"];
  return any;
}

export function Choose({ ui, nav, g }) {
  const pend = ui.pending;
  const from = pend?.from ? g.blocks.get(pend.from) : null;
  const allowed = pend?.allowed || allowedFor(from);
  const [kind, setKind] = useState(pend?.kind || (allowed.length === 1 ? allowed[0] : null));
  const [q, setQ] = useState("");
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const back = kind && allowed.length > 1 ? () => setKind(null) : nav.cancelNew;
  if (!kind) {
    return (
      <div className="v">
        <Head label="New block" onBack={nav.cancelNew} nav={nav} />
        {from && <Note style={{ paddingTop: 4 }}>What should {from.name} connect to?</Note>}
        <div className="tiles">
          {allowed.map((t) => (
            <button key={t} type="button" className="tile" onClick={() => setKind(t)}>
              <span className="icon">{kindIcon(t)}</span><span>{KINDS[t].name}</span><span className="t-note">{KINDS[t].what}</span>
            </button>
          ))}
        </div>
        {!from && <Note>Hosting and domains come from a repository: Bridge finds where a repository is hosted, or connect a site to one, then drag from its blocks.</Note>}
      </div>
    );
  }
  if (kind === "supabase") {
    return (
      <div className="v">
        <Head label="Supabase" onBack={back} nav={nav} />
        <SupabasePick to={pend?.to} from={from} nav={nav} g={g} />
      </div>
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
    <div className="v">
      <Head label={KINDS[kind].name} onBack={back} nav={nav} />
      {kind === "framer" || kind === "domain" ? (
        <>
          <Props><PropText k={kind === "framer" ? "Published site" : "Domain"} value={typed} onChange={setTyped} placeholder={kind === "framer" ? "yoursite.framer.website" : "www.example.com"} autoFocus onEnter={addTyped} name="typed" /></Props>
          <Note>{kind === "framer" ? "The address visitors see, not the editor link." : "Bridge then shows the DNS records to add where your domain is managed, and checks them."}</Note>
          {kind === "domain" && <DomainSuggest p={S.projects.get(from?.project)} onPick={setTyped} />}
          <Err>{err}</Err>
          <Btns><Btn onClick={addTyped} disabled={busy}>{busy ? "Adding…" : "Add"}</Btn></Btns>
        </>
      ) : (
        <>
          <label className="search">{I.search}<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your repositories" autoFocus aria-label="Search your repositories" /></label>
          <div className="stack">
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
    </div>
  );
}

function DomainSuggest({ p, onPick }) {
  const [d, setD] = useState(null);
  useEffect(() => { if (p) framerDomain(p, []).then(setD, () => {}); }, [p?.full]);
  if (!d) return null;
  return <Note>The Framer site is published on {d[0]}. <button type="button" className="copy" onClick={() => onPick(d[0])}>Use it</button></Note>;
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
      <div className="v">
        <div className="vhead"><span style={{ flex: 1, padding: "0 10px" }} className="t-note">Connecting {host(s.framerUrl)}</span><Close onClick={nav.close} label="Hide" /></div>
        {steps.view}
        {state.startsWith("done:") && <Btns><Btn onClick={() => nav.block(`r:${state.slice(5)}`)}>Done</Btn></Btns>}
        {state === "failed" && <Btns><Btn onClick={() => { steps.reset(); setState("form"); }}>Back</Btn></Btns>}
      </div>
    );
  }
  return (
    <div className="v">
      <Head label="Connect a site" onBack={() => nav.back()} nav={nav} />
      <Props>
        <PropValue k="Framer site">{host(s.framerUrl)}</PropValue>
        {s.isNew ? <PropText k="New repository" value={name} onChange={setName} name="repo-name" /> : <PropValue k="Repository">{s.full}</PropValue>}
        {s.isNew && <PropToggle k="Private" on={priv} onChange={setPriv} />}
        {!vercel && <PropText k="Custom domain" value={domain} onChange={setDomain} placeholder="Optional" name="domain" />}
      </Props>
      <Note>{vercel ? "A private repository is hosted on Vercel, since GitHub Pages on a private repository needs a paid GitHub plan. After the first sync, link it to Vercel with one click." : `Hosted free on GitHub Pages${domain ? "" : `, at ${S.me?.login?.toLowerCase()}.github.io/${s.isNew ? name || "…" : s.full?.split("/")[1]}`}. Bridge commits a sync workflow that checks for a new publish every 15 minutes.`}</Note>
      <Err>{err}</Err>
      <Btns><Btn onClick={go}>Connect</Btn><Btn quiet onClick={nav.cancelNew}>Cancel</Btn></Btns>
    </div>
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
      <div className="v">
        <div className="vhead"><span style={{ flex: 1, padding: "0 10px" }} className="t-note">Linking {s.src.split("/")[1]}</span><Close onClick={nav.close} label="Hide" /></div>
        {steps.view}
        {state.startsWith("done:") && <Btns><Btn onClick={() => nav.block(`r:${state.slice(5)}`)}>Done</Btn></Btns>}
        {state === "failed" && <Btns><Btn onClick={() => { steps.reset(); setState("form"); }}>Back</Btn></Btns>}
      </div>
    );
  }
  return (
    <div className="v">
      <Head label="Copy a folder" onBack={() => nav.back()} nav={nav} />
      <Props>
        <PropValue k="From">{s.src}</PropValue>
        {branches === null ? <PropValue k="Branch">Loading…</PropValue>
          : <PropSelect k="Branch" value={branch} onChange={setBranch} name="branch" options={(branches.length ? branches : [""]).map((x) => [x, x || "Couldn't load branches"])} />}
        <PropText k="Folder to copy" value={from} onChange={onFrom} placeholder="Whole repository" name="path" />
        {s.isNew ? <PropText k="New repository" value={name} onChange={setName} placeholder="new-repository" name="dest-name" /> : <PropValue k="To">{s.dest}</PropValue>}
        {s.isNew && <PropToggle k="Private" on={priv} onChange={setPriv} />}
        <PropText k="Into folder" value={into} onChange={(v) => { setTouched(true); setInto(v); }} name="into" />
      </Props>
      <Note>Every push to the branch copies the folder over, replacing what's in the destination folder. Bridge stores your GitHub access as an encrypted secret in both repositories so they can reach each other.</Note>
      <Err>{err}</Err>
      <Btns><Btn onClick={go}>Link</Btn><Btn quiet onClick={nav.cancelNew}>Cancel</Btn></Btns>
    </div>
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
    <div className="v">
      <Head label="Activity" nav={nav} />
      <Widget>
        <Rows items={[
          { st: "", title: `Next check in ${countdown()}` },
          ...items.map((i, k) => ({ key: k, st: i.dot, title: i.title, note: i.meta, href: i.href })),
        ]} />
      </Widget>
      {!items.length && <Note>Nothing yet. Connect a site and its first sync shows here.</Note>}
    </div>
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
  const sw = (k, t, n) => ({ lead: <i style={{ width: 22, height: 2.5, borderRadius: 2, background: `var(--k-${k})`, flex: "none" }} />, title: t, note: n });
  return (
    <div className="v">
      <Head label="Account" nav={nav} />
      <Widget label="Signed in with GitHub">
        <p className="t-figure clip" style={{ marginTop: 22 }}>{S.me?.login}</p>
        <p className="t-note" style={{ marginTop: 4 }}>{S.accountId ? "Your blocks follow you to every device." : "Signed in with a token, kept in this browser."}</p>
      </Widget>
      <Props><PropValue k="Appearance"><Tabs items={[["light", "Light"], ["dark", "Dark"], ["auto", "Auto"]]} value={theme} onChange={pick} label="Appearance" /></PropValue></Props>
      <VercelConnect />
      <SupabaseConnect />
      <Widget label="Cables: the colour of what flows through them">
        <div style={{ marginTop: 12 }}>
          <Rows items={[
            sw("design", "Design", "Framer, into code"), sw("code", "Code", "GitHub, into hosting or another repository"), sw("host", "Hosting", "Vercel and GitHub Pages, out to an address"), sw("data", "Data", "Supabase, into the app that reads it"),
            { lead: <i style={{ width: 7, height: 16, borderRadius: 2.5, background: "var(--tie)", margin: "0 7px", flex: "none" }} />, title: "Tie", note: "Drag across cables to tie them. Drag a tie to slide it. Double-click to cut." },
          ]} />
        </div>
      </Widget>
      <Note>On the canvas: scroll to move, pinch or ⌘-scroll to zoom, F to fit, ⌘K opens this bar.</Note>
      <Btns><Btn quiet onClick={signOut}>Sign out</Btn></Btns>
    </div>
  );
}
