// The canvas, worked out from what Bridge found: every connection becomes blocks
// joined by cables. A Framer site feeds a repository; a repository is hosted on
// GitHub Pages or Vercel and can copy folders into other repositories; a host serves
// the site's domains; a Supabase project feeds the app that reads it. Blocks that are
// joined form a project, named by a tag above its first block.

import { S, allLinks } from "./bridge.js";
import { model, linkState, onVercel, liveUrl } from "./status.js";
import { siteDomains } from "./domains.js";
import { supaState } from "./systems.js";
import { host } from "./format.js";
import { runState } from "./ai.js";
import { BUILDERS, isSite, builderOf, builderOfProject } from "./builders.js";

/**
 * What each kind of block is. cat: the kind of system, which sets its colour (never
 * green, amber or red, so a light always means health). title: its card's header.
 * to: what its cable can reach. sizes: the card sizes it comes in (s: the header and its
 * rows; m: adds the last run, or the figure; l: adds a chart). An address is always compact.
 */
export const KINDS = {
  // The site builders (builders.js): each a published site that feeds a repository.
  ...Object.fromEntries(Object.entries(BUILDERS).map(([key, b]) => [key, { name: b.kind, title: b.name, cat: "design", to: ["repo"], sizes: ["s", "m"], what: b.what }])),
  repo: { name: "GitHub repository", title: "GitHub", cat: "code", to: ["repo", "pages", "vercel"], sizes: ["s", "m", "l"], what: "Where the code lives. It can copy a folder into another repository, or be hosted." },
  pages: { name: "GitHub Pages", title: "GitHub Pages", cat: "host", to: ["domain"], sizes: ["s", "m"], what: "Free hosting for a public repository." },
  vercel: { name: "Vercel", title: "Vercel", cat: "host", to: ["domain"], sizes: ["s", "m"], what: "Hosting for any repository, private ones included." },
  domain: { name: "Domain", title: "Address", cat: "address", to: ["repo", "supabase"], sizes: ["s"], what: "Your own address. Bridge shows the DNS records to add and checks them." },
  claude: { name: "Claude", title: "Claude", cat: "ai", to: ["repo"], sizes: ["s", "m"], what: "One of your Claude accounts. It answers its own @ phrase in the issues and pull requests of the repositories it's joined to." },
  supabase: { name: "Supabase", title: "Supabase", cat: "data", to: ["pages", "vercel"], sizes: ["s", "m", "l"], what: "A database, sign-in and more. Bridge shows what it's used for and whether it's answering." },
};
/** What each size adds, in words, for the size picker. */
export const SIZE_WORDS = { s: "Small: the header and its rows", m: "Medium: adds the last run and the figure", l: "Large: adds a chart" };

/** A cable is the colour of what flows through it: what its source block is. */
export const cableKind = (a) => KINDS[a?.type]?.cat || "code";

/** Cards are 256px wide; their height follows what's in them. An address is compact. */
export const UNIT = 256;
const GUESS = { s: 150, m: 250, l: 330 };
/** Each card's measured [width, height] (the canvas measures them as they render). */
export const measured = new Map();
export const defaultSize = (b) => (b.type === "supabase" ? "l" : b.type === "repo" && b.project ? "m" : (b.type === "vercel" || b.type === "pages") && b.perDay?.some(Boolean) ? "m" : "s");
export const isCompact = (b) => b?.type === "domain";
export const sizeOf = (b) => measured.get(b?.id) || (isCompact(b) ? [232, 52] : [UNIT, GUESS[b?.size || "s"]]);

/**
 * The outcome an out port shows: "busy" while it runs, then "ok" or "err" for how its
 * last run went. "" when nothing runs, or it's simply healthy (health is quiet).
 */
export function outcome(b) {
  if (!b) return "";
  if (b.type === "repo" && b.m) return b.m.running ? "busy" : b.m.state[0] === "err" ? "err" : b.m.cur ? (b.m.cur.s.check === "err" || b.m.cur.s.build === "err" || b.m.cur.s.deploy === "err" ? "err" : "ok") : "";
  if ((b.type === "vercel" || b.type === "pages") && b.project) {
    const p = S.projects.get(b.project), m = p?.loaded && model(p);
    return !m ? "" : m.deploy === "busy" ? "busy" : m.deploy === "err" || m.live === "err" ? "err" : m.live === "ok" ? "ok" : "";
  }
  if (b.type === "vercel" || b.type === "pages") {
    const d = b.info?.deploys?.[0];
    if (b.st === "busy" && !b.dataDown) return "busy";
    if (b.st === "err") return "err";
    return d ? (d.state === "success" || d.state === "inactive" ? "ok" : ["failure", "error"].includes(d.state) ? "err" : "busy") : "";
  }
  if (b.type === "claude") return b.busy ? "busy" : b.d?.runs?.[0] ? runState(b.d.runs[0]) : "";
  return b.st === "err" ? "err" : "";
}

/** Domain checks, cached across renders: `${full} ${domain}` -> result of checkDomain. */
export const domainChecks = new Map();

const worst = (...sts) => (sts.includes("err") ? "err" : sts.includes("busy") ? "busy" : sts.includes("ok") ? "ok" : "");

/** Blocks and links for everything Bridge knows about. */
export function graph() {
  const blocks = new Map();
  const links = [];
  const add = (b) => { if (!blocks.has(b.id)) blocks.set(b.id, b); return blocks.get(b.id); };
  const link = (from, to, st, extra = {}) => { if (!links.some((l) => l.from === from && l.to === to)) links.push({ id: `${from}>${to}`, from, to, st, ...extra }); };
  const repoBlock = (full) => add({ id: `r:${full}`, type: "repo", full, name: full.split("/")[1], sub: full, info: S.repoInfo.get(full) });

  for (const p of S.projects.values()) {
    const m = p.loaded ? model(p) : null;
    const st = !m ? "busy" : m.state[0];
    const f = add({ id: `f:${p.config.framerUrl}`, type: builderOfProject(p), url: p.config.framerUrl, name: host(p.config.framerUrl), projects: [] });
    f.projects.push(p.full);
    // A site's light: could Bridge reach it when it last checked.
    const fs = !m ? "busy" : m.source === "idle" ? "" : m.source;
    f.st = worst(f.st || "", fs);
    const r = repoBlock(p.full);
    Object.assign(r, { project: p.full, st, m });
    link(f.id, r.id, !m ? "busy" : m.source === "err" || m.export === "err" ? "err" : m.running ? "busy" : p.paused ? "" : "ok");
    const vercel = onVercel(p);
    const info = S.repoInfo.get(p.full);
    const h = add({ id: `h:${p.full}`, type: vercel ? "vercel" : "pages", project: p.full, full: p.full, name: p.full.split("/")[1], sub: p.loaded ? host(liveUrl(p)) : "", info, perDay: info?.deploysPerDay });
    h.st = !m ? "busy" : m.live === "idle" ? "" : m.live;
    link(r.id, h.id, !m ? "busy" : m.deploy === "err" ? "err" : m.deploy === "busy" ? "busy" : m.deploy === "ok" ? "ok" : "");
    for (const d of siteDomains(p)) {
      const c = domainChecks.get(`${p.full} ${d}`);
      const db = add({ id: `d:${p.full}:${d}`, type: "domain", project: p.full, domain: d, name: d, st: !c ? "busy" : c.ok ? "ok" : c.serves ? "err" : "", sub: !c ? "Checking DNS" : c.ok ? "Points here" : c.serves ? `Points to ${c.serves}` : "Not set up yet" });
      link(h.id, db.id, db.st === "ok" ? "ok" : "");
    }
  }
  for (const l of allLinks()) {
    const src = blocks.get(`r:${l.repo}`) || repoBlock(l.repo);
    const dest = blocks.get(`r:${l.dest}`) || repoBlock(l.dest);
    const [st] = linkState(l.d);
    src.st ??= "ok";
    dest.st ??= st;
    link(src.id, dest.id, st, { lid: l.id });
  }
  for (const url of S.looseSites) add({ id: `f:${url}`, type: builderOf(url), url, name: host(url), loose: true, projects: [], st: "" });
  for (const full of S.looseRepos) repoBlock(full);

  // Any other repository Bridge knows is hosted: its host and address, from its deploys.
  for (const b of [...blocks.values()]) {
    if (b.type !== "repo" || b.project) continue;
    const info = S.repoInfo.get(b.full);
    // A read GitHub didn't answer keeps what the last one found (info.known).
    if (!info?.loaded || (info.err && !info.known)) { b.st ??= info?.err ? "" : "busy"; continue; }
    b.st ??= "ok";
    if (!info.host) continue;
    const last = info.deploys?.[0];
    const live = info.deploys?.find((d) => d.state === "success");
    const dst = !last ? "" : last.state === "success" ? "ok" : ["pending", "queued", "in_progress"].includes(last.state) ? "busy" : last.state === "inactive" ? "ok" : "err";
    const h = add({ id: `h:${b.full}`, type: info.host, full: b.full, plain: true, name: b.name, sub: host(info.liveUrl || live?.url || ""), info, perDay: info.deploysPerDay, st: live ? (dst === "err" ? "err" : dst === "busy" ? "busy" : "ok") : dst });
    link(b.id, h.id, dst);
    if (info.homepage) {
      const a = add({ id: `a:${b.full}`, type: "domain", plain: true, full: b.full, domain: host(info.homepage), name: host(info.homepage), st: h.st, sub: h.st === "ok" ? "Answering" : "Not answering yet" });
      link(h.id, a.id, h.st === "ok" ? "ok" : "");
    }
  }

  // Supabase projects, and the apps they feed. Cables drawn by hand join anything to anything.
  for (const d of S.data) {
    const s = S.supa.get(d.ref);
    const [st, words] = supaState(s);
    add({ id: `s:${d.ref}`, type: "supabase", ref: d.ref, name: d.name || s?.health?.name || d.ref, sub: words, st, words, s, impact: d.impact });
  }
  // Claude accounts, and the repositories they answer in.
  for (const a of S.ai) {
    const d = S.aiRuns.get(a.id);
    const last = d?.runs?.[0];
    const busy = d?.runs?.find((r) => r.status !== "completed");
    const paused = d?.repos?.length > 0 && d.repos.every((r) => r.paused);
    const st = !d ? "busy" : busy ? "busy" : last ? runState(last) : "";
    const c = add({ id: `c:${a.id}`, type: "claude", acc: a, name: a.name, sub: a.trigger, d, st: paused ? "" : st, paused, busy });
    for (const full of a.repos) {
      const r = blocks.get(`r:${full}`) || repoBlock(full);
      const rl = d?.repos?.find((x) => x.full === full);
      const lr = rl?.runs?.[0];
      link(c.id, r.id, !rl ? "" : rl.paused ? "" : lr ? runState(lr) : "", { ai: true });
    }
  }
  for (const w of S.wires) {
    const a = blocks.get(w.from), b = blocks.get(w.to);
    if (!a || !b) continue;
    // A database's cable carries its health; any other drawn cable is just a connection.
    const st = a.type === "supabase" ? (a.st === "err" ? "err" : a.st === "ok" ? "ok" : "") : "drawn";
    link(a.id, b.id, st, { wire: true });
  }
  // When a database stops, what it feeds is only partly up, and so is what that serves.
  for (const l of links) {
    const a = blocks.get(l.from), b = blocks.get(l.to);
    if (a.type !== "supabase" || a.st !== "err") continue;
    b.dataDown = a.name;
    if (b.st === "ok" || !b.st) b.st = "busy";
    for (const l2 of links) if (l2.from === b.id) { const c = blocks.get(l2.to); c.dataDown = a.name; if (c.st === "ok") c.st = "busy"; l2.st = "busy"; }
  }

  for (const b of blocks.values()) {
    if (isSite(b.type)) b.sub = b.loose ? "Not connected yet" : "Published site";
    if (b.type === "repo" && !b.project) {
      b.loose = !links.some((l) => l.from === b.id || l.to === b.id);
      b.sub = b.loose && !b.info?.host ? `${b.full} · not linked yet` : b.full;
    }
    b.st ??= "";
    b.size = KINDS[b.type].sizes.includes(S.sizes[b.id]) ? S.sizes[b.id] : defaultSize(b);
  }
  return { blocks, links };
}

/**
 * Can a cable from block a end at block b? Anything can connect to anything not already
 * joined to it. Where Bridge knows what a connection means it acts on it (meaning(a, b));
 * otherwise the cable is simply drawn and kept.
 */
export function canLink(a, b, links) {
  if (!a || !b || a.id === b.id || b.id === "pending") return false;
  return !links.some((l) => (l.from === a.id && l.to === b.id) || (l.from === b.id && l.to === a.id));
}
/** What Bridge does with a cable from a to b: "sync", "copy", "data" or null (just drawn). */
export function meaning(a, b) {
  if (isSite(a.type) && b.type === "repo" && !b.project) return "sync";
  if (a.type === "repo" && b.type === "repo") return "copy";
  if (a.type === "supabase") return "data";
  if (a.type === "claude" && b.type === "repo") return "ai";
  return null;
}

// ------------------------------------------------------------------ where blocks sit

const COLS = { framer: 0, webflow: 0, wordpress: 0, claude: 0, repo: 1, supabase: 1, pages: 2, vercel: 2, domain: 3 };
const GAP_X = 96, GAP_Y = 40;
/** Room between projects, for each project's tag above it. */
export const FRAME = { pad: 0, top: 34 };
const PROJECT_GAP = FRAME.top + 56;

/** Blocks joined by cables, each set once: [[block, …], …], largest connections first. */
export function components(blocks, links) {
  const seen = new Set(), out = [];
  const nb = new Map([...blocks.keys()].map((id) => [id, []]));
  for (const l of links) { nb.get(l.from)?.push(l.to); nb.get(l.to)?.push(l.from); }
  for (const id of blocks.keys()) {
    if (seen.has(id)) continue;
    const comp = [], stack = [id];
    seen.add(id);
    while (stack.length) { const x = stack.pop(); comp.push(blocks.get(x)); for (const y of nb.get(x)) if (!seen.has(y)) { seen.add(y); stack.push(y); } }
    out.push(comp);
  }
  return out;
}

/**
 * Where each block sits: columns by kind (a repository that only feeds others sits with
 * the sources), each project's blocks following its chains, projects one under another,
 * blocks on their own last. Saved positions win.
 */
export function layout(blocks, links, saved = {}) {
  const pos = {};
  const incoming = new Set(links.map((l) => l.to));
  const col = (b) => (b.type === "repo" && !b.project && !incoming.has(b.id) && links.some((l) => l.from === b.id && blocks.get(l.to)?.type === "repo") ? 0 : COLS[b.type]);
  // Each project's columns are as wide as its widest block in them.
  let colX = [0];
  const columnsFor = (bs) => {
    const colW = [UNIT, UNIT, UNIT, UNIT];
    for (const b of bs) colW[col(b)] = Math.max(colW[col(b)], sizeOf(b)[0]);
    colX = [0];
    for (let c = 1; c < 4; c++) colX[c] = colX[c - 1] + colW[c - 1] + GAP_X;
  };
  const nextY = [0, 0, 0, 0];
  const place = (b, minY = 0) => {
    if (pos[b.id]) return pos[b.id];
    const c = col(b);
    const y = Math.max(nextY[c], minY), h = sizeOf(b)[1];
    nextY[c] = y + Math.max(h, 40) + GAP_Y;
    // A compact card sits on the line of the card it comes from: its middle on their headers.
    return (pos[b.id] = { x: colX[c], y: isCompact(b) ? Math.round(y + 20 - h / 2) : y });
  };
  const down = (b, y) => {
    for (const l of links.filter((x) => x.from === b.id)) {
      const t = blocks.get(l.to);
      if (!t || pos[t.id]) continue;
      // Pull in its other sources first, so they line up beside it.
      for (const s of links.filter((x) => x.to === t.id && x.from !== b.id)) { const sb = blocks.get(s.from); if (sb && !pos[sb.id] && col(sb) < col(t)) place(sb); }
      const p = place(t, y);
      down(t, p.y);
    }
  };
  const comps = components(blocks, links);
  const joined = comps.filter((c) => c.length > 1), alone = comps.filter((c) => c.length === 1).map((c) => c[0]);
  let top = FRAME.top;
  for (const comp of joined) {
    columnsFor(comp);
    nextY.fill(top);
    const starts = comp.filter((b) => !incoming.has(b.id)).sort((a, b) => (a.type === "supabase") - (b.type === "supabase"));
    for (const b of starts) { const p = place(b, top); down(b, p.y); }
    for (const b of comp) place(b, top);
    // A project with no Framer site starts at the left edge like the rest.
    const left = Math.min(...comp.map((b) => pos[b.id].x));
    if (left > 0) for (const b of comp) pos[b.id] = { ...pos[b.id], x: pos[b.id].x - left };
    top = Math.max(...nextY) - GAP_Y + PROJECT_GAP;
  }
  nextY.fill(joined.length ? top - FRAME.top : 0);
  columnsFor(alone);
  alone.sort((a, b) => (a.loose ? 1 : 0) - (b.loose ? 1 : 0));
  for (const b of alone) place(b);
  for (const [id, p] of Object.entries(saved)) if (pos[id]) pos[id] = p;
  return pos;
}

/**
 * Each project's tag: { id, name, note, st, x, y }, a small pill just above its top-left
 * block, so it moves with the blocks: "lumen · 4 systems".
 */
export function frames(blocks, links, pos) {
  return components(blocks, links).filter((c) => c.length > 1).map((comp) => {
    const ps = comp.filter((b) => pos[b.id]);
    if (!ps.length) return null;
    // Its first block: the top row's leftmost (a compact card sits a little higher on that row).
    const first = ps.reduce((a, b) => (pos[b.id].y < pos[a.id].y - 24 || (Math.abs(pos[b.id].y - pos[a.id].y) <= 24 && pos[b.id].x < pos[a.id].x) ? b : a));
    const lead = comp.find((b) => b.type === "repo" && b.project) || comp.find((b) => b.type === "repo") || first;
    const st = worst(...comp.map((b) => b.st));
    return {
      id: comp.map((b) => b.id).sort()[0], name: lead.name, st,
      note: `${comp.length} systems${st === "err" ? ((n) => ` · ${n} need${n === 1 ? "s" : ""} a look`)(comp.filter((b) => b.st === "err").length) : comp.some((b) => b.dataDown) ? " · partly up" : comp.some((b) => b.m?.running) ? " · syncing" : ""}`,
      x: pos[first.id].x, y: pos[first.id].y - FRAME.top,
    };
  }).filter(Boolean);
}

/**
 * Your projects, for the bar: blocks joined by cables, each with a name, its worst light,
 * and the block to open when you pick it. [{ id, name, st, lead, blocks }]
 */
export function projectsOf(blocks, links) {
  return components(blocks, links).filter((c) => c.length > 1).map((comp) => {
    const lead = comp.find((b) => b.type === "repo" && b.project) || comp.find((b) => b.type === "repo") || comp[0];
    return { id: comp.map((b) => b.id).sort()[0], name: lead.name, st: worst(...comp.map((b) => b.st)), lead: lead.id, blocks: comp };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
