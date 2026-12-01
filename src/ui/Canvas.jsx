// The canvas. On a desktop it fills the window: blocks joined by springy cables
// (cables.js), which you can move and zoom around. Drag from a block's dot to another
// block to connect them; only the blocks that can take the cable stay lit. Drop on
// empty space for a new block. Drag a block to move it; drag across cables to tie them.
// It moves like a design tool: scroll or drag empty space to pan, pinch or ⌘-scroll to
// zoom, and on a touch screen a fling keeps gliding. On a phone the blocks stack instead.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createCables } from "../lib/cables.js";
import { S } from "../lib/bridge.js";
import { KINDS, canLink, layout, portKind, cableKind, BLOCK_W } from "../lib/graph.js";
import { store } from "../lib/store.js";
import { Dot, Btn } from "./masters.jsx";
import { I, kindIcon } from "./icons.jsx";

const STEP_NAMES = ["Check", "Export", "Deploy", "Live"];

/** A block on the canvas: its kind, name, a line about it, and dots on its sides. */
export function Block({ b, x, y, sel, empty, allowed, onType, style, extra = "" }) {
  if (empty) {
    return (
      <div className="blk empty" data-b={b.id} style={{ left: x, top: y, ...style }}>
        <div className="top t-note">New block</div>
        <p className="t-text">Choose what this is</p>
        <div className="types">
          {allowed.map((t) => <button key={t} type="button" className="typebtn" title={KINDS[t].name} aria-label={KINDS[t].name} onClick={() => onType(t)}>{kindIcon(t)}</button>)}
        </div>
      </div>
    );
  }
  const k = KINDS[b.type];
  const hasIn = b.type !== "framer";
  const m = b.m;
  const steps = b.type === "repo" && m ? [m.source, m.export, m.deploy, m.live] : null;
  return (
    <div className={`blk ${b.type}${b.st === "err" && b.type === "repo" ? " err-c" : ""}${sel ? " sel" : ""}${extra}`} data-b={b.id} style={{ left: x, top: y, ...style }}>
      {hasIn && <button type="button" className="m-port in" data-in={b.id} aria-label={`Connect to ${b.name}`} tabIndex={-1} />}
      <div className="top t-note"><Dot st={b.st} />{k.name}<span className="icon">{kindIcon(b.type)}</span></div>
      <p className="t-text clip">{b.name}</p>
      <p className="t-note clip">{b.sub}</p>
      {steps && (
        <div className="steps" title={STEP_NAMES.map((n, i) => `${n}: ${steps[i]}`).join(", ")}>
          {steps.map((s, i) => <Dot key={i} st={s} />)}
          <span className="t-note">{m.state[1]}</span>
        </div>
      )}
      {k.to.length > 0 && <button type="button" className={`m-port out k-${portKind(b.type)}`} data-out={b.id} aria-label={`Connect ${b.name} to another block`} tabIndex={-1} />}
    </div>
  );
}

const PAD = 60;

export function Canvas({ g, ui, nav, out }) {
  const login = S.me?.login || "local";
  const posKey = `framer-bridge:positions:${login}`;
  const [saved, setSaved] = useState(() => store.json(posKey, {}));
  const pending = ui.pending;
  const pos = useMemo(() => {
    const p = layout(g.blocks, g.links, saved);
    if (pending) {
      // A new block sits where it was dropped, else to the right of what its cable comes
      // from, else in the first free spot of the first column.
      const from = pending.from && p[pending.from];
      const clear = (x, y) => Object.values(p).every((q) => x + BLOCK_W < q.x - 20 || x > q.x + BLOCK_W + 20 || y + 110 < q.y - 10 || y > q.y + 120);
      let spot = pending.x != null ? { x: pending.x, y: pending.y } : null;
      if (!spot && from) { spot = { x: from.x + 290, y: from.y }; while (!clear(spot.x, spot.y)) spot.y += 120; }
      if (!spot) { spot = { x: 0, y: 0 }; while (!clear(spot.x, spot.y)) spot.y += 120; }
      p[pending.id] = spot;
    }
    return p;
  }, [g, saved, pending]);
  const [drag, setDrag] = useState(null); // moving a block: { id, x, y }
  const [linking, setLinking] = useState(null); // drawing a cable: { from, a: {x,y}, p: {x,y}, over }
  const screen = useRef(null), map = useRef(null), svg = useRef(null), cables = useRef(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const touched = useRef(false);

  // Where everything is, with a block being dragged where it's being dragged.
  const at = (id) => (drag?.id === id ? drag : pos[id]);
  const all = [...g.blocks.values()];
  const bounds = useMemo(() => {
    const ps = Object.values(pos);
    return { w: Math.max(400, ...ps.map((p) => p.x + BLOCK_W)) + PAD, h: Math.max(300, ...ps.map((p) => p.y + 150)) + PAD };
  }, [pos]);

  // ---------------------------------------------------------------- moving around
  const fit = useCallback(() => {
    const el = screen.current; if (!el) return;
    const W = el.clientWidth, H = el.clientHeight - 90;
    const k = Math.max(0.35, Math.min(1, (W - 80) / bounds.w, (H - 40) / bounds.h));
    setView({ k, x: (W - bounds.w * k) / 2, y: 90 + Math.max(20, (H - bounds.h * k) / 2) });
  }, [bounds]);
  useLayoutEffect(() => { if (!touched.current) fit(); }, [fit, all.length]);
  const glide = useRef(0);
  const stopGlide = () => { cancelAnimationFrame(glide.current); glide.current = 0; };
  const pointers = useRef(new Map()); // fingers (and the mouse) that are down: id -> {x, y}
  // Zoom to k, keeping the screen point (cx, cy) where it is.
  const zoomAt = (k, cx, cy, v = viewRef.current) => {
    k = Math.max(0.3, Math.min(2, k));
    touched.current = true;
    setView({ k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k });
  };
  useEffect(() => {
    const el = screen.current;
    const wheel = (e) => {
      if (e.target.closest(".island")) return;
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
      if (e.target.closest("input, textarea, select")) return;
      const mod = e.metaKey || e.ctrlKey, down = e.type === "keydown";
      const mid = [el.clientWidth / 2, el.clientHeight / 2];
      if (down && mod && (e.key === "=" || e.key === "+")) { e.preventDefault(); zoomAt(viewRef.current.k * 1.25, ...mid); }
      else if (down && mod && e.key === "-") { e.preventDefault(); zoomAt(viewRef.current.k / 1.25, ...mid); }
      else if (down && mod && e.key === "0") { e.preventDefault(); zoomAt(1, ...mid); }
      else if (down && !mod && (e.key === "f" || e.key === "F" || e.key === "!")) { touched.current = false; fit(); }
      if (e.code === "Space") el.classList.toggle("hand", down);
    };
    addEventListener("keydown", key); addEventListener("keyup", key);
    addEventListener("resize", fit);
    return () => {
      el.removeEventListener("wheel", wheel);
      for (const t of ["gesturestart", "gesturechange"]) el.removeEventListener(t, gesture);
      removeEventListener("keydown", key); removeEventListener("keyup", key); removeEventListener("resize", fit);
      stopGlide();
    };
  }, [fit]);

  // ---------------------------------------------------------------- cables
  useEffect(() => {
    cables.current = createCables(map.current, svg.current, store, { events: screen.current, scale: () => viewRef.current.k, ignore: ".blk, .island" });
    cables.current.setStoreKey(`framer-bridge:ties:${login}`);
  }, [login]);
  useLayoutEffect(() => {
    const m = map.current; if (!m || !cables.current) return;
    const port = (id, side) => {
      const el = m.querySelector(`.blk[data-b="${CSS.escape(id)}"]`);
      const p = el?.querySelector(side === "out" ? ".m-port.out" : ".m-port.in");
      return p ? [el.offsetLeft + p.offsetLeft + 6, el.offsetTop + p.offsetTop + 6] : null;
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
  const pan = (e) => ({ type: "pan", sx: e.clientX, sy: e.clientY, v: viewRef.current, moved: false, track: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }] });
  const onPointerDown = (e) => {
    if (e.target.closest(".island")) return;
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
    // Space held, or the middle button: move the canvas.
    if (e.button === 1 || el.classList.contains("hand")) {
      e.preventDefault();
      press.current = { ...pan(e), moved: true };
      el.classList.add("panning");
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const outPort = e.target.closest("[data-out]");
    const blk = e.target.closest(".blk");
    if (e.target.closest(".typebtn")) return;
    if (outPort) {
      e.preventDefault(); e.stopPropagation();
      const from = g.blocks.get(outPort.dataset.out);
      const a = toMap(e);
      setLinking({ from, a, p: a, over: null });
      press.current = { type: "link", from, a };
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (blk && !blk.classList.contains("empty")) {
      const id = blk.dataset.b;
      press.current = { type: "move", id, p: toMap(e), x: pos[id].x, y: pos[id].y, moved: false };
      el.setPointerCapture(e.pointerId);
      return;
    }
    if (blk) return;
    // Empty space: a drag pans, unless the cables took it to tie them (they mark it handled).
    if (e.nativeEvent.defaultPrevented) { press.current = { type: "tap", sx: e.clientX, sy: e.clientY }; return; }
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
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".blk");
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
    if (pr.type === "tap") { if (Math.hypot(e.clientX - pr.sx, e.clientY - pr.sy) < 4) nav.close(); return; }
    if (pr.type === "pan") {
      if (!pr.moved) { if (!e.target.closest(".blk, .island")) nav.close(); return; }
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
        const next = { ...saved, [drag.id]: { x: drag.x, y: drag.y } };
        setSaved(next); store.set(posKey, JSON.stringify(next));
        setDrag(null);
      } else nav.block(pr.id);
      return;
    }
    if (pr.type === "link") {
      setLinking(null);
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".blk");
      const p = toMap(e);
      if (over && canLink(pr.from, g.blocks.get(over.dataset.b), g.links)) return nav.connect(pr.from, g.blocks.get(over.dataset.b));
      if (!over && Math.hypot(p.x - pr.a.x, p.y - pr.a.y) > 30) return nav.newAt(p.x - 20, p.y - 40, pr.from);
      return;
    }
  };
  const onDoubleClick = (e) => {
    if (e.target.closest(".blk, .island")) return;
    const p = toMap(e);
    nav.newAt(p.x - BLOCK_W / 2, p.y - 50, null);
  };

  const targetable = linking ? new Set(all.filter((b) => canLink(linking.from, b, g.links)).map((b) => b.id)) : null;
  const dragPath = linking && (() => { const { a, p } = linking, dx = Math.max(40, (p.x - a.x) * 0.5); return `M${a.x} ${a.y} C${a.x + dx} ${a.y} ${p.x - dx} ${p.y} ${p.x} ${p.y}`; })();
  return (
    <div className={`screen${out ? " out" : ""}`} ref={screen} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick}>
      <div className="world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        <div className={`map${linking ? " linking" : ""}`} ref={map} style={{ width: bounds.w, height: bounds.h }}>
          <svg className="cables" ref={svg} />
          <svg className="dragline">{dragPath && <><path d={dragPath} /><circle cx={linking.p.x} cy={linking.p.y} r="4" /></>}</svg>
          {all.map((b) => {
            const p = at(b.id); if (!p) return null;
            const cls = linking ? (b.id === linking.from.id ? " from" : targetable.has(b.id) ? ` target${linking.over === b.id ? " over" : ""}` : "") : "";
            const moving = drag?.id === b.id;
            return <Block key={b.id} b={b} x={p.x} y={p.y} sel={ui.sel === b.id} extra={cls} style={moving ? { transition: "none", zIndex: 5, cursor: "grabbing", boxShadow: "var(--shadow)" } : undefined} />;
          })}
          {pending && <Block b={{ id: pending.id }} x={pos[pending.id].x} y={pos[pending.id].y} empty allowed={pending.allowed} onType={(t) => nav.pickKind(t)} />}
        </div>
      </div>
      {!all.length && !pending && (
        <div className="empty-canvas">
          <p className="t-figure">{S.scanning ? "Looking…" : "Nothing here yet"}</p>
          <p className="muted">{S.scanning ? "Bridge is reading your repositories for sites it already connects." : "Add a Framer site, then drag its dot to a repository. Bridge sets up the rest."}</p>
          {!S.scanning && <Btn onClick={nav.add}>Add a block</Btn>}
        </div>
      )}
    </div>
  );
}

/** On a phone: each connection top to bottom, with short cables between. */
export function Stack({ g, ui, nav, out }) {
  const used = new Set();
  const chains = [];
  for (const p of S.projects.values()) {
    const ids = [`f:${p.config.framerUrl}`, `r:${p.full}`, `h:${p.full}`, ...[...g.blocks.values()].filter((b) => b.type === "domain" && b.project === p.full).map((b) => b.id)];
    chains.push(ids.filter((id) => g.blocks.has(id)));
    ids.forEach((id) => used.add(id));
  }
  for (const d of S.linkRepos.values()) {
    if (!d.links.pull.length || used.has(`r:${d.full}`)) continue;
    chains.push([`r:${d.full}`]); used.add(`r:${d.full}`);
  }
  // A repository that copies into a chain's repository sits beside it.
  const feeders = (id) => g.links.filter((l) => l.to === id && g.blocks.get(l.from)?.type === "repo" && !used.has(l.from)).map((l) => l.from);
  const tap = (id) => nav.block(id);
  const card = (id) => { const b = g.blocks.get(id); return <div key={id} onClick={() => tap(id)}><Block b={b} sel={ui.sel === id} /></div>; };
  const loose = [...g.blocks.values()].filter((b) => !used.has(b.id) && !g.links.some((l) => l.from === b.id && used.has(l.to)));
  return (
    <div className={`screen phone-screen${out ? " out" : ""}`}>
      <div className="stage">
        <p className="t-note" style={{ margin: "0 6px 10px" }}>Your blocks</p>
        {chains.map((ids, n) => (
          <div className="chain" key={n}>
            {ids.map((id, i) => {
              const b = g.blocks.get(id), prev = i && g.blocks.get(ids[i - 1]);
              const f = feeders(id);
              const link = prev && g.links.find((l) => l.from === prev.id && l.to === id);
              return (
                <div key={id} style={{ display: "contents" }}>
                  {i > 0 && <i className="vc" style={{ background: link?.st === "err" ? "var(--err)" : `var(--k-${cableKind(prev, b)})`, opacity: link?.st === "" ? 0.4 : 1 }} />}
                  {f.length ? <div className="twin">{card(id)}{card(f[0])}</div> : card(id)}
                </div>
              );
            })}
          </div>
        ))}
        {loose.filter((b) => !chains.flat().includes(b.id) && !g.links.some((l) => l.from === b.id)).map((b) => <div className="chain" key={b.id}>{card(b.id)}</div>)}
        {!g.blocks.size && <p className="muted" style={{ margin: "10px 6px 20px" }}>{S.scanning ? "Looking through your repositories…" : "Nothing here yet. Add a Framer site, then connect it to a repository."}</p>}
        <Btn wide onClick={nav.add}>Add a block</Btn>
      </div>
    </div>
  );
}
