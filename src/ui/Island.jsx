// The island: the floating bar at the top. At rest it's the status pill (bar.jsx); opened,
// it shows one quick view at a time (Home, adding a block, connecting) and morphs between
// them: its size springs to fit the new view while the old one fades out and the new one
// fades in. It refits whenever its content changes size, so views never measure.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** The tallest the bar gets; past it, a view's body scrolls under its head. */
const MAX_H = () => Math.min(window.innerHeight - 32, Math.max(240, Math.min(Math.round(window.innerHeight * 0.72), 720)));
/** Each layer mounts fresh: reopening a view mid-fade never reuses the old one's state. */
let layerId = 0;

/**
 * viewKey: changes when the view changes (a crossfade). width: "fit" for the resting
 * pill (as wide as its content, up to maxWidth), or a number. center: sit in the middle
 * of the window (the sign-in). toast: a line shown over an opened view's foot.
 */
export function Island({ viewKey, width, children, center, toast }) {
  const [layers, setLayers] = useState(() => [{ id: ++layerId, key: viewKey, node: null, state: "in" }]);
  const [size, setSize] = useState({ w: 320, h: 40 });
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
  }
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
  return (
    // It clips what it shows, and never scrolls: focusing something below its edge while
    // it springs open would otherwise slide the view up under the head.
    <div className={`island${open ? " open" : ""}${center ? " center" : ""}`} style={{ width: size.w, height: size.h, "--max-h": `${MAX_H()}px`, "--isl-w": `${size.w}px` }}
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
      {toast}
    </div>
  );
}
