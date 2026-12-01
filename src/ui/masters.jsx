// The masters. Every screen is built from these and nothing else, so changing one
// changes it everywhere. Styles live in styles.css under the same names (.m-*).

import { useLayoutEffect, useRef, useState } from "react";
import { I } from "./icons.jsx";

const cx = (...c) => c.filter(Boolean).join(" ");

/** A status light: "ok", "busy", "err", or "" for nothing to do. */
export const Dot = ({ st = "", ping }) => <i className={cx("m-dot", st === "idle" ? "" : st, ping && "ping")} />;

/** Progress, or a whole ring in a state colour. */
export function Ring({ spin, sm, c, p }) {
  const style = {};
  if (c) style["--c"] = `var(--${c})`;
  if (p != null) style["--p"] = p;
  return <span className={cx("m-ring", spin && "spin", sm && "sm")} style={style} />;
}

/** One height, two looks: filled, or quiet. */
export const Btn = ({ quiet, wide, children, ...rest }) => (
  <button type="button" className={cx("m-btn", quiet && "quiet", wide && "wide")} {...rest}>{children}</button>
);
export const Btns = ({ children }) => <div className="m-btns">{children}</div>;
export const Link = ({ href, children, quiet = true }) => (
  <a className={cx("m-btn", quiet && "quiet")} href={href} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>{children}</a>
);

/** A 40px circle: close, add, account. */
export const Round = ({ children, label, ...rest }) => (
  <button type="button" className="m-round" aria-label={label} title={label} {...rest}>{children}</button>
);
export const Close = ({ onClick, label = "Close" }) => <Round label={label} onClick={onClick}>{I.x}</Round>;

/** A pill of choices with one highlight that slides between them. */
export function Tabs({ items, value, onChange, label }) {
  const ref = useRef(null);
  const [slide, setSlide] = useState(null);
  useLayoutEffect(() => {
    // Measured again whenever the pill changes size (fonts arriving, the bar opening).
    const measure = () => {
      const on = ref.current?.querySelector('[aria-pressed="true"]');
      if (on) setSlide({ width: on.offsetWidth, transform: `translateX(${on.offsetLeft}px)` });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, [value, items.length]);
  return (
    <div className="m-tabs" ref={ref} role="group" aria-label={label}>
      {slide && <i className="slide" style={slide} />}
      {items.map(([k, t]) => (
        <button type="button" key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{t}</button>
      ))}
    </div>
  );
}

/** The grey card everything sits in. Label top left, icon top right. */
export function Widget({ label, icon, onClick, className, children, style }) {
  return (
    <div className={cx("m-widget", onClick && "click", className)} onClick={onClick} style={style}
      role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onClick(e)) : undefined}>
      {label && <p className="t-note">{label}</p>}
      {icon && <span className="icon">{icon}</span>}
      {children}
    </div>
  );
}

/** A widget that shows one figure. */
export const Stat = ({ label, figure, note, icon, className }) => (
  <Widget label={label} icon={icon} className={cx("m-stat", className)}>
    <p className="t-figure clip">{figure}</p>
    {note && <p className="t-note clip">{note}</p>}
  </Widget>
);

/** A widget that opens in place to show more. */
export function Expand({ label, figure, note, children, open, onToggle }) {
  return (
    <div className={cx("m-widget click m-expand", open && "open")} role="button" tabIndex={0} aria-expanded={open}
      onClick={(e) => { if (!e.target.closest("a, button, input")) onToggle(); }}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), onToggle())}>
      <p className="t-note">{label}</p>
      <span className="icon">{I.plus}</span>
      <p className="t-figure clip" style={{ marginTop: 22 }}>{figure}</p>
      {note && <p className="t-note clip">{note}</p>}
      {open && <div className="more">{children}</div>}
    </div>
  );
}

/** Rows like a design tool's property panel. */
export const Props = ({ children }) => <div className="m-props">{children}</div>;
export const PropText = ({ k, value, onChange, placeholder, type, autoFocus, onEnter, name }) => (
  <label className="m-prop">
    <span className="k">{k}</span>
    <input className="v" name={name} type={type || "text"} value={value} placeholder={placeholder} autoComplete="off" autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter && (e.preventDefault(), onEnter())} />
  </label>
);
export const PropValue = ({ k, children, lead }) => (
  <div className="m-prop">{lead}<span className="k">{k}</span><span className="v clip">{children}</span></div>
);
/** A choice from a short list: a native select, styled as a row. */
export const PropSelect = ({ k, value, onChange, options, name }) => (
  <label className="m-prop choice">
    <span className="k">{k}</span>
    <select className="v" name={name} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
    <span className="updown" aria-hidden="true"><i /><i /></span>
  </label>
);
export const PropToggle = ({ k, on, onChange }) => (
  <div className="m-prop">
    <span className="k">{k}</span>
    <button type="button" className="m-switch" aria-pressed={on} aria-label={k} onClick={() => onChange(!on)} />
  </div>
);

/** One line of a list: a light, a title with a note under it, and a note at the end. */
export const Rows = ({ items }) => (
  <div className="m-rows">
    {items.map((r, i) => (
      <div className="m-row" key={r.key ?? i}>
        {r.st !== undefined && r.st !== null && <Dot st={r.st} />}
        {r.lead}
        <div className="t">
          {r.href ? <a href={r.href} target="_blank" rel="noopener noreferrer">{r.title}</a> : r.title}
          {r.note && <span className="t-note">{r.note}</span>}
        </div>
        {r.end && <span className="t-note">{r.end}</span>}
      </div>
    ))}
  </div>
);

/** A choice in a list: icon, name, note at the end. */
export const Pick = ({ icon, children, note, onClick }) => (
  <button type="button" className="pick" onClick={onClick}>
    {icon && <span style={{ color: "var(--muted)", display: "grid" }}>{icon}</span>}
    <span className="clip">{children}</span>
    {note && <span className="t-note">{note}</span>}
  </button>
);

/** A little picture of a cable, for a connection's widget. */
export function Thumb({ st, kind = "design" }) {
  const col = st === "err" ? "var(--err)" : `var(--k-${kind})`, d = "M16 30 C48 30 46 62 76 62";
  return (
    <div className="m-thumb">
      <svg viewBox="0 0 92 92">
        <path d={d} fill="none" stroke={col} strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="16" cy="30" r="5" fill="var(--sunk)" stroke={col} strokeWidth="2" />
        <circle cx="76" cy="62" r="5" fill="var(--sunk)" stroke="var(--ink)" strokeWidth="2" />
        {st !== "err" && st !== "" && (
          <circle r="3.5" fill={`var(--${st === "busy" ? "busy" : "ok"})`}>
            <animateMotion dur={st === "busy" ? "1.1s" : "3s"} repeatCount="indefinite" path={d} />
          </circle>
        )}
      </svg>
    </div>
  );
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
  const view = steps.length ? <Widget><Rows items={steps.map((s) => ({ key: s.id, st: s.st, title: s.title, note: s.note }))} /></Widget> : null;
  return { step, reset, view, steps };
}
