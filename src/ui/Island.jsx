// The bar. It shows one view at a time and morphs between them: its size springs to
// fit the new view while the old one blurs out and the new one blurs in. It refits
// whenever its content changes size (a tab, a widget opening), so views never measure.

import { useEffect, useLayoutEffect, useRef, useState } from "react";

const MAX_H = () => Math.min(window.innerHeight - 40, 720);

/**
 * viewKey: changes when the view changes (a crossfade). width: "fit" for the resting
 * pill (as wide as its content, up to maxWidth), or a number. center: sit in the middle
 * of the window (the sign-in).
 */
export function Island({ viewKey, width, children, center }) {
  const [layers, setLayers] = useState([{ key: viewKey, node: children, state: "in" }]);
  const [size, setSize] = useState({ w: 320, h: 52 });
  const cur = useRef(null);
  const maxW = () => Math.min(window.innerWidth - 20, typeof width === "number" ? width : 560);

  // A new view: keep the old one for its fade, then drop it. The timers belong to the
  // change of view, so the bar refreshing its content (every second) doesn't cancel them.
  const lastKey = useRef(viewKey);
  useEffect(() => {
    if (lastKey.current === viewKey) {
      setLayers((ls) => ls.map((l) => (l.key === viewKey && l.state !== "out" ? { ...l, node: children } : l)));
      return;
    }
    lastKey.current = viewKey;
    setLayers((ls) => [...ls.filter((l) => l.state !== "out" && l.key !== viewKey).map((l) => ({ ...l, state: "out" })), { key: viewKey, node: children, state: "enter" }]);
    requestAnimationFrame(() => requestAnimationFrame(() => setLayers((ls) => ls.map((l) => (l.key === viewKey && l.state === "enter" ? { ...l, state: "in" } : l)))));
    setTimeout(() => setLayers((ls) => ls.filter((l) => l.state !== "out")), 240);
  }, [viewKey, children]);

  // Fit the bar to the current view, now and whenever the view changes size.
  useLayoutEffect(() => {
    const el = cur.current;
    if (!el) return;
    const fit = () => {
      const w = width === "fit" ? Math.min(el.offsetWidth + 1, maxW()) : maxW();
      const h = el.scrollHeight;
      setSize((s) => (s.w === w && s.h === Math.min(h, MAX_H()) ? s : { w, h: Math.min(h, MAX_H()) }));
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
    <div className={`island${open ? " open" : ""}${center ? " center" : ""}`} style={{ width: size.w, height: size.h }}>
      {layers.map((l) => {
        const isCur = l.state !== "out";
        return (
          <div key={l.key} ref={isCur ? cur : undefined}
            className={`inner${l.state === "enter" ? " enter" : l.state === "out" ? " leave" : ""}${isCur && open && size.h >= MAX_H() ? " scroll" : ""}`}
            style={{ width: width === "fit" ? "max-content" : maxW(), maxWidth: maxW(), maxHeight: isCur ? MAX_H() : undefined }}
            aria-hidden={!isCur}>
            {l.node}
          </div>
        );
      })}
    </div>
  );
}
