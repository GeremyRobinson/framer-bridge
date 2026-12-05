// The island's quick views. Home (⌘K): a search field over one list of everything you can
// jump to or do: problems first with their fix, then your projects, then what you'd do
// anywhere. Typing narrows it; ↑ ↓ and Enter work it. Kinds: what a new block can be.
// A block's details live in the side panel (Panel.jsx), not here.

import { useEffect, useMemo, useRef, useState } from "react";
import { S, checkAll, signOut } from "../lib/bridge.js";
import { KINDS, projectsOf } from "../lib/graph.js";
import { store } from "../lib/store.js";
import { Dot, View, Head, Search, Item, ListLabel, Note, Tile } from "./masters.jsx";
import { I, kindIcon } from "./icons.jsx";
import { applyTheme } from "./sections.jsx";
import { problems, words } from "./bar.jsx";

const THEME_KEY = "framer-bridge:theme";
const isDark = () => document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
const rank = { err: 0, busy: 1 };

/** What a project's row says under its name. */
function projectNote(p, g) {
  const lead = g.blocks.get(p.lead);
  const bad = p.blocks.find((b) => b.st === "err");
  const hostB = p.blocks.find((b) => b.type === "vercel" || b.type === "pages");
  const m = lead.m;
  const note = bad ? (bad.m?.why || (bad.type === "supabase" ? `Supabase ${bad.words.toLowerCase()}` : words(bad)))
    : p.blocks.some((b) => b.dataDown) ? "Partly up" : m?.running ? m.step : hostB?.sub || lead.sub || KINDS[lead.type].name;
  return `${p.blocks.length} systems · ${note}`;
}

export function Home({ g, nav, phone }) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [, bump] = useState(0);
  const list = useRef(null);
  const s = q.trim().toLowerCase();
  const dark = isDark();
  const theme = () => { const t = dark ? "light" : "dark"; store.set(THEME_KEY, t); applyTheme(t); bump((x) => x + 1); };

  // Problems first, then projects, then (when searching) every block, then every action.
  const items = useMemo(() => {
    const pr = problems(g, nav).map((p) => ({ sec: "Needs a look", type: g.blocks.get(p.id)?.type, st: "err", t: `${p.say}: ${p.why[0].toLowerCase()}${p.why.slice(1)}`.replace(/: supabase/, ": Supabase"), fix: p.fix[0], go: p.fix[1] }));
    const ps = projectsOf(g.blocks, g.links).sort((a, b) => (rank[a.st] ?? 2) - (rank[b.st] ?? 2) || a.name.localeCompare(b.name))
      .map((p) => ({ sec: "Projects", type: g.blocks.get(p.lead).type, st: p.st === "ok" ? "" : p.st, t: p.name, n: projectNote(p, g), go: () => nav.block(p.lead, true) }));
    const blocks = s ? [...g.blocks.values()].map((b) => ({ sec: "Blocks", type: b.type, st: b.st === "ok" ? "" : b.st, t: b.name, n: KINDS[b.type].name, go: () => nav.block(b.id, true) })) : [];
    const acts = [
      ["Add a block", I.plus, nav.add],
      ["Check every site now", I.sync, () => { checkAll(); nav.close(); }],
      ["Add Vercel", I.vercel, () => nav.newAt(null, null, null, { allowed: ["vercel"], kind: "vercel" })],
      ["Add Supabase", I.data, () => nav.newAt(null, null, null, { allowed: ["supabase"], kind: "supabase" })],
      ["Activity", I.clock, () => nav.homeSection("activity")],
      ["Account and connections", I.user, () => nav.homeSection("connections")],
      [dark ? "Light appearance" : "Dark appearance", dark ? I.sun : I.moon, theme],
      ["Sign out", I.x, signOut],
    ].map(([t, icon, go]) => ({ sec: "Do", icon, t, go }));
    const all = [...pr, ...ps, ...blocks, ...acts];
    return s ? all.filter((x) => `${x.t} ${x.n || ""}`.toLowerCase().includes(s)).slice(0, 16) : all;
  }, [g, s, dark]);
  // Keep the highlighted row in view by scrolling the list only.
  useEffect(() => {
    const l = list.current, el = l?.querySelector(".item.on");
    if (!el) return;
    if (el.offsetTop < l.scrollTop + 8) l.scrollTop = el.offsetTop - 32;
    else if (el.offsetTop + el.offsetHeight > l.scrollTop + l.clientHeight - 8) l.scrollTop = el.offsetTop + el.offsetHeight - l.clientHeight + 8;
  }, [hi]);
  const key = (e) => {
    if (!items.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => (h + 1) % items.length); }
    if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => (h - 1 + items.length) % items.length); }
    if (e.key === "Enter") { e.preventDefault(); items[Math.min(hi, items.length - 1)]?.go(); }
  };
  const head = <Head onClose={nav.close}><Search value={q} onChange={(v) => { setQ(v); setHi(0); }} onKeyDown={key} placeholder="Search blocks and actions" autoFocus={!phone} label="Search" /></Head>;
  let last = "";
  return (
    <View className="home" bodyRef={list} head={head}>
      <div className="list" role="listbox" aria-label={s ? "Results" : "Home"}>
        {items.map((x, i) => {
          const label = x.sec !== last ? <ListLabel>{x.sec}</ListLabel> : null;
          last = x.sec;
          return (
            <div key={`${x.sec}:${x.t}:${i}`} style={{ display: "contents" }}>
              {label}
              <Item className="pal-item" role="option" aria-selected={i === hi} on={i === hi} onMouseEnter={() => setHi(i)} onClick={() => x.go()}
                lead={<Tile cat={x.type ? KINDS[x.type].cat : null}>{x.type ? kindIcon(x.type) : x.icon}</Tile>}
                title={x.t} under={!!x.n} note={x.fix ? <span className="btn sm">{x.fix}</span> : x.n && <>{x.st && <Dot st={x.st} />}{x.n}</>} />
            </div>
          );
        })}
        {!items.length && <Note>Nothing matches “{q}”.</Note>}
      </div>
    </View>
  );
}

// ------------------------------------------------------------------ a new block: what is it?

const KIND_NOTE = {
  framer: "A published site", webflow: "A published site", wordpress: "A site, kept as a static copy", repo: "A repository", vercel: "Hosting, from its repository",
  supabase: "Data and sign-in", claude: "A Claude account, answering in your repositories", domain: "An address", pages: "Hosting",
};
/** The kinds a new block can be: picking one continues into its step. */
export function Kinds({ kinds, from, nav, onPick }) {
  return (
    <View className="kinds" head={<Head lead={<Tile>{I.plus}</Tile>} title="New block" note={from ? `From ${from.name}` : "What is it?"} onClose={nav.cancelNew} closeLabel="Cancel" />}>
      <div className="list">
        {kinds.map((t) => <Item key={t} lead={<Tile cat={KINDS[t].cat}>{kindIcon(t)}</Tile>} title={KINDS[t].name} note={KIND_NOTE[t]} under onClick={() => onPick(t)} aria-label={KINDS[t].name} />)}
      </div>
    </View>
  );
}
