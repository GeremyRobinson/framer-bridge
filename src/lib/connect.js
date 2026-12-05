// Connect Vercel and Connect Supabase: the person is sent to the service, allows Bridge
// there, and comes back to connected.html with a one-time code. Bridge's server function
// (api/connect.js) swaps the code for access, which is kept in this browser like a pasted
// token is, and renewed here before it runs out. Where the function isn't set up (or on
// the GitHub Pages copy, which has no server), Bridge asks for a token as before.

import { store } from "./store.js";

export const NAMES = { supabase: "Supabase", vercel: "Vercel" };
export const TOKEN_KEYS = { supabase: "framer-bridge:supabase-token", vercel: "framer-bridge:vercel-token" };
/** How a connection is renewed: { refresh, until (ms, or null for no end), team? }. */
export const CONNECT_KEYS = { supabase: "framer-bridge:supabase-connect", vercel: "framer-bridge:vercel-connect" };
/** Connecting, started in this browser a moment ago: { service, state, verifier, at, back }. */
export const PENDING_KEY = "framer-bridge:connecting";
/** Just connected, for the app to say so once it's open again. */
export const DONE_KEY = "framer-bridge:connected";
export const CONNECT_STORE = [...Object.values(CONNECT_KEYS), PENDING_KEY, DONE_KEY];
const CALLBACK = "/connected";
const PENDING_FOR = 15 * 60000, EARLY = 60000;

const fail = (message, status) => Object.assign(new Error(message), { status });
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

// ------------------------------------------------------------------ what's offered

let offered = null, asked;
/** Whether this copy of Bridge can connect that service with a click. */
export const offers = (service) => Boolean(offered?.[service]);
/** Ask the server function, once, which services it's set up for. */
export function loadOffers() {
  if (location.hostname.endsWith("github.io")) return Promise.resolve(null);
  asked ??= fetch("./api/connect", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((o) => (offered = o && typeof o === "object" ? o : null))
    .catch(() => null);
  return asked;
}

async function post(body) {
  let res;
  try { res = await fetch("./api/connect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" }); } catch { throw fail("Can't reach Bridge's server."); }
  const got = await res.json().catch(() => null);
  if (!res.ok || !got?.token) throw fail(got?.message || `Bridge's server answered ${res.status}`, res.status);
  return got;
}
function keep(service, got) {
  store.set(TOKEN_KEYS[service], got.token);
  store.set(CONNECT_KEYS[service], JSON.stringify({ refresh: got.refresh || null, until: got.expires ? Date.now() + got.expires * 1000 : null, ...(service === "vercel" ? { team: got.team || "" } : {}) }));
}
export function forget(service) { store.del(TOKEN_KEYS[service]); store.del(CONNECT_KEYS[service]); }
/** How that service was connected with a click, or null when it's a pasted token. */
export const connection = (service) => store.json(CONNECT_KEYS[service], null);

// ------------------------------------------------------------------ leaving, and coming back

/** Leave for the service's own page, where the person allows Bridge. */
export async function startConnect(service) {
  const o = offered?.[service];
  if (!o) throw fail(`${NAMES[service]} can't be connected with a click here.`);
  const state = random(24), verifier = random(48);
  store.set(PENDING_KEY, JSON.stringify({ service, state, verifier, at: Date.now(), back: location.pathname + location.search + location.hash }));
  let url;
  if (service === "supabase") {
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    url = `https://api.supabase.com/v1/oauth/authorize?${new URLSearchParams({ client_id: o.clientId, redirect_uri: location.origin + CALLBACK, response_type: "code", state, code_challenge: challenge, code_challenge_method: "S256" })}`;
  } else {
    url = `https://vercel.com/integrations/${encodeURIComponent(o.slug)}/new?${new URLSearchParams({ state })}`;
  }
  location.assign(url);
}

/**
 * On connected.html, what the service sent back: { service, ask } when the person has to
 * confirm first, { service, cancelled } when they said no there, or { service, back, next }
 * once connected. Throws what went wrong, in words for the page.
 */
export async function finishConnect(search, { confirmed = false } = {}) {
  const q = new URLSearchParams(search);
  const saved = store.json(PENDING_KEY, null);
  const pending = saved && Date.now() - saved.at < PENDING_FOR ? saved : null;
  const service = q.has("configurationId") ? "vercel" : pending?.service === "vercel" && !q.has("state") ? "vercel" : "supabase";
  if (q.get("error")) { store.del(PENDING_KEY); return { service: pending?.service || service, cancelled: true, back: pending?.back }; }
  const code = q.get("code"), state = q.get("state");
  if (!code) throw fail("There's nothing to connect here. Start from Connections in Bridge.");
  const mine = pending?.service === service;
  if (service === "supabase") {
    // Supabase always sends back what Bridge sent: anything else didn't start here.
    if (!mine || !state || state !== pending.state) throw fail("This didn't start in this browser, or it took too long. Connect again from Bridge.");
  } else if (state) {
    if (!mine || state !== pending.state) throw fail("This didn't start in this browser, or it took too long. Connect again from Bridge.");
  } else if (!mine && !confirmed) {
    // Started from Vercel's side (its marketplace), not from a button here: ask first.
    return { service, ask: true };
  }
  const got = await post(service === "supabase" ? { service, code, verifier: pending.verifier } : { service, code });
  keep(service, got);
  store.del(PENDING_KEY);
  store.set(DONE_KEY, service);
  // Vercel can show its last step in a window of its own, and says where that window goes next.
  let next = null;
  try { const u = new URL(q.get("next") || ""); if (u.protocol === "https:" && (u.hostname === "vercel.com" || u.hostname.endsWith(".vercel.com"))) next = u.href; } catch {}
  const back = pending?.back && pending.back.startsWith("/") && !pending.back.startsWith("//") ? pending.back : "/";
  return { service, back, next: next && (window.opener || q.get("source") === "marketplace") ? next : null };
}

/** The service just connected, told once. */
export function justConnected() {
  const s = store.get(DONE_KEY);
  if (s) store.del(DONE_KEY);
  return NAMES[s] ? s : null;
}

// ------------------------------------------------------------------ keeping it going

const renewing = {};
/**
 * The access to use now: the saved one, renewed first when it's about to run out. A
 * pasted token is returned as it is. Throws (status 401) when the service no longer
 * accepts the connection, which is then forgotten so Bridge offers Connect again.
 */
export async function accessToken(service) {
  const token = store.get(TOKEN_KEYS[service]), c = connection(service);
  if (!token || !c?.until || c.until - Date.now() > EARLY) return token;
  return (renewing[service] ??= renew(service).finally(() => { delete renewing[service]; }));
}
async function renew(service) {
  const run = async () => {
    // Another tab may have renewed it while this one waited its turn.
    const c = connection(service);
    if (!c?.until || c.until - Date.now() > EARLY) return store.get(TOKEN_KEYS[service]);
    if (!c.refresh) { forget(service); throw fail(`Connect ${NAMES[service]} again.`, 401); }
    try {
      const got = await post({ service, refresh: c.refresh });
      keep(service, got);
      return got.token;
    } catch (err) {
      if (err.status === 401 || err.status === 400) { forget(service); throw fail(`${NAMES[service]} needs connecting again.`, 401); }
      // Bridge's server or the service not answering: what's saved is used while it lasts.
      if (c.until > Date.now()) return store.get(TOKEN_KEYS[service]);
      throw err;
    }
  };
  return navigator.locks ? navigator.locks.request(`bridge-connect-${service}`, run) : run();
}
