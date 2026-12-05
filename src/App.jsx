// Bridge: the canvas of blocks, the island at the top (status, search, adding), and the
// side panel with a block's details and settings.

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { S, subscribe, start, changed, addWire, removeWire, say } from "./lib/bridge.js";
import { loadRepo, loadSupabase, hasSupabaseToken } from "./lib/systems.js";
import { checkDomain, vercelChanged } from "./lib/domains.js";
import { loadOffers, justConnected, NAMES, TOKEN_KEYS } from "./lib/connect.js";
import { graph, domainChecks, meaning } from "./lib/graph.js";
import { record, undo, redo } from "./lib/undo.js";
import { loadAccount } from "./lib/ai.js";

const checking = new Set();
import { Island } from "./ui/Island.jsx";
import { Canvas, Stack } from "./ui/Canvas.jsx";
import { SidePanel } from "./ui/Panel.jsx";
import { Spin, Dot } from "./ui/masters.jsx";
import { SignIn, Welcome, Choose, Setup, LinkSetup, allowedFor } from "./ui/views.jsx";
import { applyTheme } from "./ui/sections.jsx";
import { Pill } from "./ui/bar.jsx";
import { Home } from "./ui/controls.jsx";
import { TimelineDock } from "./ui/Timeline.jsx";

applyTheme();

/** The island's widths: the sign-in, and its quick views. At rest it fits its words. */
const SIGNIN_W = 400, VIEW_W = 440;

function useMedia(q) {
  const [on, setOn] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q); const f = () => setOn(m.matches); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, [q]);
  return on;
}

export function App() {
  const version = useSyncExternalStore(subscribe, () => S.version);
  const phone = useMedia("(max-width: 600px)");
  // view: what the island shows. panel: what the side panel shows ("block", "activity",
  // "account" or null); sel: its block; section: the block's section it's in.
  const [ui, setUi] = useState({ view: "pill", panel: null, sel: null, section: null, pending: null });
  const g = useMemo(() => graph(), [version]);

  useEffect(() => { start(); }, []);
  // Which of Vercel and Supabase can be connected with a click here; one just connected
  // (back from its page) is said once; one connected or forgotten in another tab shows here too.
  useEffect(() => { loadOffers().then(() => changed()); }, []);
  useEffect(() => { if (S.phase !== "in") return; const s = justConnected(); if (s) say(`${NAMES[s]} connected`); }, [S.phase]);
  useEffect(() => {
    const on = (e) => { if (Object.values(TOKEN_KEYS).includes(e.key)) { vercelChanged(); S.supa.clear(); changed(); } };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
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
  // Claude accounts: their runs, read once, then every minute (every 30 seconds while one works).
  useEffect(() => {
    if (S.phase !== "in") return;
    for (const a of S.ai) if (!S.aiRuns.has(a.id)) { S.aiRuns.set(a.id, null); loadAccount(a).catch(() => S.aiRuns.delete(a.id)); }
  }, [g]);
  useEffect(() => {
    if (S.phase !== "in") return;
    const t = setInterval(() => {
      for (const a of S.ai) {
        const d = S.aiRuns.get(a.id);
        if (d && Date.now() - d.at >= (d.runs.some((r) => r.status !== "completed") ? 30000 : 60000) - 1000) loadAccount(a).catch(() => {});
      }
    }, 30000);
    return () => clearInterval(t);
  }, [S.phase]);
  // Just back from GitHub: offer Vercel once.
  useEffect(() => { if (S.phase === "in" && S.fresh) { S.fresh = false; setUi((u) => ({ ...u, view: "welcome" })); } }, [version]);

  const nav = useMemo(() => {
    const set = (patch) => setUi((u) => ({ ...u, ...patch }));
    const newAt = (x, y, from, extra = {}) => {
      if (!extra.allowed && !allowedFor(from).length) return say(from?.type === "supabase" ? "Drop it on the hosting block of the app that uses it" : "Nothing can be made from here", "");
      set({ view: "choose", pending: { id: "pending", x, y, from: from?.id || null, allowed: allowedFor(from), kind: null, n: Math.random(), ...extra } });
    };
    return {
      /** The pill, tapped, or ⌘K: Home, to jump to anything or do anything. */
      open: () => set({ view: "home", pending: null }),
      home: () => set({ view: "home", pending: null }),
      /** Fold the island back to the pill. The panel stays. */
      close: () => set({ view: "pill", pending: null }),
      /** A site's timeline in the dock: "sync" or "activity". On a phone it takes the panel's place. */
      timeline: (full, tab = "sync") => setUi((u) => ({ ...u, view: "pill", pending: null, timeline: { full, tab }, ...(matchMedia("(max-width: 600px)").matches ? { panel: null, sel: null, section: null } : {}) })),
      closeTimeline: () => set({ timeline: null }),
      /** The repository a Claude block's Repositories section starts on. */
      aiRepo: (full) => set({ aiRepo: full }),
      /** Close the side panel. */
      closePanel: () => set({ panel: null, sel: null, section: null }),
      /** Both: a tap on empty canvas. */
      closeAll: () => set({ view: "pill", pending: null, panel: null, sel: null, section: null }),
      /** Activity, or Connections (the account), in the panel. */
      homeSection: (which) => set({ view: "pill", pending: null, panel: which === "connections" ? "account" : which, sel: null, section: null }),
      to: (view, extra = {}) => set({ view, ...extra }),
      /** Open a block in the panel. fly: bring it into view beside the panel. */
      block: (id, fly = false) => set({ view: "pill", pending: null, panel: "block", sel: id, section: null, aiRepo: null, ...(fly ? { fly: Math.random() } : {}) }),
      /** One of the block's sections, in the panel. */
      section: (section) => set({ section }),
      /** Back from a section to the block's overview. */
      overview: () => set({ section: null }),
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
      // keeps every other one as drawn (which ⌘Z takes back).
      connect: (a, b) => {
        const m = meaning(a, b);
        if (m === "sync") set({ view: "setup", setup: { framerUrl: a.url, builder: a.type, full: b.full, isNew: false }, pending: null });
        else if (m === "copy") set({ view: "link", link: { src: a.full, dest: b.full, isNew: false }, pending: null });
        // Claude onto a repository: add the account there, in its panel (the key is asked for).
        else if (m === "ai") set({ view: "pill", pending: null, panel: "block", sel: a.id, section: "repos", aiRepo: b.full });
        else {
          addWire(a.id, b.id);
          record({ label: `Connected ${a.name} to ${b.name}`, undo: () => removeWire(a.id, b.id), redo: () => addWire(a.id, b.id) });
          say(m === "data" ? `${a.name} now feeds ${b.name}` : `Connected ${a.name} to ${b.name}`);
          set({ view: "pill", pending: null, panel: "block", sel: m === "data" ? a.id : b.id, section: null });
        }
      },
    };
  }, [g]);

  // ⌘K opens Home; ⌘Z / ⇧⌘Z undo and redo; Escape folds the island, then leaves a
  // section for the overview, then closes the panel.
  useEffect(() => {
    const key = (e) => {
      if (S.phase !== "in") return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); nav.home(); }
      if (mod && e.key.toLowerCase() === "z" && !e.target.closest?.("input, textarea, select")) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if (e.key === "Escape" && ui.view !== "welcome") {
        if (ui.view !== "pill") nav.close();
        else if (ui.timeline) nav.closeTimeline();
        else if (ui.section) nav.overview();
        else if (ui.panel) nav.closePanel();
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [nav, ui.view, ui.section, ui.panel, ui.timeline]);

  let view = ui.view, content, width = VIEW_W;
  if (S.phase === "starting") { view = "starting"; content = <div className="pill"><span className="msg"><Spin /><span className="title">{S.startError ? "Can't reach GitHub" : "Opening Bridge"}</span>{S.startError && <span className="mu">Trying again</span>}</span></div>; width = "fit"; }
  else if (S.phase === "signedOut") { view = "signin"; content = <SignIn />; width = SIGNIN_W; }
  else {
    const props = { g, ui, nav, phone };
    const views = { pill: Pill, welcome: Welcome, home: Home, choose: Choose, setup: Setup, link: LinkSetup };
    const V = views[view] || Pill;
    content = <V {...props} />;
    width = view === "pill" ? "fit" : view === "welcome" ? SIGNIN_W : VIEW_W;
  }
  const key = `${view}:${ui.pending?.n || ""}`;
  useEffect(() => {
    document.body.dataset.view = view;
    document.body.dataset.panel = ui.panel ? (ui.panel === "block" ? ui.section || "overview" : ui.panel) : "";
    document.body.dataset.timeline = ui.timeline ? ui.timeline.tab : "";
  }, [view, ui.panel, ui.section, ui.timeline]);
  const out = view === "signin" || view === "welcome" || view === "starting";
  // The pill shows what Bridge says (say()); while another view is open, the view does.
  const note = S.phase === "in" && view !== "pill" && S.note;
  const toast = note ? <div className="i-toast" role="status">{note.state === "busy" ? <Spin /> : <Dot st={note.state === "err" ? "err" : note.state === "ok" ? "ok" : "idle"} />}<span>{note.text}</span></div> : null;
  return (
    <>
      {S.phase === "in" && (phone ? <Stack g={g} ui={ui} nav={nav} out={out} /> : <Canvas g={g} ui={ui} nav={nav} out={out} />)}
      {S.phase !== "in" && <div className="screen out" />}
      {S.phase === "in" && !out && ui.timeline && <TimelineDock ui={ui} nav={nav} />}
      {S.phase === "in" && !out && <SidePanel g={g} ui={ui} nav={nav} />}
      <Island viewKey={key} width={width} center={view === "signin" || view === "welcome"} toast={toast}>{content}</Island>
    </>
  );
}
