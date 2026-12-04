// The masters. Every screen is built from these and nothing else, so changing one changes
// it everywhere. Their styles live in styles.css under the same names, in the same order:
// small parts, the card (blocks on the canvas), the panel (a block's details), the island.
//
// The language in brief (tokens in styles.css):
//   type   12/16 second things · 14/20 everything you read or press · 26/30 the one figure
//          two weights: medium (500) for titles and figures, regular for the rest
//   space  a 4px grid; card text starts 20px from the card's edge (8 padding + 12 inset)
//   radii  14 card and panel · 9 inset rows, icon tiles, fields · round for what you press
//   depth  canvas < card < inset; only floating things (toolbar, panel, island) cast shadow
//   health quiet: green, amber and red only ever mean health, and a healthy block shows
//          no light; outcomes show on the out port, in Last run and on the project tag.

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { I } from "./icons.jsx";

const cx = (...c) => c.filter(Boolean).join(" ");

// ------------------------------------------------------------------ small parts

/** Ic: an icon in a 16px box (sm: 12px), in the current colour or its kind's. */
export const Ic = ({ children, sm }) => <span className={cx("ic", sm && "sm")}>{children}</span>;

/** Dot: health. "ok", "busy" (throbs), "err", "idle" (an empty ring) or "" (nothing to report). */
export const Dot = ({ st = "", ping }) => <i className={cx("dot", st, ping && "ping")} />;

/** Spin: a run in progress. */
export const Spin = () => <i className="spin" aria-hidden="true" />;

/** Stat: a status in a few words, with its light (a spinner while busy). Red words when it failed. */
export const Stat = ({ st, children }) => (
  <span className={cx("stat", st === "err" && "err")}>{st === "busy" ? <Spin /> : <Dot st={st} />}<span className="clip">{children}</span></span>
);

/** Btn: 32px and round. primary: the one thing a view is for (ink); quiet: no fill; sm: 28px, inside rows. */
export const Btn = ({ primary, quiet, sm, wide, children, className, ...rest }) => (
  <button type="button" className={cx("btn", primary && "primary", quiet && "quiet", sm && "sm", wide && "wide", className)} {...rest}>{children}</button>
);
/** Link: a button that opens a page elsewhere. */
export const Link = ({ href, children, primary, quiet, sm }) => (
  <a className={cx("btn", primary && "primary", quiet && "quiet", sm && "sm")} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
);
/** Inline: a small word-button at a row's end or in a note: Copy, Forget, Unlink. */
export const Inline = (props) => <Btn sm {...props} />;

/** Round: a 32px icon button (close, back, search, add); xs: 24px, in a card's header. */
export const Round = ({ children, label, on, xs, className, ...rest }) => (
  <button type="button" className={cx("rnd", on && "on", xs && "xs", className)} aria-label={label} title={label} {...rest}><Ic>{children}</Ic></button>
);
export const Close = ({ onClick, label = "Close" }) => <Round label={label} onClick={onClick}>{I.x}</Round>;
export const Back = ({ onClick, label = "Back" }) => <Round label={label} onClick={onClick}>{I.back}</Round>;

/** Seg: two to four choices, one highlighted. items: [[value, words]]. */
export const Seg = ({ items, value, onChange, label }) => (
  <div className="seg" role="group" aria-label={label}>
    {items.map(([k, t]) => <button type="button" key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{t}</button>)}
  </div>
);

/** Toggle: 32 × 20, ink when on. */
export const Toggle = ({ on, onChange, label, disabled }) => (
  <button type="button" className="tog" role="switch" aria-checked={!!on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />
);

/** Tile: an icon on a soft square of its kind's colour (compact blocks, the panel's head, lists). */
export const Tile = ({ cat, children }) => <span className={cx("tile", cat && `k-${cat}`)}><Ic>{children}</Ic></span>;

/** Tag: a project's name above its first block, with its health. */
export const Tag = ({ st, name, note, style }) => (
  <span className="tag" style={style}><Dot st={st} /><span className="n">{name}</span>{note && <span className="mu">· {note}</span>}</span>
);

/** Meter: how full. Neutral; amber past 80%. */
export const Meter = ({ value }) => <span className={cx("meter", value > 0.8 && "hi")}><i style={{ width: `${Math.min(100, Math.max(2, value * 100))}%` }} /></span>;

/** Bars: counts per day, oldest first, in the kind's colour. */
export function Bars({ values }) {
  const max = Math.max(1, ...values);
  return <div className="bars" aria-hidden="true">{values.map((n, i) => <i key={i} className={n ? "" : "z"} style={{ height: n ? `${Math.max(18, (n / max) * 100)}%` : 4 }} />)}</div>;
}
/** Spark: a running total over time. */
export function Spark({ values }) {
  if (!values?.length) return null;
  const w = 200, h = 32, lo = Math.min(...values), hi = Math.max(...values);
  const x = (i) => (i / Math.max(1, values.length - 1)) * w, y = (n) => h - 2 - ((n - lo) / (hi - lo || 1)) * (h - 6);
  const d = values.map((n, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(n).toFixed(1)}`).join("");
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <path className="ar" d={`${d}L${w} ${h}L0 ${h}Z`} />
      <path className="ln" d={d} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const POOLS = { d: "0123456789", a: "abcdefghijklmnopqrstuvwxyz" };
/**
 * Changes el's text to `to` the way a ledger does: only the characters that changed flick
 * through a few others, settling left to right on a soft block in `tone`, which fades.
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
/** Sw: a figure that switches like a ledger when it changes, and once as it appears. */
export function Sw({ children, tone, className = "l" }) {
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

/** Re-render every so often, for timers and countdowns. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

// ------------------------------------------------------------------ the card

/**
 * Card: a block on the canvas. Anatomy, top to bottom: the header row (a 16px line icon in
 * its kind's colour, the title, a status only when there is one, and •••) → an optional
 * figure → inset rows → Last run → an optional chart. Ports sit just outside its edges on
 * the header's centre line. cat: the kind's colour; ports: { in, out } (out: its outcome).
 */
export function Card({ id, cat, icon, title, stat, label, sel, className, ports, style, onMore, children }) {
  return (
    <div className={cx("card", `k-${cat}`, sel && "sel", className)} data-b={id} style={style} role="button" tabIndex={0} aria-label={label || title}>
      {ports?.in && <Port side="in" id={id} label={ports.in} />}
      <div className="card-hd">
        <Ic>{icon}</Ic>
        <span className="title clip">{title}</span>
        {stat && <Stat st={stat[1]}>{stat[0]}</Stat>}
        <Round xs className="more" label="More" onClick={onMore}>{I.more}</Round>
      </div>
      {children}
      {ports?.out && <Port side="out" id={id} st={ports.outSt} label={ports.out} />}
    </div>
  );
}
/** Compact: a tile, a name and its kind, for endpoints such as addresses. */
export function Compact({ id, cat, icon, name, kind, st, words, sel, className, ports, style }) {
  return (
    <div className={cx("card compact", `k-${cat}`, sel && "sel", className)} data-b={id} style={style} role="button" tabIndex={0} aria-label={name}>
      {ports?.in && <Port side="in" id={id} label={ports.in} />}
      <Tile cat={cat}>{icon}</Tile>
      <span className="nm"><span className="title clip">{name}</span><span className="ty">{kind}{words && <> · <Dot st={st} /><span className="clip">{words}</span></>}</span></span>
      {ports?.out && <Port side="out" id={id} st={ports.outSt} label={ports.out} />}
    </div>
  );
}
/** Port: a ring on the card's edge; drag from the out port to connect. st: the last outcome. */
export const Port = ({ side, id, st, label }) => (
  <button type="button" className={cx("port", side, st)} {...{ [side === "out" ? "data-out" : "data-in"]: id }} aria-label={label} tabIndex={-1} />
);
/** CardFig: the one figure a card exists to show, with its unit or note. */
export const CardFig = ({ value, note, tone }) => <div className="card-fig"><Sw tone={tone}>{value}</Sw>{note && <span className="s clip">{note}</span>}</div>;
/** Insets: the card's light-grey blocks, 4px apart. */
export const Insets = ({ children }) => <div className="insets">{children}</div>;
/**
 * Inset: rows that belong together ([[label, value, light?, after?]]), with an optional
 * small label over them; or a note (err: red-tinted, for what failed).
 */
export function Inset({ label, rows = [], note, err }) {
  if (note) return <div className={cx("inset note", err && "err")}>{note}</div>;
  const rs = rows.filter(Boolean);
  return (
    <div className={cx("inset", (label || rs.length > 1) && "grp")}>
      {label && <div className="lbl">{label}</div>}
      {rs.map(([k, v, st, after]) => <Row key={k} k={k} v={v} st={st} after={after} />)}
    </div>
  );
}
/** Row: one label (grey, left) and its value (ink, right), with an optional light. */
export const Row = ({ k, v, st, after }) => (
  <div className="row"><span className="k">{k}</span><span className="v">{st != null && st !== "" && <Dot st={st} />}<span>{v}</span>{after}</span></div>
);
/** LastRun: Last (with its outcome), Next and Duration, on things that run. */
export const LastRun = ({ last, next, dur }) => <Inset label="Last run" rows={[["Last", last[0], last[1]], ["Next", next], ["Duration", dur]]} />;
/** Chart: bars or a spark on an inset, with where its axis starts and ends. */
export const Chart = ({ bars, spark, axis }) => (
  <div className="inset chart">{bars ? <Bars values={bars} /> : <Spark values={spark} />}<div className="axis"><span>{axis[0]}</span><span>{axis[1]}</span></div></div>
);

// ------------------------------------------------------------------ the panel

/** Where a panel's footer is, so a section's Actions land at its foot. */
export const Footer = createContext(null);

/** PanelHead: the panel's head: a tile in its kind's colour, its name and kind, Back, close. */
export const PanelHead = ({ cat, icon, title, sub, back, onClose }) => (
  <div className="p-hd">
    {back && <Back onClick={back} />}
    <Tile cat={cat}>{icon}</Tile>
    <div className="nm"><p className="title clip">{title}</p>{sub && <p className="clip">{sub}</p>}</div>
    {onClose && <Close onClick={onClose} />}
  </div>
);

/**
 * Figures: two or three figures side by side, each over its note. items: [[figure, note,
 * ticking]]; a ticking figure (a countdown) changes every second, so it doesn't flash.
 */
export const Figures = ({ items }) => (
  <div className="p-mini">{items.map(([f, n, ticking], i) => <div key={i}>{ticking ? <span className="l">{f}</span> : <Sw>{f}</Sw>}<span className="s clip">{n}</span></div>)}</div>
);

/**
 * Group: a small grey label (with something at its end), then what's in it: rows, a
 * figure, notes. tone "err": the label in red, for what went wrong.
 */
export const Group = ({ label, end, figure, note, tone, className, children }) => (
  <section className={cx("p-grp", tone, className)}>
    {(label || end != null) && <div className="lbl"><span className="clip">{label}</span>{end != null && end !== "" && <span className="end">{end}</span>}</div>}
    {figure != null && <div className="g-fig"><Sw>{figure}</Sw>{note && <span className="s">{note}</span>}</div>}
    {children}
  </section>
);

/**
 * Rows: a group's lines. Each: title (href opens it elsewhere, onClick goes there here), a
 * note under it, a light (st) and an end (a time, or an Inline button) on the right.
 * empty: said when there are none.
 */
export const Rows = ({ items, empty }) => (
  <div className="p-rows">
    {items.map((r, i) => (
      <div className={cx("p-row", r.note && "two", r.st === "err" && "err")} key={r.key ?? i}>
        <span className="k">
          <span className="clip">
            {r.href ? <a href={r.href} target="_blank" rel="noopener noreferrer">{r.title}</a>
              : r.onClick ? <button type="button" className="go" onClick={r.onClick}>{r.title}</button> : r.title}
          </span>
          {r.note && <span className="s">{r.note}</span>}
        </span>
        {((r.st != null && r.st !== "") || (r.end != null && r.end !== "")) && <span className="v">{r.st ? <Dot st={r.st} /> : null}{r.end}</span>}
      </div>
    ))}
    {!items.length && empty && <p className="p-empty">{empty}</p>}
  </div>
);

/** Doorway: a row that opens one of a block's sections: its name, what's inside, a light, ›. */
export const Doorway = ({ icon, title, value, st, onClick, name }) => (
  <button type="button" className="p-row door" onClick={onClick} aria-label={name}>
    <span className="k"><Ic>{icon}</Ic><span className="clip">{title}</span></span>
    <span className="v">{st ? <Dot st={st} /> : null}<span className="clip">{value}</span><Ic sm>{I.next}</Ic></span>
  </button>
);

/** Props: rows like a design tool's property panel, in a group. */
export const Props = ({ children, label, end }) => <Group label={label} end={end}><div className="p-rows">{children}</div></Group>;
/** PropText: a label, and text you can change on an inset field. */
export const PropText = ({ k, value, onChange, placeholder, type, autoFocus, onEnter, name }) => (
  <label className="p-row prop">
    <span className="k clip">{k}</span>
    <input className="field" name={name} type={type || "text"} value={value} placeholder={placeholder} autoComplete="off" autoFocus={autoFocus} aria-label={k}
      onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter && (e.preventDefault(), onEnter())} />
  </label>
);
/** PropValue: a label and a value you read. */
export const PropValue = ({ k, children }) => <div className="p-row"><span className="k clip">{k}</span><span className="v"><span className="clip">{children}</span></span></div>;
/** PropSelect: a choice from a short list, as a picker (a value and an up-down chevron). */
export const PropSelect = ({ k, value, onChange, options, name }) => (
  <label className="p-row prop">
    <span className="k clip">{k}</span>
    <span className="pick">
      <select name={name} value={value} onChange={(e) => onChange(e.target.value)} aria-label={k}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
      <Ic sm>{I.updown}</Ic>
    </span>
  </label>
);
/** PropToggle: a label and a toggle. */
export const PropToggle = ({ k, on, onChange }) => <div className="p-row"><span className="k clip">{k}</span><Toggle on={on} onChange={onChange} label={k} /></div>;
/** PropSeg: a label and a few choices. */
export const PropSeg = ({ k, ...seg }) => <div className="p-row prop"><span className="k clip">{k}</span><Seg {...seg} /></div>;

/** Note: a small grey line under a group. */
export const Note = ({ children, role, className }) => <p className={cx("p-note", className)} role={role}>{children}</p>;
/** Err: what went wrong, in red. Nothing when there's nothing. */
export const Err = ({ children }) => (children ? <Note className="err" role="alert">{children}</Note> : null);

/**
 * Actions: a view's buttons. In the panel they sit at its foot (the main one, ink, last);
 * elsewhere, under what they act on.
 */
export function Actions({ children }) {
  const slot = useContext(Footer);
  const row = <div className="acts">{children}</div>;
  return slot ? createPortal(row, slot) : row;
}

/** A list of steps that fill in as a long action runs. */
export function useSteps() {
  const [steps, setSteps] = useState([]);
  const step = (title) => {
    const id = Math.random();
    setSteps((s) => [...s, { id, title, st: "busy", note: "" }]);
    const set = (st, note = "") => setSteps((s) => s.map((x) => (x.id === id ? { ...x, st, note } : x)));
    return { done: (n) => set("ok", n), fail: (n) => set("err", n) };
  };
  const reset = () => setSteps([]);
  const view = steps.length ? <Group><Rows items={steps.map((s) => ({ key: s.id, st: s.st, title: s.title, note: s.note }))} /></Group> : null;
  return { step, reset, view, steps };
}

// ------------------------------------------------------------------ the island

/** View: an opened view of the island: a head that stays put and a body that scrolls. */
export const View = ({ head, children, className, bodyRef }) => (
  <div className={cx("i-view", className)}>
    <div className="i-head">{head}</div>
    {children && <div className="i-body" ref={bodyRef}>{children}</div>}
  </div>
);
/**
 * Head: one row: [lead or Back] title note … [status] [close]. children replace the lead
 * and title (Home's search field).
 */
export const Head = ({ lead, back, title, note, status, onClose, closeLabel, children }) => (
  <div className="i-headrow">
    {children || (
      <>
        {back ? <Back onClick={back} /> : lead && <span className="lead">{lead}</span>}
        <span className="title clip">{title}</span>
        {note && <span className="s mu clip note">{note}</span>}
        <span className="fill" />
      </>
    )}
    {status}
    {onClose && <Close onClick={onClose} label={closeLabel} />}
  </div>
);
/** Search: a field with a search icon, for the head of a list. */
export const Search = ({ value, onChange, placeholder, label, autoFocus, onKeyDown }) => (
  <label className="search">
    <Ic>{I.search}</Ic>
    <input value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} aria-label={label} autoFocus={autoFocus} autoComplete="off" />
  </label>
);
/** Item: one choice in a list: a lead (a tile), a title with a note under it or at its end. on: highlighted. */
export const Item = ({ lead, title, note, under, on, onClick, className, ...rest }) => (
  <button type="button" className={cx("item", under && "two", on && "on", className)} onClick={onClick} {...rest}>
    {lead}
    {under ? <span className="t"><span className="clip">{title}</span><span className="s mu clip">{note}</span></span>
      : <><span className="t clip">{title}</span>{note && <span className="s mu end">{note}</span>}</>}
  </button>
);
/** Pick: a choice in a list with a grey icon tile. */
export const Pick = ({ icon, children, note, onClick }) => <Item lead={<Tile>{icon}</Tile>} title={children} note={note} onClick={onClick} className="choice" />;
/** ListLabel: a small grey label over part of a list. */
export const ListLabel = ({ children }) => <p className="list-lbl">{children}</p>;
