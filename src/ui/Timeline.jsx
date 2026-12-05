// Timelines. Track is the master: lanes, one per system, each with its name; pills for
// work, as long as it took; dashed lines for waiting; joins that count in what a step waits
// for (2/2); marks for moments; and a now line. The dock holds a site's: Sync, one run
// step by step (live while it runs, a replay after), and Activity, its last six hours.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { S } from "../lib/bridge.js";
import { syncSpec, activitySpec, aiSpec, perSystem, doing, mmss } from "../lib/timeline.js";
import { allRuns, runTitle, runSecs, runState, week } from "../lib/ai.js";
import { dayFmt, ago } from "../lib/format.js";
import { Dot, Spin, Seg, Round, useNow } from "./masters.jsx";
import { I } from "./icons.jsx";

const LANE_H = 60, PAD_L = 24, PAD_R = 32;
const laneY = (l) => l * LANE_H + 42;

/** The width a track's inside has: its scroller's, at least 624. */
function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, Math.max(624, w - PAD_L - PAD_R)];
}

/** One timeline. now: where the now line is (and what's shown up to), or null for all of it. */
export function Track({ spec, now, width }) {
  const W = width, span = spec.t1 - spec.t0;
  const x = (t) => ((t - spec.t0) / span) * W;
  const live = now != null;
  const shown = (s) => !live || s <= now;
  const upto = (e) => (e == null ? now ?? spec.end : live ? Math.min(e, now) : e);
  const nowX = live ? x(now) : spec.nowAt != null ? x(spec.nowAt) : null;
  const jx = (j) => x(live && now < j.at ? now : j.at);
  const h = spec.lanes.length * LANE_H;
  const paths = [];
  const elbow = (key, x1, y1, x2, y2, cat) => {
    const r = Math.min(8, Math.abs(y2 - y1) / 2, Math.abs(x2 - x1) / 2), s = y2 > y1 ? 1 : -1;
    paths.push(<path key={key} stroke={`var(--k-${cat})`} d={`M${x1} ${y1}H${x2 - r}Q${x2} ${y1} ${x2} ${y1 + s * r}V${y2 - s * 12}`} />);
  };
  spec.waits.forEach((w, k) => {
    if (!shown(w.s)) return;
    const a = x(w.s), b = x(upto(w.e));
    if (b - a > 2) paths.push(<path key={`w${k}`} className="wait" stroke={`var(--k-${spec.lanes[w.lane].cat})`} d={`M${a} ${laneY(w.lane)}H${b}`} />);
  });
  spec.joins.forEach((j, k) => j.from.forEach((f, n) => {
    if ((live && f.t > now) || f.lane === j.lane) return;
    elbow(`j${k}${n}`, x(f.t), laneY(f.lane), jx(j), laneY(j.lane), spec.lanes[f.lane].cat);
  }));
  // Labels on marks step aside for the one before them.
  const lastLabel = {};
  return (
    <div className="tl-in" style={{ width: W + PAD_L + PAD_R }}>
      <div className="tl-axis">
        {spec.ticks.filter(([t]) => nowX == null || Math.abs(x(t) - nowX) > 36).map(([t, l]) => <span key={t} style={{ left: PAD_L + x(t) }}>{l}</span>)}
      </div>
      {spec.ticks.map(([t]) => <i key={t} className="tl-grid" style={{ left: PAD_L + x(t) }} />)}
      {spec.from != null && <i className="tl-before" style={{ left: PAD_L, width: x(spec.from) }} title="Older runs aren't loaded" />}
      <div className="tl-track" style={{ height: h, marginLeft: PAD_L, width: W }}>
        {spec.lanes.map((ln, i) => (
          <div key={ln.key} className={`tl-lane k-${ln.cat}`}>
            <span className="tl-nm"><span className="ic">{I[ln.icon]}</span><span>{ln.name}</span>{ln.note && <span className="mu clip">{ln.note}</span>}</span>
            {spec.marks.filter((m) => m.lane === i && shown(m.t)).map((m, k) => {
              const mx = x(m.t);
              const label = m.label && (lastLabel[i] == null || mx - lastLabel[i] > 96) ? m.label : null;
              if (label) lastLabel[i] = mx;
              return (
                <span key={k}>
                  <i className={`tl-mark${m.q ? " q" : ""}${m.o ? ` ${m.o}` : ""}`} style={{ left: mx }} title={m.label || ""} />
                  {label && <span className={`tl-mark-l${m.o ? ` ${m.o}` : ""}`} style={{ left: mx + 10 }}>{label}</span>}
                </span>
              );
            })}
            {spec.items.filter((it) => it.lane === i && shown(it.s)).sort((a, b) => a.s - b.s).map((it, k, all) => {
              const e = upto(it.e), run = (live && (it.e == null || it.e > now)) || (it.e == null && spec.running), w = Math.max(6, x(e) - x(it.s));
              const took = it.e != null ? mmss(it.e - it.s) : null;
              // Too short for its words: they go beside it, as far as the next pill.
              const fits = w >= it.label.length * 6.4 + 18;
              const room = (all[k + 1] ? x(all[k + 1].s) : W + PAD_R) - (x(it.s) + w) - 12;
              return (
                <span key={k}>
                  <span className={`tl-pill${run ? " run" : ""}${w < 40 ? " tight" : ""}${!run && it.o === "err" ? " fail" : ""}`} style={{ left: x(it.s), width: w }}
                    title={`${it.label}${took ? ` · ${took}` : ""}`} aria-label={`${ln.name}: ${it.label}${took ? `, ${took}` : run ? ", running" : ""}`}>
                    {fits || room < 40 ? (w > 56 ? it.label : "") : ""}{!run && it.o && w > 90 && <i className={`o ${it.o}`} />}
                  </span>
                  {!fits && room >= 40 && <span className={`tl-beside${!run && it.o === "err" ? " err" : ""}`} style={{ left: x(it.s) + w + 6, maxWidth: room }}>{it.label}</span>}
                </span>
              );
            })}
            {spec.joins.filter((j) => j.lane === i).map((j, k) => {
              if (live && now < Math.min(...j.from.map((f) => f.t))) return null;
              const got = j.from.filter((f) => !live || f.t <= now).length;
              return <span key={k} className={`tl-join${got === j.from.length ? " done" : ""}`} style={{ left: jx(j) }} title={`Waits for ${j.from.length}`}>{got}/{j.from.length}</span>;
            })}
          </div>
        ))}
        <svg className="tl-links" width={W} height={h}>{paths}</svg>
      </div>
      {nowX != null && <div className="tl-now" style={{ left: PAD_L + nowX }}><span>now</span></div>}
    </div>
  );
}

// ------------------------------------------------------------------ the dock

/** The toolbar sits above the dock: --dock-h is the dock's height. */
function useDockHeight(on) {
  const dock = useRef(null);
  useLayoutEffect(() => {
    const el = dock.current;
    if (!el) return;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty("--dock-h", `${el.offsetHeight + 12}px`));
    ro.observe(el);
    return () => { ro.disconnect(); document.documentElement.style.removeProperty("--dock-h"); };
  }, [on]);
  return dock;
}

/** The dock, over the bottom of the canvas: a site's timelines, or Claude's. */
export function TimelineDock(props) {
  return props.ui.timeline?.tab === "ai" ? <AiDock {...props} /> : <SiteDock {...props} />;
}

/** What each Claude account did: a lane each, a pill per run; this week below. */
function AiDock({ nav }) {
  const wall = useNow(1000);
  const [ref, width] = useWidth();
  const dock = useDockHeight(true);
  const accounts = allRuns();
  useLayoutEffect(() => { const el = ref.current; if (el) el.scrollLeft = el.scrollWidth; }, [width]);
  const spec = aiSpec(accounts, wall);
  const busy = accounts.map(({ a, d }) => ({ a, r: d?.runs?.find((r) => r.status !== "completed") })).find((x) => x.r);
  return (
    <section className="tl-dock k-ai" ref={dock} aria-label="Claude timeline">
      <div className="tl-hd">
        <div className="what">
          <span className="ic">{I.claude}</span><span className="title clip">Claude</span>
          {busy ? <Spin /> : <Dot st={accounts.some(({ d }) => d?.runs?.[0] && runState(d.runs[0]) === "err") ? "err" : "ok"} />}
          <span className="mu clip">{busy ? `${busy.a.name} is on ${runTitle(busy.r)}` : `Last ${spec.words}`}</span>
        </div>
        {busy && <span className="clock">{mmss(runSecs(busy.r))}<span className="mu">so far</span></span>}
        <Round className="tl-x" label="Close timeline" onClick={nav.closeTimeline}>{I.x}</Round>
      </div>
      <div className="tl-scroll" ref={ref}>
        {accounts.length ? <Track spec={spec} now={null} width={width} /> : <p className="tl-empty mu">Add a Claude block, and its runs show here.</p>}
      </div>
      <div className="tl-ft">
        <div className="hd"><span className="title">This week</span><span className="s mu">What GitHub reports. Tokens, and how much of each plan is left, aren't reported to GitHub, so they aren't shown.</span></div>
        <div className="usage k-ai">
          <div className="h">Account</div><div className="h wkc">Runs per day</div><div className="h n">Runs</div><div className="h n">Time</div>
          {accounts.map(({ a, d }) => {
            const w = week(d?.runs || [], wall), max = Math.max(1, ...w.per);
            return [
              <div key={`${a.id}n`}><span className="ic">{I.claude}</span><span className="clip">{a.name}</span></div>,
              <div key={`${a.id}w`} className="wkc"><span className="wk">{w.per.map((v, k) => <i key={k} className={v ? "" : "z"} style={{ height: `${v ? Math.max(15, (v / max) * 100) : 10}%` }} title={`${v} run${v === 1 ? "" : "s"}`} />)}</span></div>,
              <div key={`${a.id}r`} className="n">{w.n}</div>,
              <div key={`${a.id}t`} className="n">{mmss(w.secs)}</div>,
            ];
          })}
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ a site's, in the dock

/** Plays a finished run back: t goes from 0 to its end in about six seconds. */
function useReplay(end, key) {
  const [r, setR] = useState(null); // { t, playing }
  useEffect(() => setR(null), [key]);
  useEffect(() => {
    if (!r?.playing) return;
    let last = performance.now(), raf;
    const tick = (n) => {
      const dt = (n - last) / 1000; last = n;
      setR((v) => {
        if (!v?.playing) return v;
        const t = v.t + dt * Math.max(1, end / 6);
        return t >= end ? null : { ...v, t };
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [r?.playing, end]);
  return [r, setR];
}

function SyncFoot({ spec }) {
  const per = perSystem(spec);
  const total = spec.typical || spec.end || 1;
  return (
    <>
      <div className="hd"><span className="title">Time per system</span><span className="s mu">{spec.typical ? `Share of a typical ${mmss(spec.typical)} sync` : "Share of this run"}</span></div>
      <div className="legend">
        {per.map((ln) => (
          <div key={ln.key} className={`lg k-${ln.cat}`}>
            <span className="ic">{I[ln.icon]}</span><span className="clip">{ln.name}</span>
            <span className="bar"><i style={{ width: `${Math.min(100, (ln.secs / total) * 100)}%` }} /></span>
            <span className="n">{ln.secs ? mmss(ln.secs) : "–"}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function ActivityFoot({ spec }) {
  return (
    <>
      <div className="hd"><span className="title">Last 6 hours</span><span className="s mu">{spec.from != null ? "Shaded: before the oldest run GitHub gave back" : "Small dots are quiet checks that found nothing to do"}</span></div>
      <div className="legend">
        {spec.lanes.map((ln) => (
          <div key={ln.key} className={`lg two k-${ln.cat}`}><span className="ic">{I[ln.icon]}</span><span className="clip">{ln.name}</span><span className="n mu clip">{ln.sum}</span></div>
        ))}
      </div>
    </>
  );
}

/** A site's timelines, in the dock. */
function SiteDock({ ui, nav }) {
  const full = ui.timeline?.full;
  const p = S.projects.get(full);
  const tab = ui.timeline?.tab || "sync";
  // The chosen run, by its id, so it stays the same run when a newer one arrives; null
  // follows the latest. One that has left the list: the oldest still there.
  const [pick, setPick] = useState(null);
  const wall = useNow(250);
  const [ref, width] = useWidth();
  const dock = useDockHeight(!!p);
  const runs = p?.runs || [];
  const at = pick == null ? 0 : runs.findIndex((r) => r.id === pick);
  const i = at < 0 ? Math.max(0, runs.length - 1) : at;
  const run = runs[i];
  const spec = p?.loaded && run && tab === "sync" ? syncSpec(p, run, wall) : null;
  const [replay, setReplay] = useReplay(spec?.end || 0, run?.id);
  useEffect(() => setPick(null), [full]);
  // A narrow dock opens Activity at its newest end, where now is.
  useLayoutEffect(() => { const el = ref.current; if (el && tab === "activity") el.scrollLeft = el.scrollWidth; }, [tab, full, width]);
  if (!p) return null;
  const name = full.split("/")[1];
  const setTab = (t) => nav.timeline(full, t);
  const runAt = run && (run.run_started_at || run.created_at);

  let head, body, foot;
  if (tab === "activity") {
    const act = activitySpec(p, 6, wall);
    head = (
      <div className="what"><span className="ic">{I.repo}</span><span className="title clip">{name}</span><span className="mu clip">Activity · last 6 hours</span></div>
    );
    body = <Track spec={act} now={null} width={width} />;
    foot = <ActivityFoot spec={act} />;
  } else if (!spec) {
    head = <div className="what"><span className="ic">{I.repo}</span><span className="title clip">{name}</span><span className="mu clip">{p.loaded ? "No syncs yet" : "Reading from GitHub…"}</span></div>;
    body = <p className="tl-empty mu">{p.loaded ? "The first sync shows here, step by step." : ""}</p>;
  } else {
    const t = replay ? replay.t : spec.running ? spec.now : null;
    const words = spec.running ? doing(spec, spec.now) || "Waiting for the next step"
      : replay ? doing(spec, replay.t) || "Waiting for the next step"
      : spec.failed ? "Stopped. The live site kept the last good version." : spec.items.some((x) => x.lane === 2) ? `Shipped ${ago(runAt)}` : `No change · ${ago(runAt)}`;
    const st = spec.running || replay?.playing ? null : spec.failed ? "err" : "ok";
    head = (
      <>
        <div className="what">
          <span className="ic">{I.repo}</span><span className="title clip">{name}</span>
          {st ? <Dot st={st} /> : <Spin />}<span className="mu clip">{words}</span>
        </div>
        <span className="tl-runs">
          <Round label="Earlier run" disabled={i >= runs.length - 1} onClick={() => setPick(runs[i + 1].id)}>{I.back}</Round>
          <span className="s mu" title={dayFmt(runAt)}>{i === 0 ? (spec.running ? "Now" : "Latest") : dayFmt(runAt)}</span>
          <Round label="Later run" disabled={i === 0} onClick={() => setPick(i - 1 > 0 ? runs[i - 1].id : null)}>{I.next}</Round>
        </span>
        <span className="clock">{mmss(t ?? spec.end)}{spec.typical ? <span className="mu">/ {mmss(spec.typical)}</span> : spec.running ? <span className="mu">so far</span> : null}</span>
        {!spec.running && <Round label={replay?.playing ? "Pause" : replay ? "Play" : "Replay"} onClick={() => setReplay(replay ? { ...replay, playing: !replay.playing } : { t: 0, playing: true })}>{replay?.playing ? I.pause : I.play}</Round>}
      </>
    );
    body = <Track spec={spec} now={t} width={width} />;
    foot = <SyncFoot spec={spec} />;
  }
  return (
    <section className="tl-dock k-code" ref={dock} aria-label={`${name} timeline`}>
      <div className="tl-hd">
        {head}
        <Seg items={[["sync", "Sync"], ["activity", "Activity"]]} value={tab} onChange={setTab} label="Timeline" />
        <Round className="tl-x" label="Close timeline" onClick={nav.closeTimeline}>{I.x}</Round>
      </div>
      <div className="tl-scroll" ref={ref}>{body}</div>
      {foot && <div className="tl-ft">{foot}</div>}
    </section>
  );
}
