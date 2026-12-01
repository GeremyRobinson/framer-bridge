// The masters. Every screen is built from these and nothing else, so changing one
// changes it everywhere. Styles live in styles.css under the same names (.m-*).
//
// The bar has one geometry (tokens in styles.css):
//   P = 6px    the bar's padding, and the gap between everything in it
//   H = 40px   every control and every row: buttons, fields, tabs, list rows
//   R = 26px   the bar's corner, at every size (H / 2 + P), so anything 40px high
//              placed P in from its edge (radius 20) is concentric with it
// Every row starts with a 40px lead slot (a kind, an icon, a light, Back), so text
// always starts at the same place: P + H + P from the bar's edge. Cards hold rows,
// figures and words; buttons live on the bar itself, never inside a card.

import { Children, useLayoutEffect, useRef, useState } from "react";
import { I } from "./icons.jsx";

const cx = (...c) => c.filter(Boolean).join(" ");
const onKey = (fn) => (e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), fn(e));

/** A status light: "ok", "busy", "err", or "" for nothing to do. */
export const Dot = ({ st = "", ping }) => <i className={cx("m-dot", st === "idle" ? "" : st, ping && "ping")} />;

/** Progress, or a whole ring in a state colour. */
export function Ring({ spin, sm, c, p }) {
  const style = {};
  if (c) style["--c"] = `var(--${c})`;
  if (p != null) style["--p"] = p;
  return <span className={cx("m-ring", spin && "spin", sm && "sm")} style={style} />;
}

// ------------------------------------------------------------------ pressing

/**
 * A button: 40px, three looks. primary: the one thing a view is for (ink); plain:
 * everything else you'd do (grey); quiet: the rest (words only).
 */
export const Btn = ({ primary, quiet, wide, children, className, ...rest }) => (
  <button type="button" className={cx("m-btn", primary && "primary", quiet && "quiet", wide && "wide", className)} {...rest}>{children}</button>
);
/** A button that opens a page elsewhere. */
export const Link = ({ href, children, primary, quiet }) => (
  <a className={cx("m-btn", primary && "primary", quiet && "quiet")} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
);
/** A view's buttons: an even grid, two to a row, that fills the bar. row: one line (the strip). */
export const Actions = ({ children, row }) => <div className={cx("m-actions", row && "row")}>{children}</div>;

/** A 40px circle: close, back, add, account. */
export const Round = ({ children, label, className, ...rest }) => (
  <button type="button" className={cx("m-round", className)} aria-label={label} title={label} {...rest}>{children}</button>
);
export const Close = ({ onClick, label = "Close" }) => <Round label={label} onClick={onClick}>{I.x}</Round>;
export const Back = ({ onClick, label = "Back" }) => <Round label={label} onClick={onClick}>{I.back}</Round>;
/** Opens and folds a view's details. */
export const Toggle = ({ open, onClick, more = "More", less = "Less" }) => (
  <Round label={open ? less : more} className={cx("m-toggle", open && "open")} aria-expanded={open} onClick={onClick}>{I.down}</Round>
);
/** A small word-button inside a line of text or at the end of a row: Save, Forget, Unlink. */
export const Inline = ({ children, ...rest }) => <button type="button" className="m-inline" {...rest}>{children}</button>;

/** A pill of choices with one highlight that slides between them. fill: as wide as its place. */
export function Tabs({ items, value, onChange, label, fill }) {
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
    <div className={cx("m-tabs", fill && "fill")} ref={ref} role="group" aria-label={label}>
      {slide && <i className="slide" style={slide} />}
      {items.map(([k, t]) => (
        <button type="button" key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{t}</button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ the frame of every view

/**
 * Every opened view: a head that stays put and a body under it that scrolls when the
 * bar reaches its tallest. bodyRef: the scrolling part, for lists that follow a highlight.
 */
export const View = ({ head, children, className, bodyRef }) => (
  <div className={cx("m-view", className)}>
    <div className="m-head">{head}</div>
    {Children.toArray(children).length > 0 && <div className="m-body" ref={bodyRef}>{children}</div>}
  </div>
);

/**
 * The head of every view, one row: [lead] title note … status [extra] [close].
 * lead: a kind chip or icon; back: puts Back in the lead instead. children replace
 * the lead and title (the palette's search field).
 */
export function Head({ lead, back, title, note, status, extra, onClose, closeLabel, children }) {
  // The note gives way first, and goes altogether rather than show a clipped word.
  const noteRef = useRef(null);
  useLayoutEffect(() => {
    const n = noteRef.current;
    if (!n) return;
    const check = () => n.classList.toggle("cut", n.scrollWidth > n.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(n); ro.observe(n.parentElement);
    return () => ro.disconnect();
  }, [note, title]);
  return (
    <div className="m-headrow">
      {children || (
        <>
          <span className="m-lead">{back ? <Back onClick={back} /> : lead}</span>
          <span className="t-text clip title">{title}</span>
          {note && <span className="t-note clip note" ref={noteRef}>{note}</span>}
          <span className="fill" />
        </>
      )}
      {status}
      {extra}
      {onClose && <Close onClick={onClose} label={closeLabel} />}
    </div>
  );
}
/** A light and a few words: how something is doing. */
export const Status = ({ st, children }) => <span className="m-status t-note"><Dot st={st} />{children}</span>;
/** An icon in a grey circle, for a lead slot. */
export const Icon = ({ children }) => <span className="w-chip plain">{children}</span>;

/** A text field as a row: an icon in the lead slot, then what you type. */
export const Field = ({ icon, value, onChange, placeholder, label, autoFocus, onKeyDown, name }) => (
  <label className="m-field">
    <span className="m-lead">{icon}</span>
    <input value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} aria-label={label} autoFocus={autoFocus} autoComplete="off" name={name} />
  </label>
);

// ------------------------------------------------------------------ cards

/** The grey card: rows, figures and words, never buttons. tone "err" tints it. */
export const Card = ({ children, tone, className }) => <div className={cx("m-card", tone, className)}>{children}</div>;
/** A card with a label above it, at the text column, and an optional end (a light, a word). */
export const Section = ({ label, end, children, tone }) => (
  <div className="m-section">
    {label && <p className="t-note label"><span className="clip">{label}</span>{end && <span className="end">{end}</span>}</p>}
    <Card tone={tone}>{children}</Card>
  </div>
);
/** A short message in a card: a light or icon, a title, and what it means. children: more under it. */
export const Callout = ({ lead, st, title, children, tone, more }) => (
  <Card tone={tone}>
    <Rows items={[{ lead, st: lead ? undefined : st ?? "", title, note: children }]} />
    {more && <div className="more">{more}</div>}
  </Card>
);

/** Figures side by side in one card. */
export const Stats = ({ children }) => <Card className="m-stats">{children}</Card>;
/** One figure: a label above, a note under. */
export const Stat = ({ label, figure, note }) => (
  <div className="m-stat">
    <p className="t-note clip">{label}</p>
    <p className="t-figure clip">{figure}</p>
    {note && <p className="t-note clip">{note}</p>}
  </div>
);

/** A card with a figure that opens in place to show more. */
export function Expand({ label, figure, note, children, open, onToggle }) {
  return (
    <div className={cx("m-card m-expand", open && "open")} role="button" tabIndex={0} aria-expanded={open}
      onClick={(e) => { if (!e.target.closest("a, button, input")) onToggle(); }} onKeyDown={onKey(onToggle)}>
      <Stat label={label} figure={figure} note={note} />
      <span className="icon" aria-hidden="true">{I.down}</span>
      {open && <div className="more">{children}</div>}
    </div>
  );
}

/** The old grey card with a label, for the sign-in. */
export function Widget({ label, className, children }) {
  return (
    <div className={cx("m-widget", className)}>
      {label && <p className="t-note">{label}</p>}
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ properties

/** Rows like a design tool's property panel, in one card. */
export const Props = ({ children, label, end }) => <Section label={label} end={end}><div className="m-props">{children}</div></Section>;
const Lead = ({ icon }) => <span className="m-lead">{icon}</span>;
export const PropText = ({ k, icon, value, onChange, placeholder, type, autoFocus, onEnter, name }) => (
  <label className="m-prop">
    <Lead icon={icon} />
    <span className="k">{k}</span>
    <input className="v" name={name} type={type || "text"} value={value} placeholder={placeholder} autoComplete="off" autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter && (e.preventDefault(), onEnter())} />
  </label>
);
export const PropValue = ({ k, icon, children }) => (
  <div className="m-prop"><Lead icon={icon} /><span className="k">{k}</span><span className="v clip">{children}</span></div>
);
/** A choice from a short list: a native select, styled as a row. */
export const PropSelect = ({ k, icon, value, onChange, options, name }) => (
  <label className="m-prop choice">
    <Lead icon={icon} />
    <span className="k">{k}</span>
    <select className="v" name={name} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
    <span className="updown" aria-hidden="true"><i /><i /></span>
  </label>
);
export const PropToggle = ({ k, icon, on, onChange }) => (
  <div className="m-prop">
    <Lead icon={icon} />
    <span className="k">{k}</span>
    <button type="button" className="m-switch" aria-pressed={on} aria-label={k} onClick={() => onChange(!on)} />
  </div>
);
/** A choice of a few, as tabs at the end of a row. */
export const PropTabs = ({ k, icon, ...tabs }) => (
  <div className="m-prop tabs"><Lead icon={icon} /><span className="k">{k}</span><Tabs {...tabs} /></div>
);

// ------------------------------------------------------------------ lists

/** Lines of a list, for inside a card: a light or lead, a title with a note under it, and an end. */
export const Rows = ({ items }) => (
  <div className="m-rows">
    {items.map((r, i) => (
      <div className="m-row" key={r.key ?? i}>
        <span className="m-lead">{r.lead || (r.st !== undefined && r.st !== null && <Dot st={r.st} />)}</span>
        <div className="t">
          {r.href ? <a href={r.href} target="_blank" rel="noopener noreferrer">{r.title}</a> : r.title}
          {r.note && <span className="t-note">{r.note}</span>}
        </div>
        {r.end && <span className="t-note end">{r.end}</span>}
      </div>
    ))}
  </div>
);

/**
 * One choice in a list on the bar itself (the palette, a list of repositories): lead,
 * title, a note at the end, or under the title when `under`. on: highlighted.
 */
export const Item = ({ lead, title, note, under, on, onClick, className, ...rest }) => (
  <button type="button" className={cx("m-item", under && "two", on && "on", className)} onClick={onClick} {...rest}>
    <span className="m-lead">{lead}</span>
    {under ? <span className="t"><span className="t-text">{title}</span><span className="t-note">{note}</span></span>
      : <><span className="t-text clip">{title}</span>{note && <span className="t-note end">{note}</span>}</>}
  </button>
);
/** A choice in a list: icon, name, note at the end. */
export const Pick = ({ icon, children, note, onClick }) => <Item lead={icon && <Icon>{icon}</Icon>} title={children} note={note} onClick={onClick} className="pick" />;
/** A label over a list on the bar, at the text column. */
export const ListLabel = ({ children }) => <p className="t-note m-listlabel">{children}</p>;

/** A muted line under a card, at the text column. */
export const Note = ({ children, role, className }) => <p className={cx("t-note m-note", className)} role={role}>{children}</p>;
export const Err = ({ children }) => (children ? <Note className="err-text" role="alert">{children}</Note> : null);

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
  const view = steps.length ? <Card><Rows items={steps.map((s) => ({ key: s.id, st: s.st, title: s.title, note: s.note }))} /></Card> : null;
  return { step, reset, view, steps };
}
