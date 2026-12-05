// Bridge's server function for Connect Vercel and Connect Supabase (api/connect.js), run
// here with stand-ins for both services' token addresses: what it sends them, what it
// hands back to the browser, and everything it refuses. No browser, no network.
//   node tests/connect-server.test.mjs
// The same flow in the app, from the button to being connected, is tests/connect.test.mjs.

let failures = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log("  ok  ", what); } else { failures++; console.log("  FAIL", what); } };

const ORIGIN = "https://bridge.test";
const SECRETS = { BRIDGE_SUPABASE_CLIENT_ID: "supa-client", BRIDGE_SUPABASE_CLIENT_SECRET: "supa-SECRET", BRIDGE_VERCEL_SLUG: "bridge-app", BRIDGE_VERCEL_CLIENT_ID: "oac_vercel", BRIDGE_VERCEL_CLIENT_SECRET: "vercel-SECRET" };
const setEnv = (on) => { for (const [k, v] of Object.entries(SECRETS)) if (on) process.env[k] = v; else delete process.env[k]; };

// The services: every request made to them is kept, and answered from `answer`.
const sent = [];
let answer = () => ({ status: 500, body: {} });
globalThis.fetch = async (url, init = {}) => {
  const req = { url: String(url), method: init.method, headers: init.headers || {}, form: Object.fromEntries(new URLSearchParams(init.body || "")) };
  sent.push(req);
  const a = answer(req);
  if (a === "down") throw new TypeError("fetch failed");
  return new Response(typeof a.body === "string" ? a.body : JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
};

const { GET, POST } = await import("../api/connect.js");
const post = async (body, { origin = ORIGIN, raw, at = ORIGIN, headers = {} } = {}) => {
  sent.length = 0;
  const res = await POST(new Request(`${at}/api/connect`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}), ...headers }, body: raw ?? JSON.stringify(body) }));
  return { status: res.status, body: await res.json(), cache: res.headers.get("cache-control") };
};
const VERIFIER = "v".repeat(64);

console.log("What the Connect buttons are told");
setEnv(false);
let cfg = await (await GET()).json();
ok(cfg.supabase === null && cfg.vercel === null, "nothing set up: neither service is offered, so Bridge asks for tokens");
ok((await post({ service: "supabase", code: "c", verifier: VERIFIER })).status === 404 && sent.length === 0, "and asking to connect one is refused without asking the service");
process.env.BRIDGE_SUPABASE_CLIENT_ID = "supa-client";
cfg = await (await GET()).json();
ok(cfg.supabase === null, "a service with only half its settings isn't offered");
setEnv(true);
const got = await GET();
cfg = await got.json();
ok(cfg.supabase?.clientId === "supa-client" && cfg.vercel?.slug === "bridge-app", "set up: Supabase's client id and Vercel's integration name are given");
ok(!JSON.stringify(cfg).includes("SECRET") && !JSON.stringify(cfg).includes("oac_vercel") && got.headers.get("cache-control") === "no-store", "and nothing else: neither secret, not Vercel's client id, never cached");

console.log("Who may ask");
ok((await post({ service: "supabase", code: "c", verifier: VERIFIER }, { origin: "https://elsewhere.test" })).status === 403 && sent.length === 0, "another site asking is refused");
ok((await post({ service: "supabase", code: "c", verifier: VERIFIER }, { origin: null })).status === 403 && sent.length === 0, "so is a request that doesn't say where it's from");
ok((await post(null, { raw: "not json" })).status === 400 && (await post({ service: "github", code: "c" })).status === 404 && sent.length === 0, "nonsense, or a service Bridge doesn't connect, is refused");

console.log("Supabase: the code, for access");
answer = () => ({ status: 200, body: { access_token: "sbp_oauth_one", refresh_token: "refresh-one", expires_in: 86400, token_type: "Bearer" } });
let r = await post({ service: "supabase", code: "the-code", verifier: VERIFIER });
let q = sent[0];
ok(r.status === 200 && r.body.token === "sbp_oauth_one" && r.body.refresh === "refresh-one" && r.body.expires === 86400 && r.cache === "no-store", "the browser gets the access, what renews it, and how long it lasts");
ok(sent.length === 1 && q.url === "https://api.supabase.com/v1/oauth/token" && q.method === "POST" && q.headers["content-type"] === "application/x-www-form-urlencoded", "Supabase's token address is asked once, with a form");
ok(q.headers.authorization === `Basic ${Buffer.from("supa-client:supa-SECRET").toString("base64")}` && !("client_secret" in q.form), "Bridge says who it is in the header, as Supabase wants, not in the form");
ok(q.form.grant_type === "authorization_code" && q.form.code === "the-code" && q.form.code_verifier === VERIFIER && q.form.redirect_uri === `${ORIGIN}/connected`, "with the code, the browser's proof it started this, and Bridge's own callback address");
// Behind Vercel's front door the function is reached at an inside address; the one the browser used is in the headers.
r = await post({ service: "supabase", code: "the-code", verifier: VERIFIER }, { at: "http://127.0.0.1:3000", headers: { "x-forwarded-host": "bridge.test", "x-forwarded-proto": "https" } });
ok(r.status === 200 && sent[0].form.redirect_uri === `${ORIGIN}/connected`, "reached through the host's front door, it still knows its own public address");
ok((await post({ service: "supabase", code: "the-code", verifier: VERIFIER }, { at: "http://127.0.0.1:3000", origin: "http://127.0.0.1:3000", headers: { "x-forwarded-host": "bridge.test", "x-forwarded-proto": "https" } })).status === 403, "and a page at the inside address isn't Bridge");
answer = () => ({ status: 200, body: { access_token: "sbp_oauth_x" } });
r = await post({ service: "supabase", code: "the-code", verifier: VERIFIER });
ok(r.body.expires === 3600 && r.body.refresh === null, "access that doesn't say how long it lasts is renewed within the hour");
for (const [bad, why] of [[{ code: "c", verifier: "short" }, "a proof that's too short"], [{ code: "c" }, "no proof"], [{ verifier: VERIFIER }, "no code"], [{ code: ["c"], verifier: VERIFIER }, "a code that isn't text"], [{ code: "c d\n", verifier: VERIFIER }, "a code with spaces in it"]]) {
  r = await post({ service: "supabase", ...bad });
  ok(r.status === 400 && sent.length === 0, `${why} is refused before Supabase is asked`);
}

console.log("Supabase: renewing");
answer = () => ({ status: 200, body: { access_token: "sbp_oauth_two", refresh_token: "refresh-two", expires_in: 3600 } });
r = await post({ service: "supabase", refresh: "refresh-one" });
q = sent[0];
ok(r.body.token === "sbp_oauth_two" && r.body.refresh === "refresh-two" && q.form.grant_type === "refresh_token" && q.form.refresh_token === "refresh-one" && q.headers.authorization.startsWith("Basic "), "what renews it is swapped for new access, and for what renews it next time");
answer = () => ({ status: 200, body: { access_token: "sbp_oauth_three", expires_in: 3600 } });
ok((await post({ service: "supabase", refresh: "refresh-two" })).body.refresh === "refresh-two", "when Supabase gives no new one, the same one is kept");

console.log("When a service says no, or doesn't answer");
answer = () => ({ status: 400, body: { error: "invalid_grant", error_description: "code the-code for supa-SECRET was already used" } });
r = await post({ service: "supabase", code: "the-code", verifier: VERIFIER });
ok(r.status === 401 && r.body.message === "Supabase didn't accept that. Connect again.", "a refusal is passed on as a refusal");
ok(!JSON.stringify(r.body).includes("SECRET") && !JSON.stringify(r.body).includes("the-code") && !("token" in r.body), "in Bridge's own words: nothing the service said comes back");
answer = () => ({ status: 503, body: "upstream down" });
ok((await post({ service: "supabase", refresh: "refresh-one" })).status === 502, "the service failing is an outage, not a refusal");
answer = () => "down";
r = await post({ service: "vercel", code: "c" });
ok(r.status === 502 && r.body.message === "Can't reach Vercel right now.", "so is not reaching it at all");
answer = () => ({ status: 200, body: { token_type: "Bearer" } });
ok((await post({ service: "supabase", refresh: "refresh-one" })).status === 502, "an answer without access in it isn't handed on");

console.log("Vercel: the code, for access");
answer = () => ({ status: 200, body: { token_type: "Bearer", access_token: "vercel-access-1", installation_id: "icfg_abc123", user_id: "u1", team_id: "team_9", expires_in: 3600 } });
r = await post({ service: "vercel", code: "vercel-code" });
q = sent[0];
ok(r.status === 200 && r.body.token === "vercel-access-1" && r.body.team === "team_9" && r.body.expires === 3600, "the browser gets the access, the team Bridge was added to, and how long it lasts");
ok(q.url === "https://api.vercel.com/v2/oauth/access_token" && q.form.client_id === "oac_vercel" && q.form.client_secret === "vercel-SECRET" && q.form.code === "vercel-code" && q.form.redirect_uri === `${ORIGIN}/connected` && !q.headers.authorization, "Vercel is asked with Bridge's id and secret in the form, the code, and the callback address");
const grant = r.body.refresh;
ok(typeof grant === "string" && grant.startsWith("icfg_abc123.") && grant.length > 40 && !grant.includes("SECRET"), "what renews it is the installation's id, signed by Bridge's server");
answer = () => ({ status: 200, body: { access_token: "vercel-forever", installation_id: "icfg_old", team_id: null } });
r = await post({ service: "vercel", code: "vercel-code" });
ok(r.body.expires === null && r.body.team === null, "access without an end date (Vercel's older kind), on a personal account, is passed on as that");

console.log("Vercel: renewing");
answer = () => ({ status: 200, body: { access_token: "vercel-access-2", token_type: "Bearer", expires_in: 3600, installation_id: "icfg_abc123", team_id: "team_9" } });
r = await post({ service: "vercel", refresh: grant });
q = sent[0];
ok(r.body.token === "vercel-access-2" && r.body.refresh === grant && r.body.team === "team_9", "a signed installation gets new access, and keeps its signature");
ok(q.form.grant_type === "client_credentials" && q.form.installation_id === "icfg_abc123" && q.form.client_secret === "vercel-SECRET" && !("code" in q.form) && !("scope" in q.form), "Vercel is asked the way it renews: the installation, with Bridge's secret");
const mac = grant.slice(grant.indexOf(".") + 1);
for (const [forged, why] of [[`icfg_someone_else.${mac}`, "someone else's installation with this one's signature"], ["icfg_abc123", "an installation with no signature"], [`icfg_abc123.${mac.slice(0, -2)}xx`, "a signature that's nearly right"], [`icfg_abc123.`, "an empty signature"], [{ id: "icfg_abc123" }, "something that isn't text"]]) {
  r = await post({ service: "vercel", refresh: forged });
  ok(r.status === 400 && sent.length === 0, `${why} is refused before Vercel is asked`);
}
process.env.BRIDGE_VERCEL_CLIENT_SECRET = "a-new-secret";
r = await post({ service: "vercel", refresh: grant });
ok(r.status === 400 && sent.length === 0, "after Bridge's secret is changed, old signatures stop working: people connect again");

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
