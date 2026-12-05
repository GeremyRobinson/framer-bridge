// The tour: Bridge shown the way a keynote shows a new OS. Every piece on it is the app's
// own masters (cards, the pill, the timeline, tiles, search, buttons), live and in motion,
// with made-up projects. Nothing here talks to GitHub.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Card, Compact, CardFig, Insets, Inset, LastRun, Chart, Tile, Dot, Spin, Btn, Round, Sw, Search, Item, Stat } from "../ui/masters.jsx";
import { Track } from "../ui/Timeline.jsx";
import { Mark } from "../ui/brand.jsx";
import { I } from "../ui/icons.jsx";

const APP = "./";
const mmss = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------------ motion helpers

/** True once the element has come into view (for things that play in once). */
function useInView(ref, threshold = 0.3) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setOn(true); }, { threshold });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return on;
}
/** True while any of the element is on screen: loops pause when it isn't. */
function useVisible(ref) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setOn(e.isIntersecting), { rootMargin: "80px 0px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return on;
}
/**
 * How far through a tall (sticky) section the page has scrolled, written straight to the
 * section as a CSS variable (--p, and whatever `map` adds), so scrolling never re-renders.
 */
function useScrollVars(ref, map = (p) => ({ "--p": p })) {
  // Before the first paint, so a page reloaded half-way down opens in the right pose.
  useLayoutEffect(() => {
    let raf;
    const f = () => {
      const el = ref.current, r = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - innerHeight)));
      for (const [k, v] of Object.entries(map(p))) el.style.setProperty(k, v);
    };
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(f); };
    addEventListener("scroll", on, { passive: true }); addEventListener("resize", on); f();
    return () => { removeEventListener("scroll", on); removeEventListener("resize", on); cancelAnimationFrame(raf); };
  }, []);
}
/** Seconds into a loop of `ms`, while `on`, redrawn only `fps` times a second. */
function useLoop(ms, on = true, fps = 30) {
  const [t, setT] = useState(0);
  const start = useRef(null);
  useEffect(() => {
    if (!on || still()) { if (still()) setT(ms / 2000); return; }
    let raf, last = -1;
    start.current ??= performance.now();
    const f = (n) => {
      const v = ((n - start.current) % ms) / 1000, frame = Math.floor(v * fps);
      if (frame !== last) { last = frame; setT(v); }
      raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [ms, on, fps]);
  return t;
}
/**
 * A scene drawn at a fixed width, scaled down to fit narrower screens, but never below
 * `min`: past that it stays readable and scrolls sideways. Just short of fitting, it
 * uses the page's side margins instead ("snug"), so a tablet doesn't scroll for 10px.
 */
function Fit({ w, children, className, min = 0.62, center }) {
  const out = useRef(null), inn = useRef(null);
  const [s, setS] = useState({ k: 1, h: 0, mode: "" });
  useLayoutEffect(() => {
    // Measured from the section, never from this box: this box's own width follows what
    // is decided here, and measuring it fed the answer back in, so at some widths the
    // scene flipped between two sizes on every frame and shook the page beneath it.
    const host = out.current.parentElement;
    const f = () => {
      const full = host.clientWidth, room = Math.min(1240, full - 48);
      let k = Math.max(min, Math.min(1, room / w)), mode = "";
      if (w * k > room + 0.5) {
        const snug = Math.min(min, (full - 16) / w);
        if (snug >= min * 0.94) { k = snug; mode = "snug"; } else mode = "wide";
      }
      const h = Math.round(inn.current.offsetHeight * k);
      setS((p) => (p.k === k && p.h === h && p.mode === mode ? p : { k, h, mode }));
    };
    const ro = new ResizeObserver(f); ro.observe(host); ro.observe(inn.current); f();
    return () => ro.disconnect();
  }, [w, min]);
  const wide = s.mode === "wide";
  // A scene that scrolls sideways can start at its middle.
  useEffect(() => { const el = out.current; if (center && wide) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2; }, [wide]);
  return (
    <div ref={out} className={`t-fit ${className || ""}${wide ? " t-wide" : s.mode === "snug" ? " t-snug" : ""}`} style={{ height: s.h || undefined }}>
      <div style={{ width: w * s.k, height: s.h || undefined }}>
        <div ref={inn} style={{ width: w, transform: `scale(${s.k})`, transformOrigin: "top left" }}>{children}</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ cables

const bez = ([x1, y1], [x2, y2]) => { const dx = Math.max(40, (x2 - x1) * 0.5); return `M${x1} ${y1}C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`; };
/** Cables between points, in their source's colour, with dots running along live ones. */
function Cables({ w, h, list }) {
  return (
    <svg className="t-cables" width={w} height={h} aria-hidden="true">
      {list.map((c, i) => {
        const d = bez(c.a, c.b);
        return (
          <g key={i} className={`k-${c.cat}`}>
            {!c.idle && <path d={d} className="t-halo" />}
            <path d={d} className={`t-core${c.idle ? " idle" : ""}${c.draw ? " draw" : ""}`} style={c.delay ? { animationDelay: `${c.delay}s` } : undefined} />
            {c.live && [0, 1].map((n) => (
              <circle key={n} r="3" className="t-run"><animateMotion dur={`${c.speed || 1.6}s`} begin={`${n * (c.speed || 1.6) / 2}s`} repeatCount="indefinite" path={d} /></circle>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
const OUT = (x, y) => [x + 256 + 6, y + 20], IN = (x, y) => [x - 6, y + 20];

// ------------------------------------------------------------------ the hero: a canvas in space

const SPACE = [
  { x: 40, y: 80, cat: "design", icon: I.framer, t: "Framer", rows: [["Site", "lumen.framer.website"], ["Last publish", "2h ago"]] },
  { x: 400, y: 30, cat: "code", icon: I.repo, t: "GitHub", rows: [["Repository", "lumen"], ["Visibility", "Public"]], run: true },
  { x: 760, y: 90, cat: "host", icon: I.globe, t: "GitHub Pages", fig: ["14", "deploys in 14 days"], chart: true },
  { x: 1120, y: 40, cat: "address", icon: I.domain, t: "lumen.studio", compact: true },
  { x: 60, y: 420, cat: "design", icon: I.framer, t: "Framer", rows: [["Site", "harbor.framer.website"], ["Last publish", "1d ago"]] },
  { x: 420, y: 380, cat: "code", icon: I.repo, t: "GitHub", rows: [["Repository", "harbor"], ["Visibility", "Private"]], busy: true },
  { x: 780, y: 430, cat: "host", icon: I.vercel, t: "Vercel", rows: [["Last deploy", "1h ago"], ["Address", "harbor.vercel.app"]] },
  { x: 420, y: 700, cat: "data", icon: I.data, t: "Supabase", fig: ["2,481", "people"], rows: [["Active this week", "612"]] },
  { x: 60, y: 720, cat: "ai", icon: I.claude, t: "Claude", rows: [["Answers", "@claude"], ["Repositories", "3"]] },
  { x: 1120, y: 460, cat: "address", icon: I.domain, t: "harbor.app", compact: true },
];
const SPACE_LINKS = [[0, 1, "design", true], [1, 2, "code", true], [2, 3, "host"], [4, 5, "design"], [5, 6, "code", true], [6, 9, "host"], [7, 6, "data"], [8, 5, "ai", true], [8, 1, "ai"]];

function SpaceCard({ c }) {
  const style = { position: "absolute", left: c.x, top: c.y };
  if (c.compact) return <Compact cat={c.cat} icon={c.icon} name={c.t} kind="Address" st="ok" words="Points here" style={style} ports={{ in: "In" }} />;
  return (
    <Card cat={c.cat} icon={c.icon} title={c.t} stat={c.busy ? ["Exporting pages", "busy"] : null} style={style} ports={{ in: "In", out: "Out", outSt: c.busy ? "busy" : "ok" }}>
      {c.fig && <CardFig value={c.fig[0]} note={c.fig[1]} />}
      <Insets>
        {c.rows && <Inset rows={c.rows} />}
        {c.run && <LastRun last={["30m ago", "ok"]} next="in 11m" dur="1:00" />}
        {c.chart && <Chart bars={[0, 1, 0, 2, 1, 0, 1, 3, 0, 1, 2, 0, 1, 2]} axis={["14 days ago", "Today"]} />}
      </Insets>
    </Card>
  );
}

function Hero() {
  const ref = useRef(null);
  useScrollVars(ref);
  const vis = useVisible(ref);
  const port = (i, side) => {
    const c = SPACE[i];
    if (c.compact) return [c.x - 6, c.y + 26];
    return side === "out" ? OUT(c.x, c.y) : IN(c.x, c.y);
  };
  return (
    <section ref={ref} className={`t-hero dk${vis ? "" : " t-off"}`}>
      <div className="t-sticky">
        <div className="t-space">
          <div className="t-plane">
            <Cables w={1400} h={1000} list={SPACE_LINKS.map(([a, b, cat, live]) => ({ a: port(a, "out"), b: port(b, "in"), cat, live: live && vis }))} />
            {SPACE.map((c, i) => <SpaceCard key={i} c={c} />)}
          </div>
        </div>
        <div className="t-hero-in">
          <span className="t-logo"><Mark /></span>
          <h1 className="t-mega">Bridge</h1>
          <p className="t-lead">Framer, GitHub, Vercel, Supabase, your domains and your AI.<br />All wired up on one canvas.</p>
          <div className="t-cta"><a className="btn primary t-big" href={APP}>Try it</a><a className="btn t-big t-ghost" href={APP}><span className="ic">{I.github}</span>Continue with GitHub</a></div>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ it ships itself

/** One publish, shipped: idle, then each system lights up in turn, then all green. */
function Pipeline() {
  const ref = useRef(null);
  const on = useVisible(ref);
  const t = useLoop(14000, on, 10);
  const phase = t < 2 ? "idle" : t < 3 ? "publish" : t < 8 ? "export" : t < 11 ? "deploy" : "done";
  const syncing = phase === "export" || phase === "deploy";
  const took = Math.max(0, Math.min(t, 11) - 3) * 8.3;
  const deploys = phase === "done" ? "15" : "14";
  const cards = { framer: [0, 40], gh: [330, 0], pages: [660, 40], addr: [990, 52] };
  return (
    <section ref={ref} className="t-sec lt">
      <div className="t-wrap t-center">
        <p className="t-eye">Sync</p>
        <h2 className="t-display">Hit publish.<br />We've got it from here.</h2>
        <p className="t-lead">Bridge grabs your Framer site, turns it into code, pushes it to GitHub and puts it live. You just watch the blocks light up.</p>
      </div>
      <Fit w={1240} className="t-stage">
        <div className="t-pipe" style={{ height: 330 }}>
          <Cables w={1240} h={330} list={[
            { a: OUT(...cards.framer), b: IN(...cards.gh), cat: "design", live: on && (phase === "publish" || phase === "export"), idle: phase === "idle" },
            { a: OUT(...cards.gh), b: IN(...cards.pages), cat: "code", live: on && phase === "deploy", idle: !syncing && phase !== "done" },
            { a: OUT(...cards.pages), b: [cards.addr[0] - 6, cards.addr[1] + 26], cat: "host", live: on && phase === "done" },
          ]} />
          <Card cat="design" icon={I.framer} title="Framer" stat={phase === "publish" ? ["Published", "ok"] : null} style={{ position: "absolute", left: cards.framer[0], top: cards.framer[1] }} ports={{ in: "In", out: "Out", outSt: phase === "idle" ? "" : "ok" }}>
            <Insets><Inset rows={[["Site", "lumen.framer.website"], ["Last publish", phase === "idle" ? "2h ago" : "Just now", phase === "idle" ? null : "ok"]]} /></Insets>
          </Card>
          <Card cat="code" icon={I.repo} title="GitHub" stat={phase === "export" ? ["Exporting pages", "busy"] : phase === "deploy" ? ["Committed", "ok"] : null} style={{ position: "absolute", left: cards.gh[0], top: cards.gh[1] }} ports={{ in: "In", out: "Out", outSt: syncing ? "busy" : "ok" }} className={syncing ? "t-glow" : ""}>
            <Insets>
              <Inset rows={[["Repository", "lumen"], ["Visibility", "Public"]]} />
              <LastRun last={syncing ? ["Now", "busy"] : phase === "done" ? ["Just now", "ok"] : ["2h ago", "ok"]} next={syncing ? "–" : "in 15m"} dur={syncing ? `${mmss(took)} so far` : phase === "done" ? "0:58" : "1:02"} />
            </Insets>
          </Card>
          <Card cat="host" icon={I.globe} title="GitHub Pages" stat={phase === "deploy" ? ["Deploying", "busy"] : null} style={{ position: "absolute", left: cards.pages[0], top: cards.pages[1] }} ports={{ in: "In", out: "Out", outSt: phase === "deploy" ? "busy" : "ok" }} className={phase === "deploy" ? "t-glow" : ""}>
            <CardFig value={deploys} note="deploys in 14 days" />
            <Insets><Inset rows={[["Last deploy", phase === "done" ? "Just now" : "2h ago", "ok"], ["Address", "lumen.studio"]]} /></Insets>
          </Card>
          <Compact cat="address" icon={I.domain} name="lumen.studio" kind="Address" st={phase === "done" ? "ok" : "ok"} words={phase === "done" ? "New version live" : "Points here"} style={{ position: "absolute", left: cards.addr[0], top: cards.addr[1] }} ports={{ in: "In" }} className={phase === "done" ? "t-glow" : ""} />
        </div>
      </Fit>
    </section>
  );
}

// ------------------------------------------------------------------ the pill, like an island

const MOODS = [
  { key: "up", lead: <span className="mark"><Mark /></span>, title: "4 projects", mu: "all up", end: <span className="pdots">{["ok", "ok", "ok", "ok"].map((s, i) => <i key={i} className={`pdot ${s}`} />)}</span>, say: "Everything's fine. Go make something." },
  { key: "sync", lead: <Spin />, title: "Syncing lumen", mu: "Exporting pages", end: "clock", track: true, say: "Something's syncing. Here's where it's at." },
  { key: "err", lead: <Dot st="err" />, title: "studio", mu: "Export failed", end: <Btn>Try again</Btn>, say: "Something broke. The fix is right there." },
  { key: "done", lead: <Dot st="ok" ping />, title: "lumen is live", mu: "in 0:58", end: null, say: "Live. 58 seconds, start to finish." },
];
function Moods() {
  const ref = useRef(null);
  const on = useVisible(ref);
  const t = useLoop(16000, on, 4);
  const i = Math.floor(t / 4) % MOODS.length, m = MOODS[i];
  // Every mood's pill, measured: this one's width, and the widest, which sets one zoom
  // for all of them. (A zoom per mood changed the scene's height each time it switched,
  // and moved everything below it.)
  const meas = useRef(null);
  const [ws, setWs] = useState(null);
  useLayoutEffect(() => {
    const f = () => { if (meas.current) setWs([...meas.current.children].map((el) => el.scrollWidth + 2)); };
    f();
    document.fonts?.ready.then(f);
  }, []);
  const w = ws?.[i] || 300, widest = ws ? Math.max(...ws) : 440;
  const [vw, setVw] = useState(innerWidth);
  useEffect(() => { const f = () => setVw(innerWidth); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  const zoom = Math.min(1.7, (vw - 32) / widest);
  const body = (mm) => (
    <div className="pill">
      <span className="msg">{mm.lead}<span className="title clip">{mm.title}</span><span className="mu clip">{mm.mu}</span></span>
      {mm.end === "clock" ? <span className="chip s">{mmss((t % 4) * 3 + 9)}</span> : mm.end}
      <span className="sep" />
      <Round label="Search">{I.search}</Round><Round label="Add">{I.plus}</Round><span className="rnd av"><span className="s">A</span></span>
      {mm.track && <i className="track"><i /></i>}
    </div>
  );
  return (
    <section ref={ref} className="t-sec dk">
      <div className="t-wrap t-center">
        <p className="t-eye">The pill</p>
        <h2 className="t-display">Bad news<br />comes first.</h2>
      </div>
      <div className="t-island-stage">
        <div className="t-island" style={{ width: w, transform: `scale(${zoom})`, marginBottom: 40 * (zoom - 1) }}><div key={m.key} className="t-island-in">{body(m)}</div></div>
        <div className="t-measure" ref={meas} aria-hidden="true">{MOODS.map((mm) => <div key={mm.key}>{body(mm)}</div>)}</div>
        <p key={m.key} className="t-say">{m.say}</p>
        <div className="t-steps">{MOODS.map((x, k) => <i key={x.key} className={k === i ? "on" : ""} />)}</div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ one block, taken apart

const PARTS = [
  ["Colour says what it is", "Violet means code. Green, amber and red are saved for trouble."],
  ["The stuff you'd check", "Which repo, who can see it. The things you'd go looking for."],
  ["Its last run", "When, how it went, what's next and how long it took."],
  ["The last two weeks", "One bar per day of deploys."],
];
// Where each part starts in the block, before it spreads: its label sits in the gap above.
const PART_TOPS = [0, 40, 108, 222], BLOCK_H = 312, SPREAD = 36;
function Anatomy() {
  const ref = useRef(null), stage = useRef(null), words = useRef(null), box = useRef(null);
  useScrollVars(ref, (p) => { const e = Math.min(1, Math.max(0, (p - 0.1) / 0.5)); return { "--e": e, "--g": `${e * SPREAD}px` }; });
  // How large the block is drawn (--ck): as large as the room under or beside the words
  // allows, so the whole spread, labels included, fits a phone as well as a desktop.
  useLayoutEffect(() => {
    const f = () => {
      const cs = getComputedStyle(stage.current), stacked = cs.flexDirection === "column";
      const most = parseFloat(cs.getPropertyValue("--ck-max")) || 1.25;
      // On a phone the lead folds away as the block opens, so only the heading takes room.
      const h2 = words.current.querySelector(".t-display");
      const text = cs.getPropertyValue("--lead-goes").trim() === "1" ? h2.offsetTop + h2.offsetHeight - words.current.offsetTop : words.current.offsetHeight;
      const taken = parseFloat(cs.paddingTop) + (stacked ? text + parseFloat(cs.rowGap) + parseFloat(getComputedStyle(box.current).marginTop) : 0) + 24;
      const ck = Math.max(0.7, Math.min(most, (stage.current.clientHeight - taken) / (BLOCK_H + 3 * SPREAD)));
      ref.current.style.setProperty("--ck", ck.toFixed(3));
    };
    f();
    addEventListener("resize", f);
    document.fonts?.ready.then(f);
    return () => removeEventListener("resize", f);
  }, []);
  return (
    <section ref={ref} className="t-anat lt">
      <div ref={stage} className="t-sticky t-anat-in">
        <div ref={words} className="t-anat-text">
          <p className="t-eye">Blocks</p>
          <h2 className="t-display">Learn one.<br />Know them all.</h2>
          <p className="t-lead">Your site, your repo, your database, your AI. Every block is laid out the same way.</p>
        </div>
        <div className="t-anat-stage">
          <div ref={box} className="t-anat-box">
            <div className="card k-code t-big-card">
              <span className="port in" /><span className="port out ok" />
              <div className="card-hd t-part"><span className="ic">{I.repo}</span><span className="title clip">GitHub</span><Stat st="ok">Live</Stat><Round xs className="more" label="More">{I.more}</Round></div>
              <div className="insets">
                <div className="t-part"><Inset rows={[["Repository", "lumen"], ["Visibility", "Public"]]} /></div>
                <div className="t-part"><LastRun last={["30m ago", "ok"]} next="in 11m" dur="1:00" /></div>
                <div className="t-part"><Chart bars={[0, 1, 0, 2, 1, 0, 1, 3, 0, 1, 2, 0, 1, 2]} axis={["14 days ago", "Today"]} /></div>
              </div>
            </div>
            <div className="t-labels">
              {PARTS.map(([a, b], k) => <div key={a} className="t-label" style={{ "--b": `${[20, 72, 156, 258][k]}px`, "--t": `${PART_TOPS[k]}px`, "--k": k }}><b>{a}</b><span>{b}</span></div>)}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ every second, on a timeline

const L = { design: { cat: "design", icon: "framer" }, code: { cat: "code", icon: "repo" }, host: { cat: "host", icon: "globe" }, address: { cat: "address", icon: "domain" } };
const SYNC = {
  t0: 0, t1: 66, end: 64, running: false, typical: 65,
  ticks: [[0, "0:00"], [15, "0:15"], [30, "0:30"], [45, "0:45"], [60, "1:00"]],
  lanes: [{ key: "f", ...L.design, name: "Framer", note: "lumen.framer.website" }, { key: "g", ...L.code, name: "GitHub", note: "lumen" }, { key: "h", ...L.host, name: "GitHub Pages" }, { key: "a", ...L.address, name: "lumen.studio" }],
  items: [
    { lane: 0, s: 0, e: 4, label: "Check", o: "ok" }, { lane: 0, s: 4.5, e: 22, label: "Export 14 pages", o: "ok" },
    { lane: 1, s: 22.5, e: 32, label: "Rebuild the React version", o: "ok" }, { lane: 1, s: 32.5, e: 37, label: "Commit", o: "ok" },
    { lane: 2, s: 39, e: 57, label: "Deploy", o: "ok" },
  ],
  waits: [{ lane: 1, s: 0, e: 22.5 }, { lane: 2, s: 0, e: 39 }, { lane: 3, s: 0, e: 60 }],
  joins: [{ lane: 2, at: 38, from: [{ lane: 0, t: 22 }, { lane: 1, t: 37 }] }],
  marks: [{ lane: 3, t: 60, label: "Answers", o: "ok" }],
};
function Timeline() {
  const ref = useRef(null);
  const on = useVisible(ref);
  const t = useLoop(17000, on, 30);
  const now = Math.min(66, t * 5);
  const doing = now < 4 ? "Checking for changes" : now < 22 ? "Exporting 14 pages" : now < 32 ? "Rebuilding the React version" : now < 37 ? "Committing" : now < 39 ? "Waiting for the export" : now < 57 ? "Deploying" : now < 64 ? "Checking lumen.studio" : "Live";
  return (
    <section ref={ref} className="t-sec dk">
      <div className="t-wrap t-center">
        <p className="t-eye">The timeline</p>
        <h2 className="t-display">Stop hitting<br />refresh.</h2>
      </div>
      <div className="t-clock"><span className="t-num">{mmss(Math.min(now, 64))}</span><span className="t-of">/ 1:05</span></div>
      <p className="t-doing">{now >= 64 ? <Dot st="ok" /> : <Spin />}<span>{doing}</span></p>
      <Fit w={1180} className="t-stage">
        <div className="t-tl k-code"><Track spec={SYNC} now={now >= 66 ? null : now} width={1124} /></div>
      </Fit>
    </section>
  );
}

// ------------------------------------------------------------------ six colours

const KINDS6 = [["design", I.framer, "Framer"], ["code", I.repo, "GitHub"], ["host", I.vercel, "Vercel"], ["data", I.data, "Supabase"], ["address", I.domain, "Domains"], ["ai", I.claude, "Claude"]];
function Colours() {
  const ref = useRef(null);
  const on = useInView(ref, 0.4);
  const vis = useVisible(ref);
  const X = (i) => 40 + i * 200;
  return (
    <section ref={ref} className={`t-sec lt${on ? " in" : ""}`}>
      <div className="t-wrap t-center">
        <p className="t-eye">Colour</p>
        <h2 className="t-display">Colour-coded,<br />obviously.</h2>
        <p className="t-lead">Teal is design, violet is code, blue is hosting, pink is data, clay is AI. Green, amber and red? Only for how things are going.</p>
      </div>
      <Fit w={1120} className="t-stage">
        <div className="t-kinds">
          <Cables w={1120} h={200} list={KINDS6.slice(0, 5).map(([cat], i) => ({ a: [X(i) + 72, 80], b: [X(i + 1) + 8, 80], cat, draw: on, delay: i * 0.18, live: on && vis }))} />
          {KINDS6.map(([cat, icon, name], i) => (
            <div key={cat} className="t-kind" style={{ left: X(i), animationDelay: `${i * 0.12}s` }}><Tile cat={cat}>{icon}</Tile><span>{name}</span></div>
          ))}
        </div>
      </Fit>
      <div className="t-health"><span><Dot st="ok" />Up</span><span><Dot st="busy" />Working</span><span><Dot st="err" />Needs a look</span></div>
    </section>
  );
}

// ------------------------------------------------------------------ Claude

const ASK = "@claude-pro the contact form doesn't send";
function Claude() {
  const ref = useRef(null);
  const on = useVisible(ref);
  const t = useLoop(14000, on, 20);
  const typed = ASK.slice(0, Math.floor(Math.max(0, t - 0.6) * 18));
  const started = t > 3.4;
  const now = -6 + t * 2.1;
  const spec = {
    t0: -120, t1: 24, nowAt: null, end: 0, running: true,
    ticks: [[-120, "−2h"], [-90, "−1h 30m"], [-60, "−1h"], [-30, "−30m"], [0, "now"]],
    lanes: [{ key: "u", cat: "ai", icon: "claude", name: "Claude · Ultra", note: "@claude" }, { key: "p", cat: "ai", icon: "claude", name: "Claude · Pro", note: "@claude-pro" }, { key: "n", cat: "address", icon: "plus", name: "Your next AI", note: "coming soon" }],
    items: [
      { lane: 0, s: -116, e: -100, label: "#11 Score shows the wrong winner", o: "ok" }, { lane: 0, s: -44, e: -34, label: "PR #10 Review", o: "ok" },
      { lane: 1, s: -110, e: -104, label: "#7 Typo on About", o: "ok" }, { lane: 1, s: -80, e: -62, label: "#8 New journal layout", o: "ok" },
      ...(started ? [{ lane: 1, s: 1, e: null, label: "#9 The contact form doesn't send" }] : []),
    ],
    waits: [], joins: [], marks: [],
  };
  return (
    <section ref={ref} className="t-sec dk t-clay">
      <div className="t-wrap t-center">
        <p className="t-eye">Multiplayer mode</p>
        <h2 className="t-display">Bring your<br />whole crew.</h2>
        <p className="t-lead">Hook up as many AI accounts as you've got. Each one gets its own name to call, its own key and its own lane. Claude's in today. Other AIs are next.</p>
      </div>
      <Fit w={1180} className="t-stage" center>
        <div className="t-claude">
          <div className="t-comment">
            <span className="t-av">S</span>
            <div><p className="s mu">sam commented on #9</p><p className="t-body">{typed}<i className="t-caret" /></p></div>
          </div>
          <div className="t-arrow">{started && <span className="t-pop"><Spin />Claude · Pro is on it</span>}</div>
          <div className="t-tl k-ai"><Track spec={spec} now={Math.max(now, 0.5)} width={1124} /></div>
        </div>
      </Fit>
    </section>
  );
}

// ------------------------------------------------------------------ ⌘K

const FIND = [["sync", "Sync lumen", I.sync, "code"], ["sync", "Sync every site now", I.sync, "code"], ["supa", "Supabase · atlas", I.data, "data"], ["claude", "Claude · Ultra", I.claude, "ai"], ["vercel", "Add Vercel", I.vercel, "host"], ["dark", "Dark appearance", I.moon, ""]];
function Find() {
  const ref = useRef(null);
  const on = useVisible(ref);
  const t = useLoop(9000, on, 10);
  const q = "sync".slice(0, Math.max(0, Math.floor((t - 1.2) * 5)));
  const pressed = t < 1;
  const list = FIND.filter(([k, label]) => !q || label.toLowerCase().includes(q));
  return (
    <section ref={ref} className="t-sec lt">
      <div className="t-wrap t-center">
        <p className="t-eye">⌘K</p>
        <h2 className="t-display">Just type what<br />you're after.</h2>
      </div>
      <div className="t-find">
        <div className="t-keys"><span className={`t-key${pressed ? " down" : ""}`}>⌘</span><span className={`t-key${pressed ? " down" : ""}`}>K</span></div>
        <div className="t-sheet">
          <Search value={q} onChange={() => {}} placeholder="Search blocks and actions" label="Search" />
          <div className="list">{list.map(([k, label, icon, cat], i) => <Item key={label} lead={<Tile cat={cat || undefined}>{icon}</Tile>} title={label} on={i === 0 && q.length > 1} />)}</div>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ keys stay yours

function Keys() {
  const ref = useRef(null);
  const on = useInView(ref, 0.4);
  return (
    <section ref={ref} className={`t-sec dk${on ? " in" : ""}`}>
      <div className="t-wrap t-center">
        <span className="t-lock">{I.lock}</span>
        <h2 className="t-display">Not even we can<br />see your keys.</h2>
      </div>
      <Fit w={980} className="t-stage">
        <div className="t-seal">
          <div className="t-box"><p className="s mu">In your browser</p><p className="t-dots">••••••••••••</p></div>
          <div className="t-wire"><i /></div>
          <div className="t-box t-lockbox"><span className="t-lock sm">{I.lock}</span><p>Sealed</p></div>
          <div className="t-wire"><i /></div>
          <div className="t-box"><p className="s mu">In your repository</p><p>An encrypted secret</p></div>
        </div>
      </Fit>
      <div className="t-wrap t-three">
        <div><b>Locked on the spot.</b><p>Your keys get encrypted right in your browser, before they go anywhere.</p></div>
        <div><b>Look, don't touch.</b><p>Bridge only reads your Supabase data. It sees your Vercel variable names, never what's in them.</p></div>
        <div><b>Nothing stored.</b><p>Your sign-in lives in your browser. All Bridge keeps is your canvas.</p></div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ the page

export function Tour() {
  return (
    <main className="t-page">
      <nav className="t-nav dk"><div className="t-wrap">
        <a className="t-brand" href="#top"><Mark />Bridge</a>
        <span className="t-fill" />
        <a href={APP} className="btn primary sm">Open Bridge</a>
      </div></nav>
      <Hero />
      <Pipeline />
      <Moods />
      <Anatomy />
      <Timeline />
      <Colours />
      <Claude />
      <Find />
      <Keys />
      <section className="t-sec dk t-end">
        <div className="t-wrap t-center">
          <span className="t-logo"><Mark /></span>
          <h2 className="t-mega sm">Go on,<br />try it.</h2>
          <div className="t-cta"><a className="btn primary t-big" href={APP}>Try it</a><a className="btn t-big t-ghost" href={APP}><span className="ic">{I.github}</span>Continue with GitHub</a></div>
        </div>
      </section>
    </main>
  );
}
