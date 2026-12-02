// The island's widgets, like Control Center: tiles on one grid, each showing one live
// thing and doing one thing when tapped. Two masters, and the size they're laid out at.
//
//   Tile  one widget: an icon (in its kind's colour) and an optional light on top; a
//         value and a short label at the bottom. 1x1, wide (2x1) or big (2x2). Wide tiles
//         can hold a chart beside the value (Bars, Spark) or a Meter under it.
//   Grid  4 columns of square tiles, 6px apart. When a view's tiles don't fit in one page
//         (two rows on a desktop, fewer when the window is short) they split into pages
//         you swipe, scroll sideways or arrow between, with dots under the grid.
//
// The tile size comes from the window: 100px, shrinking on narrow phones so the island
// keeps ~10px from each side. Views never measure; they read it from TileSize.

import { Children, createContext, isValidElement, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Dot } from "./masters.jsx";
import { I } from "./icons.jsx";

const cx = (...c) => c.filter(Boolean).join(" ");
const GAP = 6, PAD = 6, MARGIN = 10, MAX_T = 100, MIN_T = 60;

/** The tile size for a window: { t, gw (the island's width), rows (per page), compact }. */
export function tileSize(W = innerWidth, H = innerHeight) {
  const t = Math.max(MIN_T, Math.min(MAX_T, Math.floor((W - 2 * MARGIN - 2 * PAD - 3 * GAP) / 4)));
  // Room under the island's top, head and page dots for two rows; else one.
  const rows = H - 16 - 52 - 22 - 48 >= 2 * (t + GAP) ? 2 : 1;
  return { t, gw: 4 * t + 3 * GAP + 2 * PAD, rows, compact: t < 84, snug: t < 96 };
}
export const TileSize = createContext(tileSize(1280, 800));
export function useTileSize() {
  const [s, setS] = useState(() => tileSize());
  useEffect(() => {
    const f = () => setS((o) => { const n = tileSize(); return n.t === o.t && n.rows === o.rows ? o : n; });
    addEventListener("resize", f);
    return () => removeEventListener("resize", f);
  }, []);
  return s;
}
/** Re-render every second, for timers and countdowns. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

// ------------------------------------------------------------------ Tile

/**
 * One widget. icon: an icon (or a Ring), in --c. dot: a health light at the top right.
 * head: words on the top row instead of beside a value (a wide tile's label, a project's
 * name: headText). value + label: the bottom. figure: the value at 32px (wide tiles).
 * short: a shorter value for small tiles (a narrow phone). chart: beside the value (Bars, Spark); under: below it (Meter). size: "w2" | "big".
 * tone: "ink" (the one thing a view is for), "err", "run". k: a kind for its colour.
 * muted: its icon in grey. pin: keeps the first page's last spot when the view has more
 * than one page. href opens a page elsewhere; onClick does it here. name: its accessible name.
 * door: a doorway into a section. Its head is the section's name, with an arrow at the
 * end; its value and label sum up what's inside. On small tiles (a phone) the head gives
 * way, the label says the section's name instead, and the value its short form.
 */
export function Tile({ pin, muted, icon, dot, head, headText, value, short, label, figure, chart, under, size, tone, k, href, onClick, name, expanded, disabled, door }) {
  const { snug } = useContext(TileSize);
  if (door && snug && size !== "w2") { label = head; head = null; }
  const body = (
    <>
      {(icon || head || dot != null || door) && (
        <span className="top">
          {icon && <span className="ic">{icon}</span>}
          {head && <span className={cx("hd", headText ? "t-text" : "t-note")}>{head}</span>}
          {dot != null && <Dot st={dot} />}
          {door && <span className="chev" aria-hidden="true">{I.next}</span>}
        </span>
      )}
      <span className="foot">
        {(value != null || label) && (
          <span className="vl">
            {value != null && value !== "" && (
              <span className={cx("val", figure ? "t-figure" : "t-text")}>
                {short ? <><span className="long">{value}</span><span className="short">{short}</span></> : value}
              </span>
            )}
            {label && <span className="lab">{label}</span>}
          </span>
        )}
        {chart && <span className="chart">{chart}</span>}
      </span>
      {under && <span className="under">{under}</span>}
    </>
  );
  const cls = cx("m-tile", size || "s", tone, k && `c-${k}`, muted && "muted", (head || chart) && "wide-face", door && "door");
  const title = typeof name === "string" ? name : undefined;
  if (href) return <a className={cls} href={href} target="_blank" rel="noopener noreferrer" aria-label={name} title={title}>{body}</a>;
  return <button type="button" className={cls} onClick={onClick} aria-label={name} title={title} aria-expanded={expanded} disabled={disabled}>{body}</button>;
}
const span = (size) => (size === "w2" ? [2, 1] : size === "big" ? [2, 2] : [1, 1]);

// ------------------------------------------------------------------ Grid

/**
 * Tiles in reading order onto pages of `rows` x 4 cells: each goes in the first free spot
 * on the current page that fits it, else starts the next page.
 */
export function pack(sizes, rows, pin = -1) {
  const plain = packFrom(sizes, rows, -1);
  // A pinned tile (More) keeps the last spot of the first page when there are more.
  return pin < 0 || plain.length < 2 ? plain : packFrom(sizes, rows, pin);
}
function packFrom(sizes, rows, pin) {
  const pages = [];
  let cur;
  const next = () => { cur = { used: Array.from({ length: rows }, () => Array(4).fill(false)), cells: [], rows: 1 }; pages.push(cur); };
  const fit = (w, h) => {
    for (let r = 0; r <= rows - h; r++) for (let c = 0; c <= 4 - w; c++) {
      let free = true;
      for (let y = 0; y < h && free; y++) for (let x = 0; x < w && free; x++) free = !cur.used[r + y][c + x];
      if (free) return [r, c];
    }
    return null;
  };
  next();
  if (pin >= 0) { cur.used[rows - 1][3] = true; cur.cells.push({ i: pin, r: rows - 1, c: 3, w: 1, h: 1 }); cur.rows = rows; }
  sizes.forEach(([w, h0], i) => {
    if (i === pin) return;
    const h = Math.min(h0, rows);
    let at = fit(w, h);
    if (!at) { next(); at = fit(w, h); }
    const [r, c] = at;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cur.used[r + y][c + x] = true;
    cur.cells.push({ i, r, c, w, h });
    cur.rows = Math.max(cur.rows, r + h);
  });
  for (const p of pages) p.cells.sort((a, b) => a.r - b.r || a.c - b.c);
  return pages;
}

const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Tiles on pages. children: Tiles (their size props place them). The island stays one
 * page tall; a page that's shorter or taller makes it spring to fit. Swipe or drag
 * sideways, scroll sideways on a trackpad, press ← → while the island has focus, or tap
 * the dots.
 */
/** keep -> the page a view's grid was on, so coming back from a section lands there. */
const kept = new Map();
/** A fresh view starts on its first page. */
export const forgetPages = () => kept.clear();

export function Grid({ children, label = "Widgets", keep }) {
  const { t, rows, compact, snug } = useContext(TileSize);
  const tiles = Children.toArray(children).filter(isValidElement);
  const sizes = tiles.map((x) => span(x.props.size));
  const pin = tiles.findIndex((x) => x.props.pin);
  const sig = sizes.map((s) => s.join("")).join(",") + pin;
  const pages = useMemo(() => pack(sizes, rows, pin), [sig, rows]);
  const [page, setPage_] = useState(() => (keep && kept.get(keep)) || 0);
  useEffect(() => { if (keep) kept.set(keep, page); });
  const cur = Math.min(page, pages.length - 1);
  const root = useRef(null), vp = useRef(null), track = useRef(null);
  const gridW = 4 * t + 3 * GAP;
  const step = gridW + 2 * PAD;
  const pageH = (p) => p.rows * t + (p.rows - 1) * GAP;
  const setPage = (i) => setPage_(Math.max(0, Math.min(pages.length - 1, i)));
  const pageRef = useRef(cur);
  pageRef.current = cur;
  const count = useRef(pages.length);
  count.current = pages.length;

  // Where the track sits: the page, plus a finger's drag. Set on the element itself so a
  // drag that ends on the same page still springs back.
  const place = (dx = 0, animate = true) => {
    const el = track.current;
    if (!el) return;
    el.style.transition = animate && !reduce() ? "" : "none";
    el.style.transform = `translateX(${-pageRef.current * step + dx}px)`;
  };
  useLayoutEffect(() => { place(0, true); }, [cur, step]);
  // While pages slide, the viewport keeps the taller of the two; then it takes the new
  // page's height and the island springs to it.
  const [hold, setHold] = useState(0);
  const lastH = useRef(0);
  useLayoutEffect(() => {
    const h = pageH(pages[cur]), was = lastH.current;
    lastH.current = h;
    if (!was || was === h || reduce()) { setHold(0); return; }
    setHold(was);
    const t = setTimeout(() => setHold(0), 340);
    return () => clearTimeout(t);
  }, [cur]);
  // Pages off screen can't be tabbed into: focus never scrolls the viewport sideways.
  useLayoutEffect(() => {
    track.current?.querySelectorAll(".m-page").forEach((el, i) => { el.inert = i !== cur; });
  }, [cur, pages.length]);

  // Dragging and swiping.
  useEffect(() => {
    const el = vp.current;
    if (!el) return;
    let d = null, swallow = false;
    const down = (e) => {
      if (count.current < 2 || (e.pointerType === "mouse" && e.button !== 0)) return;
      d = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, pts: [[e.clientX, e.timeStamp]] };
    };
    const move = (e) => {
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved) {
        if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(dy)) { if (Math.abs(dy) > 10) d = null; return; }
        d.moved = true;
        try { el.setPointerCapture(e.pointerId); } catch {}
        el.classList.add("dragging");
      }
      d.pts.push([e.clientX, e.timeStamp]);
      if (d.pts.length > 6) d.pts.shift();
      // Past the first and last page it gives, like a rubber band.
      const edge = (pageRef.current === 0 && dx > 0) || (pageRef.current === count.current - 1 && dx < 0);
      place(edge ? dx * 0.3 : dx, false);
    };
    const up = (e) => {
      if (!d || e.pointerId !== d.id) return;
      const was = d;
      d = null;
      el.classList.remove("dragging");
      if (!was.moved) return;
      swallow = true;
      setTimeout(() => (swallow = false), 0);
      const dx = e.clientX - was.x;
      const [x0, t0] = was.pts[0];
      const v = (e.clientX - x0) / Math.max(1, e.timeStamp - t0); // px per ms
      const dir = dx < -step * 0.22 || v < -0.35 ? 1 : dx > step * 0.22 || v > 0.35 ? -1 : 0;
      const to = Math.max(0, Math.min(count.current - 1, pageRef.current + dir));
      if (to === pageRef.current) place(0, true); else setPage_(to);
    };
    // A drag that moved isn't a tap on the tile under it.
    const click = (e) => { if (swallow) { e.preventDefault(); e.stopPropagation(); swallow = false; } };
    // Trackpads: a sideways scroll follows the fingers a little, then turns one page and
    // waits for the scroll (and its momentum) to stop before turning another.
    let acc = 0, locked = false, quiet;
    const wheel = (e) => {
      if (count.current < 2 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      clearTimeout(quiet);
      quiet = setTimeout(() => { acc = 0; locked = false; place(0, true); }, 160);
      if (locked) return;
      acc += e.deltaX;
      const dir = acc > 60 ? 1 : acc < -60 ? -1 : 0;
      const to = pageRef.current + dir;
      if (dir && to >= 0 && to < count.current) { locked = true; acc = 0; setPage_(to); }
      else place(Math.max(-40, Math.min(40, -acc * 0.5)), false);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("click", click, true);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      el.removeEventListener("click", click, true); el.removeEventListener("wheel", wheel);
      clearTimeout(quiet);
    };
  }, [step]);

  // ← and → while the island has focus (or nothing else does), unless typing.
  useEffect(() => {
    const key = (e) => {
      if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.metaKey || e.ctrlKey || e.altKey || count.current < 2) return;
      const g = root.current;
      if (!g || g.closest(".inner.leave")) return;
      const a = document.activeElement;
      const inIsland = a && a !== document.body && a.closest?.(".island") === g.closest(".island");
      if (!(a === document.body || !a || inIsland)) return;
      if (a?.matches?.("input, textarea, select") && a.value) return;
      e.preventDefault();
      setPage(pageRef.current + (e.key === "ArrowRight" ? 1 : -1));
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [pages.length]);

  let n = 0;
  return (
    <div className={cx("m-grid", compact && "compact", snug && "snug")} ref={root} role="group" aria-label={label} style={{ "--t": `${t}px` }}>
      <div className="m-pages" ref={vp} style={{ height: Math.max(pageH(pages[cur]), hold) }} onScroll={(e) => { e.currentTarget.scrollLeft = 0; }}>
        <div className="m-track" ref={track} style={{ gap: 2 * PAD }}>
          {pages.map((p, pi) => (
            <div className="m-page" key={pi} aria-hidden={pi !== cur} aria-label={pages.length > 1 ? `Page ${pi + 1} of ${pages.length}` : undefined}
              style={{ width: gridW, height: pageH(p), gridTemplateColumns: `repeat(4, ${t}px)`, gridAutoRows: `${t}px` }}>
              {p.cells.map((c) => (
                <div key={tiles[c.i].key} className="m-cell" style={{ gridColumn: `${c.c + 1} / span ${c.w}`, gridRow: `${c.r + 1} / span ${c.h}`, "--i": pi === 0 ? n++ : 0 }}>
                  {tiles[c.i]}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {pages.length > 1 && (
        <div className="m-pdots" role="group" aria-label="Pages">
          {pages.map((_, i) => (
            <button key={i} type="button" className={cx("m-pdot", i === cur && "on")} aria-label={`Page ${i + 1} of ${pages.length}`} aria-current={i === cur ? "page" : undefined} onClick={() => setPage(i)} />
          ))}
        </div>
      )}
    </div>
  );
}
