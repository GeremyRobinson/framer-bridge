// The bar at rest and for quick work. It stays small: a pill that sums up every project,
// a strip for the selected block, a ⌘K palette to jump or act, and a slim prompt while a
// new block waits on the canvas. Anything bigger (a block's details, a form) opens only
// when asked, from More or from a step that needs it.

import { useEffect, useMemo, useRef, useState } from "react";
import { S, sync, checkAll, signOut, say } from "../lib/bridge.js";
import { model, liveUrl } from "../lib/status.js";
import { KINDS, projectsOf } from "../lib/graph.js";
import { loadSupabase } from "../lib/systems.js";
import { ago, clock, nextCheck, secs } from "../lib/format.js";
import { store } from "../lib/store.js";
import { Dot, Ring, Btn, Round, Close } from "./masters.jsx";
import { I, kindIcon } from "./icons.jsx";
import { Chip } from "./Widgets.jsx";
import { BlockDetails, applyTheme } from "./views.jsx";
import { SizePicker } from "./systemViews.jsx";

const since = (iso) => clock(secs(iso, new Date()) || 0).replace(/^0/, "");
const name = (full) => full.split("/")[1];

// ------------------------------------------------------------------ what needs a look

/** Problems, worst first: [{ id, say, why, fix: [label, fn] }]. */
export function problems(g, nav) {
  const out = [];
  for (const b of g.blocks.values()) {
    if (b.type === "supabase" && b.st === "err") {
      const fed = g.links.filter((l) => l.from === b.id).map((l) => g.blocks.get(l.to)?.name).filter(Boolean);
      out.push({ id: b.id, say: fed[0] || b.name, why: b.words === "Paused" ? "Supabase is paused" : "Supabase isn't answering", fix: ["Look", () => nav.block(b.id, true)] });
    }
  }
  for (const p of S.projects.values()) {
    if (!p.loaded) continue;
    const m = model(p);
    if (m.state[0] === "err") out.push({ id: `r:${p.full}`, say: name(p.full), why: m.why || m.state[1], fix: ["Try again", () => sync([p.full])] });
  }
  for (const b of g.blocks.values()) {
    if ((b.type === "vercel" || b.type === "pages") && b.plain && b.st === "err") out.push({ id: b.id, say: b.name, why: "Last deploy failed", fix: ["Look", () => nav.block(b.id, true)] });
  }
  return out;
}

// ------------------------------------------------------------------ news

/** Recent moments across every project, newest first: [{ text, at }]. */
function news() {
  const out = [];
  for (const p of S.projects.values()) {
    if (p.lastDeploy) out.push({ text: `${name(p.full)} deployed`, at: p.lastDeploy });
    const r = p.runs?.[0];
    if (r?.status === "completed" && r.conclusion === "success") out.push({ text: `${name(p.full)} checked`, at: r.updated_at || r.created_at });
  }
  for (const i of S.repoInfo.values()) {
    const d = i.deploys?.find((x) => x.state === "success");
    if (d && !S.projects.has(i.full)) out.push({ text: `${name(i.full)} deployed`, at: d.at });
  }
  return out.filter((x) => Date.now() - new Date(x.at) < 86400000).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 3);
}

/** A line that shows "all up", and now and then lets recent news pass through. */
function Ticker({ rest }) {
  const [i, setI] = useState(-1);
  const [fade, setFade] = useState(false);
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => {
      const items = news();
      if (!items.length) return;
      setFade(true);
      setTimeout(() => { setI(n++ % items.length); setFade(false); }, 300);
      setTimeout(() => { setFade(true); setTimeout(() => { setI(-1); setFade(false); }, 300); }, 3600);
    }, 9000);
    return () => clearInterval(t);
  }, []);
  const items = news();
  const item = i >= 0 && items[i % items.length];
  return <span className={`muted tick${fade ? " out" : ""}`}>{item ? `${item.text} ${ago(item.at)}` : rest}</span>;
}

// ------------------------------------------------------------------ the pill

export function Pill({ g, ui, nav, phone }) {
  const projects = useMemo(() => projectsOf(g.blocks, g.links), [g]);
  const loaded = [...S.projects.values()].filter((p) => p.loaded);
  const busy = loaded.find((p) => model(p).running);
  const pr = problems(g, nav);
  const [step, setStep] = useState(0);
  const stop = (f) => (e) => { e.stopPropagation(); f(); };
  const account = (
    <Round label="Account" onClick={stop(() => nav.to("account"))}>
      {S.me?.avatar_url ? <img src={S.me.avatar_url} alt="" style={{ width: 40, height: 40, borderRadius: "50%", filter: "grayscale(1)" }} /> : <span className="t-note">{S.me?.login?.[0]?.toUpperCase()}</span>}
    </Round>
  );
  const search = <Round label="Search (⌘K)" onClick={stop(nav.home)}>{I.search}</Round>;
  let lead = I.mark, say_, end = null, track = false;
  if (S.note) {
    const st = S.note.state;
    if (st === "busy") lead = <Ring spin sm c="busy" />;
    if (st === "err") lead = <Ring sm c="err" />;
    say_ = <>{st === "ok" && <Dot st="ok" ping />}<span>{S.note.text}</span></>;
  } else if (pr.length) {
    // Problems come first, each with its fix; two or more step through.
    const p = pr[step % pr.length];
    lead = <Ring sm c="err" />;
    say_ = <><span>{p.say}</span>{!phone && <span className="muted">{p.why}</span>}</>;
    end = (
      <>
        <Btn onClick={stop(p.fix[1])}>{p.fix[0]}</Btn>
        {pr.length > 1 && <span className="step"><span className="t-note">{(step % pr.length) + 1} of {pr.length}</span><Round label="Next problem" onClick={stop(() => setStep((s) => s + 1))}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5l5 5-5 5" /></svg></Round></span>}
        {search}
      </>
    );
  } else if (busy) {
    const m = model(busy);
    lead = <Ring spin sm c="busy" />;
    say_ = <><span>Syncing {name(busy.full)}</span>{!phone && <span className="muted">{m.step}</span>}</>;
    end = <>{m.since && <span className="chip">{since(m.since)}</span>}{search}</>;
    track = true;
  } else if (S.scanning && !projects.length) {
    lead = <Ring spin sm />;
    say_ = <span>Looking through your repositories</span>;
  } else if (!projects.length && !g.blocks.size) {
    say_ = <span>Nothing here yet</span>;
  } else {
    const n = projects.length;
    const allUp = projects.every((p) => p.st === "ok");
    say_ = <><span>{n} project{n === 1 ? "" : "s"}</span>{!phone && <Ticker rest={allUp ? "all up" : `next check in ${clock((nextCheck() - Date.now()) / 1000)}`} />}</>;
    end = (
      <>
        <span className="pdots">{projects.slice(0, 12).map((p) => <button key={p.id} type="button" className={`pdot ${p.st}`} title={p.name} aria-label={`Go to ${p.name}`} onClick={stop(() => nav.block(p.lead, true))} />)}</span>
        {search}
      </>
    );
  }
  return (
    <div className="pill" onClick={nav.open} role="button" tabIndex={0} aria-label="Open the bar" onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && nav.open()}>
      <span className="lead">{lead}</span>
      <span className="say">{say_}</span>
      {end}
      <Round label="Add a block" onClick={stop(nav.add)}>{I.plus}</Round>
      {account}
      {track && <i className="track"><i /></i>}
    </div>
  );
}

// ------------------------------------------------------------------ one block: the strip

const A = ({ href, children, primary }) => <a className={`m-btn${primary ? "" : " quiet"}`} href={href} target="_blank" rel="noopener noreferrer">{children}</a>;

/** The few things you'd do with a block, the first one filled. */
function actions(b, g, nav) {
  const p = b.project && S.projects.get(b.project);
  const fed = (x) => g.links.some((l) => l.to === x.id && g.blocks.get(l.from)?.type === "supabase");
  const url = p?.loaded ? liveUrl(p) : b.info?.liveUrl;
  const out = [];
  const btn = (label, fn) => out.push({ label, fn });
  const link = (label, href) => href && out.push({ label, href });
  if (b.type === "framer") { link("View site", b.url); if (b.loose) btn("Connect to a repository", () => nav.newFrom(b, "repo")); }
  else if (b.type === "repo" && p) {
    const m = p.loaded && model(p);
    if (m?.state[0] === "err") { btn("Try again", () => sync([p.full])); link("Run log", p.runs?.[0]?.html_url); }
    else btn("Sync now", () => sync([p.full]));
    link("View site", url); link("GitHub", `https://github.com/${p.full}`);
  } else if (b.type === "repo") {
    link("GitHub", `https://github.com/${b.full}`);
    const h = g.blocks.get(`h:${b.full}`);
    if (b.info?.supabase && !(h && fed(h))) btn("Add its Supabase", () => nav.dataFor(h || b));
    btn("Copy a folder to…", () => nav.newFrom(b, "repo"));
  } else if (b.type === "vercel" || b.type === "pages") {
    link("View site", url || (b.sub && `https://${b.sub}`));
    if (b.project) btn("Add a domain", () => nav.newFrom(b, "domain"));
    else link("Deploys", `https://github.com/${b.full}/deployments`);
    if (!fed(b)) btn("Connect Supabase", () => nav.dataFor(b));
  } else if (b.type === "domain") {
    link("View site", `https://${b.domain}`);
  } else if (b.type === "supabase") {
    btn("Check now", () => { loadSupabase(b.ref, { usage: true }); say("Checking"); });
    link("Open in Supabase", `https://supabase.com/dashboard/project/${b.ref}`);
  }
  return out.slice(0, 3);
}

/** How a block is doing, in a few words. */
function words(b) {
  if (b.dataDown) return "Partly up";
  if (b.type === "repo" && b.m) return b.m.state[1];
  if (b.type === "repo") return b.info?.private ? "Private" : b.info?.loaded ? "Public" : "Loading";
  if (b.type === "supabase") return b.words;
  if (b.type === "vercel" || b.type === "pages") return b.st === "ok" ? "Live" : b.st === "err" ? "Needs a look" : b.st === "busy" ? "Deploying" : "Not live yet";
  return b.sub || "";
}

export function Strip({ g, ui, nav }) {
  const b = g.blocks.get(ui.sel);
  if (!b) return <div className="strip"><div className="r1"><span className="t-note">This block is gone.</span><Close onClick={nav.close} /></div></div>;
  const acts = actions(b, g, nav);
  const more = !!ui.more;
  return (
    <div className={`strip c-${KINDS[b.type].cat}${more ? " wide" : ""}`}>
      <div className="r1">
        <Chip type={b.type} />
        <span className="t-text clip">{b.name}</span>
        <span className="t-note kind">{KINDS[b.type].name}</span>
        <span className="st t-note"><Dot st={b.st} />{words(b)}</span>
        <Close onClick={nav.close} />
      </div>
      <div className="r2">
        {/* With More open, the details carry their own buttons; the quick ones step aside. */}
        {!more && acts.map((a, i) => (a.href ? <A key={a.label} href={a.href} primary={i === 0}>{a.label}</A> : <Btn key={a.label} quiet={i !== 0} onClick={a.fn}>{a.label}</Btn>))}
        <Btn quiet onClick={() => nav.to("block", { more: !more })}>{more ? "Less" : "More"}</Btn>
      </div>
      {more && <div className="strip-more"><BlockDetails b={b} g={g} nav={nav} ui={ui} /><SizePicker b={b} /></div>}
    </div>
  );
}

// ------------------------------------------------------------------ ⌘K: jump or act

const THEME_KEY = "framer-bridge:theme";

export function Palette({ g, nav, phone }) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const list = useRef(null);
  const items = useMemo(() => {
    const pr = problems(g, nav).map((p) => ({ sec: "Needs a look", type: g.blocks.get(p.id)?.type, t: `${p.say}: ${p.why[0].toLowerCase()}${p.why.slice(1)}`.replace(/: supabase/, ": Supabase"), n: p.fix[0], go: p.fix[1] }));
    const projects = projectsOf(g.blocks, g.links).map((p) => {
      const lead = g.blocks.get(p.lead);
      return { sec: "Projects", type: lead.type, st: p.st, t: p.name, n: `${p.blocks.length} systems`, go: () => nav.block(p.lead, true) };
    });
    const blocks = [...g.blocks.values()].map((b) => ({ sec: "Blocks", type: b.type, st: b.st, t: b.name, n: KINDS[b.type].name, go: () => nav.block(b.id, true) }));
    const dark = document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
    const acts = [
      ["Add a block", I.plus, nav.add],
      ["Check every site now", I.clock, () => { checkAll(); nav.close(); }],
      ["Add Supabase", I.data, () => nav.newAt(null, null, null, { allowed: ["supabase"], kind: "supabase" })],
      ["Activity", I.clock, () => nav.to("activity")],
      ["Account and connections", I.github, () => nav.to("account")],
      [dark ? "Light appearance" : "Dark appearance", I.mark, () => { const t = dark ? "light" : "dark"; store.set(THEME_KEY, t); applyTheme(t); nav.close(); }],
      ["Sign out", I.x, signOut],
    ].map(([t, icon, go]) => ({ sec: "Actions", icon, t, n: "", go }));
    const s = q.trim().toLowerCase();
    if (!s) return [...pr, ...projects, ...acts.slice(0, 3)];
    return [...pr, ...projects, ...blocks, ...acts].filter((x) => `${x.t} ${x.n}`.toLowerCase().includes(s)).slice(0, 14);
  }, [g, q]);
  const pick = (x) => x?.go();
  // Keep the highlighted row in view by scrolling the list only (scrollIntoView would
  // scroll the canvas behind it too).
  useEffect(() => {
    const l = list.current, el = l?.querySelector(".pal-item.on");
    if (!el) return;
    if (el.offsetTop < l.scrollTop) l.scrollTop = el.offsetTop - 30;
    else if (el.offsetTop + el.offsetHeight > l.scrollTop + l.clientHeight) l.scrollTop = el.offsetTop + el.offsetHeight - l.clientHeight;
  }, [hi]);
  const key = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => (h + 1) % Math.max(1, items.length)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => (h - 1 + items.length) % Math.max(1, items.length)); }
    if (e.key === "Enter") { e.preventDefault(); pick(items[Math.min(hi, items.length - 1)]); }
  };
  let last = "";
  return (
    <div className="pal">
      <label className="search">{I.search}<input value={q} onChange={(e) => { setQ(e.target.value); setHi(0); }} onKeyDown={key} placeholder="Jump to a project, a block or an action" autoFocus={!phone} aria-label="Search" autoComplete="off" /><kbd>esc</kbd></label>
      <div className="pal-list" role="listbox" ref={list}>
        {items.map((x, i) => {
          const head = x.sec !== last ? <p className="t-note pal-sec">{x.sec}</p> : null;
          last = x.sec;
          return (
            <div key={`${x.sec}:${x.t}:${i}`} style={{ display: "contents" }}>
              {head}
              <button type="button" role="option" aria-selected={i === hi} className={`pal-item${i === hi ? " on" : ""}`} onMouseEnter={() => setHi(i)} onClick={() => pick(x)}>
                {x.type ? <span className={`c-${KINDS[x.type].cat}`}><Chip type={x.type} /></span> : <span className="w-chip plain">{x.icon}</span>}
                <span className="t-text clip">{x.t}</span>
                <span className="t-note">{x.st && x.st !== "ok" && <Dot st={x.st} />}{x.n}</span>
              </button>
            </div>
          );
        })}
        {!items.length && <p className="t-note pal-sec">Nothing matches “{q}”.</p>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ a new block, waiting on the canvas

export function AddPill({ nav }) {
  return (
    <div className="pill">
      <span className="lead">{I.plus}</span>
      <span className="say"><span>New block</span><span className="muted">Choose what it is on the canvas</span></span>
      <Btn quiet onClick={nav.cancelNew}>Cancel</Btn>
    </div>
  );
}
