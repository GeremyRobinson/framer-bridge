// The canvas. On a desktop it fills the window: cards joined by springy cables
// (cables.js), which you can move and zoom around. Drag from a card's out port to another
// card to connect them; only the cards that can take the cable stay lit. Drop on empty
// space for a new block. Drag a card to move it (⌘Z puts it back); drag across cables to
// tie them. It moves like a design tool: scroll or drag empty space to pan, pinch or
// ⌘-scroll to zoom, and on a touch screen a fling keeps gliding. The toolbar at its foot
// has select and hand, undo and redo, zoom and fit. On a phone the cards stack instead.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createCables } from "../lib/cables.js";
import { S } from "../lib/bridge.js";
import { canLink, layout, frames, components, cableKind, sizeOf, measured, UNIT } from "../lib/graph.js";
import { store } from "../lib/store.js";
import { record, undo, redo, onUndo, undoState } from "../lib/undo.js";
import { Btn, Round, Tag, Ic } from "./masters.jsx";
import { BlockCard, EmptyCard } from "./Cards.jsx";
import { plan } from "./sections.jsx";
import { I } from "./icons.jsx";

const PAD = 60;
/** Where the canvas keeps clear of the island above and the toolbar below. */
const TOP = 72, FOOT = 72;
/** The side panel's width, with its margin: the canvas flies blocks clear of it. */
const PANEL_W = 360;

/** Undo's state, for the toolbar. */
const useUndo = () => {
  const [, bump] = useState(0);
  useEffect(() => onUndo(() => bump((x) => x + 1)), []);
  return undoState();
};

/**
 * Toolbar: floating at the canvas's foot, 40px tall with 4px inside. Select and hand,
 * undo and redo, zoom out, the zoom, zoom in, fit.
 */
function Toolbar({ mode, setMode, zoom, onZoom, onFit }) {
  const u = useUndo();
  return (
    <div className="toolbar" role="toolbar" aria-label="Canvas">
      <Round label="Select (V)" on={mode === "select"} onClick={() => setMode("select")}>{I.pointer}</Round>
      <Round label="Hand (H)" on={mode === "hand"} onClick={() => setMode("hand")}>{I.hand}</Round>
      <span className="sep" />
      <Round label={u.canUndo ? `Undo: ${u.last} (⌘Z)` : "Undo (⌘Z)"} disabled={!u.canUndo} onClick={undo}>{I.undo}</Round>
      <Round label={u.canRedo ? `Redo: ${u.next} (⇧⌘Z)` : "Redo (⇧⌘Z)"} disabled={!u.canRedo} onClick={redo}>{I.redo}</Round>
      <span className="sep" />
      <Round label="Zoom out" onClick={() => onZoom(1 / 1.25)}>{I.minus}</Round>
      <span className="zoom" aria-label="Zoom">{Math.round(zoom * 100)}%</span>
      <Round label="Zoom in" onClick={() => onZoom(1.25)}>{I.plus}</Round>
      <Round label="Fit everything (F)" onClick={onFit}>{I.fit}</Round>
    </div>
  );
}

/** Menu: a card's ••• menu: Details, then what you can do with it. */
function Menu({ at, b, g, nav, onClose }) {
  const acts = plan(b, g, nav).actions.filter((a) => !a.disabled);
  const box = useRef(null);
  useEffect(() => {
    const away = (e) => { if (!e.target.closest(".menu")) onClose(); };
    // Opened from the keyboard, it's worked from the keyboard: the arrows move through
    // it, and Escape (or Tab) hands the focus back to the card's ••• button.
    const back = () => { onClose(); if (at.keys) document.querySelector(`.card[data-b="${CSS.escape(b.id)}"] .more`)?.focus(); };
    const key = (e) => {
      if (e.key === "Escape" || e.key === "Tab") { if (e.key === "Escape") e.stopPropagation(); return back(); }
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      const items = [...box.current.children], i = items.indexOf(document.activeElement);
      items[(i + d + items.length) % items.length].focus();
    };
    setTimeout(() => addEventListener("pointerdown", away), 0);
    addEventListener("keydown", key, true);
    if (at.keys) box.current.firstElementChild?.focus();
    return () => { removeEventListener("pointerdown", away); removeEventListener("keydown", key, true); };
  }, []);
  const go = (f) => () => { onClose(); f(); };
  // Kept inside the window: near its foot the menu opens upwards instead of off it.
  const tall = 8 + 32 * (acts.length + 1);
  return (
    <div className="menu" role="menu" ref={box} style={{ left: Math.max(8, Math.min(at.x - 200, innerWidth - 228)), top: Math.max(8, Math.min(at.y + 6, innerHeight - tall - 8)), maxHeight: innerHeight - 16 }}>
      <button type="button" role="menuitem" onClick={go(() => nav.block(b.id))}>Details<Ic>{I.panel}</Ic></button>
      {acts.map((a) => a.href
        ? <a key={a.key} role="menuitem" href={a.href} target="_blank" rel="noopener noreferrer" onClick={onClose}>{a.label}<Ic>{a.icon || I.out}</Ic></a>
        : <button key={a.key} type="button" role="menuitem" onClick={go(a.onClick)}>{a.label}<Ic>{a.icon || I.sync}</Ic></button>)}
    </div>
  );
}

export function Canvas({ g, ui, nav, out }) {
  const login = S.me?.login || "local";
  const posKey = `framer-bridge:positions:${login}`;
  const [saved, setSaved] = useState(() => store.json(posKey, {}));
  const savedRef = useRef(saved);
  savedRef.current = saved;
  /** Put a block at p, or back where the layout puts it (p undefined). */
  const savePos = useCallback((id, p) => {
    const next = { ...savedRef.current };
    if (p) next[id] = p; else delete next[id];
    savedRef.current = next;
    setSaved(next); store.set(posKey, JSON.stringify(next));
  }, [posKey]);
  const pending = ui.pending;
  const screen = useRef(null), map = useRef(null), svg = useRef(null), cables = useRef(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [mode, setMode] = useState("select");
  const [menu, setMenu] = useState(null);
  // Cards are measured as they render; the layout follows their real heights.
  const [dimsV, setDimsV] = useState(0);
  const pos = useMemo(() => {
    const p = layout(g.blocks, g.links, saved);
    if (pending) {
      // A new block sits where it was dropped, else to the right of what its cable comes
      // from, else in the first free spot of the first column.
      const from = pending.from && p[pending.from];
      const fromW = pending.from ? sizeOf(g.blocks.get(pending.from))[0] : UNIT;
      const clear = (x, y) => Object.entries(p).every(([id, q]) => { const [w, h] = sizeOf(g.blocks.get(id)); return x + UNIT < q.x - 24 || x > q.x + w + 24 || y + 140 < q.y - 44 || y > q.y + h + 24; });
      let spot = pending.x != null ? { x: pending.x, y: pending.y } : null;
      if (!spot && from) { spot = { x: from.x + fromW + 96, y: from.y }; while (!clear(spot.x, spot.y)) spot.y += 130; }
      // From the bar's +: the middle of what's on screen, nudged clear of other blocks.
      if (!spot && screen.current) {
        const v = viewRef.current, el = screen.current;
        const c = { x: Math.round((el.clientWidth / 2 - v.x) / v.k - UNIT / 2), y: Math.round((el.clientHeight / 2 - v.y) / v.k - 70) };
        spot = c;
        search: for (let r = 1; r < 20 && !clear(spot.x, spot.y); r++) {
          for (let a = 0; a < 16; a++) {
            const t = (a / 16) * Math.PI * 2, x = Math.round(c.x + Math.cos(t) * r * 70), y = Math.round(c.y + Math.sin(t) * r * 70);
            if (clear(x, y)) { spot = { x, y }; break search; }
          }
        }
      }
      if (!spot) { spot = { x: 0, y: 0 }; while (!clear(spot.x, spot.y)) spot.y += 130; }
      p[pending.id] = spot;
    }
    return p;
  }, [g, saved, pending, dimsV]);
  const [drag, setDrag] = useState(null); // moving a block: { id, x, y }
  const [linking, setLinking] = useState(null); // drawing a cable: { from, a: {x,y}, p: {x,y}, over }
  const touched = useRef(false);

  const at = (id) => (drag?.id === id ? drag : pos[id]);
  const all = [...g.blocks.values()];
  const bounds = useMemo(() => {
    const ps = Object.entries(pos).map(([id, p]) => { const [w, h] = sizeOf(g.blocks.get(id)); return { l: p.x, t: p.y - 34, r: p.x + w, b: p.y + h }; });
    // x and y: how far left of and above the origin the blocks reach (0 when none do).
    return { w: Math.max(400, ...ps.map((p) => p.r)) + PAD, h: Math.max(300, ...ps.map((p) => p.b)) + PAD, x: Math.min(0, ...ps.map((p) => p.l - PAD)), y: Math.min(0, ...ps.map((p) => p.t - PAD)) };
  }, [pos, g]);
  const tags = frames(g.blocks, g.links, drag ? { ...pos, [drag.id]: drag } : pos);

  // Measure every card after it renders; lay out again when one changes height.
  useLayoutEffect(() => {
    let moved = false;
    for (const el of map.current?.querySelectorAll(":scope > .card[data-b]") || []) {
      const id = el.dataset.b; if (id === "pending") continue;
      const was = measured.get(id), w = el.offsetWidth, h = el.offsetHeight;
      if (!was || was[0] !== w || Math.abs(was[1] - h) > 1) { measured.set(id, [w, h]); moved = true; }
    }
    if (moved) setDimsV((v) => v + 1);
  });

  // ---------------------------------------------------------------- moving around
  const panelW = () => (ui.sel && innerWidth > 600 ? PANEL_W : 0);
  /** Everything in view (F, the toolbar's fit). */
  const fit = useCallback(() => {
    const el = screen.current; if (!el) return;
    const W = el.clientWidth - panelW(), H = el.clientHeight - TOP - FOOT;
    // Everything means everything: blocks left of or above the origin count too.
    const w = bounds.w - bounds.x, h = bounds.h - bounds.y;
    const k = Math.max(0.3, Math.min(1, (W - 64) / w, (H - 16) / h));
    setView({ k, x: (W - w * k) / 2 - bounds.x * k, y: TOP + Math.max(8, (H - h * k) / 2) - bounds.y * k });
  }, [bounds, ui.sel]);
  /** Where it starts: as wide as the window allows, from the top; scroll for the rest. */
  const home = useCallback(() => {
    const el = screen.current; if (!el) return;
    const W = el.clientWidth - panelW(), H = el.clientHeight - TOP - FOOT;
    const w = bounds.w - bounds.x, h = bounds.h - bounds.y;
    const k = Math.max(0.5, Math.min(1, (W - 64) / w));
    setView({ k, x: Math.max(32, (W - w * k) / 2) - bounds.x * k, y: TOP + 8 + Math.max(0, (H - h * k) / 2) - bounds.y * k });
  }, [bounds, ui.sel]);
  useLayoutEffect(() => { if (!touched.current) home(); }, [home, all.length, dimsV]);

  // Picking a block (a project's dot, a search result, a problem) flies it into view,
  // clear of the island above and the panel beside it, at a size you can read.
  const [flying, setFlying] = useState(false);
  const flyTo = useCallback((id) => {
    const el = screen.current, p = pos[id], b = g.blocks.get(id);
    if (!el || !p || !b) return;
    const [w, h] = sizeOf(b), W = el.clientWidth - panelW(), H = el.clientHeight;
    const k = Math.min(Math.max(viewRef.current.k, 0.85), 1, (W - 40) / (w + 80), (H - 200) / (h + 40));
    touched.current = true;
    setFlying(true);
    setView({ k, x: Math.round(W / 2 - (p.x + w / 2) * k), y: Math.round(Math.max(TOP + 16 - p.y * k, H / 2 - (p.y + h / 2) * k)) });
    setTimeout(() => setFlying(false), 750);
  }, [pos, g, ui.sel]);
  useEffect(() => { if (ui.fly && ui.sel) flyTo(ui.sel); }, [ui.fly]);
  const glide = useRef(0);
  const stopGlide = () => { cancelAnimationFrame(glide.current); glide.current = 0; };
  const pointers = useRef(new Map()); // fingers (and the mouse) that are down: id -> {x, y}
  // Zoom to k, keeping the screen point (cx, cy) where it is.
  const zoomAt = (k, cx, cy, v = viewRef.current) => {
    k = Math.max(0.3, Math.min(2, k));
    touched.current = true;
    setView({ k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k });
  };
  const zoomMid = (f) => { const el = screen.current; zoomAt(viewRef.current.k * f, (el.clientWidth - panelW()) / 2, el.clientHeight / 2); };
  const refit = () => { touched.current = true; fit(); };
  useEffect(() => {
    const el = screen.current;
    const wheel = (e) => {
      if (e.target.closest(".island, .toolbar, .menu, .tl-dock")) return;
      e.preventDefault();
      stopGlide();
      touched.current = true;
      const v = viewRef.current;
      // A trackpad pinch arrives as ⌘/ctrl-scroll; a mouse wheel may count in lines.
      const unit = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) zoomAt(v.k * Math.exp(-e.deltaY * unit * 0.01), e.clientX, e.clientY);
      else setView({ ...v, x: v.x - e.deltaX * unit, y: v.y - e.deltaY * unit });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    // Safari sends trackpad pinches as gestures instead.
    let g0 = null;
    const gesture = (e) => {
      e.preventDefault();
      if (pointers.current.size > 1) return; // two fingers on a touch screen: handled below
      if (e.type === "gesturestart") g0 = viewRef.current;
      else if (g0) zoomAt(g0.k * e.scale, e.clientX, e.clientY, g0);
    };
    for (const t of ["gesturestart", "gesturechange"]) el.addEventListener(t, gesture);
    const key = (e) => {
      if (e.target.closest("input, textarea, select, .island, .panel, .tl-dock")) return;
      const mod = e.metaKey || e.ctrlKey, down = e.type === "keydown";
      const mid = [el.clientWidth / 2, el.clientHeight / 2];
      if (down && mod && (e.key === "=" || e.key === "+")) { e.preventDefault(); zoomAt(viewRef.current.k * 1.25, ...mid); }
      else if (down && mod && e.key === "-") { e.preventDefault(); zoomAt(viewRef.current.k / 1.25, ...mid); }
      else if (down && mod && e.key === "0") { e.preventDefault(); zoomAt(1, ...mid); }
      else if (down && !mod && (e.key === "f" || e.key === "F" || e.key === "!")) refit();
      else if (down && !mod && (e.key === "v" || e.key === "V")) setMode("select");
      else if (down && !mod && (e.key === "h" || e.key === "H")) setMode("hand");
      if (e.code === "Space") el.classList.toggle("space", down);
    };
    addEventListener("keydown", key); addEventListener("keyup", key);
    const resize = () => { if (!touched.current) home(); };
    addEventListener("resize", resize);
    return () => {
      el.removeEventListener("wheel", wheel);
      for (const t of ["gesturestart", "gesturechange"]) el.removeEventListener(t, gesture);
      removeEventListener("keydown", key); removeEventListener("keyup", key); removeEventListener("resize", resize);
      stopGlide();
    };
  }, [fit, home]);

  // ---------------------------------------------------------------- cables
  useEffect(() => {
    cables.current = createCables(map.current, svg.current, store, { events: screen.current, scale: () => viewRef.current.k, ignore: ".card, .tag, .island, .toolbar, .menu, .tl-dock, .screen.hand, .screen.space" });
    cables.current.setStoreKey(`framer-bridge:ties:${login}`);
  }, [login]);
  useLayoutEffect(() => {
    const m = map.current; if (!m || !cables.current) return;
    // A port's centre, on the map: its ring sits just outside the card on the header's line.
    const port = (id, side) => {
      const el = m.querySelector(`:scope > .card[data-b="${CSS.escape(id)}"]`);
      const p = el?.querySelector(side === "out" ? ".port.out" : ".port.in");
      return p ? [el.offsetLeft + p.offsetLeft + p.offsetWidth / 2, el.offsetTop + p.offsetTop + p.offsetHeight / 2] : null;
    };
    const links = g.links.map((l) => {
      const a = port(l.from, "out"), b = port(l.to, "in");
      return a && b && { id: l.id, a, b, kind: cableKind(g.blocks.get(l.from), g.blocks.get(l.to)), st: l.st };
    }).filter(Boolean);
    svg.current.setAttribute("viewBox", `0 0 ${bounds.w} ${bounds.h}`);
    cables.current.update(links);
  });

  // ---------------------------------------------------------------- pointer
  const toMap = (e) => { const r = map.current.getBoundingClientRect(), k = viewRef.current.k; return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }; };
  const press = useRef(null);
  /** When a tie last took a press for itself (held, slid or cut). */
  const onCable = useRef(-1e9);
  const pan = (e) => ({ type: "pan", sx: e.clientX, sy: e.clientY, v: viewRef.current, moved: false, track: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }] });
  const hand = () => mode === "hand" || screen.current.classList.contains("space");
  const nameOf = (id) => g.blocks.get(id)?.name || "the block";
  const moveDone = (id, from, to) => {
    savePos(id, to);
    record({ label: `Moved ${nameOf(id)}`, undo: () => savePos(id, from), redo: () => savePos(id, to) });
  };
  const onPointerDown = (e) => {
    // Not the canvas's to handle. Capturing the pointer here would take the click away
    // from the button under it, as it did for "Add a block" on an empty canvas.
    if (e.target.closest(".island, .toolbar, .menu, .tl-dock, .empty-canvas")) return;
    stopGlide();
    const el = screen.current;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2) {
      // A second finger: whatever the first was doing stops, and the two pinch.
      setDrag(null); setLinking(null);
      const [a, b] = [...pointers.current.values()];
      press.current = { type: "pinch", d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, v: viewRef.current };
      el.setPointerCapture(e.pointerId);
      return;
    }
    // The hand (or space held, or the middle button): move the canvas.
    if (e.button === 1 || hand()) {
      e.preventDefault(); e.stopPropagation();
      press.current = { ...pan(e), moved: true, hand: true, sx0: e.clientX, sy0: e.clientY };
      el.classList.add("panning");
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const more = e.target.closest(".more");
    const outPort = e.target.closest("[data-out]");
    const card = e.target.closest(".card");
    if (more && card) {
      e.stopPropagation();
      const r = more.getBoundingClientRect();
      setMenu((m) => (m?.id === card.dataset.b ? null : { id: card.dataset.b, at: { x: r.right, y: r.bottom } }));
      return;
    }
    if (outPort) {
      e.preventDefault(); e.stopPropagation();
      const from = g.blocks.get(outPort.dataset.out);
      const a = toMap(e);
      setLinking({ from, a, p: a, over: null });
      press.current = { type: "link", from, a };
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (card && !card.classList.contains("empty")) {
      const id = card.dataset.b;
      press.current = { type: "move", id, p: toMap(e), x: pos[id].x, y: pos[id].y, from: saved[id], moved: false };
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (card) return;
    // Empty space: a drag pans, unless the cables took it to tie them (they mark it handled).
    if (e.nativeEvent.defaultPrevented) { press.current = { type: "tap", sx: e.clientX, sy: e.clientY }; if (e.nativeEvent.onTie) onCable.current = e.timeStamp; return; }
    press.current = pan(e);
    el.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pr = press.current; if (!pr) return;
    if (pr.type === "pinch") {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const k = Math.max(0.3, Math.min(2, (pr.v.k * Math.hypot(a.x - b.x, a.y - b.y)) / pr.d));
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      touched.current = true;
      setView({ k, x: mx - ((pr.mx - pr.v.x) * k) / pr.v.k, y: my - ((pr.my - pr.v.y) * k) / pr.v.k });
      return;
    }
    if (pr.type === "pan") {
      // Held still on a touch screen, it turns into tying cables instead.
      if (screen.current.classList.contains("cutting")) { press.current = null; return; }
      const dx = e.clientX - pr.sx, dy = e.clientY - pr.sy;
      if (!pr.moved && Math.hypot(dx, dy) < 4) return;
      pr.moved = true;
      screen.current.classList.add("panning");
      pr.track.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
      if (pr.track.length > 5) pr.track.shift();
      setView({ ...pr.v, x: pr.v.x + dx, y: pr.v.y + dy });
      touched.current = true;
      return;
    }
    if (pr.type === "move") {
      const p = toMap(e), dx = p.x - pr.p.x, dy = p.y - pr.p.y;
      if (!pr.moved && Math.hypot(dx, dy) < 4) return;
      pr.moved = true;
      touched.current = true; // the view stays where it is while you arrange blocks
      setDrag({ id: pr.id, x: Math.round(pr.x + dx), y: Math.round(pr.y + dy) });
      return;
    }
    if (pr.type === "link") {
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".card");
      const target = over && canLink(pr.from, g.blocks.get(over.dataset.b), g.links) ? over.dataset.b : null;
      setLinking({ from: pr.from, a: pr.a, p: toMap(e), over: target });
    }
  };
  const onPointerUp = (e) => {
    pointers.current.delete(e.pointerId);
    const pr = press.current;
    if (pr?.type === "pinch") {
      // One finger lifted: the other carries on moving the canvas.
      const [rest] = [...pointers.current.entries()];
      press.current = rest ? { ...pan({ clientX: rest[1].x, clientY: rest[1].y, timeStamp: e.timeStamp }), moved: true } : null;
      return;
    }
    press.current = null;
    screen.current.classList.remove("panning");
    if (!pr) return;
    if (pr.type === "tap") { if (Math.hypot(e.clientX - pr.sx, e.clientY - pr.sy) < 4) nav.closeAll(); return; }
    if (pr.type === "pan") {
      // The hand tapped a card without moving: it still opens.
      if (pr.hand && Math.hypot(e.clientX - pr.sx0, e.clientY - pr.sy0) < 4) { const c = document.elementFromPoint(e.clientX, e.clientY)?.closest(".card:not(.empty)"); if (c) nav.block(c.dataset.b); return; }
      if (!pr.moved) { if (!e.target.closest(".card, .island")) nav.closeAll(); return; }
      // A fling on a touch screen keeps gliding, slowing as it goes.
      const t = pr.track, a = t[0], b = t[t.length - 1], dt = b.t - a.t;
      if (e.pointerType !== "touch" || dt <= 0 || e.timeStamp - b.t > 80) return;
      let vx = ((b.x - a.x) / dt) * 16, vy = ((b.y - a.y) / dt) * 16;
      const step = () => {
        vx *= 0.94; vy *= 0.94;
        if (Math.hypot(vx, vy) < 0.3) return stopGlide();
        setView((v) => ({ ...v, x: v.x + vx, y: v.y + vy }));
        glide.current = requestAnimationFrame(step);
      };
      glide.current = requestAnimationFrame(step);
      return;
    }
    if (pr.type === "move") {
      if (pr.moved && drag) {
        moveDone(drag.id, pr.from, { x: drag.x, y: drag.y });
        setDrag(null);
      } else {
        // Clicked where the island or the panel would cover it, or half off screen: bring it into view.
        const r = map.current.querySelector(`:scope > .card[data-b="${CSS.escape(pr.id)}"]`)?.getBoundingClientRect();
        const s = screen.current.getBoundingClientRect();
        const right = s.right - (innerWidth > 600 ? PANEL_W : 0);
        nav.block(pr.id, !!r && (r.top < s.top + TOP || r.bottom > s.bottom - FOOT || r.left < s.left || r.right > right));
      }
      return;
    }
    if (pr.type === "link") {
      setLinking(null);
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".card");
      const p = toMap(e);
      if (over && canLink(pr.from, g.blocks.get(over.dataset.b), g.links)) return nav.connect(pr.from, g.blocks.get(over.dataset.b));
      if (!over && Math.hypot(p.x - pr.a.x, p.y - pr.a.y) > 30) return nav.newAt(p.x - 20, p.y - 20, pr.from);
      return;
    }
  };
  const onDoubleClick = (e) => {
    if (e.target.closest(".card, .island, .toolbar, .menu, .tag, .tl-dock")) return;
    // The second press of this double-click was on a tie (it cut it): not a new block.
    if (e.timeStamp - onCable.current < 600) return;
    const p = toMap(e);
    nav.newAt(p.x - UNIT / 2, p.y - 20, null);
  };
  // The keyboard on a card: Enter opens it; the arrows move it 4px (undoable).
  const onKeyDown = (e) => {
    const c = e.target.closest?.(".card[data-b]"); if (!c || c.classList.contains("empty")) return;
    const id = c.dataset.b;
    // On its ••• button, Enter or Space opens the menu, as a press does.
    const more = e.target.closest(".more");
    if (more) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); const r = more.getBoundingClientRect(); setMenu((m) => (m?.id === id ? null : { id, at: { x: r.right, y: r.bottom, keys: true } })); }
      return;
    }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); nav.block(id); return; }
    const d = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[e.key];
    if (d && pos[id]) { e.preventDefault(); e.stopPropagation(); moveDone(id, saved[id], { x: pos[id].x + d[0], y: pos[id].y + d[1] }); }
  };

  const targetable = linking ? new Set(all.filter((b) => canLink(linking.from, b, g.links)).map((b) => b.id)) : null;
  const dragPath = linking && (() => { const { a, p } = linking, dx = Math.max(40, (p.x - a.x) * 0.5); return `M${a.x} ${a.y} C${a.x + dx} ${a.y} ${p.x - dx} ${p.y} ${p.x} ${p.y}`; })();
  const menuB = menu && g.blocks.get(menu.id);
  const sends = new Set(g.links.map((l) => l.from));
  return (
    <div className={`screen${out ? " out" : ""}${mode === "hand" ? " hand" : ""}`} ref={screen} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick} onKeyDown={onKeyDown}>
      <div className={`world${flying ? " flying" : ""}`} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        <div className={`map${linking ? " linking" : ""}`} ref={map} style={{ width: bounds.w, height: bounds.h }}>
          {tags.map((f) => <Tag key={f.id} st={f.st} name={f.name} note={f.note} style={{ left: f.x, top: f.y }} />)}
          <svg className="cables" ref={svg} />
          <svg className="dragline">{dragPath && <><path d={dragPath} /><circle cx={linking.p.x} cy={linking.p.y} r="4" /></>}</svg>
          {all.map((b) => {
            const p = at(b.id); if (!p) return null;
            const cls = linking ? (b.id === linking.from.id ? "from" : targetable.has(b.id) ? `target${linking.over === b.id ? " over" : ""}` : "") : "";
            const moving = drag?.id === b.id;
            return <BlockCard key={b.id} b={b} sel={ui.sel === b.id} extra={[cls, moving && "moving", sends.has(b.id) && "sends"].filter(Boolean).join(" ")} style={{ left: p.x, top: p.y }} />;
          })}
          {pending && <EmptyCard x={pos[pending.id].x} y={pos[pending.id].y} />}
        </div>
      </div>
      {!all.length && !pending && (
        <div className="empty-canvas">
          <p className="l">{S.scanning ? "Looking…" : "Nothing here yet"}</p>
          <p className="mu">{S.scanning ? "Bridge is reading your repositories for sites it already connects." : "Add a Framer site, then drag its port to a repository. Bridge sets up the rest."}</p>
          {!S.scanning && <Btn primary onClick={nav.add}>Add a block</Btn>}
        </div>
      )}
      {!out && <Toolbar mode={mode} setMode={setMode} zoom={view.k} onZoom={zoomMid} onFit={refit} />}
      {menuB && <Menu at={menu.at} b={menuB} g={g} nav={nav} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** On a phone: each project top to bottom under its tag, with short cables between. */
export function Stack({ g, ui, nav, out }) {
  const pos = layout(g.blocks, g.links);
  const order = (a, b) => pos[a.id].x - pos[b.id].x || pos[a.id].y - pos[b.id].y;
  const groups = components(g.blocks, g.links).map((c) => c.sort(order)).sort((a, b) => (b.length > 1) - (a.length > 1) || pos[a[0].id].y - pos[b[0].id].y);
  const tags = frames(g.blocks, g.links, pos);
  return (
    <div className={`screen phone-screen${out ? " out" : ""}`}>
      <div className="stage">
        {groups.map((bs) => {
          const f = bs.length > 1 && tags.find((x) => bs.some((b) => b.id === x.id));
          return (
            <div className="chain" key={bs[0].id}>
              {f && <Tag st={f.st} name={f.name} note={f.note} />}
              {bs.map((b, i) => {
                const prev = bs[i - 1];
                const link = prev && g.links.find((l) => (l.from === prev.id && l.to === b.id) || (l.to === prev.id && l.from === b.id));
                const src = link && g.blocks.get(link.from);
                return (
                  <div key={b.id} style={{ display: "contents" }}>
                    {i > 0 && <i className={`vc${link ? ` k-${cableKind(src)}` : " none"}${link && (link.st === "" || link.st === "err") ? " idle" : ""}`} />}
                    <div onClick={() => nav.block(b.id)} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target.closest(".card[data-b]")) { e.preventDefault(); nav.block(b.id); } }}><BlockCard b={b} sel={ui.sel === b.id} ports={false} /></div>
                  </div>
                );
              })}
            </div>
          );
        })}
        {!g.blocks.size && <p className="mu" style={{ margin: "8px 4px 16px" }}>{S.scanning ? "Looking through your repositories…" : "Nothing here yet. Add a Framer site, then connect it to a repository."}</p>}
        <Btn wide primary onClick={nav.add}>Add a block</Btn>
      </div>
    </div>
  );
}
