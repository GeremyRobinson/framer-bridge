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
import { SignIn, Welcome, Choose, Setup, LinkSetup, Activity, Account, allowedFor, applyTheme } from "./ui/views.jsx";
import { Pill } from "./ui/bar.jsx";
import { Home, BlockView } from "./ui/controls.jsx";
import { TileSize, useTileSize } from "./ui/tiles.jsx";

applyTheme();

/** The sign-in's width, in the middle. Opened, the bar is as wide as four widgets (tiles.jsx). */
const SIGNIN_W = 400;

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
    const set = (patch) => setUi((u) => ({ ...u, ...patch }));
    const newAt = (x, y, from, extra = {}) => {
      if (!extra.allowed && !allowedFor(from).length) return say(from?.type === "supabase" ? "Drop it on the hosting block of the app that uses it" : "Nothing can be made from here", "");
      set({ view: "choose", sel: null, pending: { id: "pending", x, y, from: from?.id || null, allowed: allowedFor(from), kind: null, n: Math.random(), ...extra } });
    };
    return {
      /** The pill, tapped: Home, its widgets. */
      open: () => set({ view: "home", sel: null, pending: null, more: false }),
      close: () => set({ view: "pill", sel: null, pending: null, more: false }),
      /** ⌘K: Home, to jump to anything or do anything. */
      home: () => set({ view: "home", sel: null, pending: null, more: false }),
      to: (view, extra = {}) => set({ view, ...extra }),
      /** Select a block: its widgets in the bar. fly: bring it into view just under the bar. */
      block: (id, fly = false) => set({ view: "block", sel: id, pending: null, more: false, ...(fly ? { fly: Math.random() } : {}) }),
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
      if (e.key === "Escape" && !["welcome"].includes(ui.view)) nav.close();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [nav, ui.view]);

  let view = ui.view, content, width = tiles.gw;
  if (S.phase === "starting") { view = "starting"; content = <div className="pill"><span className="lead"><Ring spin sm /></span><span className="say"><span>Opening Bridge</span></span></div>; width = "fit"; }
  else if (S.phase === "signedOut") { view = "signin"; content = <SignIn />; width = SIGNIN_W; }
  else {
    const props = { g, ui, nav, phone };
    const views = { pill: Pill, welcome: Welcome, home: Home, block: BlockView, choose: Choose, setup: Setup, link: LinkSetup, activity: Activity, account: Account };
    const V = views[view] || Pill;
    content = <V {...props} />;
    // At rest the pill fits its words. Opened, the bar is four widgets wide in every view,
    // so it only grows down as you go deeper (More opens under the widgets).
    width = view === "pill" ? "fit" : view === "welcome" ? SIGNIN_W : tiles.gw;
  }
  const key = `${view}:${ui.sel || ""}:${ui.pending?.n || ""}`;
  useEffect(() => { document.body.dataset.view = view; }, [view]);
  const out = view === "signin" || view === "welcome" || view === "starting";
  return (
    <>
      {S.phase === "in" && (phone ? <Stack g={g} ui={ui} nav={nav} out={out} /> : <Canvas g={g} ui={ui} nav={nav} out={out} />)}
      {S.phase !== "in" && <div className="screen out" />}
      <TileSize.Provider value={tiles}>
        <Island viewKey={key} width={width} center={view === "signin" || view === "welcome"}>{content}</Island>
      </TileSize.Provider>
    </>
  );
}
