// The island opened: live widgets on one grid, like Control Center. Home has a widget per
// project and the few things you'd do anywhere; a block has the widgets for its kind.
// Each widget shows one live thing and does one thing; the ink one is what you'd most
// likely do. More opens the block's full details under the grid. Typing in Home's search
// turns the grid into a list of everything you can jump to or do.

import { useEffect, useMemo, useRef, useState } from "react";
import { S, sync, pull, checkAll, signOut, say, changed, refreshProject } from "../lib/bridge.js";
import { liveUrl, pub, vercelImportUrl } from "../lib/status.js";
import { KINDS, projectsOf, domainChecks } from "../lib/graph.js";
import { loadSupabase, loadRepo, perDay, hasSupabaseToken, DAYS } from "../lib/systems.js";
import { checkDomain } from "../lib/domains.js";
import { clock, nextCheck, secs, short, host } from "../lib/format.js";
import { store } from "../lib/store.js";
import { Dot, Ring, View, Head, Status, Icon, Field, Item, ListLabel, Note } from "./masters.jsx";
import { Tile, Grid } from "./tiles.jsx";
import { I, kindIcon } from "./icons.jsx";
import { Chip, Bars, Spark, Meter, Sw } from "./Widgets.jsx";
import { BlockDetails, applyTheme } from "./views.jsx";
import { SizePicker } from "./systemViews.jsx";
import { problems, words } from "./bar.jsx";

const THEME_KEY = "framer-bridge:theme";
const isDark = () => document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
const countdown = () => clock((nextCheck() - Date.now()) / 1000);
const since = (iso) => clock(secs(iso, new Date()) || 0).replace(/^0/, "");
/** "30m ago", "Just now". */
const agoShort = (iso) => { const s = short(iso); return s === "–" ? "Not yet" : s === "now" ? "Just now" : `${s} ago`; };
/** When something was last checked, short enough for a widget: "20s ago", "3m ago". */
const checked = (iso) => { const s = secs(iso, new Date()) ?? 0; return s < 5 ? "Just now" : s < 60 ? `${s}s ago` : agoShort(iso); };
const sum = (xs) => (xs || []).reduce((a, n) => a + n, 0);
const mb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const dataOf = (g, x) => g.links.map((l) => l.to === x.id && g.blocks.get(l.from)).find((s) => s?.type === "supabase");
const copy = (url) => navigator.clipboard?.writeText(url).then(() => say(`Copied ${host(url)}`), () => say(host(url), ""));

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

export function Home({ g, nav, phone }) {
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
      ["Activity", I.clock, () => nav.to("activity")],
      ["Account and connections", I.user, () => nav.to("account")],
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

  const tile = (p) => {
    const f = projectFace(p, g);
    return <Tile key={p.id} size="w2" k={f.k} head={p.name} headText dot={p.st} label={f.note} chart={<Bars values={f.bars} />} tone={p.st === "err" ? "err" : undefined} onClick={() => nav.block(p.lead, true)} name={`${p.name}: ${f.note}`} />;
  };
  // The first two projects, then what you'd do anywhere (so it's always on the first
  // page), then the rest of the projects on the pages after.
  return (
    <View className="tiles" head={head}>
      <Grid label="Home">
        {projects.slice(0, 2).map(tile)}
        <Tile key="add" tone="ink" icon={I.plus} value="Add" label="A block" onClick={nav.add} name="Add a block" />
        <Tile key="check" icon={I.sync} value="Check" label="Every site" onClick={() => { checkAll(); nav.close(); }} name="Check every site now" />
        <Tile key="account" icon={I.user} value="Account" label={S.me?.login || "Logins"} onClick={() => nav.to("account")} name="Account and connections" />
        <Tile key="theme" icon={dark ? I.sun : I.moon} value={dark ? "Light" : "Dark"} label="Appearance" onClick={theme} name={dark ? "Light appearance" : "Dark appearance"} />
        {projects.slice(2).map(tile)}
      </Grid>
    </View>
  );
}

// ------------------------------------------------------------------ one block

/** A Bridge site's repository: sync, the live site, the next check, deploys. */
function siteRepoTiles(b, g, nav, more) {
  const p = S.projects.get(b.project), m = b.m, run = p?.runs?.[0];
  const gh = `https://github.com/${b.project}`;
  if (!p?.loaded || !m) return [<Tile key="load" icon={<Ring spin sm />} value="Reading" label="From GitHub" disabled />, <Tile key="gh" tone="ink" icon={I.repo} value="GitHub" label="Repository" href={gh} />];
  const url = liveUrl(p);
  const h = g.blocks.get(`h:${p.full}`);
  const per = h?.perDay || S.repoInfo.get(p.full)?.deploysPerDay;
  const n = per ? sum(per) : p.lastDeploy ? 1 : 0;
  const live = { ok: "Live", err: "Down", busy: "Updating" }[m.live] || "Not yet";
  return [
    m.running ? <Tile key="sync" tone="run" icon={<Ring spin sm c="busy" />} value={<Sw className="t-text">{m.since ? since(m.since) : "0:00"}</Sw>} label={`${m.step.split(" ")[0]}…`} name={`Syncing: ${m.step}`} />
      : m.why ? <Tile key="sync" tone="err" icon={I.sync} value="Retry" label={m.why} onClick={() => sync([p.full])} />
      : <Tile key="sync" tone="ink" icon={I.sync} value="Sync" label={run ? agoShort(run.run_started_at || run.created_at) : "Not yet"} onClick={() => sync([p.full])} />,
    <Tile key="live" icon={I.out} dot={m.live === "idle" ? "" : m.live} value={live} label={host(url)} href={url} />,
    <Tile key="next" icon={I.clock} value={p.paused ? "Paused" : <Sw className="t-text">{m.running ? "–" : countdown()}</Sw>} label={p.paused ? "Auto-sync" : "Next check"} onClick={() => sync([p.full], false)} />,
    m.why && run ? <Tile key="gh" icon={I.log} value="Run log" label="What failed" href={run.html_url} /> : <Tile key="gh" icon={I.repo} value="GitHub" label="Repository" href={gh} />,
    <Tile key="deploys" size="w2" k="host" icon={kindIcon(h?.type || "pages")} head={`Deploys, ${DAYS} days`} value={String(n)} figure chart={<Bars values={per || Array(DAYS).fill(0)} />} onClick={() => h && nav.block(h.id)} name={`${n} deploys in ${DAYS} days`} />,
    <Tile key="pages" icon={I.pages} value={p.report ? String(p.report.pages.length) : "–"} label="Pages" onClick={more} />,
  ];
}

/** Any other repository: GitHub, its version, where it's hosted, its data. */
function repoTiles(b, g, nav) {
  const i = b.info, h = g.blocks.get(`h:${b.full}`);
  const d = S.linkRepos.get(b.full);
  const data = h && dataOf(g, h);
  const out = [<Tile key="gh" tone="ink" icon={I.repo} value="GitHub" label={i?.loaded ? (i.private ? "Private" : "Public") : "Repository"} href={`https://github.com/${b.full}`} />];
  if (!i?.loaded) out.push(<Tile key="load" icon={<Ring spin sm />} value="Reading" label="From GitHub" disabled />);
  else {
    out.push(<Tile key="ver" icon={I.clock} value={i.version || agoShort(i.pushedAt)} label={i.version ? "Version" : "Last push"} href={`https://github.com/${b.full}/commits`} />);
    out.push(i.host
      ? <Tile key="host" k="host" icon={kindIcon(i.host)} dot={h?.st} value={i.host === "vercel" ? "Vercel" : "Pages"} label={i.liveUrl ? host(i.liveUrl) : "Hosting"} onClick={() => h && nav.block(h.id)} name={`Hosted on ${KINDS[i.host].name}`} />
      : <Tile key="host" icon={I.globe} value="None" label="Not hosted" disabled />);
  }
  if (data) out.push(<Tile key="data" k="data" icon={I.data} dot={data.st} value="Data" label={data.name} onClick={() => nav.block(data.id)} />);
  else if (i?.supabase) out.push(<Tile key="supa" size="w2" k="data" icon={I.data} value="Add its Supabase" label="It uses Supabase" onClick={() => nav.dataFor(h || b)} name="Add its Supabase" />);
  if (d?.links.pull.length > 0) out.push(<Tile key="pull" icon={I.sync} value="Copy now" label="From linked" onClick={() => pull(b.full)} />);
  out.push(<Tile key="copy" icon={I.copy} value="Copy" label="A folder to…" onClick={() => nav.newFrom(b, "repo")} name="Copy a folder to…" />);
  return out;
}

function framerTiles(b, g, nav, more) {
  const p = b.projects.map((f) => S.projects.get(f)).find((x) => x?.report) || S.projects.get(b.projects[0]);
  const r = p && pub(p.report);
  const out = [<Tile key="view" tone="ink" icon={I.out} value="View site" short="View" label={host(b.url)} href={b.url} />];
  if (b.loose) {
    out.push(<Tile key="connect" size="w2" k="code" icon={I.repo} value="Connect" label="To a repository" onClick={() => nav.newFrom(b, "repo")} name="Connect to a repository" />);
    return out;
  }
  out.push(<Tile key="pub" icon={I.clock} value={r?.publishedAt ? agoShort(r.publishedAt) : "–"} label="Published" onClick={more} />);
  out.push(<Tile key="pages" icon={I.pages} value={p?.report ? String(p.report.pages.length) : "–"} label="Pages" onClick={more} />);
  if (p) out.push(<Tile key="repo" k="code" icon={I.repo} value={p.full.split("/")[1]} label="Exports to" onClick={() => nav.block(`r:${p.full}`)} />);
  return out;
}

/** GitHub Pages or Vercel, set up by Bridge or found from a repository's deploys. */
function hostTiles(b, g, nav) {
  const proj = b.project && S.projects.get(b.project);
  const i = b.info;
  const url = proj?.loaded ? liveUrl(proj) : i?.liveUrl || i?.deploys?.find((d) => d.state === "success")?.url || (b.sub && `https://${b.sub}`);
  const vercel = b.type === "vercel";
  const link = proj?.loaded && vercel && !proj.vercelLinked;
  const per = b.perDay || Array(DAYS).fill(0);
  const last = i?.deploys?.[0];
  const lastAt = last?.at || proj?.lastDeploy;
  const failed = (i?.deploys || []).filter((d) => ["failure", "error"].includes(d.state)).length;
  const word = b.dataDown ? "Partly" : b.st === "ok" ? "Live" : b.st === "err" ? "Down" : b.st === "busy" ? "Deploying" : "Not yet";
  const data = dataOf(g, b);
  const out = [];
  if (link) out.push(<Tile key="link" tone="ink" icon={I.vercel} value="Link" label="To Vercel" href={vercelImportUrl(proj.full)} name="Link to Vercel" />);
  if (url) out.push(<Tile key="view" tone={link ? undefined : "ink"} icon={I.out} value="View site" short="View" label={host(url)} href={url} />);
  out.push(<Tile key="live" icon={kindIcon(b.type)} dot={b.st} value={word} label={vercel ? "On Vercel" : "On GitHub Pages"} onClick={() => (proj ? refreshProject(proj.full) : loadRepo(b.full)).then(() => say(`Checked ${b.name}`))} name={`${word} ${vercel ? "on Vercel" : "on GitHub Pages"}`} />);
  out.push(<Tile key="deploys" size="w2" icon={kindIcon(b.type)} head={`Deploys, ${DAYS} days${failed ? `, ${failed} failed` : ""}`} value={String(sum(per))} figure chart={<Bars values={per} />} href={`https://github.com/${b.full}/deployments`} name={`${sum(per)} deploys in ${DAYS} days`} />);
  out.push(<Tile key="last" size="w2" icon={I.clock} value={lastAt ? agoShort(lastAt) : "None yet"} label={last && i?.message && last.sha === i.sha ? `Last deploy: ${i.message}` : "Last deploy"} href={`https://github.com/${b.full}/deployments`} />);
  out.push(data
    ? <Tile key="data" k="data" icon={I.data} dot={data.st} value="Data" label={data.name} onClick={() => nav.block(data.id)} name={`Data: ${data.name}`} />
    : <Tile key="data" k="data" icon={I.data} value="Supabase" short="Data" label="Connect it" onClick={() => nav.dataFor(b)} name="Connect Supabase" />);
  if (b.project) out.push(<Tile key="domain" k="address" icon={I.domain} value="Domain" label="Add one" onClick={() => nav.newFrom(b, "domain")} />);
  out.push(<Tile key="gh" icon={I.repo} value="GitHub" label="Repository" href={`https://github.com/${b.full}`} />);
  if (url) out.push(<Tile key="copy" icon={I.copy} value="Copy" label="The address" onClick={() => copy(url)} name="Copy the address" />);
  return out;
}

function domainTiles(b, g, nav, more) {
  const url = `https://${b.domain}`;
  if (b.plain) {
    return [
      <Tile key="view" tone="ink" icon={I.out} value="View site" short="View" label={b.domain} href={url} />,
      <Tile key="up" icon={I.domain} dot={b.st} value={b.dataDown ? "Partly" : b.st === "ok" ? "Up" : "Down"} label={b.st === "ok" ? "Answering" : "Not answering"} onClick={() => loadRepo(b.full)} />,
    ];
  }
  const p = S.projects.get(b.project), key = `${b.project} ${b.domain}`, c = domainChecks.get(key);
  const recheck = () => { say("Checking its DNS", "busy"); checkDomain(p, b.domain).then((r) => { domainChecks.set(key, r); changed(); say(r.ok ? `${b.domain} points here` : `${b.domain} isn't set up yet`, r.ok ? "ok" : ""); }, () => {}); };
  return [
    <Tile key="view" tone="ink" icon={I.out} value="View site" short="View" label={b.domain} href={url} />,
    <Tile key="dns" icon={I.domain} dot={b.st} value="DNS" label={!c ? "Checking" : c.ok ? "Points here" : c.serves ? `Points to ${c.serves}` : "Not set up"} onClick={recheck} name={`DNS: ${!c ? "checking" : c.ok ? "points here" : "not set up"}`} />,
    <Tile key="https" icon={I.lock} dot={c?.ok ? "ok" : ""} value="HTTPS" label={c?.ok ? "Follows DNS" : "After DNS"} onClick={more} />,
  ];
}

function supabaseTiles(b, g, nav, more) {
  const s = b.s, u = s?.usage;
  const dash = `https://supabase.com/dashboard/project/${b.ref}`;
  const open = <Tile key="open" icon={I.out} value="Open" label="Supabase" href={dash} name="Open in Supabase" />;
  if (!hasSupabaseToken()) return [<Tile key="connect" tone="ink" icon={I.key} value="Connect" label="Supabase token" onClick={more} name="Connect Supabase" />, open];
  const checking = !s || (!s.health && !s.err);
  const out = [
    <Tile key="health" tone="ink" icon={checking ? <Ring spin sm /> : I.heart} dot={b.st === "ok" ? undefined : b.st} value={b.words} short={b.words === "Healthy" ? "Up" : undefined} label={s?.checkedAt ? checked(s.checkedAt) : "Checking"}
      onClick={() => { loadSupabase(b.ref, { usage: true }); say("Checking", "busy"); }} name="Check now" />,
  ];
  if (u) {
    out.push(<Tile key="people" size="w2" icon={I.user} head="People" value={String(u.users)} figure chart={u.daily?.length > 1 && <Spark values={u.daily} w={200} h={34} />} href={`${dash}/auth/users`} name={`${u.users} people, ${u.new7} new this week`} />);
    out.push(open);
    out.push(<Tile key="db" size="w2" icon={I.data} head="Database" value={`${mb(u.dbBytes)} of 500 MB`} under={<Meter value={u.dbBytes / 500e6} />} href={`${dash}/editor`} name={`Database: ${mb(u.dbBytes)} of 500 MB`} />);
    if (u.jobs) out.push(<Tile key="jobs" icon={I.jobs} dot={u.jobs.ran > u.jobs.ok ? "busy" : "ok"} value={u.jobs.ran ? `${u.jobs.ok}/${u.jobs.ran}` : String(u.jobs.jobs)} label={u.jobs.ran ? "Jobs today" : "Jobs"} href={`${dash}/integrations/cron/jobs`} />);
    if (u.users > 0) out.push(<Tile key="auth" icon={I.key} dot="ok" value={String(u.active7)} label="Signed in" href={`${dash}/auth/users`} name={`${u.active7} signed in this week`} />);
    if (u.realtime > 0) out.push(<Tile key="rt" icon={I.bolt} value={String(u.realtime)} label={u.realtime === 1 ? "Live table" : "Live tables"} href={`${dash}/realtime/inspector`} />);
    if (u.functions > 0) out.push(<Tile key="fn" icon={I.log} value={String(u.functions)} label="Functions" href={`${dash}/database/functions`} />);
    if (u.buckets > 0) out.push(<Tile key="st" icon={I.pages} value={String(u.buckets)} label="Buckets" href={`${dash}/storage/buckets`} />);
  } else out.push(open);
  return out;
}

/** What the More widget calls what it opens. */
const MORE = { framer: "Settings", repo: "Details", pages: "Deploys", vercel: "Deploys", domain: "Records", supabase: "Details" };

export function BlockView({ g, ui, nav }) {
  const b = g.blocks.get(ui.sel);
  if (!b) return <View head={<Head lead={<Icon>{I.x}</Icon>} title="This block is gone" onClose={nav.close} />} />;
  const more = !!ui.more;
  const toggle = () => nav.to("block", { more: !more });
  const tiles = b.type === "framer" ? framerTiles(b, g, nav, toggle)
    : b.type === "repo" ? (b.project ? siteRepoTiles(b, g, nav, toggle) : repoTiles(b, g, nav))
    : b.type === "vercel" || b.type === "pages" ? hostTiles(b, g, nav)
    : b.type === "domain" ? domainTiles(b, g, nav, toggle)
    : b.type === "supabase" ? supabaseTiles(b, g, nav, toggle) : [];
  const down = b.type === "supabase" && b.st === "err";
  return (
    <View className={`tiles c-${KINDS[b.type].cat}`}
      head={<Head lead={<Chip type={b.type} />} title={b.name} note={KINDS[b.type].name} status={<Status st={b.st}>{words(b)}</Status>} onClose={nav.close} />}>
      <Grid label={b.name}>
        {tiles}
        <Tile key="more" pin muted icon={I.more} value={more ? "Less" : "More"} label={MORE[b.type]} onClick={toggle} name={more ? "Less" : "More"} expanded={more} />
      </Grid>
      {down && <p className="m-impact t-note"><b>{b.words}.</b> {b.impact || "Anything that reads or writes its data stops until it's back."}</p>}
      {b.dataDown && b.type !== "supabase" && <p className="m-impact t-note"><b>Partly up.</b> {b.dataDown} isn't answering, so anything that needs its data stops.</p>}
      {more && <div className="m-more"><BlockDetails b={b} g={g} nav={nav} ui={ui} /><SizePicker b={b} /></div>}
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
