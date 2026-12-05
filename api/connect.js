// Bridge's second server function, on Vercel: Connect Vercel and Connect Supabase. Both
// services send the person back to Bridge with a one-time code, and only swap it for
// access when asked with a secret that can't live in a browser. This does that swap, and
// the later ones that renew the access, and hands the result straight to the browser
// that asked. It keeps nothing and writes nothing down.
//   GET  /api/connect                                    what the Connect buttons need: { supabase: { clientId } | null, vercel: { slug } | null }
//   POST /api/connect { service: "supabase", code, verifier }    the code from Supabase, for access
//   POST /api/connect { service: "supabase", refresh }           access that ran out, renewed
//   POST /api/connect { service: "vercel", code }                the code from Vercel, for access
//   POST /api/connect { service: "vercel", refresh }             access that ran out, renewed
// Every answer to a POST is { token, refresh, expires (seconds, or null), team? }.
//
// Set up once, in this Vercel project's environment variables (README, "Connect buttons"):
//   BRIDGE_SUPABASE_CLIENT_ID, BRIDGE_SUPABASE_CLIENT_SECRET     the OAuth app made in Supabase
//   BRIDGE_VERCEL_SLUG, BRIDGE_VERCEL_CLIENT_ID, BRIDGE_VERCEL_CLIENT_SECRET   the integration made in Vercel
// A service without its variables answers null above, and Bridge asks for a token instead.

import { createHmac, timingSafeEqual } from "node:crypto";

const SUPABASE_TOKEN = "https://api.supabase.com/v1/oauth/token";
const VERCEL_TOKEN = "https://api.vercel.com/v2/oauth/access_token";
/** Where both services send people back to: the page that finishes connecting (connected.html). */
const CALLBACK = "/connected";

const env = (k) => (process.env[k] || "").trim();
const supabaseApp = () => (env("BRIDGE_SUPABASE_CLIENT_ID") && env("BRIDGE_SUPABASE_CLIENT_SECRET") ? { id: env("BRIDGE_SUPABASE_CLIENT_ID"), secret: env("BRIDGE_SUPABASE_CLIENT_SECRET") } : null);
const vercelApp = () => (env("BRIDGE_VERCEL_SLUG") && env("BRIDGE_VERCEL_CLIENT_ID") && env("BRIDGE_VERCEL_CLIENT_SECRET") ? { slug: env("BRIDGE_VERCEL_SLUG"), id: env("BRIDGE_VERCEL_CLIENT_ID"), secret: env("BRIDGE_VERCEL_CLIENT_SECRET") } : null);

const reply = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (message, status = 400) => reply({ message }, status);
/** A value a service handed out: one line of ordinary characters, not too long. */
const plain = (v, max = 4096) => typeof v === "string" && v.length > 0 && v.length <= max && /^[\x21-\x7e]+$/.test(v);

/** Ask a service's token address, with a form. What it refused is a 401 here; anything else a 502. */
async function ask(url, fields, headers = {}) {
  let res;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", ...headers }, body: new URLSearchParams(fields).toString() });
  } catch { throw Object.assign(new Error("unreachable"), { status: 502 }); }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.access_token) throw Object.assign(new Error("refused"), { status: res.status >= 400 && res.status < 500 ? 401 : 502 });
  return body;
}
const seconds = (n) => (Number.isFinite(Number(n)) && Number(n) > 0 ? Math.floor(Number(n)) : null);

// ------------------------------------------------------------------ Supabase

async function supabase(app, origin, { code, verifier, refresh }) {
  const basic = { authorization: `Basic ${Buffer.from(`${app.id}:${app.secret}`).toString("base64")}` };
  let got;
  if (refresh != null) {
    if (!plain(refresh)) return refuse("That isn't a connection Bridge made.");
    got = await ask(SUPABASE_TOKEN, { grant_type: "refresh_token", refresh_token: refresh }, basic);
  } else {
    if (!plain(code) || !plain(verifier, 128) || verifier.length < 43) return refuse("Supabase's answer is missing its code.");
    got = await ask(SUPABASE_TOKEN, { grant_type: "authorization_code", code, redirect_uri: origin + CALLBACK, code_verifier: verifier }, basic);
  }
  // Supabase's access lasts a while and comes with what renews it; an hour is assumed
  // when it doesn't say, so Bridge renews early, not late.
  return reply({ token: got.access_token, refresh: got.refresh_token || (refresh ?? null), expires: seconds(got.expires_in) || 3600 });
}

// ------------------------------------------------------------------ Vercel

// Vercel renews access for an installation's id plus Bridge's secret, and the id alone
// is no secret. So the browser that connected is given the id signed by this function,
// and only a signed id is renewed: nobody can ask for someone else's installation.
const sign = (app, id) => createHmac("sha256", app.secret).update(`bridge vercel installation ${id}`).digest("base64url");
const grant = (app, id) => `${id}.${sign(app, id)}`;
function installationOf(app, g) {
  if (!plain(g, 512)) return null;
  const at = g.lastIndexOf("."), id = g.slice(0, at), mac = Buffer.from(g.slice(at + 1)), want = Buffer.from(sign(app, id));
  return at > 0 && /^[\w-]+$/.test(id) && mac.length === want.length && timingSafeEqual(mac, want) ? id : null;
}

async function vercel(app, origin, { code, refresh }) {
  const who = { client_id: app.id, client_secret: app.secret };
  let got, id;
  if (refresh != null) {
    id = installationOf(app, refresh);
    if (!id) return refuse("That isn't a connection Bridge made.");
    got = await ask(VERCEL_TOKEN, { ...who, grant_type: "client_credentials", installation_id: id });
  } else {
    if (!plain(code)) return refuse("Vercel's answer is missing its code.");
    got = await ask(VERCEL_TOKEN, { ...who, code, redirect_uri: origin + CALLBACK });
    id = got.installation_id;
  }
  // Access without an end date (Vercel's older kind) has no expires; it's used until refused.
  return reply({ token: got.access_token, refresh: id && /^[\w-]+$/.test(id) ? grant(app, id) : null, expires: seconds(got.expires_in), team: got.team_id || null });
}

// ------------------------------------------------------------------ the function

/** The address this function is reached at, as the browser sees it (Vercel passes it on in headers). */
function own(request) {
  const u = new URL(request.url), h = request.headers;
  const host = (h.get("x-forwarded-host") || h.get("host") || u.host).split(",")[0].trim();
  const proto = (h.get("x-forwarded-proto") || u.protocol.slice(0, -1)).split(",")[0].trim();
  return `${proto}://${host}`;
}

export function GET() {
  const s = supabaseApp(), v = vercelApp();
  return reply({ supabase: s ? { clientId: s.id } : null, vercel: v ? { slug: v.slug } : null });
}

export async function POST(request) {
  // Only Bridge's own page, served from here, may ask: the callback address both
  // services were given is on this origin, so no other copy could finish connecting.
  const origin = own(request);
  if (request.headers.get("origin") !== origin) return refuse("Connect from Bridge itself.", 403);
  let body;
  try { body = await request.json(); } catch { body = null; }
  if (!body || typeof body !== "object") return refuse("Nothing to connect.");
  const app = body.service === "supabase" ? supabaseApp() : body.service === "vercel" ? vercelApp() : null;
  if (!app) return refuse("That connection isn't set up here.", 404);
  try {
    return await (body.service === "supabase" ? supabase : vercel)(app, origin, body);
  } catch (err) {
    // Nothing the service said is passed on: it can carry what was sent to it.
    const name = body.service === "supabase" ? "Supabase" : "Vercel";
    return err.status === 401 ? refuse(`${name} didn't accept that. Connect again.`, 401) : refuse(`Can't reach ${name} right now.`, 502);
  }
}
