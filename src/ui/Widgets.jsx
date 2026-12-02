// What each block shows on the canvas, at each size. Small answers one question (is it
// up, and the one number that matters), medium adds the trend under it, large adds a row
// for everything the system is used for. The colour is the kind of system; green, amber
// and red only ever mean health.

import { useLayoutEffect, useRef } from "react";
import { S } from "../lib/bridge.js";
import { KINDS } from "../lib/graph.js";
import { pub, onVercel, liveUrl } from "../lib/status.js";
import { supaUses, DAYS, perDay } from "../lib/systems.js";
import { short, host } from "../lib/format.js";
import { Dot } from "./masters.jsx";
import { kindIcon } from "./icons.jsx";

// ------------------------------------------------------------------ masters

/** Chip: the kind of system, in its colour. */
export const Chip = ({ type }) => <span className="w-chip">{kindIcon(type)}</span>;

const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const POOLS = { d: "0123456789", a: "abcdefghijklmnopqrstuvwxyz" };
/**
 * Changes el's text to `to` the way a ledger does: only the characters that changed
 * flick through a few others, settling left to right on a soft block in `tone`, which
 * then fades back to plain text.
 */
export function switchText(el, to, tone) {
  const from = el.dataset.v ?? el.textContent;
  el.dataset.v = to;
  if (from === to) return;
  if (reduce()) { el.textContent = to; return; }
  const n = Math.max(from.length, to.length), a = from.padStart(n), b = to.padStart(n);
  const changed = [...b].map((c, i) => c !== a[i]);
  const first = changed.indexOf(true), last = changed.lastIndexOf(true);
  if (tone) el.style.setProperty("--tone", tone); else el.style.removeProperty("--tone");
  clearTimeout(el._sw);
  const hl = document.createElement("span");
  hl.className = "hl on";
  el.replaceChildren(b.slice(0, first).trimStart(), hl, b.slice(last + 1));
  let step = 0;
  const tick = () => {
    step++;
    let s = "";
    for (let i = first; i <= last; i++) {
      const pool = /\d/.test(b[i]) ? POOLS.d : /[a-z]/i.test(b[i]) ? POOLS.a : null;
      s += !changed[i] || !pool || step >= 2 + (i - first) ? b[i] : pool[(Math.random() * pool.length) | 0];
    }
    hl.textContent = s.replace(/^ +/, "");
    if (step <= 2 + (last - first)) el._sw = setTimeout(tick, 55);
    else el._sw = setTimeout(() => hl.classList.remove("on"), 380);
  };
  tick();
}

/** Switch: a figure that switches like a ledger when it changes, and once as it appears. */
export function Sw({ children, tone, className = "t-figure" }) {
  const ref = useRef(null);
  const v = String(children ?? "");
  const shown = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!shown.current) {
      shown.current = true;
      el.dataset.v = v.replace(/\d/g, "0").replace(/[a-z]/gi, " ");
      el.textContent = /\d/.test(v) && !reduce() ? el.dataset.v : v;
      if (/\d/.test(v)) setTimeout(() => switchText(el, v, tone), 200);
      else el.dataset.v = v;
      return;
    }
    switchText(el, v, tone);
  }, [v]);
  return <span ref={ref} className={`sw ${className}`} />;
}

/** Bars: counts per day, oldest first. */
export function Bars({ values }) {
  const max = Math.max(1, ...values);
  return <div className="w-bars" aria-hidden="true">{values.map((n, i) => <i key={i} className={n ? "" : "z"} style={{ height: n ? `${Math.max(8, (n / max) * 100)}%` : 6 }} />)}</div>;
}

/** Spark: a total over time, with its latest value marked. */
export function Spark({ values, w = 400, h = 52 }) {
  if (!values?.length) return null;
  const lo = Math.min(...values), hi = Math.max(...values);
  const x = (i) => 4 + (i / Math.max(1, values.length - 1)) * (w - 8), y = (n) => h - 4 - ((n - lo) / (hi - lo || 1)) * (h - 8);
  const d = values.map((n, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(n).toFixed(1)}`).join("");
  return (
    <svg className="w-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path className="ar" d={`${d}L${x(values.length - 1)} ${h}L${x(0)} ${h}Z`} />
      <path className="ln" d={d} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Meter: how full, like a battery. */
export const Meter = ({ value }) => <span className="w-meter"><i style={{ width: `${Math.min(100, Math.max(2, value * 100))}%` }} /></span>;

/** Use row: one thing a system is used for, with its own light. */
export const Use = ({ st, title, note, meter }) => (
  <div className="w-use"><Dot st={st} /><span className="t-text clip">{title}</span><span className="t-note">{note}{meter != null && <Meter value={meter} />}</span></div>
);

// ------------------------------------------------------------------ opened up
// A canvas widget given more room, for the island's sections: the same header row (a
// chip in the kind's colour, a label, a light at the end), figures with their notes,
// use rows with health lights, and the same charts.

const cx = (...c) => c.filter(Boolean).join(" ");

/**
 * Panel: a widget opened up. type: a kind for its chip; icon: a grey icon instead.
 * label: the header's words; end: at the header's end (a Status, a count). figure + note:
 * the one figure it shows, switching like a ledger. tone "err" tints it.
 */
export function Panel({ type, icon, label, end, figure, note, tone, className, children }) {
  return (
    <div className={cx("m-panel", tone, className)}>
      {(type || icon || label || end) && (
        <div className="w-hd">
          {type ? <Chip type={type} /> : icon ? <span className="w-chip plain">{icon}</span> : null}
          {label && <span className="t-note clip">{label}</span>}
          {end != null && <span className="end t-note">{end}</span>}
        </div>
      )}
      {figure != null && <div className="w-fig"><Sw>{figure}</Sw>{note && <span className="t-note clip">{note}</span>}</div>}
      {children}
    </div>
  );
}

/**
 * Lines: use rows with room for a second line. Each: st (a light; leave it out for none),
 * title (href opens it elsewhere, onClick goes there here), note under it, end at the
 * right (a time, or an Inline button). empty: said when there are none.
 */
export const Lines = ({ items, empty }) => (
  <div className="w-lines">
    {items.map((r, i) => (
      <div className="w-line" key={r.key ?? i}>
        {r.st !== undefined ? <Dot st={r.st} /> : <i />}
        <div className="t">
          <span className="t-text clip">
            {r.href ? <a href={r.href} target="_blank" rel="noopener noreferrer">{r.title}</a>
              : r.onClick ? <button type="button" className="w-go" onClick={r.onClick}>{r.title}</button> : r.title}
          </span>
          {r.note && <span className="t-note">{r.note}</span>}
        </div>
        {r.end != null && r.end !== "" && <span className="end t-note">{r.end}</span>}
      </div>
    ))}
    {!items.length && empty && <p className="t-note w-empty">{empty}</p>}
  </div>
);

/** Figs: figures side by side, each over its note. items: [[figure, note]]. */
export const Figs = ({ items }) => (
  <div className="w-figs">
    {items.map(([f, n], i) => <div key={i}><Sw>{f}</Sw><span className="t-note clip">{n}</span></div>)}
  </div>
);

/** Health word tones: switching to a health word flashes in its health colour. */
const TONE = { ok: "var(--ok)", busy: "var(--busy)", err: "var(--err)" };

// ------------------------------------------------------------------ faces

function Head({ b, label }) {
  return <div className="w-hd"><Chip type={b.type} /><span className="t-note clip">{label || KINDS[b.type].name}</span><Dot st={b.st} /></div>;
}
const Fig = ({ value, note, tone }) => <div className="w-fig"><Sw tone={tone}>{value}</Sw>{note && <span className="t-note clip">{note}</span>}</div>;
const Foot = ({ children }) => <div className="w-foot t-note">{children}</div>;

function FramerFace({ b }) {
  const p = b.projects.map((f) => S.projects.get(f)).find((x) => x?.report) || S.projects.get(b.projects[0]);
  const r = p && pub(p.report);
  return (
    <>
      <Head b={b} label="Framer" />
      <p className="t-text clip w-name">{b.name}</p>
      {b.loose ? <Fig value="–" note="not connected yet" /> : <Fig value={r?.publishedAt ? short(r.publishedAt) : "–"} note={r?.publishedAt ? "since the last publish" : "waiting for the first export"} />}
      {b.size !== "s" && p?.report && <p className="t-note">{p.report.pages.length} pages · {r?.cmsCollections ?? 0} CMS collections</p>}
      <Foot><span className="clip">{b.sub}</span></Foot>
    </>
  );
}

const STEP_NAMES = ["Check", "Export", "Deploy", "Live"];

function SiteRepoFace({ b }) {
  const p = S.projects.get(b.project), m = b.m;
  const run = p?.runs?.[0];
  const steps = m ? [m.source, m.export, m.deploy, m.live] : null;
  const rows = m && [
    [m.source, "Framer site", m.source === "err" ? "Couldn't reach it" : p.paused ? "Paused" : "Watching"],
    [m.export, "Export", m.export === "busy" ? "Exporting" : m.export === "err" ? "Failed" : p.report ? `${p.report.pages.length} pages` : "Not yet"],
    [m.deploy, "Deploy", m.deploy === "busy" ? "Deploying" : m.deploy === "err" ? "Failed" : onVercel(p) ? "Vercel" : "GitHub Pages"],
    [m.live, "Live site", m.live === "ok" ? host(liveUrl(p)) : m.live === "err" ? "Not answering" : "Not yet"],
  ];
  return (
    <>
      <Head b={b} label="GitHub" />
      <p className="t-text clip w-name">{b.name}</p>
      <Fig value={run ? short(run.run_started_at || run.created_at) : "–"} note={run ? "since the last sync" : "no syncs yet"} />
      {b.size !== "s" && p?.runs && <Bars values={perDay(p.runs.map((r) => r.created_at))} />}
      {b.size === "l" && rows && <div className="w-uses">{rows.map(([st, t, n]) => <Use key={t} st={st === "idle" ? "" : st} title={t} note={n} />)}</div>}
      <Foot>
        {steps && <span className="w-steps" title={STEP_NAMES.map((n, i) => `${n}: ${steps[i]}`).join(", ")}>{steps.map((s, i) => <Dot key={i} st={s} />)}</span>}
        <span className="clip">{m ? m.state[1] : "Loading"}</span>
      </Foot>
    </>
  );
}

function RepoFace({ b }) {
  const i = b.info;
  const version = i?.version;
  return (
    <>
      <Head b={b} label="GitHub" />
      <p className="t-text clip w-name">{b.name}</p>
      <Fig value={!i?.loaded ? "–" : version || short(i.pushedAt)} note={!i?.loaded ? "" : version ? "version" : "since the last push"} />
      {b.size !== "s" && i?.message && <p className="t-note clip">{i.message}</p>}
      {b.size === "l" && i?.loaded && (
        <div className="w-uses">
          <Use st={i.host ? "ok" : ""} title="Hosting" note={i.host === "vercel" ? "Vercel" : i.host === "pages" ? "GitHub Pages" : "Not hosted"} />
          <Use st={i.supabase ? "ok" : ""} title="Data" note={i.supabase ? "Uses Supabase" : "None found"} />
          <Use st="" title="Visibility" note={i.private ? "Private" : "Public"} />
        </div>
      )}
      <Foot><span className="clip">{i?.loaded ? (version ? `Pushed ${short(i.pushedAt)} ago` : i.private ? "Private" : "Public") : b.sub}</span>{i?.sha && <span>{i.sha}</span>}</Foot>
    </>
  );
}

function HostFace({ b }) {
  const i = b.info;
  const deploys = i?.deploys || [];
  const days = (b.perDay || []).reduce((a, n) => a + n, 0);
  const failed = deploys.filter((d) => ["failure", "error"].includes(d.state)).length;
  const word = b.dataDown ? "Partly" : b.st === "ok" ? "Live" : b.st === "err" ? "Down" : b.st === "busy" ? "Deploying" : "–";
  const last = deploys[0];
  return (
    <>
      <Head b={b} label={KINDS[b.type].name} />
      {b.size === "s" ? (
        <>
          <p className="t-text clip w-name">{b.name}</p>
          <Fig value={word} tone={TONE[b.st]} />
        </>
      ) : (
        <>
          <Fig value={String(days)} note={days ? `deploys in ${DAYS} days${failed ? `, ${failed} failed` : ", all succeeded"}` : "deploys in two weeks"} />
          <Bars values={b.perDay || Array(DAYS).fill(0)} />
        </>
      )}
      <Foot><span className="clip">{b.dataDown ? `Up, but ${b.dataDown} isn't answering` : b.size !== "s" && last ? `Last deploy ${short(last.at)} ago${i?.message && last.sha === i.sha ? `: ${i.message}` : ""}` : b.sub}</span></Foot>
    </>
  );
}

function DomainFace({ b }) {
  const word = b.dataDown ? "Partly" : b.st === "ok" ? "Up" : b.st === "busy" ? "…" : b.st === "err" ? "Elsewhere" : "Not set";
  return (
    <>
      <Head b={b} label="Address" />
      <p className="t-text w-name w-addr">{b.name}</p>
      <Fig value={word} tone={TONE[b.st]} />
      <Foot><span className="clip">{b.dataDown ? "Parts that need data are down" : b.sub}</span></Foot>
    </>
  );
}

function SupabaseFace({ b }) {
  const s = b.s, u = s?.usage, region = s?.health?.region;
  const uses = supaUses(s);
  const svc = new Map((s?.health?.services || []).map((x) => [x.name, x.healthy]));
  const useSt = (r) => (b.st === "err" ? (svc.get(r.service) === true ? "ok" : svc.size ? "err" : "") : r.bad ? "busy" : svc.get(r.service) === false ? "err" : "ok");
  const down = b.st === "err";
  return (
    <>
      <Head b={b} label={`Supabase${region ? ` · ${region}` : ""}`} />
      <p className="t-text clip w-name">{b.name}</p>
      {u ? <Fig value={String(u.users)} note={u.users ? `${u.users === 1 ? "person" : "people"}, ${u.new7} new this week` : "no one signs in here"} /> : <Fig value={b.words === "Checking" ? "…" : "–"} note={b.words} tone={TONE[b.st]} />}
      {b.size !== "s" && !down && u?.daily && <Spark values={u.daily} />}
      {b.size !== "s" && down && <p className="w-impact t-note"><b>{b.words}.</b> {b.impact || "Anything that reads or writes its data stops until it's back."}</p>}
      {b.size === "l" && <div className="w-uses">{uses.slice(0, down ? 4 : 5).map((r) => <Use key={r.key} st={useSt(r)} title={r.title} note={r.note} meter={r.meter} />)}</div>}
      {b.size === "s" && <Foot><span className="clip">{b.words}</span></Foot>}
    </>
  );
}

/** The face of block b at its size. */
export function Face({ b }) {
  if (b.type === "framer") return <FramerFace b={b} />;
  if (b.type === "repo") return b.project ? <SiteRepoFace b={b} /> : <RepoFace b={b} />;
  if (b.type === "vercel" || b.type === "pages") return <HostFace b={b} />;
  if (b.type === "domain") return <DomainFace b={b} />;
  if (b.type === "supabase") return <SupabaseFace b={b} />;
  return null;
}
