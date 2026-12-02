// Bridge: the canvas of blocks, and the bar at the top that does everything else.

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { S, subscribe, start, changed, addWire, say } from "./lib/bridge.js";
import { loadRepo, loadSupabase, hasSupabaseToken } from "./lib/systems.js";
import { checkDomain } from "./lib/domains.js";
import { graph, domainChecks, meaning } from "./lib/graph.js";

const checking = new Set();
import { Island } from "./ui/Island.jsx";
import { Canvas, Stack } from "./ui/Canvas.jsx";
import { Ring } from "./ui/masters.jsx";
import { SignIn, Welcome, Choose, Setup, LinkSetup, allowedFor } from "./ui/views.jsx";
import { applyTheme } from "./ui/sections.jsx";
import { Pill } from "./ui/bar.jsx";
import { Home, BlockView } from "./ui/controls.jsx";
import { TileSize, useTileSize, forgetPages } from "./ui/tiles.jsx";

applyTheme();

/** The sign-in's width, in the middle. Opened, the bar is as wide as four widgets (tiles.jsx). */
const SIGNIN_W = 400;
/** A section's width: room for a widget opened up (the island keeps 10px from a phone's edges). */
const SECTION_W = 460;

function useMedia(q) {
  const [on, setOn] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q); const f = () => setOn(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, [q]);
  return on;
}

export function App() {
  const version = useSyncExternalStore(subscribe, () => S.version);
  const phone = useMedia("(max-width: 600px)");
  const [ui, setUi] = useState({ view: "pill", sel: null, pending: null });
  const g = useMemo(() => graph(), [version]);
  const tiles = useTileSize();

  useEffect(() => { start(); }, []);
  // Domains are checked in the background, so their blocks say whether they point here.
  useEffect(() => {
    for (const b of g.blocks.values()) {
      if (b.type !== "domain") continue;
      const key = `${b.project} ${b.domain}`;
      if (domainChecks.has(key) || checking.has(key)) continue;
      const p = S.projects.get(b.project);
      if (!p?.loaded) continue;
      checking.add(key);
      checkDomain(p, b.domain).then((r) => { domainChecks.set(key, r); changed(); }, () => {}).finally(() => checking.delete(key));
    }
  }, [g]);
  // Every repository on the canvas: what it is and where it's hosted. Every Supabase
  // block: whether it's answering, and what it's used for.
  useEffect(() => {
    if (S.phase !== "in") return;
    for (const b of g.blocks.values()) if (b.type === "repo" && !S.repoInfo.has(b.full)) loadRepo(b.full);
    if (hasSupabaseToken()) for (const d of S.data) if (!S.supa.has(d.ref)) loadSupabase(d.ref, { usage: true });
  }, [g]);
  // Just back from GitHub: offer Vercel once.
  useEffect(() => { if (S.phase === "in" && S.fresh) { S.fresh = false; setUi((u) => ({ ...u, view: "welcome" })); } }, [version]);

  const nav = useMemo(() => {
    // A view opens on its first page; going into a section and back keeps the page.
    const set = (patch, keepPage = false) => { if (!keepPage) forgetPages(); setUi((u) => ({ ...u, ...patch })); };
    const newAt = (x, y, from, extra = {}) => {
      if (!extra.allowed && !allowedFor(from).length) return say(from?.type === "supabase" ? "Drop it on the hosting block of the app that uses it" : "Nothing can be made from here", "");
      set({ view: "choose", sel: null, pending: { id: "pending", x, y, from: from?.id || null, allowed: allowedFor(from), kind: null, n: Math.random(), ...extra } });
    };
    return {
      /** The pill, tapped: Home, its widgets. */
      open: () => set({ view: "home", sel: null, pending: null, section: null }),
      close: () => set({ view: "pill", sel: null, pending: null, section: null }),
      /** ⌘K: Home, to jump to anything or do anything. */
      home: () => set({ view: "home", sel: null, pending: null, section: null }),
      /** One of Home's sections: Activity, Connections. */
      homeSection: (section) => set({ view: "home", sel: null, pending: null, section, morph: null }),
      to: (view, extra = {}) => set({ view, section: null, ...extra }),
      /** Select a block: its overview in the bar. fly: bring it into view just under the bar. */
      block: (id, fly = false) => set({ view: "block", sel: id, pending: null, section: null, ...(fly ? { fly: Math.random() } : {}) }),
      /** Open a section of what the bar shows, growing it out of the tile tapped (from). */
      section: (section, from) => {
        const isl = document.querySelector(".island")?.getBoundingClientRect(), r = from?.getBoundingClientRect?.();
        set({ section, morph: isl && r ? { section, rect: { x: r.left - isl.left, y: r.top - isl.top, w: r.width, h: r.height } } : null }, true);
      },
      /** Back from a section to the overview. */
      overview: () => set({ section: null }, true),
      add: () => newAt(null, null, null),
      newAt,
      /** A new block joined to b; kind skips the choice when the button already said it. */
      newFrom: (b, kind) => newAt(null, null, b, kind ? { kind } : {}),
      /** A Supabase block for the app b, wired to it. */
      dataFor: (b) => newAt(null, null, null, { allowed: ["supabase"], kind: "supabase", to: b.id }),
      pickKind: (kind) => setUi((u) => ({ ...u, view: "choose", pending: u.pending && { ...u.pending, kind, n: Math.random() } })),
      cancelNew: () => set({ view: "pill", pending: null }),
      back: () => setUi((u) => ({ ...u, view: u.pending ? "choose" : "pill" })),
      // A cable dropped on a block: Bridge acts on the connections it understands, and
      // keeps every other one as drawn.
      connect: (a, b) => {
        const m = meaning(a, b);
        if (m === "sync") set({ view: "setup", setup: { framerUrl: a.url, full: b.full, isNew: false }, pending: null });
        else if (m === "copy") set({ view: "link", link: { src: a.full, dest: b.full, isNew: false }, pending: null });
        else { addWire(a.id, b.id); say(m === "data" ? `${a.name} now feeds ${b.name}` : `Connected ${a.name} to ${b.name}`); set({ view: "block", sel: m === "data" ? a.id : b.id, pending: null }); }
      },
    };
  }, [g]);

  // ⌘K opens the bar; Escape folds it.
  useEffect(() => {
    const key = (e) => {
      if (S.phase !== "in") return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); nav.home(); }
      // Escape leaves a section for its overview first, then folds the bar.
      if (e.key === "Escape" && !["welcome"].includes(ui.view)) { if (ui.section) nav.overview(); else nav.close(); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [nav, ui.view, ui.section]);

  let view = ui.view, content, width = tiles.gw;
  if (S.phase === "starting") { view = "starting"; content = <div className="pill"><span className="lead"><Ring spin sm /></span><span className="say"><span>Opening Bridge</span></span></div>; width = "fit"; }
  else if (S.phase === "signedOut") { view = "signin"; content = <SignIn />; width = SIGNIN_W; }
  else {
    const props = { g, ui, nav, phone };
    const views = { pill: Pill, welcome: Welcome, home: Home, block: BlockView, choose: Choose, setup: Setup, link: LinkSetup };
    const V = views[view] || Pill;
    content = <V {...props} />;
    // At rest the pill fits its words. Opened, the bar is four widgets wide; a section
    // (a doorway grown into the island) is wider, for a widget opened up.
    width = view === "pill" ? "fit" : view === "welcome" ? SIGNIN_W : ui.section && (view === "block" || view === "home") ? SECTION_W : tiles.gw;
  }
  const section = (view === "block" || view === "home") && ui.section ? ui.section : "";
  const key = `${view}:${ui.sel || ""}:${section}:${ui.pending?.n || ""}`;
  const morph = section && ui.morph?.section === section ? { key, rect: ui.morph.rect } : null;
  useEffect(() => { document.body.dataset.view = view; }, [view]);
  const out = view === "signin" || view === "welcome" || view === "starting";
  return (
    <>
      {S.phase === "in" && (phone ? <Stack g={g} ui={ui} nav={nav} out={out} /> : <Canvas g={g} ui={ui} nav={nav} out={out} />)}
      {S.phase !== "in" && <div className="screen out" />}
      <TileSize.Provider value={tiles}>
        <Island viewKey={key} width={width} morph={morph} center={view === "signin" || view === "welcome"}>{content}</Island>
      </TileSize.Provider>
    </>
  );
}
