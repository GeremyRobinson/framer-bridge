#!/usr/bin/env node
// Export a published website into a self-contained static folder.
//
//   node export.mjs https://example.com --out ./my-site
//
// It crawls every page it can find (sitemap.xml + in-page links), downloads
// every asset the pages, stylesheets and JS modules reference (images, fonts,
// videos, CSS, the runtime and page chunks), and rewrites all of those URLs to
// local relative paths. The output carries only the site's own name: the
// builder's name in the downloaded files' names, in markup and in code is
// replaced (--keep-names turns that off). The site's own page addresses and its
// links to other sites stay as they are. Zero dependencies, Node 18+.
//
// It knows three site builders (see PROFILES) and works out which one made the
// site from its homepage; --builder says it outright. Each has its own media
// hosts, its own way of saying when the site last changed, and its own list of
// things that stop working in a static copy (export-report.json, "notes"). A
// site made with none of them is exported as it is.

import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { parseArgs } from "node:util";

const HELP = `Usage: node export.mjs <site-url> [options]

Options:
  --out <dir>          Output folder (default: ./<hostname>)
  --static             Strip all JavaScript. Pure HTML/CSS; no animations,
                       hover effects, menus, carousels or CMS search.
  --max-pages <n>      Stop after n pages (default 500)
  --concurrency <n>    Parallel downloads (default 8)
  --base-path <path>   Where the site will live on its new host (default: /)
  --live-url <url>     Full address of the new host (https://example.com). Link
                       previews, canonical links and the sitemap then point there
  --extra-host <host>  Also treat this host as an asset CDN (repeatable)
  --builder <name>     What the site was made with, when the homepage doesn't
                       say: ${"fr" + "amer"}, webflow, wordpress, or site (none of them)
  --keep-analytics     Keep the builder's analytics / editor-bar scripts
  --keep-names         Don't replace the builder's name in the output
  --keep-badge         Keep the builder's "Made in" badge on the pages
  -h, --help           Show this help
`;

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    static: { type: "boolean", default: false },
    "max-pages": { type: "string", default: "500" },
    concurrency: { type: "string", default: "8" },
    "extra-host": { type: "string", multiple: true, default: [] },
    "base-path": { type: "string", default: "/" },
    "live-url": { type: "string" },
    builder: { type: "string" },
    "keep-analytics": { type: "boolean", default: false },
    "keep-badge": { type: "boolean", default: false },
    "keep-names": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (opts.help || positionals.length !== 1) {
  process.stdout.write(HELP);
  process.exit(opts.help ? 0 : 1);
}

let siteUrl = positionals[0];
if (!/^https?:\/\//.test(siteUrl)) siteUrl = "https://" + siteUrl;
let SITE = new URL(siteUrl);
// Follow redirects first (e.g. example.com -> www.example.com) so every link
// on the site counts as same-origin.
let homeHtml = "";
try {
  const res = await fetch(SITE, { redirect: "follow" });
  if (res.url) SITE = new URL(res.url);
  // Read once more than the crawl needs: it says which builder made the site.
  homeHtml = await res.text();
} catch {}
const ORIGIN = SITE.origin;
const OUT = path.resolve(opts.out || SITE.hostname);
const MAX_PAGES = Number(opts["max-pages"]);
const BASE_PATH = ("/" + opts["base-path"] + "/").replace(/\/+/g, "/");
// The export's root on its new host, ending in a slash, when --live-url says where that is.
let LIVE = null;
if (opts["live-url"]) {
  try { LIVE = new URL(BASE_PATH, /^https?:\/\//.test(opts["live-url"]) ? opts["live-url"] : "https://" + opts["live-url"]).href; }
  catch { console.error(`--live-url "${opts["live-url"]}" is not an address; carrying on without it.`); }
}
const CONCURRENCY = Number(opts.concurrency);
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

// The site builder's name, which shows up in its hosts, file types and markup.
const B = "fr" + "amer";
// What the name replacement (unbrand) knows about the builder that published
// the site. Another builder gets an entry of the same shape beside this one.
const BUILDER = {
  name: B,
  // Its media host; the folder its files are saved in becomes assets/media/.
  mediaHost: `${B}usercontent.com`,
  // Its own website and the hosts it serves sites on. Links there are dropped.
  hosts: `(?:[a-z0-9-]+\\.)*${B}\\.(?:com|website|app|invalid)`,
};

// ---------------------------------------------------------------- builders

/**
 * What differs from one site builder to the next. Every part is optional:
 *   is(html, host)  whether this builder made the site
 *   assetHosts      hosts whose files are downloaded and served locally
 *   dropScripts     scripts that only make sense on the builder's hosting
 *   skip            paths on the site that are not pages of it (sign-in, feeds, its API)
 *   ownFiles        paths on the site that hold its files, wherever a page mentions them
 *   tidy(html)      tags to take out of a page before it is read for links
 *   publish(html)   when the site last changed: { build, publishedAt, published }
 *   notes(pages)    what a visitor will find not working in a static copy
 *   rename, badge, cms   the name replacement, the badge removal and the CMS data shim
 */
const generator = /<meta\b[^>]*\bname=["']generator["'][^>]*>/gi;
const dropGenerator = (html) => (opts["keep-names"] ? html : html.replace(generator, ""));
/** Whether a generator tag names it (the attributes come in either order). */
const madeWith = (html, name) => (html.match(generator) || []).some((tag) => new RegExp(`content=["'][^"']*${name}`, "i").test(tag));
/** How many pages match, as "1 page" or "12 pages", or "" for none. */
const pagesWith = (pages, re) => {
  const n = pages.filter((r) => re.test(r.body || "")).length;
  return n ? `${n} ${n === 1 ? "page" : "pages"}` : "";
};
const PROFILES = {
  [B]: {
    is: (html, host) => madeWith(html, B) || new RegExp(`${B}usercontent\\.com`, "i").test(html) || new RegExp(`(^|\\.)${B}\\.(website|app|ai)$`, "i").test(host),
    assetHosts: [`${B}usercontent.com`, `${B}static.com`, `${B}cdn.com`],
    dropScripts: [`events\\.${B}\\.com`, `${B}\\.com\\/edit`, `${B}\\.com\\/m\\/feedback`],
    publish: (html) => publishInfo(html),
    rename: BUILDER,
    badge: true,
    cms: true,
  },
  webflow: {
    is: (html, host) => madeWith(html, "Webflow") || /<html\b[^>]*\bdata-wf-(?:site|domain|page)=/i.test(html) || /\.webflow\.io$/i.test(host),
    // Its media hosts, old and new, and the two libraries every Webflow page loads.
    assetHosts: ["website-files.com", "uploads-ssl.webflow.com", "global-uploads.webflow.com", "d3e54v103j8qbb.cloudfront.net", "daks2k3a4ib2z.cloudfront.net", "ajax.googleapis.com"],
    tidy: dropGenerator,
    // Every page carries <!-- Last Published: Fri Dec 04 2026 12:00:00 GMT+0000 (Coordinated Universal Time) -->.
    publish(html) {
      const stamp = html.match(/<!--\s*Last Published:\s*([^>]*?)\s*-->/i)?.[1].replace(/\s+/g, " ").slice(0, 80) || null;
      const t = stamp ? Date.parse(stamp.replace(/\s*\([^)]*\)\s*$/, "")) : NaN;
      return { build: null, publishedAt: Number.isNaN(t) ? null : new Date(t).toISOString(), published: stamp };
    },
    notes(pages) {
      const forms = pagesWith(pages, /<form\b(?![^>]*\baction=["']\/search["'])[^>]*\bdata-wf-(?:page|element)-id=|<div\b[^>]*class=["'][^"']*\bw-form\b(?![\s\S]{0,400}action=["']\/search["'])/i);
      const search = pagesWith(pages, /<form\b[^>]*\baction=["']\/search["']/i);
      const shop = pagesWith(pages, /\bw-commerce-/);
      return [
        forms && `Forms on ${forms} still send to Webflow. Webflow may not accept them from another address: send a test one after the first sync, and use a form service of your own if it doesn't arrive.`,
        search && `Site search (on ${search}) is answered by Webflow's hosting, so it finds nothing in the copy.`,
        shop && `The shop (on ${shop}) needs Webflow's hosting for its cart and checkout.`,
      ];
    },
  },
  wordpress: {
    is: (html, host) => madeWith(html, "WordPress") || /\/wp-(?:content|includes)\/|rel=["']https:\/\/api\.w\.org\/["']/i.test(html) || /\.wordpress\.com$/i.test(host),
    // Jetpack's image and script hosts, avatars, emoji, and wordpress.com's uploads.
    assetHosts: ["wp.com", "gravatar.com", "w.org", "files.wordpress.com"],
    dropScripts: ["stats\\.wp\\.com", "pixel\\.wp\\.com"],
    // Sign-in, the admin, the API and the feeds are WordPress at work, not pages.
    // (WordPress can live in a folder of the site, so these match at any depth.)
    skip: /\/(?:wp-admin|wp-json|wp-login\.php|wp-signup\.php|wp-activate\.php|wp-cron\.php|wp-comments-post\.php|wp-trackback\.php|xmlrpc\.php)(?:\/|$)|\/feed(?:\/(?:rss2?|atom|rdf))?\/?$|\/[^/]+\/(?:trackback|embed)\/?$|\/comment-page-\d+\/?$/i,
    ownFiles: /\/wp-(?:content|includes)\//,
    // The <head> links to the feeds, the API and the editing tools: none of them is in the copy.
    tidy: (html) => dropGenerator(html).replace(/<link\b[^>]*>/gi, (tag) =>
      /\brel=["'](?:https:\/\/api\.w\.org\/|EditURI|wlwmanifest|pingback|shortlink)["']/i.test(tag) ||
      (/\brel=["']alternate["']/i.test(tag) && /\btype=["'](?:application\/(?:rss|atom)\+xml|application\/json(?:\+oembed)?|text\/xml\+oembed)["']/i.test(tag)) ? "" : tag),
    // WordPress has no publish button for the whole site: the newest edit to a post or a page stands in for it.
    async publish() {
      let latest = 0;
      // The homepage names the API's address; it is only asked when that is on the site itself.
      const named = normalizeUrl(homeHtml.match(/<link\b[^>]*\brel=["']https:\/\/api\.w\.org\/["'][^>]*>/i)?.[0].match(/\bhref=["']([^"']+)["']/i)?.[1] || "", ORIGIN);
      const api = named?.origin === ORIGIN ? named.href.replace(/\/?$/, "/") : `${ORIGIN}/wp-json/`;
      for (const kind of ["posts", "pages"]) {
        try {
          const res = await fetchWithRetry(`${api}wp/v2/${kind}?per_page=1&orderby=modified&_fields=modified_gmt`, 1);
          const t = res.ok ? Date.parse((await res.json())?.[0]?.modified_gmt + "Z") : NaN;
          if (t > latest) latest = t;
        } catch {}
      }
      return { build: null, publishedAt: latest ? new Date(latest).toISOString() : newestInSitemaps(), published: null };
    },
    notes(pages) {
      const comments = pagesWith(pages, /wp-comments-post\.php/i);
      const search = pagesWith(pages, /<form\b[^>]*\brole=["']search["']|<input\b[^>]*\bname=["']s["']/i);
      const forms = pagesWith(pages, /\bwpcf7\b|\bwpforms-form\b|\bgform_wrapper\b|\bnf-form-cont\b|\bforminator-|\belementor-form\b/i);
      const shop = pagesWith(pages, /\bwoocommerce\b/i);
      return [
        comments && `Comment forms (on ${comments}) send to WordPress. Comments left there show in the copy after the next sync.`,
        search && `The search box (on ${search}) opens its results on the WordPress site, not in the copy.`,
        forms && `Contact forms (on ${forms}) are handled by a WordPress plugin and may not send from the copy.`,
        shop && `The shop (on ${shop}) needs WordPress itself for its cart, checkout and accounts.`,
      ];
    },
  },
  // Made with none of them: every page, and the files its own address serves.
  site: {},
};
if (opts.builder && !PROFILES[opts.builder]) {
  console.error(`--builder "${opts.builder}" is not one of ${Object.keys(PROFILES).join(", ")}; working it out from the homepage instead.`);
}
const BUILT_WITH = (opts.builder && PROFILES[opts.builder] ? opts.builder : null)
  || Object.keys(PROFILES).find((k) => PROFILES[k].is?.(homeHtml, SITE.hostname)) || "site";
const PROFILE = PROFILES[BUILT_WITH];

// Hosts whose files get downloaded and served locally.
const ASSET_HOST_SUFFIXES = [
  ...(PROFILE.assetHosts || []),
  "fonts.gstatic.com",
  "fonts.googleapis.com",
  ...opts["extra-host"],
];
// Scripts that only make sense on the builder's hosting.
const DROP_SCRIPT_PATTERNS = (PROFILE.dropScripts || []).map((s) => new RegExp(s));

const isAssetHost = (host) =>
  ASSET_HOST_SUFFIXES.some((s) => host === s || host.endsWith("." + s));

// ---------------------------------------------------------------- state

/** url -> { local, kind, status, contentType, body?: string } */
const resources = new Map();
const pageQueue = [];
const assetQueue = [];
const failures = [];
/** Addresses left out on purpose: their path would be written outside the output folder. */
const skipped = [];
/** Pages found after --max-pages was reached. They are not in the export. */
const overLimit = [];
/** Page addresses that lead to another site, as { from, to }. */
const redirects = [];
/** The site's sitemaps and robots.txt: url -> text. */
const extras = new Map();
/** Files written exactly as intended, which the name replacement leaves alone. */
const verbatim = new Set();
/** Addresses linked like pages that answered with something else (a feed, a download). */
const notPages = [];
let pageCount = 0;

const EXT_BY_TYPE = {
  "text/css": ".css",
  "text/html": ".html",
  "application/javascript": ".js",
  "text/javascript": ".js",
  "application/json": ".json",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/x-icon": ".ico",
  "font/woff2": ".woff2",
  "font/woff": ".woff",
  "font/ttf": ".ttf",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
};

// ---------------------------------------------------------------- helpers

function normalizeUrl(raw, base) {
  try {
    // "&" is written &amp; or &#038; in markup.
    const u = new URL(raw.replace(/&amp;|&#0*38;/g, "&").replace(/\\\//g, "/"), base);
    u.hash = "";
    return u;
  } catch {
    return null;
  }
}

// A URL's path as text. A stray "%" stays as it is instead of stopping the export.
function decodePath(p) {
  try { return decodeURIComponent(p); } catch { return p; }
}
// An encoded slash ("..%2f") decodes to "../", which would write outside the output folder.
const escapes = (p) => p.includes("\0") || p.split(/[\/\\]/).includes("..");

/** Where a page is written, or null when its path would leave the output folder. */
function pageLocalPath(u) {
  let p = decodePath(u.pathname).replace(/\/+$/, "");
  if (escapes(p)) return null;
  if (p === "") return "index.html";
  if (/\.html?$/.test(p)) return p.slice(1);
  return p.slice(1) + "/index.html";
}

/** Where an asset is written, or null when its path would leave the output folder. */
function assetLocalPath(u, contentType) {
  let p = decodePath(u.pathname);
  if (escapes(p)) return null;
  if (p.endsWith("/")) p += "index";
  let ext = path.posix.extname(p);
  let stem = ext ? p.slice(0, -ext.length) : p;
  if (!ext && contentType) ext = EXT_BY_TYPE[contentType.split(";")[0].trim()] || "";
  if (u.search) stem += "__" + crypto.createHash("sha1").update(u.search).digest("hex").slice(0, 8);
  // Keep paths filesystem-safe.
  stem = stem.replace(/[^A-Za-z0-9._\-\/]/g, "_");
  return path.posix.join("assets", u.host.replace(/:/g, "_"), stem + ext);
}

// CSS url() resolves against the stylesheet, so it can use a relative path.
// Everything else is root-relative: URLs inside JS resolve against whatever
// page is showing, and the runtime switches pages client-side without reloading.
function localRef(fromLocal, toLocal, kind) {
  if (kind !== "css") return BASE_PATH + toLocal;
  const r = path.posix.relative(path.posix.dirname(fromLocal), toLocal);
  return r.startsWith(".") ? r : "./" + r;
}

async function fetchWithRetry(url, tries = 3, redirect = "follow") {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA }, redirect });
      if (res.status === 429 || res.status >= 500) throw new Error("HTTP " + res.status);
      return res;
    } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}

/**
 * Fetches a page, following redirects only while they stay on the site.
 * Returns { res }, or { external } with the address of the other site a
 * redirect leads to; that site is never fetched.
 */
async function fetchPage(url) {
  for (let hop = 0; hop < 10; hop++) {
    const res = await fetchWithRetry(url, 3, "manual");
    const to = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!to) return { res };
    const next = new URL(to, url);
    if (next.origin !== ORIGIN) return { external: next };
    url = next.href;
  }
  throw new Error("too many redirects");
}

const isTextType = (ct) => /text\/|javascript|json|xml|svg/.test(ct || "");

// ---------------------------------------------------------------- discovery

// Absolute URLs on asset hosts, including JSON-escaped ones (https:\/\/...).
const ABS_URL_RE =
  /https?:(?:\\?\/){2}([a-z0-9.-]+\.[a-z]{2,}(?::\d+)?)((?:\\?\/[A-Za-z0-9._~%@+\-]+)*\\?\/?)(\?[A-Za-z0-9._~%=&;+,:@|\-]*)?/gi;
// Relative module specifiers / file references inside JS and CSS.
const REL_SPEC_RE =
  /(["'`])(\.{1,2}\/[A-Za-z0-9._~%@+\-\/]+\.(?:m?js|json|css|wasm|woff2?|ttf|otf|png|jpe?g|webp|avif|gif|svg|mp4|webm))\1/g;
const CSS_URL_RE = /url\(\s*(["']?)([^"')]+)\1\s*\)/g;
const CSS_IMPORT_RE = /@import\s+(["'])([^"']+)\1/g;
// CMS data: new URL(`./X.<cms ext>`, `<module url>`).href.replace(`/modules/`, `/cms/`)
const CMS_EXT = `.${B}cms`;
const CMS_URL_RE = new RegExp("new URL\\(`(\\.\\/[^`]+\\" + CMS_EXT + ")`,`([^`]+)`\\)", "g");
// The client-side route table: page:…(()=>import(`./page.mjs`)),path:`/terms`
const ROUTE_PATH_RE = /(\)\),path:`)\/([^`]*)`/g;
const HTML_ATTR_RE = /\s(src|href|srcset|poster|content|data-src)\s*=\s*(["'])(.*?)\2/gis;
// A bundler's loader names the rest of its code by number and fetches each part
// from its own folder when a page needs it:  e=>"site.achunk."+({0:"db80…",102:"58f7…"})[e]+".js"
const CHUNK_TABLE_RE = /=>\s*"([\w.\-]*)"\s*\+\s*\(?\{((?:\s*"?\w+"?\s*:\s*"[\w.\-]+"\s*,?)+)\}\)?\[\w+\]\s*\+\s*"(\.m?js)"/g;

/** On the site, and one of the builder's own addresses rather than a page or a file of the site. */
const leftOut = (u) => u.origin === ORIGIN && !!PROFILE.skip?.test(decodePath(u.pathname));

function looksLikeFile(u) {
  return /\.[a-z0-9]{2,5}$/i.test(u.pathname) || u.host.startsWith("fonts.googleapis");
}

function enqueueAsset(u, force = false) {
  if (!u || !/^https?:$/.test(u.protocol)) return;
  const key = u.href;
  if (resources.has(key)) return;
  const sameOrigin = u.origin === ORIGIN;
  if (!isAssetHost(u.hostname) && !sameOrigin) return;
  if (leftOut(u)) return;
  if (!force && !looksLikeFile(u) && !u.search) return; // bare prefixes like ".../images/"
  if (sameOrigin && /\.html?$/.test(u.pathname)) return;
  resources.set(key, { kind: "asset", local: null });
  assetQueue.push(key);
}

/** listed: the site itself names it as a page (its homepage, its sitemap), rather than a link found on one. */
function enqueuePage(u, listed = false) {
  if (!u || u.origin !== ORIGIN || leftOut(u)) return;
  u.search = "";
  const key = u.href.replace(/\/+$/, "") || u.href;
  if (resources.has(key)) return;
  if (looksLikeFile(u) && !/\.html?$/.test(u.pathname)) return enqueueAsset(u);
  const local = pageLocalPath(u);
  if (!local) { resources.set(key, { kind: "page", local: null, skip: true }); skipped.push(key); return; }
  if (pageCount >= MAX_PAGES) { resources.set(key, { kind: "page", local: null, skip: true }); overLimit.push(key); return; }
  pageCount++;
  resources.set(key, { kind: "page", local, listed });
  pageQueue.push(key);
}

function discoverInText(text, baseUrl, kind) {
  for (const m of text.matchAll(ABS_URL_RE)) {
    const u = normalizeUrl(m[0], baseUrl);
    if (!u) continue;
    if (u.origin !== ORIGIN) enqueueAsset(u);
    // The site's own files, named in full outside the attributes read below (lazy-loading, inline data).
    else if (PROFILE.ownFiles?.test(u.pathname) && looksLikeFile(u)) enqueueAsset(u);
  }
  if (kind === "js" || kind === "css") {
    for (const m of text.matchAll(REL_SPEC_RE)) {
      // Bundles mention source paths like "./node_modules/x/index.js" that are never fetched.
      if (!m[2].includes("node_modules/")) enqueueAsset(normalizeUrl(m[2], baseUrl));
    }
  }
  if (kind === "js") {
    for (const m of text.matchAll(CHUNK_TABLE_RE)) {
      for (const part of m[2].matchAll(/:\s*"([\w.\-]+)"/g)) enqueueAsset(normalizeUrl(m[1] + part[1] + m[3], baseUrl), true);
    }
    for (const m of text.matchAll(CMS_URL_RE)) {
      const u = normalizeUrl(m[1], m[2]);
      if (u) enqueueAsset(new URL(u.href.replace("/modules/", "/cms/")), true);
    }
  }
  if (kind === "css" || kind === "html") {
    for (const m of text.matchAll(CSS_URL_RE)) {
      if (!m[2].startsWith("data:")) enqueueAsset(normalizeUrl(m[2], baseUrl));
    }
    for (const m of text.matchAll(CSS_IMPORT_RE)) enqueueAsset(normalizeUrl(m[2], baseUrl));
  }
  if (kind === "html") {
    for (const m of text.matchAll(HTML_ATTR_RE)) {
      const [, attr, , value] = m;
      if (/^(data:|mailto:|tel:|javascript:|#)/i.test(value)) continue;
      if (attr === "srcset") {
        for (const part of value.split(",")) enqueueAsset(normalizeUrl(part.trim().split(/\s+/)[0], baseUrl));
        continue;
      }
      const u = normalizeUrl(value, baseUrl);
      if (!u) continue;
      if (attr === "href" && u.origin === ORIGIN && !looksLikeFile(u)) enqueuePage(u);
      else if (attr !== "content" || /^https?:|^\//.test(value)) enqueueAsset(u);
    }
  }
}

async function loadSitemap() {
  const seen = new Set();
  async function walk(url) {
    if (seen.has(url) || seen.size > 50) return;
    seen.add(url);
    try {
      const res = await fetchWithRetry(url);
      if (!res.ok) return;
      const xml = await res.text();
      if (new URL(url).origin === ORIGIN && /<(urlset|sitemapindex)\b/.test(xml)) extras.set(url, xml);
      for (const m of xml.matchAll(/<sitemap>\s*<loc>(.*?)<\/loc>/g)) await walk(m[1].trim());
      for (const m of xml.matchAll(/<url>\s*<loc>(.*?)<\/loc>/g)) {
        const u = normalizeUrl(m[1].trim(), ORIGIN);
        // Sitemaps often list the custom domain; map it onto the URL we crawl.
        if (u) enqueuePage(new URL(u.pathname, ORIGIN), true);
      }
    } catch {}
  }
  await walk(ORIGIN + "/sitemap.xml");
}

async function loadRobots() {
  try {
    const res = await fetchWithRetry(ORIGIN + "/robots.txt");
    if (res.ok && !/html/.test(res.headers.get("content-type") || "")) extras.set(ORIGIN + "/robots.txt", await res.text());
  } catch {}
}

// ---------------------------------------------------------------- download

async function processPage(key) {
  const r = resources.get(key);
  try {
    const { res, external } = await fetchPage(key);
    if (external) {
      // A link that leaves the site (a vanity link such as /book) is not one of
      // its pages, and whatever the other site answers is not this export's failure.
      r.skip = true;
      if (/^https?:$/.test(external.protocol)) { r.redirect = external.href; redirects.push({ from: key, to: external.href }); }
      log(`away  ${key} -> ${external.href}`);
      return;
    }
    const ct = res.headers.get("content-type") || "";
    const isNotFoundPage = key === ORIGIN + "/404";
    if (res.ok && !ct.includes("html")) {
      // Linked like a page, but it is a feed, a download or data: not a page, and not a failure.
      r.skip = true;
      notPages.push(key);
      log(`other ${key} (${ct.split(";")[0] || "no type"})`);
      return;
    }
    if ((!res.ok && !isNotFoundPage) || !ct.includes("html")) {
      r.status = res.status;
      // A page the site lists must be there. One that only a link leads to and the
      // site answers "not found" for is a dead link on the site itself: reported, not blocking.
      const dead = !r.listed && (res.status === 404 || res.status === 410);
      if (!isNotFoundPage) failures.push(`${key} (${dead ? "linked page" : "page"}, HTTP ${res.status})`);
      r.skip = true;
      return;
    }
    r.body = await res.text();
    if (PROFILE.tidy) r.body = PROFILE.tidy(r.body);
    r.contentType = ct;
    discoverInText(r.body, key, "html");
    log(`page  ${r.local}`);
  } catch (err) {
    failures.push(`${key} (page, ${err.message})`);
    r.skip = true;
  }
}

async function processAsset(key) {
  const r = resources.get(key);
  try {
    const res = await fetchWithRetry(key);
    if (!res.ok) {
      failures.push(`${key} (HTTP ${res.status})`);
      r.skip = true;
      return;
    }
    const ct = res.headers.get("content-type") || "";
    const u = new URL(key);
    r.contentType = ct;
    r.local = assetLocalPath(u, ct);
    if (!r.local) { skipped.push(key); r.skip = true; return; }
    // CMS data is binary even though the CDN labels it application/javascript.
    const kind = u.pathname.endsWith(CMS_EXT) ? "binary"
      : /css/.test(ct) || u.pathname.endsWith(".css") ? "css"
      : /javascript/.test(ct) || /\.m?js$/.test(u.pathname) ? "js" : "other";
    r.assetKind = kind;
    if (kind !== "binary" && (isTextType(ct) || kind !== "other")) {
      r.body = await res.text();
      if (kind !== "other") discoverInText(r.body, key, kind);
      else discoverInText(r.body, key, "json");
    } else {
      r.bytes = Buffer.from(await res.arrayBuffer());
    }
  } catch (err) {
    failures.push(`${key} (${err.message})`);
    r.skip = true;
  }
}

async function drain() {
  const active = new Set();
  while (pageQueue.length || assetQueue.length || active.size) {
    while (active.size < CONCURRENCY && (pageQueue.length || assetQueue.length)) {
      const p = pageQueue.length ? processPage(pageQueue.shift()) : processAsset(assetQueue.shift());
      active.add(p);
      p.finally(() => active.delete(p));
    }
    if (active.size) await Promise.race(active);
    const done = [...resources.values()].filter((r) => r.local && (r.body || r.bytes || r.skip)).length;
    progress(`downloaded ${done} of ${resources.size} files`);
  }
}

// ---------------------------------------------------------------- rewrite

// Tags that other sites read (link previews, search engines), so their address
// has to be a full one: the export's own when --live-url says where it is
// served, otherwise the address the site published.
const FULL_URL_TAG_RE =
  /^<meta\b[^>]*\b(?:property|name)=["'](?:og:(?:image(?::secure_url)?|url|video)|twitter:(?:image(?::src)?|url))["']|^<link\b[^>]*\brel=["'](?:canonical|alternate)["']/i;

/** The address a file or page of the site has on the new host, or null when that isn't known. */
function liveUrl(u) {
  if (!LIVE) return null;
  const r = resources.get(u.href);
  if (r && r.kind === "asset" && r.local && !r.skip) return LIVE + r.local;
  if (u.origin !== ORIGIN) return null;
  let p = u.pathname.slice(1);
  // Page addresses end in a slash on a static host.
  if (p && !p.endsWith("/") && !looksLikeFile(u)) p += "/";
  return LIVE + p + u.search;
}

/** A sitemap or robots.txt with the site's addresses pointing at the new host. */
function withLiveUrls(text) {
  if (!LIVE) return text;
  const origin = ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(origin + "(?![\\w.:-])[^\\s<>\"']*", "g"), (m) => {
    const u = normalizeUrl(m, ORIGIN);
    return (u && liveUrl(u)) || m;
  });
}

function rewriteText(text, fromLocal, baseUrl, kind) {
  const lookup = (raw) => {
    const u = normalizeUrl(raw, baseUrl);
    if (!u) return null;
    const r = resources.get(u.href);
    return r && r.local && !r.skip ? localRef(fromLocal, r.local, kind) : null;
  };

  // Tags that need a full address get it first and are set aside, so the
  // rewrites below (which make addresses local) pass them by.
  const aside = [];
  if (kind === "html") {
    text = text.replace(/<(?:meta|link)\b[^>]*>/gi, (tag) => {
      if (!FULL_URL_TAG_RE.test(tag)) return tag;
      aside.push(tag.replace(/\s(content|href)\s*=\s*(["'])(.*?)\2/is, (m, attr, q, value) => {
        const u = normalizeUrl(value, baseUrl);
        const full = u && (liveUrl(u) || (/^https?:\/\//i.test(value) ? null : u.href));
        return full ? ` ${attr}=${q}${full}${q}` : m;
      }));
      return `\0${aside.length - 1}\0`;
    });
    // A stylesheet or script the export has rewritten no longer matches the checksum
    // its tag carries, and a browser refuses a file that doesn't. The checksum goes
    // from the tags of files that are now local; other sites' files keep theirs.
    text = text.replace(/<(?:script|link)\b[^>]*\sintegrity=[^>]*>/gi, (tag) => {
      const ref = tag.match(/\s(?:src|href)\s*=\s*(["'])(.*?)\1/is)?.[2];
      return ref && lookup(ref) ? tag.replace(/\s+integrity=(["'])[^"']*\1/i, "") : tag;
    });
  }

  text = text.replace(ABS_URL_RE, (m) => {
    const rel = lookup(m);
    if (!rel) return m;
    return m.includes("\\/") ? rel.replace(/\//g, "\\/") : rel;
  });

  if (kind === "js") {
    // A root-relative path isn't a valid URL base; resolve it against the page.
    text = text.replace(CMS_URL_RE, (m, rel, base) =>
      base.startsWith("/") ? `new URL(\`${rel}\`,new URL(\`${base}\`,location.href))` : m
    );
    // The router matches and builds page URLs from these paths, so they
    // must include the base path or in-site links break on a subfolder host.
    if (BASE_PATH !== "/") {
      text = text.replace(ROUTE_PATH_RE, (m, head, rest) => `${head}${BASE_PATH}${rest}\``);
    }
  }

  if (kind === "css" || kind === "html") {
    text = text.replace(CSS_URL_RE, (m, q, v) => {
      const rel = v.startsWith("data:") ? null : lookup(v);
      return rel ? `url(${q}${rel}${q})` : m;
    });
  }

  if (kind === "html") {
    text = text.replace(HTML_ATTR_RE, (m, attr, q, value) => {
      if (/^(data:|mailto:|tel:|javascript:|#)/i.test(value)) return m;
      if (attr === "srcset") {
        const parts = value.split(",").map((part) => {
          const [src, ...rest] = part.trim().split(/\s+/);
          const rel = lookup(src);
          return [rel || src, ...rest].join(" ");
        });
        return ` ${attr}=${q}${parts.join(", ")}${q}`;
      }
      const u = normalizeUrl(value, baseUrl);
      if (!u) return m;
      // Same-origin page links (written as "./about"): make them
      // root-relative so they resolve the same from /about and /about/.
      if (attr === "href" && u.origin === ORIGIN && !looksLikeFile(u)) {
        const hash = value.includes("#") ? value.slice(value.indexOf("#")) : "";
        // What is not in the copy (a feed, the sign-in) keeps leading to the site itself.
        if (leftOut(u)) return ` ${attr}=${q}${u.href}${hash}${q}`;
        return ` ${attr}=${q}${BASE_PATH.slice(0, -1)}${u.pathname}${u.search}${hash}${q}`;
      }
      const rel = lookup(value);
      return rel ? ` ${attr}=${q}${rel}${q}` : m;
    });
  }
  return aside.length ? text.replace(/\0(\d+)\0/g, (m, i) => aside[i]) : text;
}

// The CDN serves CMS data in byte slices (x.<cms ext>?range=0-99,200-299).
// Static hosts ignore the query, so answer those requests from the whole file.
const CMS_RANGE_SHIM = `<script>(()=>{const f=window.fetch.bind(window),c=new Map;` +
  `window.fetch=async(i,o)=>{const u=new URL(i instanceof Request?i.url:String(i),location.href),r=u.searchParams.get("range");` +
  `if(!r||!u.pathname.endsWith("${CMS_EXT}"))return f(i,o);u.searchParams.delete("range");const k=u.href;` +
  `if(!c.has(k))c.set(k,f(k).then(x=>{if(!x.ok)throw Error("HTTP "+x.status);return x.arrayBuffer()}).then(b=>new Uint8Array(b)));` +
  `let b;try{b=await c.get(k)}catch(e){c.delete(k);throw e}` +
  `const p=r.split(",").map(s=>s.split("-").map(Number)),out=new Uint8Array(p.reduce((n,[s,e])=>n+e-s+1,0));` +
  `let at=0;for(const[s,e]of p){out.set(b.subarray(s,e+1),at);at+=e-s+1}` +
  `return new Response(out,{status:200,headers:{"content-type":"application/octet-stream"}})}})()</script>`;

function cleanHtml(html) {
  if (!opts["keep-analytics"]) {
    html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (tag) =>
      DROP_SCRIPT_PATTERNS.some((re) => re.test(tag)) ? "" : tag
    );
  }
  if (!opts.static && PROFILE.cms) {
    html = html.replace(/<head\b[^>]*>/i, (m) => m + CMS_RANGE_SHIM);
  }
  if (opts.static) {
    html = html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (tag) =>
        /type=["']application\/(ld\+)?json["']/.test(tag) ? tag : ""
      )
      .replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*>/gi, "");
    // "Appear" animated elements stay hidden until JS runs; show them instead.
    html = html.replace(new RegExp(`<[a-z][^>]*data-${B}-appear-id[^>]*>`, "gi"), (tag) =>
      tag.replace(/style=(["'])(.*?)\1/i, (m, q, css) => {
        const kept = css
          .split(";")
          .filter((d) => !/^\s*(opacity|transform|will-change)\s*:/i.test(d))
          .join(";");
        return `style=${q}${kept}${q}`;
      })
    );
  }
  return html;
}

async function writeOutput() {
  await rm(OUT, { recursive: true, force: true });
  const root = OUT + path.sep;
  let files = 0;
  for (const [url, r] of resources) {
    if (r.skip || !r.local) continue;
    // Static pages reference no scripts, so don't ship them.
    if (opts.static && r.assetKind === "js") continue;
    let data;
    if (r.kind === "page") {
      data = rewriteText(cleanHtml(r.body), r.local, url, "html");
    } else if (r.body !== undefined) {
      data = rewriteText(r.body, r.local, url, r.assetKind === "other" ? "json" : r.assetKind);
    } else {
      data = r.bytes;
    }
    const dest = path.resolve(OUT, r.local);
    // Nothing is ever written outside the output folder, whatever the address said.
    if (!dest.startsWith(root)) { skipped.push(url); r.skip = true; continue; }
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, data);
    files++;
  }
  // Files that are not downloads: written as they should read, and never renamed.
  const put = async (url, local, data) => {
    const dest = path.resolve(OUT, local);
    if (escapes(local) || !dest.startsWith(root)) { skipped.push(url); return; }
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, data);
    verbatim.add(dest);
    files++;
  };
  // A page address that leads to another site keeps doing so: a small page sends the visitor on.
  const attr = (v) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  for (const [url, r] of resources) {
    if (!r.redirect || !r.local) continue;
    const to = attr(r.redirect);
    await put(url, r.local, `<!doctype html><meta charset="utf-8"><title>Redirecting</title><link rel="canonical" href="${to}"><meta http-equiv="refresh" content="0; url=${to}"><a href="${to}">${to}</a>\n`);
  }
  // The sitemap and robots.txt, for search engines.
  for (const [url, text] of extras) await put(url, decodePath(new URL(url).pathname).slice(1), withLiveUrls(text));
  // The site serves /404 as the not-found page; most static hosts look for 404.html.
  const nf = resources.get(ORIGIN + "/404");
  if (nf && !nf.skip) {
    await writeFile(path.join(OUT, "404.html"), rewriteText(cleanHtml(nf.body), "404.html", ORIGIN + "/404", "html"));
  }
  const pages = [...resources.values()].filter((r) => r.kind === "page" && !r.skip).map((r) => r.local);
  const home = [...resources.values()].find((r) => r.kind === "page" && r.local === "index.html" && !r.skip);
  const cms = [...resources.keys()].filter((k) => new URL(k).pathname.endsWith(CMS_EXT) && !resources.get(k).skip);
  const live = [...resources.values()].filter((r) => r.kind === "page" && !r.skip);
  const publish = {
    ...(PROFILE.publish ? await PROFILE.publish(home?.body || "") : { build: null, publishedAt: newestInSitemaps(), published: null }),
    cmsFiles: cms.length,
    // Each collection ships as <id>-chunk-*.<cms ext> (plus -indexes-* when searchable).
    cmsCollections: new Set(cms.map((k) => new URL(k).pathname.replace(/-(chunk|indexes)-[^/]*$/, ""))).size,
  };
  await writeFile(
    path.join(OUT, "export-report.json"),
    JSON.stringify(
      {
        source: ORIGIN, builder: BUILT_WITH, exportedAt: new Date().toISOString(), mode: opts.static ? "static" : "interactive", publish, pages, files, failures, skipped, maxPages: MAX_PAGES, overLimit, redirects, notPages,
        // What a visitor will find not working in the copy, in plain words.
        notes: opts.static ? [] : (PROFILE.notes?.(live) || []).filter(Boolean),
      },
      null,
      2
    )
  );
  return { files, pages };
}

/** The newest date the site's sitemaps give for any page, or null. */
function newestInSitemaps() {
  let latest = 0;
  for (const xml of extras.values()) {
    for (const m of xml.matchAll(/<lastmod>\s*([^<]+?)\s*<\/lastmod>/g)) { const t = Date.parse(m[1]); if (t > latest) latest = t; }
  }
  return latest ? new Date(latest).toISOString() : null;
}

/** What the builder stamps into every published page: its build and when the site was published. */
function publishInfo(html) {
  const meta = html.match(/<meta\b[^>]*\bname=["']generator["'][^>]*>/i)?.[0] || "";
  const build = meta.match(new RegExp(`content=["']${B}\\s+([0-9a-f]{5,})`, "i"))?.[1] || null;
  const stamp = html.match(/Published:?\s+([A-Z][a-z]{2,8}\.?\s+\d{1,2},\s+\d{4}(?:,?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AP]M)?)?(?:\s+(?:UTC|GMT))?)/);
  let publishedAt = null;
  if (stamp) {
    const t = Date.parse(stamp[1].replace(/,(\s+\d{1,2}:)/, "$1").replace(/\.(\s)/, "$1"));
    if (!Number.isNaN(t)) publishedAt = new Date(t).toISOString();
  }
  return { build, publishedAt, published: stamp?.[1] || null };
}

/** Path segments that are the site's own and contain the builder's name: its pages' and the base path's. */
function ownSegments() {
  const named = new RegExp(BUILDER.name, "i");
  const out = new Set();
  const add = (p) => { for (const seg of p.split("/")) if (named.test(seg)) out.add(seg); };
  add(BASE_PATH);
  for (const [url, r] of resources) {
    if (r.kind !== "page") continue;
    const p = new URL(url).pathname;
    add(p);
    add(decodePath(p));
  }
  return [...out];
}

/**
 * Replaces the builder's name in what the builder generated, so the folder
 * reads as the site's own: its media host's folder becomes assets/media/, and
 * every other mention in the downloaded files' names, in markup, CSS and code
 * becomes "studio" (case kept). The rename is applied to both the files and
 * every reference to them, so the runtime still finds everything. Links to the
 * builder's own site and its generator tag are dropped. CMS data files are
 * binary and keep their contents.
 *
 * What the site's author wrote as an address is not the builder's and stays:
 * a link or e-mail address elsewhere (github.com/<name>/…), the site's own
 * address even when the builder hosts it, and the site's page paths (`keep`),
 * so /<name>-templates is still at that address in the export.
 */
async function unbrand(dir, { name, mediaHost, hosts }, keep = []) {
  const { readdir, readFile, rename, stat } = await import("node:fs/promises");
  const re = (text) => text.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
  const word = (m) => (m === m.toUpperCase() ? "STUDIO" : m[0] === m[0].toUpperCase() ? "Studio" : "studio");
  const nameRe = new RegExp(name, "gi");
  const mediaRe = new RegExp(re(mediaHost), "gi");
  const everywhere = (t) => t.replace(mediaRe, "media").replace(nameRe, word);
  const builderSite = new RegExp(`^https?:\\/\\/${hosts}\\b`, "i");
  // An address (also with JSON-escaped slashes), up to the end of the string or template part it sits in.
  const address = "https?:(?:\\\\?\\/){2}(?:[^\"'`\\s)$\\\\{}<>]|\\\\\\/)*";
  const mail = "mailto:[^\"'`\\s<>]+|(?<![\\w.%+-])[\\w.%+-]+@[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,}";
  // Longest first, so /x-templates-2 is not read as /x-templates.
  const own = keep.length ? `|(?<own>(?<=\\/)(?:${keep.sort((a, b) => b.length - a.length).map(re).join("|")})(?![\\w.-]))` : "";
  const tokenRe = new RegExp(`(?<address>${address})|(?<mail>${mail})${own}|${re(mediaHost)}|${name}`, "gi");
  const swap = (t) => t.replace(tokenRe, (m, ...rest) => {
    const found = rest.at(-1);
    if (found.address) return swapAddress(m);
    if (found.mail || found.own) return m;
    return m.length > name.length ? "media" : word(m);
  });
  const swapAddress = (url) => {
    const plain = url.replace(/\\\//g, "/");
    // On the export's own host (--live-url) it is a path in the export like any other.
    for (const live of LIVE ? [LIVE.slice(0, -1), LIVE.slice(0, -1).replace(/\//g, "\\/")] : []) {
      if (url.startsWith(live) && /^\\?\//.test(url.slice(live.length))) return live + swap(url.slice(live.length));
    }
    // The site's own address, wherever it is hosted (og:url, canonical).
    if (plain === ORIGIN || (plain.startsWith(ORIGIN) && /[\/?#]/.test(plain[ORIGIN.length]))) return url;
    // The builder's own site: dropped. (Written with escaped slashes it was never dropped, only renamed.)
    if (builderSite.test(plain)) return url === plain ? "" : everywhere(url);
    return url;
  };
  const walk = async (d) => (await Promise.all((await readdir(d)).map(async (f) => {
    const p = path.join(d, f);
    return (await stat(p)).isDirectory() ? [p, ...(await walk(p))] : [p];
  }))).flat();
  const all = await walk(dir);
  for (const f of all) {
    if (!/\.(html|m?js|json|css|xml|txt|svg)$/.test(f) || path.basename(f) === "export-report.json" || verbatim.has(f)) continue;
    let t = await readFile(f, "utf8");
    t = t
      .replace(/<meta\b[^>]*\bname=["']generator["'][^>]*>/gi, "")
      .replace(new RegExp(`<!--[^>]*${name}[^>]*-->`, "gi"), "");
    await writeFile(f, swap(t));
  }
  // Only what was downloaded is renamed (everything under assets/); a page keeps
  // its address. Deepest paths first, so a folder is renamed after everything inside it.
  const assets = path.join(dir, "assets") + path.sep;
  for (const p of all.sort((a, b) => b.length - a.length)) {
    if (!p.startsWith(assets)) continue;
    const base = path.basename(p);
    // Read as a path segment, the way references to it are read in the text.
    const to = swap("/" + base).slice(1);
    if (to !== base) await rename(p, path.join(path.dirname(p), to));
  }
}

/**
 * Removes the builder's "Made in" badge from the finished files, whatever name
 * they carry by now: its container element and CSS rules from every page, and
 * the runtime's render into that container, so the badge's code never loads.
 * Returns the files it changed.
 */
async function dropBadge(dir) {
  const { readdir, readFile, stat } = await import("node:fs/promises");
  const id = "__[A-Za-z]+-badge-container";
  const walk = async (d) => (await Promise.all((await readdir(d)).map(async (f) => {
    const p = path.join(d, f);
    return (await stat(p)).isDirectory() ? walk(p) : [p];
  }))).flat();
  const changed = [];
  for (const f of await walk(dir)) {
    const isHtml = f.endsWith(".html");
    if (!isHtml && !/\.m?js$/.test(f)) continue;
    const before = await readFile(f, "utf8");
    if (!/-badge-container/.test(before)) continue;
    let t = before;
    if (isHtml) {
      const open = t.search(new RegExp(`<div\\b[^>]*\\bid=["']${id}["'][^>]*>`));
      if (open >= 0) {
        const tags = /<\/?div\b[^>]*>/gi;
        tags.lastIndex = open;
        let depth = 0, m;
        while ((m = tags.exec(t))) {
          depth += m[0][1] === "/" ? -1 : 1;
          if (!depth) { t = t.slice(0, open) + t.slice(tags.lastIndex); break; }
        }
      }
      t = t
        .replace(new RegExp(`@supports[^{]*\\{#${id}\\{[^}]*\\}\\}`, "g"), "")
        .replace(new RegExp(`#${id}\\{[^}]*\\}`, "g"), "");
    } else {
      // render(document.getElementById(`__x-badge-container`), ...) -> skipped when the container is gone.
      t = t.replace(
        new RegExp(`([A-Za-z_$][\\w$]*)\\(document\\.getElementById\\((["'\`])(${id})\\2\\)`, "g"),
        (m, render, q, name) => `((e,...a)=>e&&${render}(e,...a))(document.getElementById(${q}${name}${q})`
      );
    }
    if (t !== before) { await writeFile(f, t); changed.push(path.relative(dir, f)); }
  }
  return changed;
}

// ---------------------------------------------------------------- main

let lastProgress = 0;
function progress(msg) {
  if (!process.stderr.isTTY) return;
  const now = Date.now();
  if (now - lastProgress < 150) return;
  lastProgress = now;
  process.stderr.write(`\r\x1b[K${msg}`);
}
function log(msg) {
  if (process.stderr.isTTY) process.stderr.write("\r\x1b[K");
  console.error(msg);
}

console.error(`Made with: ${BUILT_WITH === "site" ? "no builder this exporter knows; exporting it as it is" : BUILT_WITH}`);
console.error(`Exporting ${ORIGIN} -> ${OUT}${opts.static ? " (static, no JS)" : ""}`);
enqueuePage(new URL(SITE.pathname, ORIGIN), true);
enqueuePage(new URL("/404", ORIGIN), true);
await loadSitemap();
await loadRobots();
await drain();
const { files, pages } = await writeOutput();
// Only one builder's name is replaced: the others' scripts and plug-ins look their own names up while they run.
if (!opts["keep-names"] && PROFILE.rename) await unbrand(OUT, PROFILE.rename, ownSegments());
if (!opts["keep-badge"] && PROFILE.badge) log(`Badge removed from ${(await dropBadge(OUT)).length} files`);
log(`\nDone: ${pages.length} pages, ${files} files written to ${OUT}`);
if (failures.length) {
  console.error(`${failures.length} downloads failed (listed in export-report.json):`);
  for (const f of failures.slice(0, 10)) console.error("  " + f);
}
if (skipped.length) console.error(`${skipped.length} addresses left out, because their path points outside the site: ${skipped.slice(0, 5).join(", ")}`);
if (overLimit.length) console.error(`${overLimit.length} pages left out, because the site has more than ${MAX_PAGES} (--max-pages raises the limit): ${overLimit.slice(0, 5).join(", ")}`);
console.error(`Preview it with:  npx serve "${OUT}"   (or any static web server)`);
