// The canvas, worked out from what Bridge found: every connection becomes blocks
// joined by cables. A Framer site feeds a repository; a repository is hosted on
// GitHub Pages or Vercel and can copy folders into other repositories; a host serves
// the site's domains.

import { S, allLinks } from "./bridge.js";
import { model, linkState, onVercel, liveUrl } from "./status.js";
import { siteDomains } from "./domains.js";
import { host } from "./format.js";

/** What each kind of block is, and what its cable can reach. */
export const KINDS = {
  framer: { name: "Framer site", to: ["repo"], what: "A published site. Bridge exports it into a repository whenever you publish." },
  repo: { name: "GitHub repository", to: ["repo", "pages", "vercel"], what: "Where the code lives. It can copy a folder into another repository, or be hosted." },
  pages: { name: "GitHub Pages", to: ["domain"], what: "Free hosting for a public repository." },
  vercel: { name: "Vercel", to: ["domain"], what: "Hosting for any repository, private ones included. Deploys after every sync." },
  domain: { name: "Domain", to: [], what: "Your own address. Bridge shows the DNS records to add and checks them." },
};

export const cableKind = (a, b) => (a.type === "framer" ? "design" : a.type === "repo" && b.type === "repo" ? "content" : b.type === "domain" ? "domain" : "deploy");
export const portKind = (type) => ({ framer: "design", repo: "deploy", pages: "domain", vercel: "domain" })[type] || "";

/** Domain checks, cached across renders: `${full} ${domain}` -> result of checkDomain. */
export const domainChecks = new Map();

/** Blocks and links for everything Bridge knows about. */
export function graph() {
  const blocks = new Map();
  const links = [];
  const add = (b) => { if (!blocks.has(b.id)) blocks.set(b.id, b); return blocks.get(b.id); };
  const link = (from, to, st, extra = {}) => links.push({ id: `${from}>${to}`, from, to, st, ...extra });
  const repoBlock = (full) => add({ id: `r:${full}`, type: "repo", full, name: full.split("/")[1], sub: full });

  const projects = [...S.projects.values()];
  for (const p of projects) {
    const m = p.loaded ? model(p) : null;
    const st = !m ? "busy" : m.state[0];
    const f = add({ id: `f:${p.config.framerUrl}`, type: "framer", url: p.config.framerUrl, name: host(p.config.framerUrl), projects: [] });
    f.projects.push(p.full);
    // A site's light: could Bridge reach it when it last checked.
    const fs = !m ? "busy" : m.source === "idle" ? "" : m.source;
    f.st = f.st === "err" || fs === "err" ? "err" : f.st === "busy" || fs === "busy" ? "busy" : fs || f.st || "";
    const r = repoBlock(p.full);
    Object.assign(r, { project: p.full, st, m });
    link(f.id, r.id, !m ? "busy" : m.source === "err" || m.export === "err" ? "err" : m.running ? "busy" : p.paused ? "" : "ok");
    const vercel = onVercel(p);
    const h = add({ id: `h:${p.full}`, type: vercel ? "vercel" : "pages", project: p.full, name: p.full.split("/")[1], sub: p.loaded ? host(liveUrl(p)) : "" });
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
  for (const url of S.looseSites) add({ id: `f:${url}`, type: "framer", url, name: host(url), loose: true, projects: [], st: "" });
  for (const full of S.looseRepos) { const b = repoBlock(full); b.loose = !links.some((l) => l.from === b.id || l.to === b.id); b.st ??= ""; }
  for (const b of blocks.values()) {
    if (b.type === "framer") b.sub = b.loose ? "Not connected yet" : "Published site";
    if (b.type === "repo" && !b.project) b.sub = b.loose ? `${b.full} · not linked yet` : b.full;
    b.st ??= "";
  }
  return { blocks, links };
}

/** Can a cable from block a end at block b? */
export function canLink(a, b, links) {
  if (!a || !b || a.id === b.id) return false;
  if (links.some((l) => l.from === a.id && l.to === b.id)) return false;
  if (a.type === "framer") return b.type === "repo" && !b.project;
  if (a.type === "repo") return b.type === "repo";
  return false;
}

const COLS = { framer: 0, repo: 1, pages: 2, vercel: 2, domain: 3 };
export const COL_X = [0, 290, 580, 870];
export const BLOCK_W = 210;
const GAP = 120;

/**
 * Where each block sits: columns by kind (a repository that only feeds others sits with
 * the sources), rows following each chain. Saved positions win.
 */
export function layout(blocks, links, saved = {}) {
  const pos = {};
  const incoming = new Set(links.map((l) => l.to));
  const col = (b) => (b.type === "repo" && !b.project && !incoming.has(b.id) ? 0 : COLS[b.type]);
  const nextY = [0, 0, 0, 0];
  const place = (b, minY = 0) => {
    if (pos[b.id]) return pos[b.id];
    const c = col(b);
    const y = Math.max(nextY[c], minY);
    nextY[c] = y + GAP;
    return (pos[b.id] = { x: COL_X[c], y });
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
  // Chains start at blocks nothing feeds.
  const starts = [...blocks.values()].filter((b) => !incoming.has(b.id));
  starts.sort((a, b) => (a.loose ? 1 : 0) - (b.loose ? 1 : 0));
  for (const b of starts) { const p = place(b); down(b, p.y); }
  for (const b of blocks.values()) place(b);
  for (const [id, p] of Object.entries(saved)) if (pos[id]) pos[id] = p;
  return pos;
}
