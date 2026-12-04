// The island at rest: the status pill, 40px tall with 4px inside, that sums up every
// project in a line: problems first with their fix, project dots, search (⌘K), add, and
// your account. Tapped, it opens Home (controls.jsx).

import { useEffect, useMemo, useState } from "react";
import { S, sync } from "../lib/bridge.js";
import { model } from "../lib/status.js";
import { projectsOf } from "../lib/graph.js";
import { ago, clock, nextCheck, secs } from "../lib/format.js";
import { Dot, Spin, Btn, Round } from "./masters.jsx";
import { I } from "./icons.jsx";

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
    if (m.state[0] === "err") out.push({ id: `r:${p.full}`, say: name(p.full), why: m.why || m.state[1], fix: ["Try again", () => { nav.block(`r:${p.full}`, true); sync([p.full]); }] });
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
  return <span className={`mu clip tick${fade ? " out" : ""}`}>{item ? `${item.text} ${ago(item.at)}` : rest}</span>;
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
    <button type="button" className="rnd av" aria-label="Account" title="Account" onClick={stop(() => nav.homeSection("connections"))}>
      {S.me?.avatar_url ? <img src={S.me.avatar_url} alt="" /> : <span className="s">{S.me?.login?.[0]?.toUpperCase()}</span>}
    </button>
  );
  let lead = <span className="mark">{I.mark}</span>, say_, end = null, track = false;
  if (S.note) {
    const st = S.note.state;
    lead = st === "busy" ? <Spin /> : <Dot st={st === "err" ? "err" : st === "ok" ? "ok" : "idle"} ping={st === "ok"} />;
    say_ = <span className="title clip">{S.note.text}</span>;
  } else if (pr.length) {
    // Problems come first, each with its fix; two or more step through.
    const p = pr[step % pr.length];
    lead = <Dot st="err" />;
    say_ = <><span className="title clip">{p.say}</span>{!phone && <span className="mu clip">{p.why}</span>}</>;
    end = (
      <>
        <Btn onClick={stop(p.fix[1])}>{p.fix[0]}</Btn>
        {pr.length > 1 && <span className="step"><span className="s mu">{(step % pr.length) + 1} of {pr.length}</span><Round label="Next problem" onClick={stop(() => setStep((s) => s + 1))}>{I.next}</Round></span>}
      </>
    );
  } else if (busy) {
    const m = model(busy);
    lead = <Spin />;
    say_ = <><span className="title clip">Syncing {name(busy.full)}</span>{!phone && <span className="mu clip">{m.step}</span>}</>;
    end = m.since && <button type="button" className="chip s" aria-label={`Timeline of ${name(busy.full)}'s sync`} title="Timeline" onClick={stop(() => nav.timeline(busy.full))}>{since(m.since)}</button>;
    track = true;
  } else if (S.scanning && !projects.length) {
    lead = <Spin />;
    say_ = <span className="title clip">Looking through your repositories</span>;
  } else if (!projects.length && !g.blocks.size) {
    say_ = <span className="title clip">Nothing here yet</span>;
  } else {
    const n = projects.length;
    const allUp = projects.every((p) => p.st === "ok");
    say_ = <><span className="title clip">{n} project{n === 1 ? "" : "s"}</span>{!phone && <Ticker rest={allUp ? "all up" : `next check in ${clock((nextCheck() - Date.now()) / 1000)}`} />}</>;
    end = <span className="pdots">{projects.slice(0, 12).map((p) => <button key={p.id} type="button" className={`pdot ${p.st}`} title={p.name} aria-label={`Go to ${p.name}`} onClick={stop(() => nav.block(p.lead, true))} />)}</span>;
  }
  return (
    <div className="pill" onClick={nav.open} role="button" tabIndex={0} aria-label="Open the bar" onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && nav.open()}>
      <span className="msg">{lead}{say_}</span>
      {end}
      <span className="sep" />
      <Round label="Search (⌘K)" onClick={stop(nav.home)}>{I.search}</Round>
      <Round label="Add a block" onClick={stop(nav.add)}>{I.plus}</Round>
      {account}
      {track && <i className="track"><i /></i>}
    </div>
  );
}

// ------------------------------------------------------------------ one block

/** How a block is doing, in a few words. */
export function words(b) {
  if (b.dataDown) return "Partly up";
  if (b.type === "repo" && b.m) return b.m.state[1];
  if (b.type === "repo") return b.info?.private ? "Private" : b.info?.loaded ? "Public" : "Loading";
  if (b.type === "supabase") return b.words;
  if (b.type === "vercel" || b.type === "pages") return b.st === "ok" ? "Live" : b.st === "err" ? "Needs a look" : b.st === "busy" ? "Deploying" : "Not live yet";
  return b.sub || "";
}
