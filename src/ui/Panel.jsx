// The side panel: a block's details and settings, on the right (a bottom sheet on a
// phone). Clicking a block opens it. Its overview: the head (a tile in the kind's colour,
// its name and kind, close), a pair of figures, anything wrong, a doorway per section,
// and its actions at the foot. A section: Back, the section's name, its groups and rows,
// and its own actions at the foot. Activity and Connections open in it too.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { KINDS } from "../lib/graph.js";
import { PanelHead, Figures, Group, Doorway, Note, Footer, Actions, Btn, Link, Spin, useNow } from "./masters.jsx";
import { plan, ActivitySection, ConnectionsSection } from "./sections.jsx";
import { words } from "./bar.jsx";
import { I, kindIcon } from "./icons.jsx";

/** An action from a plan, as a button at the panel's foot. */
const ActBtn = ({ a }) => (a.href
  ? <Link href={a.href} primary={a.primary}>{a.label}</Link>
  : <Btn primary={a.primary} className={a.tone} disabled={a.disabled} onClick={a.onClick} aria-label={a.name}>{a.tone === "run" && <Spin />}{a.label}</Btn>);

/** The panel's body and foot: whatever's in the body can put its Actions in the foot. */
function Frame({ head, children, bodyKey }) {
  const [slot, setSlot] = useState(null);
  return (
    <>
      {head}
      <div className="p-body" key={bodyKey}><div className="p-in"><Footer.Provider value={slot}>{children}</Footer.Provider></div></div>
      <div className="p-ft" ref={setSlot} />
    </>
  );
}

function BlockPanel({ b, g, ui, nav }) {
  useNow(); // its countdowns tick
  const p = plan(b, g, nav);
  // What the doorways sum up, asked for once the overview opens.
  useEffect(() => { p.doors.forEach((d) => d.want?.()); }, [b.id]);
  const k = KINDS[b.type];
  const sec = ui.section && p.doors.find((d) => d.key === ui.section);
  if (sec) {
    // A section that needs more than the block says so in props. Its Body stays one
    // component from render to render: one made inline here would be a new one on every
    // tick of the clock, and the section would start over each second.
    const Body = sec.Body;
    return (
      <Frame bodyKey={sec.key} head={<PanelHead back={nav.overview} cat={k.cat} icon={kindIcon(b.type)} title={sec.title} sub={b.name} onClose={nav.closePanel} />}>
        <Body b={b} g={g} nav={nav} ui={ui} {...sec.props} />
      </Frame>
    );
  }
  const m = b.m;
  const down = b.type === "supabase" && b.st === "err";
  return (
    <Frame bodyKey="overview" head={<PanelHead cat={k.cat} icon={kindIcon(b.type)} title={b.name} sub={`${k.name} · ${words(b)}`} onClose={nav.closePanel} />}>
      {p.figs && <Figures items={p.figs} />}
      {down && <Group tone="err" label={b.words} className="p-impact"><Note>{b.impact || "Anything that reads or writes its data stops until it's back."}</Note></Group>}
      {b.dataDown && b.type !== "supabase" && <Group tone="err" label="Partly up" className="p-impact"><Note>{b.dataDown} isn't answering, so anything that needs its data stops.</Note></Group>}
      {m?.why && <Group tone="err" label={m.why}><Note>{m.source === "err" ? "Bridge couldn't reach the published site." : "Your live site still shows the last good version."} Sync has what happened, step by step.</Note></Group>}
      <Group label="Details">
        <div className="p-rows">
          {p.doors.map((d) => (
            <Doorway key={d.key} icon={d.icon} title={d.title} st={d.dot} onClick={() => nav.section(d.key)}
              value={<>{d.value}{d.label && <> · {d.label}</>}</>}
              name={d.name || `${d.title}: ${[typeof d.value === "string" ? d.value : "", d.label].filter(Boolean).join(", ")}`} />
          ))}
        </div>
      </Group>
      {p.actions.length > 0 && <Actions>{p.actions.map((a) => <ActBtn key={a.key} a={a} />)}</Actions>}
    </Frame>
  );
}
const PANELS = {
  activity: { title: "Activity", sub: "Every project", icon: I.clock, Body: ActivitySection },
  account: { title: "Connections", sub: "Account", icon: I.user, Body: ConnectionsSection },
};

/**
 * The panel fits what's in it: its head, its body and its foot, measured as they change,
 * set as its height (which springs), up to the room there is (styles.css .panel's
 * max-height: the window, less the timeline when it's open). Past that its body scrolls.
 */
function useFit(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const part = (s) => el.querySelector(s)?.offsetHeight || 0;
      const pad = parseFloat(getComputedStyle(el.querySelector(".p-body") || el).paddingBottom) || 0;
      el.style.setProperty("--ph", `${part(".p-hd") + part(".p-in") + pad + part(".p-ft")}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    for (const s of [".p-hd", ".p-in", ".p-ft"]) { const x = el.querySelector(s); if (x) ro.observe(x); }
    return () => ro.disconnect();
  });
}

/** The panel, open when ui.panel says so: "block" (ui.sel), "activity" or "account". */
export function SidePanel({ g, ui, nav }) {
  const ref = useRef(null);
  useFit(ref);
  if (!ui.panel) return null;
  let content;
  if (ui.panel === "block") {
    const b = g.blocks.get(ui.sel);
    content = b ? <BlockPanel key={b.id} b={b} g={g} ui={ui} nav={nav} />
      : <Frame head={<PanelHead icon={I.x} title="This block is gone" onClose={nav.closePanel} />}><Note>It was removed from the canvas.</Note></Frame>;
  } else {
    const P = PANELS[ui.panel], Body = P.Body;
    content = <Frame bodyKey={ui.panel} head={<PanelHead icon={P.icon} title={P.title} sub={P.sub} onClose={nav.closePanel} />}><Body g={g} nav={nav} /></Frame>;
  }
  return <aside ref={ref} className="panel" aria-label="Details" data-panel={ui.panel === "block" ? ui.section || "overview" : ui.panel}>{content}</aside>;
}
