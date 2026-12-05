// Custom domains for a site. Bridge adds a domain on the site's host (GitHub Pages, or
// the site's Vercel project when Vercel is connected in this browser), then shows
// exactly which records to set where the domain's DNS lives and checks them over
// DNS-over-HTTPS until each domain points at the site. It never changes DNS itself:
// registrars like Squarespace have no API for it. Only website records are listed, so
// email records stay as they are.

import { gh, commitFiles, enablePages, configFile, b64decode, CONFIG_PATH, LEGACY } from "./github.js";
import { onVercel } from "./status.js";
import { normalizeDomain } from "./format.js";
import { store } from "./store.js";
import { TOKEN_KEYS, accessToken, connection, forget } from "./connect.js";

export const VERCEL_TOKEN_KEY = TOKEN_KEYS.vercel;
const PAGES_IPS = ["185.199.108.153", "185.199.109.153", "185.199.110.153", "185.199.111.153"];
// Two-part endings a domain can be registered under, so example.co.uk is a root domain:
// the usual second levels under any two-letter country ending (example.com.sg).
const SECOND_LEVEL = /\.(?:(?:co|com|org|net|gov|ac|edu|or|ne|go|gob|mil|nom|sch)\.[a-z]{2}|(?:ltd|plc|me)\.uk)$/;
export const rootDomain = (d) => d.split(".").slice(SECOND_LEVEL.test(d) ? -3 : -2).join(".");
export const isRoot = (d) => rootDomain(d) === d;
export const hasVercelToken = () => Boolean(store.get(VERCEL_TOKEN_KEY));

/** Vercel's REST API with the access saved in this browser, in the team it works in. */
let vercelTeam;
export function setVercelToken(t) {
  forget("vercel");
  if (t) store.set(VERCEL_TOKEN_KEY, t);
  vercelTeam = undefined;
}
/** Vercel was connected, or forgotten, in another tab: which team it works in is asked again. */
export const vercelChanged = () => { vercelTeam = undefined; };
export async function vercelApi(path, { method = "GET", body } = {}) {
  // Access from Connect Vercel lasts an hour, and is renewed here first.
  const token = await accessToken("vercel");
  if (!token) throw Object.assign(new Error("Connect Vercel first."), { status: 401 });
  const call = async (url, { method, body }) => {
    const res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(data?.error?.message || `Vercel said ${res.status}`), { status: res.status, code: data?.error?.code });
    return data;
  };
  // Which team the access works in: Connect Vercel says (the team Bridge was added to, or
  // none for a personal account); for a pasted token it's its own read, whatever the call does.
  vercelTeam ??= connection("vercel")?.team ?? ((await call("https://api.vercel.com/v2/user", { method: "GET" })).user?.defaultTeamId || "");
  return call(`https://api.vercel.com${path}${path.includes("?") ? "&" : "?"}${vercelTeam ? `teamId=${vercelTeam}` : ""}`, { method, body });
}
const vercelProject = (p) => p.full.split("/")[1].toLowerCase();

/** DNS records as the world sees them, through Google's public resolver. */
async function lookup(name, type) {
  const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null);
  const code = { A: 1, CNAME: 5, NS: 2 }[type];
  return (r?.Answer || []).filter((a) => a.type === code).map((a) => a.data.replace(/\.$/, "").toLowerCase());
}
/** Who a domain's DNS records point at. */
function whoServes(a, cname) {
  const has = (re) => cname.some((c) => re.test(c)) || a.some((ip) => re.test(ip));
  if (has(/vercel-dns(-\d+)?\.com$|^76\.76\.21\.|^216\.198\.79\.|^64\.29\.17\./)) return "Vercel";
  if (has(/github\.io$|^185\.199\.(108|109|110|111)\.153$/)) return "GitHub Pages";
  if (has(/framer\.(app|website)$|^31\.43\.16[01]\./)) return "Framer";
  if (has(/squarespace\.com$|^198\.185\.159\.|^198\.49\.23\./)) return "Squarespace";
  if (has(/wixdns\.net$|wix\.com$/)) return "Wix";
  if (has(/webflow\.io$|webflow\.com$/)) return "Webflow";
  if (has(/wordpress\.com$|wpcomstaging\.com$|^192\.0\.78\./)) return "WordPress.com";
  return a.length || cname.length ? "somewhere else" : null;
}
/** Where a domain's DNS is managed, from its nameservers. */
function dnsHost(ns) {
  const n = ns.join(" ");
  const known = [[/googledomains\.com/, "Squarespace Domains"], [/squarespacedns/, "Squarespace"], [/cloudflare\.com/, "Cloudflare"], [/domaincontrol\.com/, "GoDaddy"],
    [/registrar-servers\.com/, "Namecheap"], [/awsdns/, "Amazon Route 53"], [/vercel-dns\.com/, "Vercel"], [/porkbun\.com/, "Porkbun"], [/hover\.com/, "Hover"], [/gandi\.net/, "Gandi"]];
  return known.find(([re]) => re.test(n))?.[1] || (ns[0] ? ns[0] : "your domain's DNS provider");
}
/** The records a domain needs to point at the site. */
function wantedRecords(p, d, vercelConfig) {
  if (onVercel(p)) {
    const ips = vercelConfig?.recommendedIPv4?.[0]?.value || ["76.76.21.21"];
    const cname = (vercelConfig?.recommendedCNAME?.[0]?.value || "cname.vercel-dns.com").replace(/\.$/, "");
    return isRoot(d) ? ips.map((v) => ({ type: "A", value: v })) : [{ type: "CNAME", value: cname }];
  }
  return isRoot(d) ? PAGES_IPS.map((v) => ({ type: "A", value: v })) : [{ type: "CNAME", value: `${p.full.split("/")[0].toLowerCase()}.github.io` }];
}
export const siteDomains = (p) => (onVercel(p) ? p.config.domains || [] : p.config.domain ? [p.config.domain] : []);

async function saveDomains(p, domains) {
  const config = { ...p.config };
  if (onVercel(p)) config.domains = domains.length ? domains : undefined;
  else {
    config.domain = domains[0] || undefined;
    await enablePages(p.full, config.domain);
  }
  // A repository still on the old names keeps its config where its workflow reads it.
  await commitFiles(p.full, { [config.legacy ? LEGACY.config : CONFIG_PATH]: configFile(config) }, "Update domains");
  return config;
}

/** The site's domains: its config's, plus its Vercel project's when a token is saved. */
export async function listDomains(p) {
  let domains = siteDomains(p);
  if (onVercel(p) && hasVercelToken()) {
    const r = await vercelApi(`/v9/projects/${vercelProject(p)}/domains?production=true&limit=50`);
    domains = [...new Set([...r.domains.filter((d) => d.apexName !== "vercel.app").map((d) => d.name), ...domains])];
  }
  return domains;
}

/**
 * Where a domain points now, and what to change. Returns { ok, serves, provider, name,
 * records: [{ type, value }], now }.
 */
export async function checkDomain(p, d) {
  let config = null;
  if (onVercel(p) && hasVercelToken()) config = await vercelApi(`/v6/domains/${d}/config`).catch(() => null);
  const [a, cname, ns] = await Promise.all([lookup(d, "A"), lookup(d, "CNAME"), lookup(rootDomain(d), "NS")]);
  const serves = whoServes(a, cname);
  return {
    ok: serves === (onVercel(p) ? "Vercel" : "GitHub Pages"),
    serves,
    replace: a.length > 0 || cname.length > 0,
    provider: dnsHost(ns),
    root: rootDomain(d),
    name: isRoot(d) ? "@" : d.slice(0, -rootDomain(d).length - 1),
    records: wantedRecords(p, d, config),
    now: cname.length ? `CNAME ${cname[0]}` : a.length ? `A ${a.join(", ")}` : "no records",
    at: new Date().toISOString(),
  };
}

/** The domain the Framer site itself is published on, read from the exported homepage. */
export async function framerDomain(p, domains) {
  const f = await gh(`/repos/${p.full}/contents/site/index.html`).catch(() => null);
  if (!f) return null;
  const canon = b64decode(f.content).match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/)?.[1];
  const d = canon && new URL(canon).hostname.toLowerCase();
  if (!d || /framer\.(app|website|ai)$|\.webflow\.io$|\.wordpress\.com$|\.github\.io$|\.vercel\.app$/.test(d) || domains.includes(d)) return null;
  // On Vercel, bring the bare and the www version over together.
  return onVercel(p) ? [...new Set([d, d.startsWith("www.") ? d.slice(4) : `www.${d}`])] : [d];
}

/** Add domains to the site. Returns the new config. */
export async function addDomains(p, names) {
  const added = names.map(normalizeDomain);
  for (const d of added) {
    if (!d || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) throw new Error(`"${d}" isn't a domain.`);
    if (onVercel(p) && hasVercelToken()) {
      await vercelApi(`/v10/projects/${vercelProject(p)}/domains`, { method: "POST", body: { name: d } }).catch((err) => {
        if (err.code !== "domain_already_exists" && err.status !== 409) throw err;
      });
    }
  }
  return saveDomains(p, onVercel(p) ? [...new Set([...siteDomains(p), ...added])] : [added[0]]);
}

export async function removeDomain(p, d) {
  if (onVercel(p) && hasVercelToken()) await vercelApi(`/v9/projects/${vercelProject(p)}/domains/${d}`, { method: "DELETE" }).catch((err) => { if (err.status !== 404) throw err; });
  return saveDomains(p, siteDomains(p).filter((x) => x !== d));
}

export function domainError(err) {
  if (err.status === 403 || err.status === 401) return "Vercel refused the token. Check it on Vercel, or forget it and paste a new one.";
  if (err.code === "domain_already_in_use") return "That domain is already used by another Vercel project.";
  return err.message;
}

// ------------------------------------------------------------------ a Vercel project, with a token
// Only what the island's sections show: deploys (and redeploying the latest), the
// project's domains, and its environment variables' names and targets, never their values.

/** The Vercel project that deploys a GitHub repository: { id, name } or null. */
export async function vercelProjectFor(full) {
  const r = await vercelApi("/v9/projects?limit=100");
  const want = full.toLowerCase();
  const of = (p) => { const l = p.link; return l?.type === "github" && (l.repo?.includes("/") ? l.repo : `${l.org}/${l.repo}`).toLowerCase(); };
  const p = (r.projects || []).find((x) => of(x) === want) || (r.projects || []).find((x) => x.name === full.split("/")[1].toLowerCase());
  return p ? { id: p.id, name: p.name } : null;
}

/** A project's latest deploys: [{ uid, url, st, words, at, target, sha, message }]. */
export async function vercelDeploys(project) {
  const r = await vercelApi(`/v6/deployments?projectId=${encodeURIComponent(project.id)}&limit=10`);
  return (r.deployments || []).map((d) => {
    const s = d.readyState || d.state;
    return {
      uid: d.uid, url: d.url ? `https://${d.url}` : "", at: new Date(d.created || d.createdAt).toISOString(), target: d.target || "preview",
      st: s === "READY" ? "ok" : s === "ERROR" ? "err" : s === "CANCELED" ? "" : "busy",
      words: { READY: "Ready", ERROR: "Failed", CANCELED: "Cancelled", BUILDING: "Building", QUEUED: "Queued", INITIALIZING: "Starting" }[s] || "Deploying",
      sha: d.meta?.githubCommitSha?.slice(0, 7) || "", message: (d.meta?.githubCommitMessage || "").split("\n")[0],
    };
  });
}

/** Deploy the same source as an earlier deploy again, to production. */
export const vercelRedeploy = (project, uid) => vercelApi("/v13/deployments", { method: "POST", body: { name: project.name, deploymentId: uid, target: "production" } });

/** A project's domains: [{ name, verified }]. */
export async function vercelDomains(project) {
  const r = await vercelApi(`/v9/projects/${encodeURIComponent(project.id)}/domains?limit=50`);
  return (r.domains || []).map((d) => ({ name: d.name, verified: d.verified !== false, redirect: d.redirect || "" }));
}

/** A project's environment variables, by name and where they apply. Values never leave Vercel. */
export async function vercelEnvNames(project) {
  const r = await vercelApi(`/v9/projects/${encodeURIComponent(project.id)}/env`);
  return (r.envs || []).map((e) => ({ key: e.key, target: [].concat(e.target || []) }));
}
