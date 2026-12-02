// The bar. It shows one view at a time and morphs between them: its size springs to
// fit the new view while the old one blurs out and the new one blurs in. It refits
// whenever its content changes size (a tab, a widget opening), so views never measure.
// Its corner never changes, only its size: see the geometry in masters.jsx.
// Opening a section grows the tile that was tapped into the island's body (morph): a
// grey card leaves the tile's place and springs to fill the body as the island springs
// to the section's size, then gives way to the section's cards arriving one by one.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** The tallest the bar gets; past it, a view's body scrolls under its head. */
const MAX_H = () => Math.min(window.innerHeight - 32, Math.max(240, Math.min(Math.round(window.innerHeight * 0.72), 720)));
/** Each layer mounts fresh: reopening a view mid-fade never reuses the old one's state. */
let layerId = 0;

/**
 * viewKey: changes when the view changes (a crossfade). width: "fit" for the resting
 * pill (as wide as its content, up to maxWidth), or a number. center: sit in the middle
 * of the window (the sign-in).
 */
const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let ghostId = 0;

export function Island({ viewKey, width, children, center, morph }) {
  const [ghost, setGhost] = useState(null);
  const [layers, setLayers] = useState(() => [{ id: ++layerId, key: viewKey, node: null, state: "in" }]);
  const [size, setSize] = useState({ w: 320, h: 52 });
  const cur = useRef(null);
  const shown = useRef(children);
  const maxW = (w = width) => Math.min(window.innerWidth - 20, typeof w === "number" ? w : 560);
  // The width the current view was laid out at, so it keeps it while it fades out.
  const shownWidth = useRef(width);

  // A new view goes in during this same render, not after it: what you type straight
  // after ⌘K lands in Home's search field instead of in front of it. The old view keeps
  // what it last showed while it fades.
  const [key, setKey] = useState(viewKey);
  if (key !== viewKey) {
    setKey(viewKey);
    setLayers((ls) => [
      ...ls.filter((l) => l.state !== "out" && l.key !== viewKey).map((l) => ({ ...l, state: "out", node: l.key === key ? shown.current : l.node, width: l.key === key ? shownWidth.current : l.width })),
      { id: ++layerId, key: viewKey, node: null, state: "enter" },
    ]);
    if (morph?.key === viewKey && !reduce()) setGhost({ id: ++ghostId, rect: morph.rect, phase: 0 });
  }
  useEffect(() => {
    if (!ghost || ghost.phase) return;
    const id = ghost.id, to = (phase) => setGhost((g) => (g?.id === id ? (phase ? { ...g, phase } : null) : g));
    requestAnimationFrame(() => requestAnimationFrame(() => to(1)));
    const ts = [setTimeout(() => to(2), 360), setTimeout(() => to(0), 1200)];
    return () => ts.forEach(clearTimeout);
  }, [ghost?.id]);
  useEffect(() => { shown.current = children; shownWidth.current = width; });
  useEffect(() => {
    // The timers belong to the change of view, so the bar refreshing its content
    // (every second) doesn't cancel them.
    requestAnimationFrame(() => requestAnimationFrame(() => setLayers((ls) => ls.map((l) => (l.key === viewKey && l.state === "enter" ? { ...l, state: "in" } : l)))));
    const t = setTimeout(() => setLayers((ls) => ls.filter((l) => l.state !== "out")), 240);
    return () => clearTimeout(t);
  }, [viewKey]);

  // Fit the bar to the current view, now and whenever the view changes size.
  useLayoutEffect(() => {
    const el = cur.current;
    if (!el) return;
    const fit = () => {
      const w = width === "fit" ? Math.min(el.offsetWidth + 1, maxW()) : maxW();
      const h = Math.min(el.scrollHeight, MAX_H());
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    addEventListener("resize", fit);
    return () => { ro.disconnect(); removeEventListener("resize", fit); };
  }, [layers, width]);

  const open = width !== "fit";
  const ghostStyle = ghost && (ghost.phase ? undefined : { left: ghost.rect.x, top: ghost.rect.y, width: ghost.rect.w, height: ghost.rect.h });
  return (
    // It clips what it shows, and never scrolls: focusing something below its edge while
    // it springs open would otherwise slide the view up under the head.
    <div className={`island${open ? " open" : ""}${center ? " center" : ""}${ghost ? " morph" : ""}`} style={{ width: size.w, height: size.h, "--max-h": `${MAX_H()}px` }}
      onScroll={(e) => { const el = e.currentTarget; if (el.scrollTop || el.scrollLeft) { el.scrollTop = 0; el.scrollLeft = 0; } }}>
      {layers.map((l) => {
        const isCur = l.state !== "out";
        return (
          <div key={l.id} ref={isCur ? cur : undefined}
            className={`inner${l.state === "enter" ? " enter" : l.state === "out" ? " leave" : ""}${isCur && open && size.h >= MAX_H() ? " scroll" : ""}`}
            style={(() => { const w = isCur ? width : l.width ?? width; return { width: w === "fit" ? "max-content" : maxW(w), maxWidth: maxW(w), maxHeight: isCur ? MAX_H() : undefined }; })()}
            aria-hidden={!isCur}>
            {isCur ? children : l.node}
          </div>
        );
      })}
      {/* Above the view that leaves, under the one that arrives (styles.css). */}
      {ghost && <div key={ghost.id} className={`m-ghost${ghost.phase ? " grow" : ""}${ghost.phase === 2 ? " out" : ""}`} style={ghostStyle} aria-hidden="true" />}
    </div>
  );
}
