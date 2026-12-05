// Connect Vercel and Connect Supabase in the app: the button, the trip to the service and
// back to /connected, being connected, access being renewed before it runs out, and
// everything that's refused on the way. Opens the built app (_site) in Chromium, with
// stand-ins here for Bridge's server function (api/connect.js) and both services' pages.
//   sh scripts/build-site.sh && node tests/connect.test.mjs [screenshot folder]
// The server function itself is tests/connect-server.test.mjs.

import { createHash } from "node:crypto";
import { join } from "node:path";
import { ok, wait, until, scene, finish, shots, page, mock, bar, barText, pill, panel, panelText, button, pbutton, closeAll, opened, systems } from "./harness.mjs";

const OFFER = { supabase: { clientId: "supa-client" }, vercel: { slug: "bridge-app" } };
const KEYS = { st: "framer-bridge:supabase-token", sc: "framer-bridge:supabase-connect", vt: "framer-bridge:vercel-token", vc: "framer-bridge:vercel-connect", pending: "framer-bridge:connecting" };
const shot = async (name) => { if (!shots) return; await wait(600); await page.screenshot({ path: join(shots, name + ".png") }); };
// The app's own address: the first page of a scene is the app, wherever the scene goes after.
let home = "";
const base = () => { const u = new URL("/", page.url()); if (u.hostname === "localhost") home = u.href; return home; };
const saved = (k) => page.evaluate((k) => localStorage.getItem(k), k);
const savedJson = async (k) => JSON.parse((await saved(k)) || "null");
const card = () => page.locator(".connected");
const account = async () => { await closeAll(); await pill().getByRole("button", { name: "Account" }).click(); await until(async () => (await panelText()).includes("Logins"), "Account opens"); };
const newBlock = async (kind) => { await closeAll(); await pill().getByRole("button", { name: "Add a block" }).click(); await until(async () => (await button(kind).count()) === 1, `Add a block offers ${kind}`); await button(kind).click(); };
const challengeOf = (verifier) => createHash("sha256").update(verifier).digest("base64url");

/**
 * Bridge's server function and the two services, for the page's browser. `world` says how
 * each behaves; everything asked of them is kept in what this returns. The page is opened
 * again afterwards, so the app starts with them in place.
 */
async function services(world = {}) {
  const ctx = page.context();
  base();
  const seen = { posts: [], authorize: [], install: [], supabase: [], vercel: [], offers: 0 };
  const w = { offer: OFFER, ...world };
  await ctx.route(/\/api\/connect$/, async (route) => {
    const req = route.request();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (req.method() === "GET") { seen.offers++; return w.offer ? json(200, w.offer) : json(404, {}); }
    const body = req.postDataJSON();
    seen.posts.push(body);
    const a = w.answer ? await w.answer(body, seen) : { status: 404, body: { message: "That connection isn't set up here." } };
    return json(a.status || 200, a.body);
  });
  const go = (route, to) => route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><title>The service</title><script>location.replace(${JSON.stringify(to)})</script>` });
  // Supabase's page: the person allows Bridge (or doesn't), and is sent back.
  await ctx.route("https://api.supabase.com/v1/oauth/authorize**", (route) => {
    const q = Object.fromEntries(new URL(route.request().url()).searchParams);
    seen.authorize.push(q);
    return go(route, `${home}connected?${w.supabaseSays ? w.supabaseSays(q) : `code=supa-code&state=${encodeURIComponent(q.state)}`}`);
  });
  // Vercel's page: the person picks an account or team, adds Bridge, and is sent back.
  await ctx.route("https://vercel.com/integrations/**", (route) => {
    const u = new URL(route.request().url());
    const q = { path: u.pathname, ...Object.fromEntries(u.searchParams) };
    seen.install.push(q);
    return go(route, `${home}connected?${w.vercelSays ? w.vercelSays(q) : `code=vercel-code&configurationId=icfg_1&teamId=team_9&next=${encodeURIComponent("https://vercel.com/done")}&source=external&state=${encodeURIComponent(q.state)}`}`);
  });
  await ctx.route("https://vercel.com/done**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Vercel</title><p id=done>Bridge was added</p>" }));
  // What Bridge then asks with the access it was given (answered by mock-github.mjs).
  await ctx.route(/\/api\/supabase/, (route) => { seen.supabase.push(route.request().headers().authorization || ""); return route.fallback(); });
  await ctx.route("https://api.vercel.com/**", (route) => { if (route.request().method() !== "OPTIONS") seen.vercel.push(route.request().url()); return route.fallback(); });
  await page.reload();
  return seen;
}
const supabaseAnswers = (n = { i: 0 }) => (body, seen) => {
  if (body.service !== "supabase") return { status: 404, body: { message: "no" } };
  if (body.code) {
    const right = body.code === "supa-code" && challengeOf(body.verifier) === seen.authorize.at(-1)?.code_challenge;
    return right ? { body: { token: "sbp_oauth_1", refresh: "refresh-1", expires: 3600 } } : { status: 401, body: { message: "Supabase didn't accept that. Connect again." } };
  }
  n.i++;
  return body.refresh === `refresh-${n.i}` ? { body: { token: `sbp_oauth_${n.i + 1}`, refresh: `refresh-${n.i + 1}`, expires: 3600 } } : { status: 401, body: { message: "Supabase didn't accept that. Connect again." } };
};
const vercelAnswers = (n = { i: 0 }) => (body) => {
  if (body.service !== "vercel") return { status: 404, body: { message: "no" } };
  if (body.code) return body.code === "vercel-code" ? { body: { token: mock.vercel.token = "vercel-access-1", refresh: "icfg_1.signed", expires: 3600, team: "team_9" } } : { status: 401, body: { message: "Vercel didn't accept that. Connect again." } };
  n.i++;
  return body.refresh === "icfg_1.signed" ? { body: { token: mock.vercel.token = `vercel-access-${n.i + 1}`, refresh: "icfg_1.signed", expires: 3600, team: "team_9" } } : { status: 400, body: { message: "That isn't a connection Bridge made." } };
};
const expire = (k) => page.evaluate((k) => { const c = JSON.parse(localStorage.getItem(k)); c.until = Date.now() - 1000; localStorage.setItem(k, JSON.stringify(c)); }, k);

// ------------------------------------------------------------------ Supabase

await scene("Connecting Supabase with a click", {}, async () => {
  const seen = await services({ answer: supabaseAnswers() });
  await opened();
  await account();
  await until(async () => (await pbutton("Connect Supabase").count()) === 1 && (await pbutton("Connect Vercel").count()) === 1, "Account offers Connect Supabase and Connect Vercel");
  ok((await panel().locator('input[name="supabase-token"]').count()) === 0 && (await panel().locator('input[name="vercel-token"]').count()) === 0, "in place of the fields for a token");
  ok((await panel().getByRole("button", { name: "Use a token instead" }).count()) === 1 && (await pbutton("Connect Supabase").innerText()) === "Connect", "each on its own row, with Use a token instead under them");
  await shot("1-account-connect");
  await pbutton("Connect Supabase").click();
  await page.waitForURL((u) => u.pathname === "/" && !u.search, { timeout: 15000 }).catch(() => {});
  await until(async () => (await barText()).includes("Supabase connected"), "one click: off to Supabase, back, and Bridge says Supabase connected", 15000);
  const q = seen.authorize[0] || {};
  ok(q.client_id === "supa-client" && q.response_type === "code" && q.redirect_uri === `${base()}connected`, "Supabase was asked for Bridge, to come back to /connected");
  ok(q.code_challenge_method === "S256" && /^[\w-]{43}$/.test(q.code_challenge || "") && /^[\w-]{20,}$/.test(q.state || "") && !("scope" in q), "with a one-time state and a proof only this browser can finish");
  const p = seen.posts[0] || {};
  ok(seen.posts.length === 1 && p.service === "supabase" && p.code === "supa-code" && challengeOf(p.verifier || "") === q.code_challenge, "the code went to Bridge's server once, with the proof that matches");
  ok(new URL(page.url()).search === "" && new URL(page.url()).pathname === "/", "back where the person was, with the code gone from the address");
  ok((await saved(KEYS.st)) === "sbp_oauth_1" && (await saved(KEYS.pending)) === null, "the access is kept in this browser; what started it is cleared");
  const c = await savedJson(KEYS.sc);
  ok(c?.refresh === "refresh-1" && c.until > Date.now() + 3000e3 && c.until < Date.now() + 3700e3, "with what renews it, and when it runs out");
  await opened();
  await account();
  await until(async () => (await panelText()).includes("Connected: health, counts, tables, jobs") && (await pbutton("Connect Supabase").count()) === 0, "Account shows Supabase as connected");
  await shot("2-supabase-connected");

  console.log("  Using it, and renewing it");
  await newBlock("Supabase");
  await until(async () => (await bar().getByRole("button", { name: /Othello/ }).count()) === 1, "Supabase's projects are listed");
  ok(seen.supabase.at(-1) === "Bearer sbp_oauth_1" && seen.posts.length === 1, "read with the access from Connect, which isn't renewed while it lasts");
  await expire(KEYS.sc);
  await newBlock("Supabase");
  await until(async () => seen.supabase.at(-1) === "Bearer sbp_oauth_2" && (await bar().getByRole("button", { name: /Othello/ }).count()) === 1, "about to run out: it's renewed first, and the read uses the new access");
  ok(seen.posts.length === 2 && seen.posts[1].service === "supabase" && seen.posts[1].refresh === "refresh-1" && !("code" in seen.posts[1]), "by asking Bridge's server once, with what renews it");
  ok((await saved(KEYS.st)) === "sbp_oauth_2" && (await savedJson(KEYS.sc)).refresh === "refresh-2", "the new access, and the next thing that renews it, are kept");

  console.log("  When Supabase stops accepting it");
  await page.evaluate((k) => { const c = JSON.parse(localStorage.getItem(k)); c.until = Date.now() - 1000; c.refresh = "revoked"; localStorage.setItem(k, JSON.stringify(c)); }, KEYS.sc);
  await newBlock("Supabase");
  await until(async () => (await saved(KEYS.st)) === null && (await saved(KEYS.sc)) === null, "a connection Supabase no longer renews is forgotten");
  await account();
  await until(async () => (await pbutton("Connect Supabase").count()) === 1, "and Account offers Connect Supabase again");
});

await scene("Two things asking at once renew a connection once", {
  storage: { [KEYS.st]: "sbp_oauth_1", [KEYS.sc]: { refresh: "refresh-1", until: 1 }, "framer-bridge:systems:tester": systems({ data: [{ ref: "pjfutoiztuslvqartxnb", name: "Othello", impact: "" }] }) },
}, async () => {
  const seen = await services({ answer: supabaseAnswers() });
  await opened();
  await until(() => seen.supabase.filter((a) => a === "Bearer sbp_oauth_2").length >= 2, "a Supabase block reads its health and its use together, both with renewed access");
  ok(seen.posts.length === 1 && !seen.supabase.includes("Bearer sbp_oauth_1"), "renewed once, and nothing was asked with the access that had run out");
});

await scene("Saying no at Supabase, and links that didn't start here", {}, async () => {
  const seen = await services({ answer: supabaseAnswers(), supabaseSays: (q) => `error=access_denied&state=${encodeURIComponent(q.state)}` });
  await opened();
  await account();
  await pbutton("Connect Supabase").click();
  await until(async () => (await card().count()) === 1 && (await card().innerText()).includes("Supabase wasn't connected"), "saying no at Supabase comes back to: Supabase wasn't connected");
  ok((await card().innerText()).includes("Nothing was changed") && seen.posts.length === 0 && (await saved(KEYS.st)) === null && (await saved(KEYS.pending)) === null, "nothing was asked of Bridge's server, and nothing kept");
  await shot("3-not-connected");
  await card().getByRole("button", { name: "Back to Bridge" }).click();
  await opened();
  ok(new URL(page.url()).pathname === "/", "Back to Bridge returns to the canvas");

  console.log("  A link someone else made");
  await page.goto(`${base()}connected?code=someone-elses-code&state=made-up`);
  await until(async () => (await card().innerText()).includes("That didn't connect") && (await card().innerText()).includes("didn't start in this browser"), "a code that didn't start in this browser isn't used");
  ok(seen.posts.length === 0 && (await saved(KEYS.st)) === null, "it never reaches Bridge's server");
  ok(new URL(page.url()).search === "", "and leaves the address bar at once");
  await page.goto(`${base()}connected`);
  await until(async () => (await card().innerText()).includes("nothing to connect here"), "the page opened by itself says there's nothing to connect");
  await page.goto(base());
  await opened();
  await account();
  await pbutton("Connect Supabase").click();
  await until(async () => (await card().count()) === 1, "connecting again starts a new attempt");
  const first = seen.authorize[0].state, second = seen.authorize.at(-1).state;
  ok(first !== second && seen.authorize.at(-1).code_challenge !== seen.authorize[0].code_challenge, "with a new state and a new proof each time");
});

// ------------------------------------------------------------------ Vercel

await scene("Connecting Vercel with a click", {}, async () => {
  const seen = await services({ answer: vercelAnswers() });
  await opened();
  await newBlock("Vercel");
  await until(async () => (await barText()).includes("Pick the repository Vercel deploys") && (await button("Connect Vercel").count()) === 1, "adding a Vercel block offers Connect Vercel where it used to ask for a token");
  await shot("4-vercel-offer");
  await button("Connect Vercel").click();
  await until(async () => (await barText()).includes("Vercel connected"), "one click: off to Vercel, back, and Bridge says Vercel connected", 15000);
  const i = seen.install[0] || {};
  ok(i.path === "/integrations/bridge-app/new" && /^[\w-]{20,}$/.test(i.state || ""), "Vercel was asked to add Bridge's integration, with a one-time state");
  const p = seen.posts[0] || {};
  ok(seen.posts.length === 1 && p.service === "vercel" && p.code === "vercel-code" && !("verifier" in p), "the code went to Bridge's server once");
  ok(new URL(page.url()).pathname === "/" && new URL(page.url()).search === "", "back in Bridge (not on Vercel's own last page), with the code gone from the address");
  const c = await savedJson(KEYS.vc);
  ok((await saved(KEYS.vt)) === "vercel-access-1" && c?.refresh === "icfg_1.signed" && c.team === "team_9" && c.until > Date.now(), "the access is kept with the team Bridge was added to, and what renews it");
  await opened();
  await newBlock("Vercel");
  await until(async () => (await barText()).includes("Next.js · tester/margin"), "Vercel's projects are listed");
  ok(seen.vercel.length > 0 && seen.vercel.every((u) => new URL(u).searchParams.get("teamId") === "team_9"), "every read is in the team Bridge was added to");
  ok(!seen.vercel.some((u) => new URL(u).pathname === "/v2/user"), "without asking Vercel who the person is, which this access can't read");
  await expire(KEYS.vc);
  await page.reload();
  await opened();
  await newBlock("Vercel");
  await until(async () => (await barText()).includes("Next.js · tester/margin") && (await saved(KEYS.vt)) === "vercel-access-2", "after an hour it's renewed first, and the projects are read with the new access");
  ok(seen.posts.length === 2 && seen.posts[1].refresh === "icfg_1.signed", "by asking Bridge's server once, with the signed installation");
  await account();
  await panel().getByRole("button", { name: "Forget" }).first().click();
  await until(async () => (await pbutton("Connect Vercel").count()) === 1 && (await saved(KEYS.vt)) === null && (await saved(KEYS.vc)) === null, "Forget removes the access and what renews it, and offers Connect Vercel again");
  await panel().getByRole("button", { name: "Use a token instead" }).first().click();
  await until(async () => (await panel().locator('input[name="vercel-token"]').count()) === 1, "Use a token instead brings back the field for a token");
  mock.vercel.token = "vercel_pasted";
  await panel().locator('input[name="vercel-token"]').fill("vercel_pasted");
  await panel().locator('input[name="vercel-token"]').press("Enter");
  await until(async () => (await saved(KEYS.vt)) === "vercel_pasted" && (await saved(KEYS.vc)) === null, "a pasted token still works, and is kept as only a token");
});

await scene("Vercel that doesn't send the state back, and installs started at Vercel", {}, async () => {
  const seen = await services({ answer: vercelAnswers(), vercelSays: () => "code=vercel-code&configurationId=icfg_1&source=external" });
  await opened();
  await account();
  await pbutton("Connect Vercel").click();
  await until(async () => (await barText()).includes("Vercel connected"), "started here a moment ago: it connects even when Vercel sends no state back", 15000);
  ok((await savedJson(KEYS.vc))?.team === "team_9" && seen.posts.length === 1, "connected as before");
  await opened();
  await account();
  await panel().getByRole("button", { name: "Forget" }).first().click();
  await until(async () => (await saved(KEYS.vt)) === null, "forgotten again");

  console.log("  Added from Vercel's side");
  await page.goto(`${base()}connected?code=vercel-code&configurationId=icfg_1&source=marketplace&next=${encodeURIComponent("https://vercel.com/done")}`);
  await until(async () => (await card().innerText()).includes("Connect Vercel to Bridge?"), "not started from a button here: the page asks before connecting");
  ok(seen.posts.length === 1 && (await saved(KEYS.vt)) === null, "nothing is connected until the person says so");
  await shot("5-vercel-ask");
  await card().getByRole("button", { name: "Connect Vercel" }).click();
  await until(() => page.url().startsWith("https://vercel.com/done"), "saying yes connects, and goes on to where Vercel said its own flow continues", 15000);
  ok(seen.posts.length === 2 && seen.posts[1].code === "vercel-code", "the code went to Bridge's server only then");
  await page.goto(base());
  await opened();
  ok((await saved(KEYS.vt)) === "vercel-access-1", "and Bridge is connected");

  console.log("  A state that isn't this browser's");
  await account();
  await panel().getByRole("button", { name: "Forget" }).first().click();
  await until(async () => (await saved(KEYS.vt)) === null, "forgotten again");
  await page.goto(`${base()}connected?code=vercel-code&configurationId=icfg_1&state=made-up`);
  await until(async () => (await card().innerText()).includes("didn't start in this browser"), "a Vercel code with someone else's state is refused");
  ok(seen.posts.length === 2 && (await saved(KEYS.vt)) === null, "and never reaches Bridge's server");
  await page.goto(`${base()}connected?code=vercel-code&configurationId=icfg_1&next=${encodeURIComponent("https://evil.example/next")}&source=marketplace`);
  await card().getByRole("button", { name: "Connect Vercel" }).click();
  await page.waitForURL((u) => u.pathname === "/" && u.origin === new URL(base()).origin, { timeout: 15000 }).catch(() => {});
  ok(new URL(page.url()).origin === new URL(base()).origin && new URL(page.url()).pathname === "/", "a next address that isn't Vercel's is ignored: back to Bridge");
});

// ------------------------------------------------------------------ the rest

await scene("Just signed in: Connect on the welcome step", { token: false }, async () => {
  const seen = await services({ answer: supabaseAnswers() });
  await bar().getByRole("button", { name: "Use a token instead" }).click();
  await bar().locator('input[name="token"]').fill("ghp_test");
  await button("Continue").click();
  await until(async () => (await barText()).includes("You're in"), "signed in, on the welcome step");
  await until(async () => (await button("Connect Vercel").count()) === 1 && (await button("Connect Supabase").count()) === 1, "Vercel and Supabase each have Connect");
  await shot("6-welcome");
  await button("Connect Supabase").click();
  await until(async () => (await barText()).includes("Supabase connected"), "Connect leaves for Supabase at once, with no field to fill in, and comes back connected", 15000);
  ok(seen.authorize.length === 1 && (await saved(KEYS.st)) === "sbp_oauth_1", "connected");

  console.log("  Signing out");
  await opened();
  await account();
  await pbutton("Sign out").click();
  await until(async () => (await barText()).includes("Continue with GitHub"), "signing out returns to the sign-in");
  const left = await page.evaluate(() => Object.keys(localStorage).filter((k) => /supabase|vercel|connect/.test(k)));
  ok(left.length === 0, `no access, and nothing that renews it, stays behind (left: ${left.join(", ") || "nothing"})`);
});

await scene("Where connecting with a click isn't set up", {}, async () => {
  const seen = await services({ offer: null });
  await opened();
  await account();
  await until(async () => (await panel().locator('input[name="supabase-token"]').count()) === 1 && (await panel().locator('input[name="vercel-token"]').count()) === 1, "Account asks for tokens, as before");
  ok((await pbutton("Connect Supabase").count()) === 0 && (await pbutton("Connect Vercel").count()) === 0 && seen.offers >= 1, "and offers no Connect button");
  await closeAll();
  const seen2 = await services({ offer: { supabase: OFFER.supabase, vercel: null } });
  await opened();
  await account();
  await until(async () => (await pbutton("Connect Supabase").count()) === 1 && (await panel().locator('input[name="vercel-token"]').count()) === 1, "with only Supabase set up: Connect Supabase, and a token for Vercel");
  ok(seen2.offers >= 1, "asked once the app opened");
});

await finish();
