// The bar's views for what isn't the Framer pipeline: Supabase projects, repositories
// and hosting Bridge didn't set up, and the size picker every block has.

import { useEffect, useState } from "react";
import { S, say, changed, addData, removeData, setImpact, setSize, removeWire } from "../lib/bridge.js";
import { supa, loadSupabase, loadRepo, supaState, supaUses, hasSupabaseToken, setSupabaseToken, SERVICE } from "../lib/systems.js";
import { KINDS, defaultSize } from "../lib/graph.js";
import { ago, host } from "../lib/format.js";
import { Dot, Ring, Btn, Btns, Link, Widget, Stat, Props, PropText, PropValue, Rows, Pick, Tabs } from "./masters.jsx";
import { I } from "./icons.jsx";

const Note = ({ children, style }) => <p className="t-note" style={{ padding: "0 10px", ...style }}>{children}</p>;
const Err = ({ children }) => (children ? <p className="t-note err-text" style={{ padding: "0 10px" }} role="alert">{children}</p> : null);

const SIZE_NAMES = { s: "Small", m: "Medium", l: "Large" };
/** How big the block is on the canvas. */
export function SizePicker({ b }) {
  const sizes = KINDS[b.type].sizes;
  if (sizes.length < 2) return null;
  return <Props><PropValue k="Size on the canvas"><Tabs items={sizes.map((x) => [x, SIZE_NAMES[x]])} value={b.size} onChange={(v) => setSize(b.id, v, defaultSize(b))} label="Size" /></PropValue></Props>;
}

/** The Supabase access token, kept in this browser. */
export function SupabaseConnect({ onDone }) {
  const [t, setT] = useState("");
  const [, bump] = useState(0);
  if (hasSupabaseToken()) {
    return <Props><PropValue k="Supabase" lead={<span style={{ color: "var(--muted)", display: "grid" }} className="sm-icon">{I.data}</span>}><span className="muted" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Dot st="ok" />Connected <button type="button" className="copy" onClick={() => { setSupabaseToken(null); bump((x) => x + 1); }}>Forget</button></span></PropValue></Props>;
  }
  const save = () => {
    const v = t.trim();
    if (!v) return;
    if (!v.startsWith("sbp_")) return say("A Supabase access token starts with sbp_", "err");
    setSupabaseToken(v); setT(""); bump((x) => x + 1); say("Supabase connected"); onDone?.();
  };
  return (
    <>
      <Props><PropText k="Supabase token" type="password" value={t} onChange={setT} placeholder="sbp_… paste to connect" onEnter={save} name="supabase-token" /></Props>
      <Note>Create one at <a href="https://supabase.com/dashboard/account/tokens" target="_blank" rel="noopener noreferrer">supabase.com/dashboard/account/tokens</a>. It stays in this browser; Bridge only reads status and counts with it. {t && <button type="button" className="copy" onClick={save}>Save</button>}</Note>
    </>
  );
}

/** Pick one of your Supabase projects for a new block; the one named like the app first. */
export function SupabasePick({ to, nav, g }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState("");
  const [, bump] = useState(0);
  const target = to && g.blocks.get(to);
  const load = () => { setErr(""); supa("projects").then(setList, (e) => setErr(e.message)); };
  useEffect(() => { if (hasSupabaseToken()) load(); }, []);
  if (!hasSupabaseToken()) {
    return (
      <>
        <Note style={{ paddingTop: 4 }}>Bridge reads your Supabase projects with an access token.</Note>
        <SupabaseConnect onDone={() => { bump((x) => x + 1); load(); }} />
      </>
    );
  }
  const name = (target?.full || target?.name || "").split("/").pop().toLowerCase();
  const sorted = (list || []).slice().sort((a, b) => (b.name.toLowerCase() === name) - (a.name.toLowerCase() === name));
  const pick = (p) => {
    addData(p, to);
    say(target ? `${p.name} now feeds ${target.name}` : `Added ${p.name}`);
    loadSupabase(p.ref, { usage: true });
    nav.block(`s:${p.ref}`);
  };
  return (
    <>
      {target && <Note style={{ paddingTop: 4 }}>Which Supabase project does {target.name} use?</Note>}
      <div className="stack">
        {!list && !err && <Note>Loading your projects…</Note>}
        {sorted.map((p) => {
          const on = S.data.some((d) => d.ref === p.ref);
          return <Pick key={p.ref} icon={I.data} note={`${p.status === "ACTIVE_HEALTHY" ? "Healthy" : p.status === "INACTIVE" ? "Paused" : p.status.toLowerCase().replace(/_/g, " ")} · ${p.region}${on ? " · on the canvas" : ""}`} onClick={() => pick(p)}>{p.name}</Pick>;
        })}
        {list && !list.length && <Note>No projects on this Supabase account.</Note>}
      </div>
      <Err>{err}</Err>
    </>
  );
}

/** A Supabase project: whether it's answering, what it's used for, and what stops if it stops. */
export function SupabaseBlock({ b, nav, Connected, g }) {
  const s = b.s;
  const [st, words] = supaState(s);
  const [impact, setImpact_] = useState(b.impact || "");
  const [checking, setChecking] = useState(false);
  const check = async () => { setChecking(true); await loadSupabase(b.ref, { usage: true }); setChecking(false); };
  const svc = new Map((s?.health?.services || []).map((x) => [x.name, x.healthy]));
  const rows = supaUses(s).map((r) => ({ key: r.key, st: st === "err" && !svc.size ? "" : r.bad ? "busy" : svc.get(r.service) === false ? "err" : "ok", title: r.title, note: r.more ? `${r.note} · ${r.more}` : r.note }));
  const feeds = g.links.filter((l) => l.from === b.id).map((l) => g.blocks.get(l.to)).filter(Boolean);
  const saveImpact = () => { if (impact !== (b.impact || "")) { setImpact(b.ref, impact.trim()); say("Saved"); } };
  if (!hasSupabaseToken()) return <><Note>Connect Supabase to see this project.</Note><SupabaseConnect onDone={() => { loadSupabase(b.ref, { usage: true }); changed(); }} /></>;
  return (
    <>
      {st === "err" && (
        <Widget label={words} className="alert">
          <p style={{ marginTop: 8 }}>{b.impact || "Anything that reads or writes its data stops until it's back."}</p>
          {feeds.length > 0 && <p className="t-note" style={{ marginTop: 8 }}>{feeds.map((f) => f.name).join(", ")} {feeds.length === 1 ? "stays" : "stay"} up, but can't reach their data.</p>}
          {words === "Paused" && <p className="t-note" style={{ marginTop: 8 }}>Supabase pauses free projects after a week without use. Restore it on Supabase; it takes a few minutes.</p>}
        </Widget>
      )}
      <div className="grid2">
        <Stat label="Status" figure={words} note={s?.checkedAt ? `Checked ${ago(s.checkedAt)} · every minute` : "Checking"} icon={I.clock} />
        <Stat label="People" figure={s?.usage ? String(s.usage.users) : "–"} note={s?.usage ? `${s.usage.active7} this week · ${s.usage.new7} new` : ""} icon={I.data} />
      </div>
      {rows.length > 0 && <Widget label="What it's used for"><div style={{ marginTop: 10 }}><Rows items={rows} /></div></Widget>}
      {s?.health?.services?.length > 0 && st !== "ok" && <Note>{s.health.services.map((x) => `${SERVICE[x.name] || x.name}: ${x.healthy ? "answering" : "not answering"}`).join(" · ")}</Note>}
      <Props><PropText k="If it stops" value={impact} onChange={setImpact_} onEnter={saveImpact} placeholder="What stops working, in a line" name="impact" /></Props>
      <Note>Shown on the canvas when it isn't answering, so you know what's affected. {impact !== (b.impact || "") && <button type="button" className="copy" onClick={saveImpact}>Save</button>}</Note>
      {Connected}
      {!feeds.length && <Note>Drag its dot to the hosting block of the app that uses it.</Note>}
      <Btns>
        <Btn onClick={check} disabled={checking}>{checking ? "Checking…" : "Check now"}</Btn>
        <Link href={`https://supabase.com/dashboard/project/${b.ref}`}>Open in Supabase</Link>
        {feeds.map((f) => <Btn key={f.id} quiet onClick={() => removeWire(b.id, f.id)}>Disconnect {f.name}</Btn>)}
        <Btn quiet onClick={() => { removeData(b.ref); nav.home(); }}>Remove block</Btn>
      </Btns>
      {s?.err && <Err>{s.err}</Err>}
    </>
  );
}

/** What a repository is: its version, last push, and whether it uses Supabase. */
export function RepoFacts({ b, g, nav }) {
  const i = b.info;
  if (!i?.loaded) return <Widget><div className="busy-note"><Ring spin /><p>Reading {b.full} from GitHub…</p></div></Widget>;
  const host_ = g.blocks.get(`h:${b.full}`);
  const wired = host_ && g.links.some((l) => l.to === host_.id && g.blocks.get(l.from)?.type === "supabase");
  return (
    <>
      <div className="grid2">
        <Stat label={i.version ? "Version" : "Last push"} figure={i.version || ago(i.pushedAt)} note={i.version ? `Pushed ${ago(i.pushedAt)}` : i.sha} icon={I.repo} />
        <Stat label="Hosting" figure={i.host === "vercel" ? "Vercel" : i.host === "pages" ? "GitHub Pages" : "None"} note={i.liveUrl ? host(i.liveUrl) : "No production deploys found"} icon={I.globe} />
      </div>
      {i.message && <Note>Latest: {i.message}</Note>}
      {i.supabase && !wired && (
        <Widget label="Uses Supabase" icon={I.data}>
          <p style={{ marginTop: 8 }}>Add its Supabase project as a block to see what it's used for, and whether it's answering.</p>
          <div style={{ marginTop: 14 }}><Btns><Btn onClick={() => (host_ ? nav.dataFor(host_) : nav.dataFor(b))}>Add its Supabase</Btn></Btns></div>
        </Widget>
      )}
    </>
  );
}

/** Hosting Bridge didn't set up: its deploys, as GitHub records them. */
export function PlainHost({ b, g, nav, Connected }) {
  const i = b.info;
  const wired = g.links.some((l) => l.to === b.id && g.blocks.get(l.from)?.type === "supabase");
  const rows = (i?.deploys || []).slice(0, 8).map((d) => ({ key: d.id, st: d.state === "success" ? "ok" : ["failure", "error"].includes(d.state) ? "err" : d.state === "inactive" ? "" : "busy", title: d.state === "success" ? "Deployed" : d.state === "inactive" ? "Replaced by a newer deploy" : d.state[0].toUpperCase() + d.state.slice(1), note: d.sha, end: ago(d.at) }));
  const url = i?.liveUrl || i?.deploys?.find((d) => d.state === "success")?.url;
  return (
    <>
      {b.dataDown && <Widget label={`Up, but ${b.dataDown} isn't answering`} className="alert"><p style={{ marginTop: 8 }}>The site loads; anything that needs its data doesn't work until it's back.</p></Widget>}
      <Stat label="Serving at" figure={url ? host(url) : "–"} note={b.st === "ok" ? "Live" : b.st === "err" ? "Last deploy failed" : "Deploying"} icon={I.globe} />
      {rows.length > 0 && <Widget label="Deploys"><div style={{ marginTop: 10 }}><Rows items={rows} /></div></Widget>}
      {Connected}
      <Btns>
        {url && <Link href={url} quiet={false}>View site</Link>}
        <Link href={`https://github.com/${b.full}/deployments`}>All deploys</Link>
        {!wired && <Btn quiet onClick={() => nav.dataFor(b)}>Connect Supabase</Btn>}
        <Btn quiet onClick={() => loadRepo(b.full)}>Check now</Btn>
      </Btns>
    </>
  );
}

/** An address that comes with hosting Bridge didn't set up. */
export function PlainDomain({ b, Connected }) {
  return (
    <>
      <Stat label="Address" figure={b.dataDown ? "Partly up" : b.st === "ok" ? "Answering" : "Not answering"} note={b.dataDown ? `${b.dataDown} isn't answering, so parts that need data are down` : "Set on the repository's homepage"} icon={I.domain} />
      {Connected}
      <Btns><Link href={`https://${b.domain}`} quiet={false}>View site</Link></Btns>
    </>
  );
}
