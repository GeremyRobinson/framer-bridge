// The island opened: tiles on one grid, like Control Center. Home has a tile per project,
// problems first with their fix, and the few things you'd do anywhere; a block has its
// overview: its live actions first (the ink one is what you'd most likely do), then a
// doorway into each of its sections (sections.jsx). A doorway sums up what's inside in
// a line the canvas doesn't show; tapping it grows it into the section. Typing in Home's
// search turns the grid into a list of everything you can jump to or do.

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { S, checkAll, signOut } from "../lib/bridge.js";
import { KINDS, projectsOf } from "../lib/graph.js";
import { perDay, hasSupabaseToken, DAYS } from "../lib/systems.js";
import { hasVercelToken } from "../lib/domains.js";
import { store } from "../lib/store.js";
import { short } from "../lib/format.js";
import { Dot, Ring, View, Head, Status, Icon, Field, Item, ListLabel, Note, SectionView } from "./masters.jsx";
import { Tile, Grid, TileSize } from "./tiles.jsx";
import { I, kindIcon } from "./icons.jsx";
import { Chip, Bars } from "./Widgets.jsx";
import { plan, doorTile, activity, agoShort, applyTheme, ActivitySection, ConnectionsSection } from "./sections.jsx";
import { problems, words } from "./bar.jsx";

const THEME_KEY = "framer-bridge:theme";
const isDark = () => document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);

// ------------------------------------------------------------------ Home

/** What a project's widget says under its name, and its last week as bars. */
function projectFace(p, g) {
  const lead = g.blocks.get(p.lead);
  const bad = p.blocks.find((b) => b.st === "err");
  const hostB = p.blocks.find((b) => b.type === "vercel" || b.type === "pages");
  const proj = lead.project && S.projects.get(lead.project);
  const m = lead.m;
  const note = bad ? (bad.m?.why || (bad.type === "supabase" ? `Supabase ${bad.words.toLowerCase()}` : words(bad)))
    : p.blocks.some((b) => b.dataDown) ? "Partly up" : m?.running ? m.step : hostB?.sub || lead.sub || KINDS[lead.type].name;
  const per = hostB?.perDay?.some(Boolean) ? hostB.perDay : proj?.runs ? perDay(proj.runs.map((r) => r.created_at)) : hostB?.perDay || Array(DAYS).fill(0);
  return { note, bars: per.slice(-7), k: hostB ? "host" : KINDS[lead.type].cat };
}
const rank = { err: 0, busy: 1 };

export function Home({ g, ui, nav, phone }) {
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [, bump] = useState(0);
  const list = useRef(null);
  const s = q.trim().toLowerCase();
  const projects = useMemo(() => projectsOf(g.blocks, g.links).sort((a, b) => (rank[a.st] ?? 2) - (rank[b.st] ?? 2)), [g]);
  const dark = isDark();
  const theme = () => { const t = dark ? "light" : "dark"; store.set(THEME_KEY, t); applyTheme(t); bump((x) => x + 1); };

  // Searching: problems first, then projects, blocks and every action.
  const items = useMemo(() => {
    if (!s) return [];
    const pr = problems(g, nav).map((p) => ({ sec: "Needs a look", type: g.blocks.get(p.id)?.type, t: `${p.say}: ${p.why[0].toLowerCase()}${p.why.slice(1)}`.replace(/: supabase/, ": Supabase"), n: p.fix[0], go: p.fix[1] }));
    const ps = projects.map((p) => ({ sec: "Projects", type: g.blocks.get(p.lead).type, st: p.st, t: p.name, n: `${p.blocks.length} systems`, go: () => nav.block(p.lead, true) }));
    const blocks = [...g.blocks.values()].map((b) => ({ sec: "Blocks", type: b.type, st: b.st, t: b.name, n: KINDS[b.type].name, go: () => nav.block(b.id, true) }));
    const acts = [
      ["Add a block", I.plus, nav.add],
      ["Check every site now", I.sync, () => { checkAll(); nav.close(); }],
      ["Add Supabase", I.data, () => nav.newAt(null, null, null, { allowed: ["supabase"], kind: "supabase" })],
      ["Add Vercel", I.vercel, () => nav.newAt(null, null, null, { allowed: ["vercel"], kind: "vercel" })],
      ["Activity", I.clock, () => nav.homeSection("activity")],
      ["Account and connections", I.user, () => nav.homeSection("connections")],
      [dark ? "Light appearance" : "Dark appearance", dark ? I.sun : I.moon, () => { theme(); nav.close(); }],
      ["Sign out", I.x, signOut],
    ].map(([t, icon, go]) => ({ sec: "Actions", icon, t, n: "", go }));
    return [...pr, ...ps, ...blocks, ...acts].filter((x) => `${x.t} ${x.n}`.toLowerCase().includes(s)).slice(0, 14);
  }, [g, s, dark]);
  // Keep the highlighted row in view by scrolling the list only (scrollIntoView would
  // scroll the canvas behind it too). At the bar's tallest the list fades out over its
  // last 28px: stop above that.
  useEffect(() => {
    const l = list.current, el = l?.querySelector(".pal-item.on");
    if (!el) return;
    const fade = l.closest(".inner")?.classList.contains("scroll") ? 28 : 0;
    if (el.offsetTop < l.scrollTop + 6) l.scrollTop = el.offsetTop - 30;
    else if (el.offsetTop + el.offsetHeight > l.scrollTop + l.clientHeight - fade) l.scrollTop = el.offsetTop + el.offsetHeight - l.clientHeight + fade;
  }, [hi]);
  const key = (e) => {
    if (!items.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => (h + 1) % items.length); }
    if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => (h - 1 + items.length) % items.length); }
    if (e.key === "Enter") { e.preventDefault(); items[Math.min(hi, items.length - 1)]?.go(); }
  };
  const head = <Head onClose={nav.close}><Field icon={I.search} value={q} onChange={(v) => { setQ(v); setHi(0); }} onKeyDown={key} placeholder="Search blocks and actions" autoFocus={!phone} label="Search" /></Head>;

  if (s) {
    let last = "";
    return (
      <View className="pal" bodyRef={list} head={head}>
        <div className="m-list" role="listbox">
          {items.map((x, i) => {
            const label = x.sec !== last ? <ListLabel>{x.sec}</ListLabel> : null;
            last = x.sec;
            return (
              <div key={`${x.sec}:${x.t}:${i}`} style={{ display: "contents" }}>
                {label}
                <Item className="pal-item" role="option" aria-selected={i === hi} on={i === hi} onMouseEnter={() => setHi(i)} onClick={() => x.go()}
                  lead={x.type ? <span className={`c-${KINDS[x.type].cat}`}><Chip type={x.type} /></span> : <Icon>{x.icon}</Icon>}
                  title={x.t} note={(x.n || (x.st && x.st !== "ok")) && <>{x.st && x.st !== "ok" && <Dot st={x.st} />}{x.n}</>} />
              </div>
            );
          })}
          {!items.length && <Note>Nothing matches “{q}”.</Note>}
        </div>
      </View>
    );
  }

  // A section of Home: Activity, or Connections.
  const homeSec = HOME_SECTIONS[ui.section];
  if (homeSec) {
    const Body = homeSec.Body;
    return <SectionView title={homeSec.title} note={homeSec.note} nav={nav}><Body g={g} nav={nav} /></SectionView>;
  }
  const tile = (p) => {
    const f = projectFace(p, g);
    return <Tile key={p.id} size="w2" k={f.k} head={p.name} headText dot={p.st} label={f.note} chart={<Bars values={f.bars} />} tone={p.st === "err" ? "err" : undefined} onClick={() => nav.block(p.lead, true)} name={`${p.name}: ${f.note}`} />;
  };
  const pr = problems(g, nav);
  const { compact } = useContext(TileSize);
  // A project with a problem shows as that problem, with its fix, not twice.
  const ids = new Set(pr.map((x) => x.id));
  const shown = projects.filter((p) => !p.blocks.some((b) => ids.has(b.id)));
  const wide = [
    ...pr.map((x) => <Tile key={`pr:${x.id}`} size="w2" tone="err" icon={<Ring sm c="err" />} head={x.say} headText value={x.fix[0]} label={compact ? undefined : x.why} onClick={x.fix[1]} name={`${x.say}: ${x.why}. ${x.fix[0]}`} />),
    ...shown.map(tile),
  ];
  const acts = activity(g);
  const conn = 1 + hasVercelToken() + hasSupabaseToken();
  // Problems first, each with its fix, then the projects: the first of them, then what
  // you'd do anywhere (so it's always on the first page), then the rest.
  return (
    <View className="tiles" head={head}>
      <Grid label="Home" keep="home">
        {wide[0]}
        <Tile key="add" tone="ink" icon={I.plus} value="Add" label="A block" onClick={nav.add} name="Add a block" />
        <Tile key="check" icon={I.sync} value="Check" label="Every site" onClick={() => { checkAll(); nav.close(); }} name="Check every site now" />
        <Tile key="activity" door icon={I.clock} head="Activity" value={acts[0] ? agoShort(acts[0].when) : "Quiet"} short={acts[0] ? short(acts[0].when) : undefined} label={acts[0]?.title || "Nothing yet"} dot={acts[0]?.dot === "busy" || acts[0]?.dot === "err" ? acts[0].dot : undefined}
          onClick={(e) => nav.section("activity", e.currentTarget)} name={`Activity: ${acts[0]?.title || "nothing yet"}`} />
        <Tile key="conn" door icon={I.user} head="Logins" value={`${conn} of 3`} label={S.me?.login || "Logins"} onClick={(e) => nav.section("connections", e.currentTarget)} name={`Connections: ${conn} of 3 connected`} />
        <Tile key="theme" icon={dark ? I.sun : I.moon} value={dark ? "Light" : "Dark"} label="Appearance" onClick={theme} name={dark ? "Light appearance" : "Dark appearance"} />
        {wide.slice(1)}
      </Grid>
    </View>
  );
}

const HOME_SECTIONS = {
  activity: { title: "Activity", note: "Every project", Body: ActivitySection },
  connections: { title: "Connections", note: "Account", Body: ConnectionsSection },
};

// ------------------------------------------------------------------ one block

/**
 * A block in the island. Its overview: the head, then its live actions and a doorway per
 * section (sections.jsx). A section: the doorway grown into the island, with Back.
 */
export function BlockView({ g, ui, nav }) {
  const b = g.blocks.get(ui.sel);
  const p = b ? plan(b, g, nav) : null;
  // What the doorways sum up, asked for once the overview opens.
  useEffect(() => { p?.doors.forEach((d) => d.want?.()); }, [ui.sel]);
  if (!b) return <View head={<Head lead={<Icon>{I.x}</Icon>} title="This block is gone" onClose={nav.close} />} />;
  const cat = `c-${KINDS[b.type].cat}`;
  const sec = ui.section && p.doors.find((d) => d.key === ui.section);
  if (sec) {
    const Body = sec.Body;
    return <SectionView className={cat} title={sec.title} note={b.name} nav={nav}><Body b={b} g={g} nav={nav} ui={ui} /></SectionView>;
  }
  const down = b.type === "supabase" && b.st === "err";
  return (
    <View className={`tiles ${cat}`}
      head={<Head lead={<Chip type={b.type} />} title={b.name} note={KINDS[b.type].name} status={<Status st={b.st}>{words(b)}</Status>} onClose={nav.close} />}>
      <Grid label={b.name} keep={b.id}>
        {p.actions}
        {p.doors.map((d) => doorTile(d, nav))}
      </Grid>
      {down && <p className="m-impact t-note"><b>{b.words}.</b> {b.impact || "Anything that reads or writes its data stops until it's back."}</p>}
      {b.dataDown && b.type !== "supabase" && <p className="m-impact t-note"><b>Partly up.</b> {b.dataDown} isn't answering, so anything that needs its data stops.</p>}
    </View>
  );
}

// ------------------------------------------------------------------ a new block: what is it?

const KIND_TILE = {
  framer: ["Framer", "A site"], repo: ["GitHub", "A repository"], vercel: ["Vercel", "Hosting"],
  supabase: ["Supabase", "Data, sign-in"], domain: ["Domain", "An address"], pages: ["Pages", "Hosting"],
};
/** The kinds a new block can be, as widgets: picking one continues into its step. */
export function Kinds({ kinds, from, nav, onPick }) {
  return (
    <View className="tiles" head={<Head lead={<Icon>{I.plus}</Icon>} title="New block" note={from ? `From ${from.name}` : "What is it?"} onClose={nav.cancelNew} closeLabel="Cancel" />}>
      <Grid label="Kinds">
        {kinds.map((t) => <Tile key={t} k={KINDS[t].cat} icon={kindIcon(t)} value={KIND_TILE[t][0]} label={KIND_TILE[t][1]} onClick={() => onPick(t)} name={KINDS[t].name} />)}
      </Grid>
    </View>
  );
}
