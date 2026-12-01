// Drives the built app (_site, from scripts/build-site.sh) in Chromium against the
// in-memory GitHub in mock-github.mjs, through every feature: signing in, the canvas,
// syncing, pausing, settings, connecting a site, linking repositories, domains,
// unlinking, the phone layout and signing out.
//   sh scripts/build-site.sh && node tests/app.test.mjs [screenshot folder]

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { createMock } from "./mock-github.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = resolve("_site");
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf", ".mjs": "text/javascript", ".yml": "text/yaml", ".json": "application/json" };
const server = createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  try { const body = await readFile(join(root, p)); res.writeHead(200, { "content-type": types[extname(p)] || "application/octet-stream" }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

let failures = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log("  ok  ", what); } else { failures++; console.log("  FAIL", what); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return ok(true, what); } catch {} await wait(100); }
  ok(false, what);
  console.log("   last events:", (await page.evaluate(() => window.__log.slice(-6))).join(" | "), "view:", await page.evaluate(() => document.body.dataset.view));
  if (shots) await page.screenshot({ path: join(shots, `fail-${failures}.png`) });
}

// Waits until the canvas stops moving (it refits as blocks arrive).
async function settled() {
  let last = "";
  for (let i = 0; i < 30; i++) {
    const now = await page.evaluate(() => document.querySelector(".world")?.style.transform + [...document.querySelectorAll(".blk")].map((b) => b.style.left + b.style.top + b.className).join());
    if (now === last) return;
    last = now; await wait(150);
  }
}
const mock = createMock();
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await mock.install(context);
await context.addInitScript(() => { window.__log = []; for (const t of ["pointerdown", "pointerup", "click"]) addEventListener(t, (e) => window.__log.push(`${t} ${e.target.closest?.("[data-b]")?.dataset.b || e.target.className?.baseVal || e.target.className} ${e.clientX},${e.clientY} view=${document.body.dataset.view}`), true); });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|503/.test(m.text()) && errors.push(m.text()));
const shot = async (name) => shots && page.screenshot({ path: join(shots, name + ".png") });
const bar = () => page.locator(".island .inner:not(.leave)");
const barText = () => bar().innerText();
const block = (id) => page.locator(`.blk[data-b="${id}"]`);
// Close the bar and let it settle first: a block under the open bar can't be clicked.
const clickBlock = async (id) => {
  if ((await page.evaluate(() => document.body.dataset.view)) !== "pill") await page.keyboard.press("Escape");
  for (let i = 0; i < 40 && (await page.locator(".island").boundingBox()).height > 60; i++) await wait(50);
  await settled();
  const b = await block(id).boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + 22);
};
const button = (name) => bar().getByRole("button", { name, exact: true });
// A block's details: select it (its strip in the bar), then More.
const openBlock = async (id) => {
  await clickBlock(id);
  await until(async () => (await button("More").count()) === 1, `${id}'s strip`);
  await button("More").click();
  await until(async () => (await button("Less").count()) === 1, `${id}'s details under More`);
};
// A new block: + in the bar, then its kind on the block itself.
const newBlock = async (kind) => {
  if ((await page.evaluate(() => document.body.dataset.view)) !== "pill") { await page.keyboard.press("Escape"); await wait(300); }
  await page.locator(".island .pill").getByRole("button", { name: "Add a block" }).click();
  await until(async () => (await page.locator(".blk.empty").count()) === 1, "+ puts a new block on the canvas");
  await page.locator(`.blk.empty .typebtn[aria-label="${kind}"]`).click();
};

console.log("Signing in");
await page.goto(base);
await until(async () => (await barText()).includes("Sign in with GitHub"), "the first page is the sign-in, in the bar");
await shot("01-signin");
await bar().getByRole("button", { name: "Use a token instead" }).click();
await bar().locator('input[name="token"]').fill("ghp_test");
await button("Continue").click();
await until(async () => (await barText()).includes("You're in"), "after signing in, the welcome step");
await shot("02-welcome");
await button("Not now").click();

console.log("The canvas");
await until(async () => (await page.locator(".blk").count()) >= 11, "blocks for every connection appear");
for (const id of ["f:https://issei-en.framer.website", "r:tester/issei-en", "h:tester/issei-en", "d:tester/issei-en:issei-en.com", "r:tester/cms-content", "h:tester/sahko", "d:tester/sahko:sahko.fi", "r:tester/studio"]) {
  ok(await block(id).count() === 1, `block ${id}`);
}
ok((await block("h:tester/sahko").getAttribute("class")).includes("vercel"), "sahko is hosted on Vercel");
await until(async () => (await page.locator("svg.cables .core").count()) >= 9, "cables join them");

console.log("Keeping every site's tools current");
const toolCommits = () => mock.log.commits.filter((c) => c.message.startsWith("Update Bridge's tools"));
await until(() => toolCommits().length === 3, "each connected site gets Bridge's current workflow and tools, in one commit");
const latestExporter = await (await fetch(base + "template/export.mjs")).text();
ok(mock.repos.get("tester/sahko").files["tools/export.mjs"] === latestExporter, "the site's exporter is now Bridge's current one");
ok(toolCommits().every((c) => c.files.length === 4 && c.files.includes(".github/workflows/sync.yml")), "the commit carries the workflow and the three tools");
ok(!toolCommits().some((c) => c.repo === "tester/cms-content"), "a repository that isn't a site is left alone");
await until(async () => /studio.*Try again/s.test(await page.locator(".island .pill").innerText()), "the bar puts studio's failed export first, with its fix, ahead of sahko's sync");
console.log("   view now:", await page.evaluate(() => document.body.dataset.view));
await shot("03-canvas");

console.log("A site's repository");
await clickBlock("r:tester/issei-en");
await until(async () => (await barText()).includes("View site") && (await barText()).includes("Sync now"), "issei-en opens as a strip: its state and what you'd do");
ok((await page.locator(".island").boundingBox()).height < 130, "a small one");
await button("Sync now").click();
await until(() => mock.log.dispatches.some((d) => d.repo === "tester/issei-en" && !d.inputs), "Sync now starts the sync workflow");
await button("More").click();
await until(async () => (await barText()).includes("Copies in"), "More opens its details, with the folder it copies in");
await button("Check now").click();
await until(() => mock.log.dispatches.some((d) => d.repo === "tester/issei-en" && d.inputs?.force === "false"), "Check now starts a check");
await button("Pause").click();
await until(() => mock.log.workflowState.some((w) => w.repo === "tester/issei-en" && w.state === "disable"), "Pause turns auto-sync off");
await until(async () => (await barText()).includes("Resume auto-sync"), "and offers to resume");
await button("Resume auto-sync").click();
await until(() => mock.log.workflowState.some((w) => w.state === "enable"), "Resume turns it back on");
await bar().getByRole("button", { name: "Pipeline" }).click();
await until(async () => (await barText()).includes("New publish?"), "the Pipeline tab shows each step");
await bar().getByRole("button", { name: "Activity" }).click();
await until(async () => /checks?, no changes|shipped/i.test(await barText()), "the Activity tab shows the history");
await shot("04-repo");

console.log("Settings: design project");
await bar().getByRole("button", { name: "Settings" }).click();
await until(async () => (await barText()).includes("Design project"), "the Settings tab");
await bar().locator('input[name="project"]').fill("https://framer.com/projects/Site--abc");
await bar().locator('input[name="api-key"]').fill("fr_key");
await button("Save").click();
await until(() => mock.log.secrets.filter((s) => s.repo === "tester/issei-en").length >= 2, "the design project is saved as two sealed secrets");
await until(() => mock.log.commits.some((c) => c.repo === "tester/issei-en" && c.message === "Update site settings"), "and the settings are committed");

console.log("A failing site");
await page.keyboard.press("Escape");
await clickBlock("r:tester/studio");
await until(async () => (await barText()).includes("Export failed"), "studio says its export failed");
await button("Try again").click();
await until(() => mock.log.dispatches.some((d) => d.repo === "tester/studio"), "Try again starts a sync");
await shot("05-failing");

console.log("Connecting a new site");
await newBlock("Framer site");
await until(async () => (await page.locator(".blk.empty").evaluate((el) => getComputedStyle(el).borderStyle)) === "dashed", "a new block is dashed, with a plus");
await bar().locator('input[name="typed"]').fill("newsite.framer.website");
await button("Add").click();
await until(async () => (await block("f:https://newsite.framer.website").count()) === 1, "the site appears as a block");
await button("Connect to a repository").click();
await until(async () => (await barText()).includes("New repository"), "it offers your repositories and a new one");
await bar().getByRole("button", { name: /New repository/ }).click();
await until(async () => (await bar().locator('input[name="repo-name"]').inputValue()) === "newsite", "the new repository is named after the site");
await button("Connect").click();
await until(() => mock.repos.get("tester/newsite")?.files[".github/workflows/sync.yml"], "a new repository gets the sync workflow", 10000);
const cfg = JSON.parse(mock.repos.get("tester/newsite").files[".site.json"]);
ok(cfg.source === "https://newsite.framer.website", "with the site in .site.json");
ok(mock.log.pagesPut.some((p) => p.repo === "tester/newsite"), "and GitHub Pages turned on");
await until(async () => (await barText()).includes("Connected"), "the bar says it's connected");
await button("Done").click();
await until(async () => (await block("h:tester/newsite").count()) === 1, "its hosting block appears");
await shot("06-connected");

console.log("Dragging a cable to connect");
await newBlock("Framer site");
await bar().locator('input[name="typed"]').fill("other.framer.website");
await button("Add").click();
await page.keyboard.press("Escape");
await until(async () => (await block("f:https://other.framer.website").count()) === 1, "a second loose site");
// The blog repository, added as a block, then the site's cable dragged onto it.
await newBlock("GitHub repository");
await bar().getByRole("button", { name: /tester\/blog/ }).click();
await page.keyboard.press("Escape");
await until(async () => (await block("r:tester/blog").count()) === 1, "a repository added as a block");
await settled();
const port = await block("f:https://other.framer.website").locator(".m-port.out").boundingBox();
const target = await block("r:tester/blog").boundingBox();
await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
await page.mouse.down();
await page.mouse.move(port.x + 60, port.y + 20, { steps: 5 });
await until(async () => (await block("r:tester/blog").getAttribute("class")).includes("target"), "while dragging, the repository lights up");
await until(async () => (await block("r:tester/issei-en").getAttribute("class")).includes("target"), "so does every other block: anything can connect to anything");
await shot("07-dragging");
await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
await page.mouse.up();
await until(async () => (await barText()).includes("Connect a site") && (await barText()).includes("tester/blog"), "dropping on it opens the connect step");
await button("Cancel").click();

console.log("Linking repositories");
await clickBlock("r:tester/blog");
await until(async () => (await barText()).includes("Copy a folder to"), "the blog block");
await button("Copy a folder to…").click();
await bar().getByRole("button", { name: /tester\/studio/ }).click();
await until(async () => (await barText()).includes("Into folder"), "the copy step");
await until(async () => (await bar().locator('select[name="branch"]').inputValue()) === "main", "branches load");
await bar().locator('input[name="path"]').fill("docs");
await button("Link").click();
await until(() => mock.repos.get("tester/studio").files[".links.json"]?.includes("tester/blog"), "studio now copies from blog", 10000);
ok(!!mock.repos.get("tester/studio").files[".github/workflows/pull.yml"], "with the copy workflow");
ok(mock.log.secrets.some((s) => s.repo === "tester/studio" && s.name === "SYNC_TOKEN"), "and the access secret");
await until(() => mock.repos.get("tester/blog").files[".links.json"]?.includes("tester/studio"), "and blog announces its changes");
await button("Done").click();
await until(async () => (await page.locator("svg.cables .core.k-code").count()) >= 2, "a violet cable joins them (code)");
await shot("08-linked");

console.log("Unlinking");
await page.keyboard.press("Escape");
await openBlock("r:tester/issei-en");
await until(async () => (await barText()).includes("Unlink"), "the link shows on issei-en");
await bar().getByRole("button", { name: "Unlink" }).click();
await bar().getByRole("button", { name: /Stop copying\?/ }).click();
await until(() => !mock.repos.get("tester/issei-en").files[".links.json"], "Unlink removes the copy setup", 10000);
await until(async () => (await block("r:tester/cms-content").count()) === 1, "and the source stays on the canvas");

console.log("Domains");
await page.keyboard.press("Escape");
await openBlock("h:tester/sahko");
await until(async () => (await barText()).includes("Serving at"), "the Vercel block");
await bar().locator(".m-expand").click();
await until(async () => (await barText()).includes("Deployment has completed"), "its deploys open in place");
await button("Add a domain").click();
await bar().locator('input[name="typed"]').fill("www.sahko.fi");
await button("Add").click();
await until(() => JSON.parse(mock.repos.get("tester/sahko").files[".site.json"]).domains?.includes("www.sahko.fi"), "the domain is saved to the site");
await button("More").click();
await until(async () => (await barText()).includes("cname.vercel-dns.com"), "its block shows the record to add");
await shot("09-domain");
await page.keyboard.press("Escape");
await openBlock("d:tester/issei-en:issei-en.com");
await until(async () => (await barText()).includes("Points here"), "a domain that's set up says so");

console.log("Activity, account, search");
await page.keyboard.press("Escape");
await page.keyboard.press("Control+k");
await until(async () => (await barText()).includes("Projects") && (await barText()).includes("Add a block"), "⌘K opens the palette: projects, then actions");
await bar().locator('input[aria-label="Search"]').fill("blog");
await until(async () => (await barText()).includes("blog"), "search finds blocks");
await bar().locator('input[aria-label="Search"]').fill("sahko.fi");
await page.keyboard.press("Enter");
await until(async () => (await barText()).includes("sahko.fi") && (await page.evaluate(() => document.body.dataset.view)) === "block", "Enter jumps to the block");
await page.keyboard.press("Escape");
await page.locator(".island .pill").getByRole("button", { name: "Account" }).click();
await until(async () => (await barText()).includes("Signed in with GitHub"), "Account");
await bar().getByRole("button", { name: "Dark" }).click();
await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", "dark appearance");
await page.keyboard.press("Escape");
await wait(900);
await shot("10-dark");
await page.locator(".island .pill").getByRole("button", { name: "Account" }).click();
await bar().getByRole("button", { name: "Auto" }).click();

console.log("Projects beyond the pipeline");
await page.keyboard.press("Escape");
// Othello: not a Bridge site. Added as a repository, Bridge finds its Vercel deploys and address.
await newBlock("GitHub repository");
await bar().getByRole("button", { name: /tester\/othello/ }).click();
await until(async () => (await block("h:tester/othello").count()) === 1, "a repository on Vercel brings its Vercel block");
await until(async () => (await block("a:tester/othello").innerText()).includes("othello.vercel.app"), "and its address");
await until(async () => (await block("h:tester/othello").getAttribute("class")).includes("size-m"), "hosting with deploys opens at medium size");
await until(async () => /3\s*deploys in 14 days, 1 failed/.test(await block("h:tester/othello").innerText()), "counting its deploys, failures included");
await until(async () => (await block("r:tester/othello").innerText()).includes("0.26.1"), "the repository shows its version");
await until(async () => (await page.locator(".frame").allInnerTexts()).some((t) => t.includes("othello") && t.includes("3 systems")), "the project is named above its blocks");
ok((await page.locator(".frame").first().evaluate((el) => getComputedStyle(el).backgroundColor)) === "rgba(0, 0, 0, 0)", "with no box around them");
await until(async () => (await barText()).includes("Add its Supabase"), "it noticed the repository uses Supabase, and offers to add it");
await button("Add its Supabase").click();
await until(async () => (await barText()).includes("access token"), "Supabase asks for a token first");
await bar().locator('input[name="supabase-token"]').fill("sbp_test_token");
await bar().locator('input[name="supabase-token"]').press("Enter");
await until(async () => (await bar().getByRole("button", { name: /Othello/ }).count()) === 1, "then lists your Supabase projects");
const names = await bar().locator(".m-pick, button").allInnerTexts();
ok(names.findIndex((t) => t.includes("Othello")) < names.findIndex((t) => t.includes("Bridge")), "the one named like the app first");
await bar().getByRole("button", { name: /Othello/ }).click();
const S_ID = "s:pjfutoiztuslvqartxnb";
await until(async () => (await block(S_ID).innerText()).includes("456"), "the Supabase block shows how many people use it");
await until(async () => (await block(S_ID).innerText()).includes("312 of 312 ran today"), "and what it's used for, scheduled jobs included");
await until(async () => (await page.locator("svg.cables .core.k-data").count()) === 1, "a pink cable carries its data to the Vercel block");
await button("More").click();
await until(async () => (await barText()).includes("What it's used for"), "its details list what it's used for");
await bar().locator('input[name="impact"]').fill("Online play and This week stop; Solo still works.");
await bar().locator('input[name="impact"]').press("Enter");
await bar().getByRole("button", { name: "Medium", exact: true }).click();
await until(async () => (await block(S_ID).getAttribute("class")).includes("size-m"), "a block can be made smaller");
await bar().getByRole("button", { name: "Large", exact: true }).click();
await until(async () => (await block(S_ID).getAttribute("class")).includes("size-l"), "and back to large");
await shot("12-othello");
// Supabase stops answering: the block, its cable and everything it feeds say so.
mock.supa.down = true;
await bar().getByRole("button", { name: "Check now", exact: true }).first().click();
await until(async () => (await block(S_ID).getAttribute("class")).includes("err-c"), "when Supabase stops answering, its block turns red");
await until(async () => (await block(S_ID).innerText()).includes("Online play and This week stop"), "and says what stops, in your words");
await until(async () => (await page.locator("svg.cables .core.k-data.err").count()) === 1, "its cable turns red");
await until(async () => (await block("h:tester/othello").getAttribute("class")).includes("warn-c") && (await block("h:tester/othello").innerText()).includes("isn't answering"), "the app it feeds is only partly up");
await until(async () => (await block("a:tester/othello").innerText()).includes("Partly"), "and so is its address");
await page.keyboard.press("Escape");
await until(async () => (await page.locator(".island .pill").innerText()).includes("Supabase isn't answering"), "the bar names the problem");
await wait(900);
await shot("13-supabase-down");
const pillBox = await page.locator(".island").boundingBox(), pillInner = await page.locator(".island .pill").boundingBox();
ok(pillInner.width <= pillBox.width + 1, "the problem fits in the pill");
mock.supa.down = false;
await page.locator(".island .pill").getByRole("button", { name: "Look", exact: true }).click();
await until(async () => (await barText()).includes("Not answering"), "Look opens the Supabase block");
await button("Check now").click();
await until(async () => !(await block(S_ID).getAttribute("class")).includes("err-c") && !(await block("h:tester/othello").getAttribute("class")).includes("warn-c"), "and it all clears when it's back");
// Anything connects to anything: a cable Bridge doesn't act on is kept as drawn.
await page.keyboard.press("Escape");
await page.keyboard.press("f");
await wait(1500); await settled();
const ap = await block("a:tester/othello").locator(".m-port.out").boundingBox();
const bb = await block("r:tester/blog").boundingBox();
await page.mouse.move(ap.x + ap.width / 2, ap.y + ap.height / 2);
await page.mouse.down();
await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 10 });
await page.mouse.up();
await button("More").click();
await until(async () => (await barText()).includes("Drawn by you"), "an address can connect to a repository, kept as drawn");
await button("Disconnect").click();
await until(async () => !(await barText()).includes("Drawn by you"), "and disconnected again");
// The bar's + puts the new block in the middle of the view.
await page.keyboard.press("Escape");
await settled();
await page.locator(".island .pill").getByRole("button", { name: "Add a block" }).click();
await until(async () => (await page.locator(".blk.empty").count()) === 1, "+ makes an empty block");
const eb = await page.locator(".blk.empty").boundingBox();
ok(Math.abs(eb.x + eb.width / 2 - 720) < 360 && eb.y > 0 && eb.y < 900, "in the middle of what's on screen");
await page.keyboard.press("Escape");

console.log("Moving and tying");
await page.keyboard.press("Escape");
await settled();
// Scroll it into view first, as you would.
const far = await block("r:tester/cms-content").boundingBox();
await page.mouse.move(720, 500); await page.mouse.wheel(0, far.y - 450); await settled();
const b0 = await block("r:tester/cms-content").boundingBox();
await page.mouse.move(b0.x + 40, b0.y + 20); await page.mouse.down(); await page.mouse.move(b0.x + 40, b0.y + 120, { steps: 6 }); await page.mouse.up();
const b1 = await block("r:tester/cms-content").boundingBox();
ok(b1.y > b0.y + 50, "a block can be dragged to a new place");
ok(!(await barText()).includes("Copies"), "and dragging it doesn't open it");

console.log("Moving around");
const view = () => page.evaluate(() => { const m = document.querySelector(".world").style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/); return { x: +m[1], y: +m[2], k: +m[3] }; });
let v0 = await view();
await page.mouse.move(700, 600); await page.mouse.wheel(0, 200);
await until(async () => (await view()).y < v0.y - 150, "scrolling moves the canvas");
v0 = await view();
await page.keyboard.down("Control"); await page.mouse.wheel(0, -100); await page.keyboard.up("Control");
await until(async () => (await view()).k > v0.k * 1.5, "⌘/ctrl-scroll (a trackpad pinch) zooms in");
await page.keyboard.press("Control+-");
await until(async () => (await view()).k < 2, "⌘− zooms out");
await page.keyboard.press("Control+0");
await until(async () => (await view()).k === 1, "⌘0 goes back to 100%");
await page.keyboard.press("f");
await until(async () => (await view()).k <= 1, "F fits everything back in");

console.log("Tablet");
await page.setViewportSize({ width: 820, height: 1180 });
await until(async () => (await page.locator(".world .blk").count()) >= 11 && !(await page.locator(".phone-screen").count()), "a tablet gets the canvas, not the stack");
await wait(400);
await shot("11-tablet");
const cdp = await context.newCDPSession(page);
const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
// An empty spot: nothing but the canvas under it.
const spot = await page.evaluate(() => { for (let y = 1100; y > 200; y -= 20) for (let x = 40; x < 780; x += 20) { const el = document.elementFromPoint(x, y); if (el && !el.closest(".blk, .island, .cut-hint") && el.closest(".screen")) return [x, y]; } });
ok(Boolean(spot), "there's empty canvas to touch");
v0 = await view();
await touch("touchStart", [spot]);
for (let i = 1; i <= 6; i++) await touch("touchMove", [[spot[0] + i * 10, spot[1] + i * 15]]);
await touch("touchEnd", []);
await wait(100);
let v1 = await view();
ok(v1.x >= v0.x + 50 && v1.y >= v0.y + 80, "one finger drags the canvas around");
ok(!(await page.locator(".screen.cutting").count()), "and doesn't start tying cables");
await wait(1200);
v0 = await view();
const [cx, cy] = spot;
await touch("touchStart", [[cx - 40, cy], [cx + 40, cy]]);
for (let i = 1; i <= 6; i++) await touch("touchMove", [[cx - 40 - i * 15, cy], [cx + 40 + i * 15, cy]]);
await touch("touchEnd", []);
v1 = await view();
ok(v1.k > v0.k * 1.6, "two fingers pinch to zoom");
await page.keyboard.press("f"); await wait(400);
const inMap = await page.evaluate(() => { for (let y = 1100; y > 200; y -= 20) for (let x = 40; x < 780; x += 20) { const el = document.elementFromPoint(x, y); if (el && !el.closest(".blk, .island") && el.closest(".map")) return [x, y]; } });
await touch("touchStart", [inMap]); await wait(600);
ok(await page.locator(".screen.cutting").count(), "holding a finger still starts tying cables");
await touch("touchMove", [[inMap[0] + 20, inMap[1] + 20]]); await touch("touchEnd", []);
await wait(100);
ok(!(await page.locator(".screen.cutting").count()), "and letting go finishes it");
const bt = await block("r:tester/issei-en").boundingBox();
await touch("touchStart", [[bt.x + 60, bt.y + 30]]); await touch("touchEnd", []);
await until(async () => (await barText()).includes("issei-en"), "tapping a block still opens it");
await page.keyboard.press("Escape");
await page.keyboard.press("f");
await page.setViewportSize({ width: 1440, height: 900 });

console.log("Phone");
await page.setViewportSize({ width: 390, height: 844 });
await until(async () => (await page.locator(".phone-screen .chain").count()) >= 3, "on a phone, the blocks stack");
ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390, "nothing spills sideways");
await page.locator('.phone-screen .blk[data-b="r:tester/issei-en"]').click();
await until(async () => (await barText()).includes("issei-en"), "tapping a block opens it");
await shot("11-phone");
await page.setViewportSize({ width: 1440, height: 900 });

console.log("Coming back");
await page.reload();
await until(async () => (await page.locator(".blk").count()) >= 11, "after a reload, still signed in");
await wait(3000);
ok(toolCommits().length === 3, "sites already on the current tools get no new commit");

console.log("Signing out");
await page.keyboard.press("Escape");
await page.locator(".island .pill").getByRole("button", { name: "Account" }).click();
await button("Sign out").click();
await until(async () => (await barText()).includes("Sign in with GitHub"), "signing out returns to the sign-in");

ok(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join(" | ") : ""}`);
await browser.close();
server.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
