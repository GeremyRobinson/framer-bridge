// Drives the built app (_site, from scripts/build-site.sh) in Chromium against the
// in-memory GitHub in mock-github.mjs, through every feature: signing in, the canvas and
// its cards, ports, tags and toolbar, undo and redo, the side panel and every section in
// it, syncing, pausing, settings, connecting a site, linking repositories, domains,
// unlinking, adding Vercel and Supabase, the phone layout and signing out.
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
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf", ".woff2": "font/woff2", ".mjs": "text/javascript", ".yml": "text/yaml", ".json": "application/json" };
const server = createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  else if (!extname(p)) p += ".html"; // /tour is tour.html, as it is where Bridge is hosted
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
  console.log("   last events:", (await page.evaluate(() => window.__log.slice(-6))).join(" | "), "view:", await page.evaluate(() => `${document.body.dataset.view} panel=${document.body.dataset.panel}`));
  if (shots) await page.screenshot({ path: join(shots, `fail-${failures}.png`) });
}

// Waits until the canvas stops moving (it refits as cards arrive and are measured).
async function settled() {
  let last = "";
  for (let i = 0; i < 30; i++) {
    const now = await page.evaluate(() => document.querySelector(".world")?.style.transform + [...document.querySelectorAll(".map > .card")].map((b) => b.style.left + b.style.top + b.className).join());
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

// The island (the bar at the top) and the side panel.
const bar = () => page.locator(".island .inner:not(.leave)");
const barText = () => bar().innerText();
const pill = () => page.locator(".island .pill");
const panel = () => page.locator(".panel");
const panelText = () => panel().innerText();
const barView = () => page.evaluate(() => document.body.dataset.view);
const panelView = () => page.evaluate(() => document.body.dataset.panel);
const block = (id) => page.locator(`.map > .card[data-b="${id}"]`);
const button = (name) => bar().getByRole("button", { name, exact: true });
const pbutton = (name) => panel().getByRole("button", { name, exact: true });
const primary = () => panel().locator(".p-ft .primary");
// A doorway into a section, by the section's name (its accessible name starts "Name:").
const door = (name) => panel().getByRole("button", { name: new RegExp(`^${name}:`) });
const headTitle = () => panel().locator(".p-hd .title").innerText();
const headSub = () => panel().locator(".p-hd .nm p:last-child").innerText();
// Escape until the island is the pill again.
const fold = async () => { for (let i = 0; i < 3 && (await barView()) !== "pill"; i++) { await page.keyboard.press("Escape"); await wait(250); } };
// Escape until nothing is open: the island, a section, the panel.
const closeAll = async () => { await fold(); for (let i = 0; i < 3 && (await panelView()); i++) { await page.keyboard.press("Escape"); await wait(250); } };
// Click a card, as you would: close what covers it first, and bring it into view.
const clickBlock = async (id) => {
  await closeAll();
  await settled();
  let b = await block(id).boundingBox();
  if (b.y < 70 || b.y + 40 > page.viewportSize().height - 70 || b.x < 0 || b.x + b.width > page.viewportSize().width) { await page.keyboard.press("f"); await wait(900); await settled(); b = await block(id).boundingBox(); }
  await page.mouse.click(b.x + Math.min(60, b.width / 2), b.y + Math.min(20, b.height / 2));
};
// Open a section from the overview the panel shows.
const openSection = async (name) => {
  await until(async () => (await door(name).count()) === 1, `the overview has a ${name} doorway`);
  await door(name).click();
  await until(async () => (await headTitle()) === name && (await pbutton("Back").count()) === 1, `${name} opens in the panel, with Back`);
};
// A block's section: click the card (its overview in the panel), then the doorway.
const openBlock = async (id, section) => {
  await clickBlock(id);
  await until(async () => (await panelView()) === "overview" && (await panel().locator(".p-row.door").count()) >= 1, `${id}'s overview in the panel`);
  if (section) await openSection(section);
};
const back = async () => { await pbutton("Back").click(); await until(async () => (await panelView()) === "overview", "Back returns to the overview"); };
// A new block: + in the pill puts it on the canvas, and the island asks what it is.
const newBlock = async (kind) => {
  await closeAll();
  await pill().getByRole("button", { name: "Add a block" }).click();
  await until(async () => (await page.locator(".card.empty").count()) === 1, "+ puts a new block on the canvas");
  await until(async () => (await button(kind).count()) === 1, `the island offers ${kind}`);
  await button(kind).click();
};
const css = (sel, prop) => page.locator(sel).first().evaluate((el, p) => getComputedStyle(el)[p], prop);

console.log("Signing in");
await page.goto(base);
await until(async () => (await barText()).includes("Continue with GitHub"), "the first page is the sign-in, in the island");
await shot("01-signin");
await bar().getByRole("button", { name: "Use a token instead" }).click();
await bar().locator('input[name="token"]').fill("ghp_test");
await button("Continue").click();
await until(async () => (await barText()).includes("You're in"), "after signing in, the welcome step");
await shot("02-welcome");
await button("Open the canvas").click();

console.log("The canvas");
await until(async () => (await page.locator(".map > .card").count()) >= 11, "a card for every system appears");
for (const id of ["f:https://issei-en.framer.website", "r:tester/issei-en", "h:tester/issei-en", "d:tester/issei-en:issei-en.com", "r:tester/cms-content", "h:tester/sahko", "d:tester/sahko:sahko.fi", "r:tester/studio"]) {
  ok(await block(id).count() === 1, `card ${id}`);
}
ok((await block("h:tester/sahko").getAttribute("class")).includes("vercel"), "sahko is hosted on Vercel");
await until(async () => (await page.locator("svg.cables .core").count()) >= 9, "cables join them");
ok((await css("body", "backgroundImage")) === "none" && (await css(".screen", "backgroundImage")) === "none", "no dotted grid: the canvas is plain");
ok((await css(".screen", "backgroundColor")) === "rgb(241, 241, 240)", "the canvas is the light canvas grey");

console.log("The language: type, weights, surfaces");
ok((await css(".map > .card .card-hd .title", "fontWeight")) === "500", "a card's title is medium (the second weight)");
ok((await css(".map > .card .row .k", "fontWeight")) === "400" && (await css(".map > .card .row .v", "fontWeight")) === "400", "its rows are regular");
ok((await css(".map > .card .row .k", "fontSize")) === "14px" && (await css(".map > .card .inset.grp .lbl", "fontSize")) === "12px", "rows are 14px; labels over them 12px");
await until(async () => (await page.locator(".map > .card .card-fig .l").count()) >= 1, "a card shows its one figure");
ok((await css(".map > .card .card-fig .l", "fontSize")) === "26px" && (await css(".map > .card .card-fig .l", "fontWeight")) === "500", "the figure is 26px and medium");
ok((await css(".map > .card", "borderRadius")) === "14px" && (await css(".map > .card .inset", "borderRadius")) === "9px", "cards are 14px round, insets 9px");
ok((await css(".map > .card", "backgroundColor")) === "rgb(255, 255, 255)" && (await css(".map > .card .inset", "backgroundColor")) === "rgb(245, 245, 244)", "white cards with light-grey insets");
ok((await css(".map > .card", "letterSpacing")) === "normal" || (await css(".map > .card", "letterSpacing")) === "0px", "no letter spacing");
ok((await css(".map > .card", "fontVariantNumeric")) === "tabular-nums", "numbers are tabular");
ok(await page.evaluate(() => { const c = document.querySelector(".map > .card:not(.compact)"), i = c.querySelector(".inset .row .k"); return Math.round(i.getBoundingClientRect().left - c.getBoundingClientRect().left) === 20; }), "card text starts 20px from the card's edge");
ok((await page.locator(".map > .card").first().evaluate((el) => el.querySelector(".card-hd").offsetHeight)) === 40, "the header row is 40px");

console.log("Ports and project tags");
const portY = await page.evaluate(() => { const c = document.querySelector('.map > .card[data-b="r:tester/issei-en"]'), r = c.getBoundingClientRect(), k = r.width / c.offsetWidth; const p = c.querySelector(".port.out").getBoundingClientRect(), q = c.querySelector(".port.in").getBoundingClientRect(); return { out: (p.top + p.height / 2 - r.top) / k, inY: (q.top + q.height / 2 - r.top) / k, outside: p.left > r.right - 4 * k && q.right < r.left + 4 * k }; });
ok(Math.round(portY.out) === 20 && Math.round(portY.inY) === 20 && portY.outside, "ports are rings just outside the card, on the header's centre line");
await until(async () => (await block("r:tester/studio").locator(".port.out.err").count()) === 1, "studio's failed export shows red on its out port");
await until(async () => (await block("r:tester/issei-en").locator(".port.out.ok").count()) === 1, "issei-en's last run went fine: green on its out port");
ok((await block("r:tester/issei-en").locator(".stat").count()) === 0, "and a healthy card shows no status light at all");
ok((await block("r:tester/studio").locator(".stat.err").innerText()) === "Export failed", "a failed one says so in its header");
ok((await block("r:tester/studio").innerText()).includes("Last run") && (await block("r:tester/studio").locator(".inset .row").filter({ hasText: "Last" }).first().locator(".dot.err").count()) === 1, "and in its Last run, with its outcome");
ok((await page.locator(".frame").count()) === 0, "the plain frame labels are gone");
await until(async () => (await page.locator(".map > .tag").count()) === 3, "a tag above each project");
const tags = await page.locator(".map > .tag").allInnerTexts();
ok(tags.some((t) => /issei-en\s*· 5 systems/.test(t)), "issei-en · 5 systems");
ok(tags.some((t) => /studio\s*· 3 systems · 1 needs a look/.test(t)), "studio · 3 systems · 1 needs a look");
ok((await page.locator(".map > .tag").filter({ hasText: "studio" }).locator(".dot.err").count()) === 1, "with its outcome on the tag");
ok(await page.evaluate(() => { const t = [...document.querySelectorAll(".map > .tag")].find((x) => x.textContent.includes("studio")).getBoundingClientRect(); const c = document.querySelector('.map > .card[data-b="f:https://studio.framer.website"]').getBoundingClientRect(); return t.bottom <= c.top && c.top - t.bottom < 16 && Math.abs(t.left - c.left) < 2; }), "the tag sits just above the project's first card");

console.log("Keeping every site's tools current");
const toolCommits = () => mock.log.commits.filter((c) => c.message.startsWith("Update Bridge's tools"));
await until(() => toolCommits().length === 3, "each connected site gets Bridge's current workflow and tools, in one commit");
const latestExporter = await (await fetch(base + "template/export.mjs")).text();
ok(mock.repos.get("tester/sahko").files["tools/export.mjs"] === latestExporter, "the site's exporter is now Bridge's current one");
ok(toolCommits().every((c) => c.files.length === 4 && c.files.includes(".github/workflows/sync.yml")), "the commit carries the workflow and the three tools");
ok(!toolCommits().some((c) => c.repo === "tester/cms-content"), "a repository that isn't a site is left alone");
await until(async () => /studio.*Try again/s.test(await pill().innerText()), "the pill puts studio's failed export first, with its fix, ahead of sahko's sync");
const pillBox0 = await page.locator(".island").boundingBox();
ok(pillBox0.height === 40 && (await css(".island .pill", "paddingTop")) === "4px", "the pill is 40px tall, 4px inside");
await shot("03-canvas");

console.log("The toolbar");
const toolbar = () => page.locator(".toolbar");
ok((await toolbar().count()) === 1 && (await toolbar().boundingBox()).height === 40, "a floating toolbar, 40px tall");
for (const n of ["Select (V)", "Hand (H)", "Undo (⌘Z)", "Redo (⇧⌘Z)", "Zoom out", "Zoom in", "Fit everything (F)"]) ok((await toolbar().getByRole("button", { name: n }).count()) === 1, `it has ${n}`);
ok(await toolbar().getByRole("button", { name: "Undo (⌘Z)" }).isDisabled(), "undo waits until there's something to undo");
ok(/^\d+%$/.test(await toolbar().locator(".zoom").innerText()), "and shows the zoom");
const tb = await toolbar().boundingBox();
ok(Math.abs(tb.x + tb.width / 2 - 720) < 2 && 900 - (tb.y + tb.height) === 16, "centred at the canvas's foot");

console.log("The side panel: a site's repository");
await clickBlock("r:tester/issei-en");
await until(async () => (await panelView()) === "overview" && (await headTitle()) === "issei-en", "clicking a card opens its panel");
ok((await block("r:tester/issei-en").getAttribute("class")).includes("sel"), "and the card shows it's selected");
await wait(600);
const pb = await panel().boundingBox();
ok(Math.round(pb.width) === 336 && Math.round(1440 - pb.x - pb.width) === 12 && Math.round(pb.y) === 12 && pb.height <= 876, `the panel floats on the right, 336 wide, 12px in (${JSON.stringify(pb)})`);
await until(() => page.evaluate(() => { const p = document.querySelector(".panel"), parts = [".p-hd", ".p-in", ".p-ft"].map((s) => p.querySelector(s)?.offsetHeight || 0); return Math.abs(p.offsetHeight - Math.min(876, parts.reduce((a, b) => a + b, 0) + 16)) <= 2; }), "and it's as tall as what's in it, not the whole window");
ok((await headSub()).startsWith("GitHub repository"), "its head: the name, and what kind of block it is");
ok((await panel().locator(".p-hd .tile.k-code").count()) === 1, "with its icon on a tile in the kind's colour");
ok((await panelText()).includes("since the last sync") && (await panelText()).includes("until the next check"), "a pair of figures: since the last sync, until the next check");
ok((await css(".panel .p-mini .l", "fontWeight")) === "500", "figures are medium");
const SITE_DOORS = ["Sync", "History", "Pages", "Code", "Links", "Domains", "Settings", "People", "On the canvas"];
await until(async () => { for (const d of SITE_DOORS) if ((await door(d).count()) !== 1) return false; return true; }, "a doorway per section: Sync, History, Pages, Code, Links, Domains, Settings, People, On the canvas");
ok((await panel().locator(".p-grp > .lbl").first().innerText()) === "Details", "grouped under a small grey label");
ok((await primary().count()) === 1 && (await primary().innerText()) === "Sync now", "at its foot, one ink action: Sync now");
ok((await panel().getByRole("link", { name: "View site" }).getAttribute("href")) === "https://issei-en.com/", "then View site, which opens it");
ok(/\d\d:\d\d/.test(await door("Sync").innerText()) && /Next check/.test(await door("Sync").innerText()), "Sync's doorway counts down to the next check");
await until(async () => /2 PRs/.test(await door("Code").innerText()) && /1 issue/.test(await door("Code").innerText()), "Code's doorway says what's open: 2 PRs, 1 issue (pull requests aren't counted as issues)");
ok(/14 pages/.test(await door("Pages").innerText()) && /2 CMS/.test(await door("Pages").innerText()), "Pages: 14 pages, 2 CMS");
ok((await panel().locator(".p-row.door").first().boundingBox()).height === 36, "rows are 36px");
await pbutton("Sync now").click();
await until(() => mock.log.dispatches.some((d) => d.repo === "tester/issei-en" && !d.inputs), "Sync now starts the sync workflow");
await until(async () => (await panel().locator(".p-ft .btn.run").count()) === 1 && /Exporting…|Checking…/.test(await panel().locator(".p-ft .btn.run").innerText()), "while it runs, Sync turns amber with a running timer");
await until(async () => (await block("r:tester/issei-en").locator(".port.out.busy").count()) === 1, "and the card's out port turns amber while it runs");
await door("Sync").click();
await until(async () => (await headTitle()) === "Sync" && (await headSub()) === "issei-en", "a section opens in the panel: Sync, and the block's name");
ok(Math.round((await panel().boundingBox()).width) === 336, "the panel keeps its width");
ok(await page.evaluate(() => { const p = document.querySelector(".panel").getBoundingClientRect(); return [...document.querySelectorAll(".panel *")].every((el) => { const r = el.getBoundingClientRect(); return !r.width || (r.left >= p.left - 0.5 && r.right <= p.right + 0.5); }); }), "and nothing in it spills past the panel");
ok((await panel().locator(".p-body .p-row > .k > .clip").allInnerTexts()).join(",") === "Check,Export,Deploy,Live", "it shows each step: Check, Export, Deploy, Live");
ok(/took \d+s/.test(await panelText()), "with when each ran and how long it took");
ok(/\d:\d\d/.test(await panel().locator(".p-grp .g-fig").first().innerText()), "and a running timer while it syncs");
ok((await pbutton("Copy address").count()) === 1, "the live step copies the address");
await pbutton("Check now").click();
await until(() => mock.log.dispatches.some((d) => d.repo === "tester/issei-en" && d.inputs?.force === "false"), "Check now starts a check");
await pbutton("Pause").click();
await until(() => mock.log.workflowState.some((w) => w.repo === "tester/issei-en" && w.state === "disable"), "Pause turns auto-sync off");
await until(async () => (await panelText()).includes("Resume auto-sync"), "and offers to resume");
await pbutton("Resume auto-sync").click();
await until(() => mock.log.workflowState.some((w) => w.state === "enable"), "Resume turns it back on");
ok((await panel().locator(".p-ft .acts").count()) === 1 && (await panel().locator(".p-body .acts").count()) === 0, "a section's buttons sit at the panel's foot");
await shot("04-repo");
await page.keyboard.press("Escape");
await until(async () => (await panelView()) === "overview" && (await door("Sync").count()) === 1, "Escape goes back to the overview");
await openSection("History");
await until(async () => (await panelText()).includes("Shipped a new publish") && (await panelText()).includes("No change"), "History lists each sync run and what came of it");
ok((await panel().locator(".p-row a").first().getAttribute("href")).startsWith("https://github.com/run/"), "each opens its log");
await back();

console.log("Timeline");
const dock = () => page.locator(".tl-dock");
const dbutton = (name) => dock().getByRole("button", { name, exact: true });
ok((await pbutton("Timeline").count()) === 0, "while a sync runs, its running button stands in for Timeline");
await panel().locator(".p-ft .btn.run").click();
await until(async () => (await dock().count()) === 1 && (await page.evaluate(() => document.body.dataset.timeline)) === "sync", "and opens the site's timeline in a dock over the canvas");
ok((await dock().locator(".tl-nm > span:nth-child(2)").allInnerTexts()).join(",") === "Framer,GitHub,GitHub Pages,issei-en.com", "a lane per system: Framer, GitHub, GitHub Pages, the address");
await until(async () => (await dock().locator(".tl-now").count()) === 1 && /Now/.test(await dock().locator(".tl-runs").innerText()), "the sync running now, with a now line");
ok(/\d:\d\d\s*\/ 1:00/.test(await dock().locator(".clock").innerText()), "and how long it's taken against a typical sync (1:00)");
{
  await until(async () => { const d = await dock().boundingBox(); return Math.round(d.x) === 12 && Math.round(d.width) === 1440 - 24 && Math.round(900 - d.y - d.height) === 12; }, "the timeline fills the bottom, 12px in");
  await until(async () => { const d = await dock().boundingBox(), p = await panel().boundingBox(); return p.y + p.height <= d.y - 11; }, "and the panel stops above it");
  await until(async () => (await page.locator(".toolbar").boundingBox()).y + 40 <= (await dock().boundingBox()).y, "and the toolbar moves up above it");
}
// Two syncs were started above; step back to the one that shipped.
for (let i = 0; i < 5 && !(await dock().locator(".tl-pill, .tl-beside").allInnerTexts()).join(",").includes("Export"); i++) { await dbutton("Earlier run").click(); await wait(150); }
await until(async () => (await dock().locator(".tl-pill, .tl-beside").allInnerTexts()).join(",").includes("Export 14 pages"), "an earlier run: the export, with its pages");
{
  const pills = await dock().locator(".tl-pill, .tl-beside").allInnerTexts();
  ok(["Check", "Rebuild the React version", "Commit", "Deploy"].every((x) => pills.includes(x)), `each step a pill in its system's lane (${pills.join(" | ")})`);
  ok((await dock().locator(".tl-join").innerText()) === "2/2", "the deploy waits for the check and the export: a join counts them in, 2/2");
  ok((await dock().locator(".tl-links path.wait").count()) >= 2, "lanes waiting their turn are dashed");
  ok((await dock().locator(".tl-lane.k-design .tl-pill").count()) === 2 && (await dock().locator(".tl-lane.k-host .tl-pill").count()) === 1, "Framer checks and exports; GitHub Pages deploys");
  ok(/Shipped/.test(await dock().locator(".what").innerText()), "the run shipped");
  ok((await dock().locator(".lg").count()) === 3 && /0:\d\d/.test(await dock().locator(".tl-ft").innerText()), "its foot: time per system");
}
await dbutton("Replay").click();
await until(async () => (await dbutton("Pause").count()) === 1 && (await dock().locator(".tl-now").count()) === 1, "Replay plays the run back with a now line, and can pause");
await until(async () => (await dbutton("Replay").count()) === 1, "and comes to rest at the end", 12000);
await dbutton("Activity").click();
await until(async () => (await page.evaluate(() => document.body.dataset.timeline)) === "activity" && /last 6 hours/.test(await dock().locator(".what").innerText()), "Activity: the last six hours");
ok((await dock().locator(".tl-mark-l").allInnerTexts()).some((t) => t.startsWith("Synced")) && (await dock().locator(".tl-mark-l").allInnerTexts()).includes("Deployed"), "syncs and deploys as moments on their lanes");
ok((await dock().locator(".tl-mark.q").count()) >= 2, "quiet checks as small dots");
ok(/1 deploy/.test(await dock().locator(".tl-ft").innerText()), "and what each system did, counted");
ok(await page.evaluate(() => { const d = document.querySelector(".tl-dock").getBoundingClientRect(); return [...document.querySelectorAll(".tl-hd *, .tl-ft *")].every((el) => { const r = el.getBoundingClientRect(); return !r.width || (r.left >= d.left - 0.5 && r.right <= d.right + 0.5); }); }), "nothing in its head or foot spills out");
await page.keyboard.press("Escape");
await until(async () => (await dock().count()) === 0 && (await panelView()) === "overview", "Escape closes the timeline first; the panel stays");
await openSection("Pages");
await until(async () => (await panel().locator('a[href="https://issei-en.com/about/"]').count()) === 1, "Pages links every exported page on the live site");
await until(async () => (await panelText()).includes("CMS collections") && (await panelText()).includes("212"), "with its CMS collections and files");
await back();
await openSection("Code");
await until(async () => (await panelText()).includes("New journal layout") && (await panelText()).includes("Contact form doesn't send"), "Code: open pull requests and issues");
ok((await panelText()).match(/Try a darker footer/g).length === 1, "a pull request isn't listed again as an issue");
ok((await panelText()).includes("Update copy on the about page") && (await panelText()).includes("a1b2c3d"), "and the recent commits");
ok((await panel().getByRole("link", { name: "Open on GitHub" }).getAttribute("href")) === "https://github.com/tester/issei-en", "and Open on GitHub");
await back();

console.log("People");
await openSection("People");
await until(async () => (await panelText()).includes("mika") && (await panelText()).includes("Can work on it"), "People lists who can work on it");
ok((await panelText()).includes("sanna") && (await panelText()).includes("waiting for them to accept"), "and who's invited");
await panel().locator('input[name="invite"]').fill("newfriend");
await pbutton("Invite").click();
await until(() => mock.log.invites.some((i) => i.repo === "tester/issei-en" && i.login === "newfriend" && i.permission === "push"), "Invite asks GitHub to add them with push access");
await until(async () => (await panelText()).includes("newfriend"), "and they show as invited");
ok((await panelText()).includes("They'll get an email from GitHub to accept"), "in plain words");
await panel().locator(".p-row").filter({ hasText: "sanna" }).getByRole("button", { name: "Cancel" }).click();
await pbutton("Cancel invitation?").click();
await until(() => mock.log.cancelled.some((c) => c.repo === "tester/issei-en" && c.id === 77), "an invitation can be cancelled");
await until(async () => !(await panelText()).includes("sanna"), "and it goes");
await panel().locator('input[name="invite"]').fill("nobody-here");
await pbutton("Invite").click();
await until(async () => (await panelText()).includes("GitHub has no one called nobody-here"), "someone GitHub doesn't know: said plainly");
await shot("04b-people");
await back();

console.log("Settings: design project");
await openSection("Settings");
await until(async () => (await panelText()).includes("Design project"), "the Settings section");
ok((await panel().locator(".pick select[name='host']").count()) === 1, "hosting is a picker");
await panel().locator('input[name="project"]').fill("https://framer.com/projects/Site--abc");
await panel().locator('input[name="api-key"]').fill("fr_key");
await pbutton("Save").click();
await until(() => mock.log.secrets.filter((s) => s.repo === "tester/issei-en").length >= 2, "the design project is saved as two sealed secrets");
await until(() => mock.log.commits.some((c) => c.repo === "tester/issei-en" && c.message === "Update site settings"), "and the settings are committed");

console.log("Closing the panel");
await back();
await panel().getByRole("button", { name: "Close" }).click();
await until(async () => (await panelView()) === "" && (await panel().count()) === 0, "Close closes the panel");
await clickBlock("r:tester/issei-en");
await until(async () => (await panelView()) === "overview", "it opens again");
await page.keyboard.press("Escape");
await until(async () => (await panelView()) === "", "Escape closes it");
await clickBlock("r:tester/issei-en");
await until(async () => (await panelView()) === "overview", "and again");
await settled();
const emptySpot = await page.evaluate(() => { for (let y = 200; y < 800; y += 20) for (let x = 40; x < 1000; x += 20) { const el = document.elementFromPoint(x, y); if (el && el.closest(".screen") && !el.closest(".card, .tag, .toolbar, .island")) return [x, y]; } });
await page.mouse.click(...emptySpot);
await until(async () => (await panelView()) === "", "clicking empty canvas closes it");

console.log("A card's ••• menu");
await settled();
await block("r:tester/issei-en").hover();
await block("r:tester/issei-en").locator(".more").click();
await until(async () => (await page.locator(".menu").count()) === 1, "••• opens the card's menu");
ok((await page.locator(".menu").innerText()).includes("Details") && (await page.locator(".menu").innerText()).includes("View site"), "Details, and what you can do with it");
await page.locator(".menu").getByRole("menuitem", { name: "Details" }).click();
await until(async () => (await panelView()) === "overview" && (await headTitle()) === "issei-en" && (await page.locator(".menu").count()) === 0, "Details opens the panel");

console.log("A failing site");
await clickBlock("r:tester/studio");
await until(async () => (await panelText()).includes("Export failed"), "studio says its export failed");
ok((await panel().locator(".p-grp.err").count()) >= 1, "in red, at the top of its panel");
ok((await primary().innerText()) === "Try again" && (await primary().getAttribute("class")).includes("err"), "its main action is Try again");
ok((await panel().getByRole("link", { name: "Run log" }).getAttribute("href")).startsWith("https://github.com/run/"), "and View site gives way to the run log");
await openSection("Sync");
await until(async () => (await panelText()).includes("Export failed") && (await pbutton("Try again").count()) === 1, "its Sync section says what failed, and offers Try again");
await back();
await openSection("History");
await panel().getByRole("button", { name: "Re-run" }).first().click();
await until(() => mock.log.reruns.some((x) => x.repo === "tester/studio"), "a failed run can be run again from History");
await page.keyboard.press("Escape");
await until(async () => (await panelView()) === "overview" && (await door("History").count()) === 1, "Escape leaves the section for the overview");
await shot("05-failing");
await closeAll();
await until(async () => (await pill().innerText()).includes("Try again"), "the pill still puts the problem first, with its fix");
const studioRuns = () => mock.log.dispatches.filter((d) => d.repo === "tester/studio").length;
await pill().getByRole("button", { name: "Try again" }).click();
await until(async () => (await panelView()) === "overview" && (await headTitle()) === "studio" && studioRuns() === 1, "Try again opens studio's panel and starts its sync");
await until(async () => (await panel().locator(".p-ft .btn.run").count()) === 1, "and its sync runs");
// The new export fails too: Try again comes back, and syncs.
const sw = mock.repos.get("tester/studio").workflows["sync.yml"], r0 = sw.runs[0];
Object.assign(r0, { status: "completed", conclusion: "failure" });
sw.jobs[r0.id] = ["Check for changes", "Export", "Deploy"].map((name, i) => ({ name, status: "completed", conclusion: ["success", "failure", "skipped"][i], started_at: r0.created_at, completed_at: r0.created_at, steps: [] }));
await until(async () => (await panel().locator(".p-ft .btn.err").count()) === 1, "when the export fails, Try again comes back", 12000);
await panel().locator(".p-ft .btn.err").click();
await until(() => studioRuns() === 2, "Try again starts the sync again");

console.log("Connecting a new site");
await newBlock("Framer site");
await until(async () => (await css(".card.empty", "borderTopStyle")) === "dashed", "a new block is dashed, waiting for its kind");
await bar().locator('input[name="typed"]').fill("newsite.framer.website");
await button("Add").click();
await until(async () => (await block("f:https://newsite.framer.website").count()) === 1, "the site appears as a card");
await until(async () => (await headTitle()) === "newsite.framer.website", "with its panel open");
await pbutton("Connect to a repository").click();
await until(async () => (await barText()).includes("New repository"), "it offers your repositories and a new one");
await bar().getByRole("button", { name: /New repository/ }).click();
await until(async () => (await bar().locator('input[name="repo-name"]').inputValue()) === "newsite", "the new repository is named after the site");
await button("Connect").click();
await until(() => mock.repos.get("tester/newsite")?.files[".github/workflows/sync.yml"], "a new repository gets the sync workflow", 10000);
const cfg = JSON.parse(mock.repos.get("tester/newsite").files[".site.json"]);
ok(cfg.source === "https://newsite.framer.website", "with the site in .site.json");
ok(mock.log.pagesPut.some((p) => p.repo === "tester/newsite"), "and GitHub Pages turned on");
await until(async () => (await barText()).includes("Connected"), "the island says it's connected");
await button("Done").click();
await until(async () => (await block("h:tester/newsite").count()) === 1, "its hosting card appears");
await shot("06-connected");

console.log("Undo: adding and removing blocks");
await newBlock("Framer site");
await bar().locator('input[name="typed"]').fill("undo-me.framer.website");
await button("Add").click();
await until(async () => (await block("f:https://undo-me.framer.website").count()) === 1, "a site added as a card");
await closeAll();
await page.keyboard.press("Control+z");
await until(async () => (await block("f:https://undo-me.framer.website").count()) === 0, "⌘Z takes the new card away again");
await until(async () => (await pill().innerText()).includes("Undid: Added undo-me.framer.website"), "and says what it undid");
await page.keyboard.press("Control+Shift+z");
await until(async () => (await block("f:https://undo-me.framer.website").count()) === 1, "⇧⌘Z puts it back");
await openBlock("f:https://undo-me.framer.website", "On the canvas");
await pbutton("Remove block").click();
await until(async () => (await block("f:https://undo-me.framer.website").count()) === 0, "Remove block takes it off the canvas");
await toolbar().getByRole("button", { name: /^Undo/ }).click();
await until(async () => (await block("f:https://undo-me.framer.website").count()) === 1, "the toolbar's undo brings it back");
await toolbar().getByRole("button", { name: /^Redo/ }).click();
await until(async () => (await block("f:https://undo-me.framer.website").count()) === 0, "and redo removes it again");

console.log("Dragging a cable to connect");
await newBlock("Framer site");
await bar().locator('input[name="typed"]').fill("other.framer.website");
await button("Add").click();
await until(async () => (await block("f:https://other.framer.website").count()) === 1, "a second loose site");
// The blog repository, added as a block, then the site's cable dragged onto it.
await newBlock("GitHub repository");
await bar().getByRole("button", { name: /tester\/blog/ }).click();
await until(async () => (await block("r:tester/blog").count()) === 1, "a repository added as a card");
await closeAll();
await settled();
const port = await block("f:https://other.framer.website").locator(".port.out").boundingBox();
const target = await block("r:tester/blog").boundingBox();
await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
await page.mouse.down();
await page.mouse.move(port.x + 60, port.y + 20, { steps: 5 });
await until(async () => (await block("r:tester/blog").getAttribute("class")).includes("target"), "while dragging, the repository lights up");
await until(async () => (await block("r:tester/issei-en").getAttribute("class")).includes("target"), "so does every other card: anything can connect to anything");
await shot("07-dragging");
await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
await page.mouse.up();
await until(async () => (await barText()).includes("Connect a site") && (await barText()).includes("tester/blog"), "dropping on it opens the connect step");
await button("Cancel").click();

console.log("Linking repositories");
await openBlock("r:tester/blog", "Links");
await until(async () => (await pbutton("Copy a folder to…").count()) === 1, "the blog's Links offer to copy a folder");
await pbutton("Copy a folder to…").click();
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
await openBlock("r:tester/issei-en", "Links");
await until(async () => (await panelText()).includes("Unlink"), "the link shows in issei-en's Links");
await panel().getByRole("button", { name: "Unlink" }).click();
await panel().getByRole("button", { name: /Stop copying\?/ }).click();
await until(() => !mock.repos.get("tester/issei-en").files[".links.json"], "Unlink removes the copy setup", 10000);
await until(async () => (await block("r:tester/cms-content").count()) === 1, "and the source stays on the canvas");

console.log("Domains");
await openBlock("h:tester/sahko");
for (const d of ["Deploys", "Domains", "Data", "On the canvas"]) ok((await door(d).count()) === 1, `the Vercel block has a ${d} doorway`);
await openSection("Deploys");
await until(async () => (await panelText()).includes("Deployment has completed"), "Deploys lists its deploys");
await back();
await openSection("Domains");
await until(async () => (await panelText()).includes("sahko.fi") && (await panelText()).includes("Not set up yet"), "Domains lists its domains with their DNS");
ok((await panelText()).includes("76.76.21.21") && (await panel().getByRole("button", { name: "Copy" }).count()) >= 1, "with the records to set, and Copy");
await pbutton("Add a domain").click();
await bar().locator('input[name="typed"]').fill("www.sahko.fi");
await button("Add").click();
await until(() => JSON.parse(mock.repos.get("tester/sahko").files[".site.json"]).domains?.includes("www.sahko.fi"), "the domain is saved to the site");
await until(async () => (await headTitle()) === "www.sahko.fi", "and its panel opens");
await openSection("Records");
await until(async () => (await panelText()).includes("cname.vercel-dns.com"), "its Records show the record to add");
await shot("09-domain");
await back();
await openSection("On the canvas");
await until(async () => (await panelText()).includes("Gets from · Vercel"), "On the canvas: what it's joined to");
await openBlock("d:tester/issei-en:issei-en.com");
ok((await block("d:tester/issei-en:issei-en.com").getAttribute("class")).includes("compact"), "an address is a compact card: a tile, its name and kind");
ok((await block("d:tester/issei-en:issei-en.com").innerText()).includes("Address"), "it says it's an address");
ok((await primary().innerText()) === "View site", "a domain's main action: View site");
await until(async () => /All set/.test(await door("Records").innerText()), "its Records doorway says nothing needs setting");
await openSection("Checks");
await until(async () => (await panelText()).includes("Points here") && (await panelText()).includes("HTTPS") && (await panelText()).includes("Squarespace"), "Checks: DNS points here, HTTPS follows, where DNS is managed");
await pbutton("Check again").click();
await until(async () => /Checked (just now|1 min ago)/.test(await panelText()), "and when it was last checked");
await openBlock("f:https://issei-en.framer.website");
for (const d of ["Publish", "Pages", "On the canvas"]) ok((await door(d).count()) === 1, `a Framer site has ${d}`);
ok((await primary().innerText()) === "View site" && (await pbutton("Open issei-en").count()) === 1, "its actions: View site, and the repository it exports to");
await openSection("Publish");
await until(async () => (await panelText()).includes("Build b4f21c") && (await panelText()).includes("Exports into this repository"), "Publish: the last publish, its build, where it exports");
ok((await pbutton("Connect to a repository").count()) === 1, "and connecting it to another repository");

console.log("Home, activity, account, search");
await closeAll();
await page.keyboard.press("Control+k");
await until(async () => { const t = await barText(); return ["Projects", "issei-en", "Add a block", "Check every site now", "Add Vercel", "Add Supabase", "Activity", "Account and connections", "appearance", "Sign out"].every((w) => t.includes(w)); }, "⌘K opens Home: projects, then what you'd do anywhere");
ok((await bar().locator(".list-lbl").allInnerTexts()).join(",") === "Projects,Do", "nothing needs a look just now, so projects come first");
ok((await bar().locator(".pal-item").filter({ hasText: "issei-en" }).first().innerText()).includes("systems"), "each project with its systems");
await wait(700);
ok((await page.locator(".island").boundingBox()).width === 440, "Home is 440 wide");
await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
await until(async () => (await bar().locator(".pal-item.on").count()) === 1 && (await bar().locator(".pal-item").nth(2).getAttribute("class")).includes(" on"), "↓ moves through the list");
await bar().locator(".pal-item").filter({ hasText: /^Activity/ }).click();
await until(async () => (await panelView()) === "activity" && (await headTitle()) === "Activity" && (await headSub()) === "Every project", "Activity opens in the panel");
await until(async () => /deployed|shipped|no change/i.test(await panelText()), "a live feed across every project");
ok((await panelText()).includes("othello deployed") || (await panelText()).includes("margin deployed") || (await panelText()).includes("shipped"), "syncs and deploys alike");
await page.keyboard.press("Control+k");
await bar().locator(".pal-item").filter({ hasText: "Account and connections" }).click();
await until(async () => (await headTitle()) === "Connections" && (await panelText()).includes("Signed in with GitHub") && (await panelText()).includes("Vercel") && (await panelText()).includes("Supabase"), "Connections: GitHub, Vercel and Supabase, connected or not");
await page.keyboard.press("Control+k");
await bar().locator(".pal-item").filter({ hasText: "Dark appearance" }).click();
await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", "Appearance switches to dark");
ok((await css(".screen", "backgroundColor")) === "rgb(14, 14, 15)", "the dark canvas");
await bar().locator(".pal-item").filter({ hasText: "Light appearance" }).click();
await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === "light", "and back to light");
await bar().locator('input[aria-label="Search"]').fill("sahk");
await until(async () => (await bar().locator(".pal-item").count()) >= 2 && !(await barText()).includes("Check every site now"), "typing narrows the list");
await bar().locator('input[aria-label="Search"]').fill("blog");
await until(async () => (await barText()).includes("blog") && (await barText()).includes("Blocks"), "search finds blocks");
await bar().locator('input[aria-label="Search"]').fill("sahko.fi");
await page.keyboard.press("Enter");
await until(async () => (await headTitle()) === "sahko.fi" && (await barView()) === "pill", "Enter opens the block in the panel");
await pill().getByRole("button", { name: "Account" }).click();
await until(async () => (await panelText()).includes("Signed in with GitHub") && (await headTitle()) === "Connections", "Account opens Connections");
await pbutton("Dark").click();
await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", "dark appearance");
await page.keyboard.press("Escape");
await until(async () => (await panelView()) === "", "Escape closes the panel");
await wait(900);
await shot("10-dark");
await pill().getByRole("button", { name: "Account" }).click();
await pbutton("Auto").click();
await closeAll();

console.log("Projects beyond the pipeline");
// Othello: not a Bridge site. Added as a repository, Bridge finds its Vercel deploys and address.
await newBlock("GitHub repository");
await bar().getByRole("button", { name: /tester\/othello/ }).click();
await until(async () => (await block("h:tester/othello").count()) === 1, "a repository on Vercel brings its Vercel card");
await until(async () => (await block("a:tester/othello").innerText()).includes("othello.vercel.app"), "and its address");
await until(async () => (await block("h:tester/othello").getAttribute("class")).includes("size-m"), "hosting with deploys opens at medium size, with its figure and chart");
await until(async () => /3\s*deploys in 14 days, 1 failed/.test(await block("h:tester/othello").innerText()), "counting its deploys, failures included");
ok((await block("h:tester/othello").locator(".inset.chart .bars").count()) === 1, "a chart of them");
await until(async () => (await block("r:tester/othello").innerText()).includes("0.26.1"), "the repository shows its version");
await until(async () => (await page.locator(".map > .tag").allInnerTexts()).some((t) => t.includes("othello") && t.includes("3 systems")), "the project gets its tag");
for (const d of ["Code", "Actions", "Hosting", "Data", "Links", "People", "On the canvas"]) await until(async () => (await door(d).count()) === 1, `a plain repository has ${d}`);
ok((await primary().innerText()) === "View site" && /Vercel/.test(await door("Hosting").innerText()), "its main action is its site; Hosting says Vercel");
await until(async () => /Uses Supabase/.test(await door("Data").innerText()), "it noticed the repository uses Supabase");
await openSection("Code");
await until(async () => (await panelText()).includes("0.26.1"), "Code shows its version");
await back();
await openSection("Actions");
await until(async () => (await panelText()).includes("CI") && (await panelText()).includes("Failed"), "Actions lists its workflow runs");
await panel().getByRole("button", { name: "Re-run" }).click();
await until(() => mock.log.reruns.some((x) => x.repo === "tester/othello"), "and runs a failed one again");
await back();
await openSection("Hosting");
await until(async () => (await panelText()).includes("66c9068") && (await panel().getByRole("link", { name: "View site" }).count()) === 1, "Hosting: its deploys, and its site");
await back();
await openSection("Data");
await pbutton("Add its Supabase").click();
await until(async () => (await barText()).includes("access token"), "Supabase asks for a token first");
await bar().locator('input[name="supabase-token"]').fill("sbp_test_token");
await bar().locator('input[name="supabase-token"]').press("Enter");
await until(async () => (await bar().getByRole("button", { name: /Othello/ }).count()) === 1, "then lists your Supabase projects");
const names = await bar().locator("button").allInnerTexts();
ok(names.findIndex((t) => t.includes("Othello")) < names.findIndex((t) => t.includes("Bridge")), "the one named like the app first");
await bar().getByRole("button", { name: /Othello/ }).click();
const S_ID = "s:pjfutoiztuslvqartxnb";
await until(async () => (await block(S_ID).innerText()).includes("456"), "the Supabase card shows how many people use it");
await until(async () => (await primary().innerText()) === "Check now" && (await headSub()).includes("Healthy"), "its main action is Check now; the head says it's healthy");
await until(async () => /5 of 5/.test(await door("Health").innerText()), "Health's doorway: 5 of 5 services answering");
for (const d of ["Tables", "Sign-in", "Jobs", "Functions", "Storage", "If it stops", "On the canvas"]) ok((await door(d).count()) === 1, `a Supabase block has ${d}`);
ok(/1 failed/.test(await door("Jobs").innerText()), "Jobs' doorway says one failed today");
ok((await panelText()).includes("people") && (await panelText()).includes("active this week"), "its figures: people, active this week");
await until(async () => (await block(S_ID).innerText()).includes("311 of 312 ran today"), "the card shows what it's used for, scheduled jobs included");
ok((await block(S_ID).locator(".inset.chart .spark").count()) === 1, "and, large, its people over time");
await until(async () => (await page.locator("svg.cables .core.k-data").count()) === 1, "a pink cable carries its data to the Vercel card");
await openSection("Health");
await until(async () => (await panelText()).includes("Database") && (await panelText()).includes("Answering") && (await panelText()).includes("us-west-2"), "Health: each service and whether it answers");
await back();
await openSection("Tables");
await until(async () => (await panelText()).includes("games") && (await panelText()).includes("18,234") && (await panelText()).includes("players"), "Tables: each table, its rows and size");
ok(mock.log.supabase.includes("tables"), "asked through Bridge's server");
await back();
await openSection("Sign-in");
await until(async () => (await panel().locator(".bars i").count()) === 13 && (await panelText()).includes("signed in this week"), "Sign-in: people, and new people per day as bars");
await back();
await openSection("Jobs");
await until(async () => (await panelText()).includes("weekly-ladder") && (await panelText()).includes("Every 5 minutes") && (await panelText()).includes("1 failed"), "Jobs: each scheduled job, its schedule in words, failures in a day");
ok((await panel().locator(".p-row").filter({ hasText: "weekly-ladder" }).locator(".dot.err").count()) === 1, "a job whose last run failed is red");
await back();
await openSection("Functions");
await until(async () => (await panelText()).includes("make_move") && (await panelText()).includes("invite-friend"), "Functions: in the database, and edge functions");
await back();
await openSection("Storage");
await until(async () => (await panelText()).includes("avatars") && (await panelText()).includes("Public"), "Storage: buckets, public or private");
await shot("12b-othello-storage");
await back();
await openSection("If it stops");
await panel().locator('input[name="impact"]').fill("Online play and This week stop; Solo still works.");
await panel().locator('input[name="impact"]').press("Enter");
await back();
await openSection("On the canvas");
ok((await panelText()).includes("adds a chart"), "the size picker says what each size adds");
await pbutton("Medium").click();
await until(async () => (await block(S_ID).getAttribute("class")).includes("size-m") && (await block(S_ID).locator(".spark").count()) === 0, "a card can be made smaller: medium drops the chart");
await pbutton("Small").click();
await until(async () => (await block(S_ID).getAttribute("class")).includes("size-s") && !(await block(S_ID).innerText()).includes("311 of 312"), "small is the header and its rows");
await pbutton("Large").click();
await until(async () => (await block(S_ID).getAttribute("class")).includes("size-l") && (await block(S_ID).locator(".spark").count()) === 1, "and back to large");
await shot("12-othello");
// Supabase stops answering: its card, its port and everything it feeds say so.
mock.supa.down = true;
await back();
await pbutton("Check now").click();
await until(async () => (await block(S_ID).locator(".stat.err").count()) === 1 && (await block(S_ID).locator(".port.out.err").count()) === 1, "when Supabase stops answering, its card says so and its out port turns red");
ok(!(await css(`.map > .card[data-b="${S_ID}"]`, "boxShadow")).includes("rgb(229, 72, 77)"), "health never colours the card's edge");
await closeAll();
await page.keyboard.press("Control+k");
await until(async () => (await bar().locator(".list-lbl").first().innerText()) === "Needs a look" && (await bar().locator(".pal-item").first().innerText()).includes("Look"), "Home puts the problem first, with its fix");
await fold();
await until(async () => (await block(S_ID).innerText()).includes("Online play and This week stop"), "and says what stops, in your words");
await until(async () => (await page.locator("svg.cables .core.k-data.err").count()) === 1, "its cable goes dashed, still in its kind's colour");
await until(async () => (await block("h:tester/othello").innerText()).includes("Partly up") && (await block("h:tester/othello").innerText()).includes("isn't answering"), "the app it feeds is only partly up");
await until(async () => (await block("a:tester/othello").innerText()).includes("Partly"), "and so is its address");
await openBlock("a:tester/othello", "Checks");
await until(async () => (await panelText()).includes("isn't answering, so parts that need data are down"), "an address's Checks say its data is down");
await closeAll();
await until(async () => (await pill().innerText()).includes("Supabase isn't answering"), "the pill names the problem");
await wait(900);
await shot("13-supabase-down");
const pillBox = await page.locator(".island").boundingBox(), pillInner = await pill().boundingBox();
ok(pillInner.width <= pillBox.width + 1, "the problem fits in the pill");
mock.supa.down = false;
await pill().getByRole("button", { name: "Look", exact: true }).click();
await until(async () => (await panelText()).includes("Not answering"), "Look opens the Supabase block");
ok((await panel().locator(".p-impact").innerText()).includes("Online play and This week stop"), "at the top of its panel, what stops while it's down");
await pbutton("Check now").click();
await until(async () => (await block(S_ID).locator(".stat").count()) === 0 && !(await block("h:tester/othello").innerText()).includes("Partly up"), "and it all clears when it's back");
// Anything connects to anything: a cable Bridge doesn't act on is kept as drawn.
await closeAll();
await page.keyboard.press("f");
await wait(1500); await settled();
const ap = await block("a:tester/othello").locator(".port.out").boundingBox();
const bb = await block("r:tester/blog").boundingBox();
await page.mouse.move(ap.x + ap.width / 2, ap.y + ap.height / 2);
await page.mouse.down();
await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 10 });
await page.mouse.up();
await openSection("On the canvas");
await until(async () => (await panelText()).includes("Drawn by you"), "an address can connect to a repository, kept as drawn");
await pbutton("Disconnect").click();
await until(async () => !(await panelText()).includes("Drawn by you"), "and disconnected again");
await page.keyboard.press("Control+z");
await until(async () => (await panelText()).includes("Drawn by you"), "⌘Z puts the cable back");
await page.keyboard.press("Control+z");
await until(async () => !(await panelText()).includes("Drawn by you"), "⌘Z again takes back drawing it");
await page.keyboard.press("Control+Shift+z");
await until(async () => (await panelText()).includes("Drawn by you"), "⇧⌘Z draws it again");
await pbutton("Disconnect").click();
await until(async () => !(await panelText()).includes("Drawn by you"), "and it's disconnected");
// The pill's + puts the new block in the middle of the view.
await closeAll();
await settled();
await pill().getByRole("button", { name: "Add a block" }).click();
await until(async () => (await page.locator(".card.empty").count()) === 1, "+ makes an empty block");
const eb = await page.locator(".card.empty").boundingBox();
ok(Math.abs(eb.x + eb.width / 2 - 720) < 360 && eb.y > 0 && eb.y < 900, "in the middle of what's on screen");
await fold();

console.log("Adding Vercel");
// Without a token: pick the repository, and Bridge looks for its Vercel deploys on GitHub.
await newBlock("Vercel");
await until(async () => (await barText()).includes("Pick the repository Vercel deploys"), "without a Vercel token, Vercel lists your repositories");
ok((await bar().getByRole("button", { name: /tester\/othello/ }).innerText()).includes("On the canvas"), "saying which are on the canvas already");
await bar().getByRole("button", { name: /tester\/notes/ }).click();
await until(async () => (await block("r:tester/notes").count()) === 1, "picking one adds its repository to the canvas");
await until(async () => (await barText()).includes("No Vercel deploys found for notes"), "and says plainly when it has no Vercel deploys");
await shot("14-vercel-none");
// With a token: your Vercel projects.
await bar().locator('input[name="vercel-token"]').fill(mock.vercel.token);
await bar().locator('input[name="vercel-token"]').press("Enter");
await until(async () => (await barText()).includes("Next.js · tester/margin"), "with a Vercel token, it lists your Vercel projects and their repositories");
ok(mock.log.vercel.includes("/v9/projects"), "asking Vercel for them");
ok((await bar().getByRole("button", { name: /^sahko/ }).innerText()).includes("on the canvas"), "sahko is marked as on the canvas");
await shot("15-vercel-projects");
await bar().getByRole("button", { name: /^sahko/ }).click();
await until(async () => (await panelView()) === "overview" && (await headSub()).startsWith("Vercel") && (await headTitle()) === "sahko", "a project already on the canvas opens its Vercel block");
await newBlock("Vercel");
await until(async () => (await bar().getByRole("button", { name: /^margin/ }).count()) === 1, "the projects again");
await bar().getByRole("button", { name: /^margin/ }).click();
await until(async () => (await block("r:tester/margin").count()) === 1 && (await block("h:tester/margin").count()) === 1, "picking a new one adds its repository, and its Vercel card comes with it");
await until(async () => (await page.locator('svg.cables .core.k-code').count()) >= 3 && (await panelView()) === "overview" && (await headTitle()) === "margin", "joined by a cable, with the panel on its Vercel block");
await shot("16-vercel-added");
await openSection("Deploys");
await until(async () => (await panelText()).includes("Faster search") && (await panelText()).includes("From Vercel"), "with a Vercel token, Deploys come from Vercel, with their commits");
await pbutton("Redeploy").click();
await pbutton("Redeploy the latest now?").click();
await until(() => mock.log.redeploys.some((x) => x.name === "margin" && x.deploymentId === "dpl_new" && x.target === "production"), "Redeploy deploys the latest production deploy again");
await back();
await openSection("Settings");
await until(async () => (await panelText()).includes("DATABASE_URL") && (await panelText()).includes("Production, Preview"), "Settings: its environment variables' names and where they apply");
ok(!(await panelText()).includes("never-shown") && !(await panelText()).includes("enc:"), "never their values");
await back();
await openSection("Domains");
await until(async () => (await panelText()).includes("margin.app") && (await panelText()).includes("Sends visitors to margin.app"), "Domains: the project's domains on Vercel");
await closeAll();
await pill().getByRole("button", { name: "Account" }).click();
await panel().getByRole("button", { name: "Forget" }).first().click();
await until(async () => (await panel().locator('input[name="vercel-token"]').count()) === 1, "the Vercel token can be forgotten again");
await closeAll();

console.log("Claude accounts");
await newBlock("Claude");
await until(async () => (await bar().locator('input[name="claude-trigger"]').inputValue()) === "@claude" && (await bar().locator('input[name="claude-name"]').inputValue()) === "Claude · Ultra", "a new Claude block starts as Ultra, answering @claude");
await button("Add").click();
await until(async () => (await block("c:ultra").count()) === 1 && (await panelView()) === "repos", "it's on the canvas, and its panel asks which repositories it answers in");
ok((await page.locator('.map > .card[data-b="c:ultra"] .tile.k-ai, .map > .card[data-b="c:ultra"].k-ai, .map > .card[data-b="c:ultra"] .k-ai').count()) >= 1, "in clay, the colour for AI");
await panel().locator('select[name="claude-repo"]').selectOption("tester/othello");
await pbutton("Add").click();
await until(async () => /Paste the key/.test(await panelText()), "without a key it asks for one, from claude setup-token");
ok(!mock.log.commits.some((c) => c.files.includes(".github/workflows/claude-ultra.yml")), "and writes nothing yet");
await panel().locator('input[name="claude-key"]').fill("sk-ant-oat01-test-key");
await pbutton("Add").click();
await until(() => mock.log.secrets.some((x) => x.repo === "tester/othello" && x.name === "CLAUDE_CODE_OAUTH_TOKEN_ULTRA" && x.sealed), "the key is sealed into othello's secrets as its own secret");
await until(() => mock.log.commits.some((c) => c.repo === "tester/othello" && c.files.includes(".github/workflows/claude-ultra.yml")), "and its workflow is committed");
{
  const wf = mock.repos.get("tester/othello").files[".github/workflows/claude-ultra.yml"];
  ok(wf.includes("anthropics/claude-code-action@v1") && wf.includes("claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN_ULTRA }}") && wf.includes('trigger_phrase: "@claude"'), "Claude Code's action, with this account's key and phrase");
  ok(!wf.includes("sk-ant"), "the key itself is never written to the repository");
  ok((await page.evaluate(() => JSON.stringify(localStorage))).includes("ultra") && !(await page.evaluate(() => JSON.stringify(localStorage))).includes("sk-ant"), "Bridge keeps the account, never the key");
}
await until(async () => (await page.locator("svg.cables .core.k-ai").count()) === 1, "a clay cable joins it to othello");
await until(async () => /Key saved/.test(await panelText()) && /othello/.test(await panelText()), "othello is listed, its key saved");
await until(async () => /On #12/.test(await block("c:ultra").innerText()), "its card says what it's on now");
ok((await panel().getByRole("link", { name: "Install the Claude app" }).getAttribute("href")).startsWith("https://github.com/apps/claude"), "and links to install the Claude app once per repository");
await closeAll();

// A second account: Pro, on @claude-pro. Ultra's workflow learns to skip @claude-pro.
await newBlock("Claude");
await until(async () => (await bar().locator('input[name="claude-trigger"]').inputValue()) === "@claude-pro", "the next one is Pro, answering @claude-pro");
await button("Add").click();
await until(async () => (await block("c:pro").count()) === 1 && (await panelView()) === "repos", "Pro is on the canvas");
await panel().locator('select[name="claude-repo"]').selectOption("tester/othello");
await panel().locator('input[name="claude-key"]').fill("sk-ant-oat01-pro-key");
await pbutton("Add").click();
await until(() => mock.log.secrets.some((x) => x.name === "CLAUDE_CODE_OAUTH_TOKEN_PRO"), "Pro's key goes in its own secret");
await until(() => !!mock.repos.get("tester/othello").files[".github/workflows/claude-pro.yml"], "Pro gets its own workflow");
{
  const files = mock.repos.get("tester/othello").files;
  ok(files[".github/workflows/claude-ultra.yml"].includes("!contains(github.event.comment.body, '@claude-pro')"), "Ultra's workflow now skips comments meant for @claude-pro");
  ok(!files[".github/workflows/claude-pro.yml"].includes("!contains"), "Pro's needs no such rule");
}
await back();
await until(async () => (await panelView()) === "overview", "back to Pro's overview");
await until(async () => /runs this week/.test(await panelText()), "its figures: runs this week");
await openSection("Runs");
await until(async () => (await panelText()).includes("Contact form doesn't send") && (await panelText()).includes("Typo on About"), "Runs: each issue or pull request it worked on");
await back();
await openSection("Settings");
ok((await panelText()).includes("Saved as an encrypted secret") && (await panelText()).includes("People who can push"), "Settings: where it answers, who can ask, and that its key is an encrypted secret");
await panel().locator('input[name="claude-trigger"]').fill("claude pro");
await pbutton("Save").click();
await until(async () => /A phrase is @ and a name/.test(await panelText()), "a phrase must be @ and a name");
await panel().locator('input[name="claude-trigger"]').fill("@claude");
await pbutton("Save").click();
await until(async () => /already answers @claude/.test(await panelText()), "and can't be another account's");
await closeAll();

await clickBlock("c:ultra");
await until(async () => (await primary().innerText()) === "Timeline", "Ultra's main action: its timeline");
await openSection("Runs");
await until(async () => (await panelText()).includes("Upgrade the Supabase client"), "a failed run is listed");
await pbutton("Re-run").click();
await until(() => mock.log.reruns.length > 0, "and can be run again");
ok(!(await panelText()).includes("Skipped"), "runs GitHub skipped (a comment that wasn't for it) aren't listed");
await back();
await primary().click();
await until(async () => (await page.evaluate(() => document.body.dataset.timeline)) === "ai", "Timeline opens Claude's timeline");
ok((await dock().locator(".tl-nm > span:nth-child(2)").allInnerTexts()).join(",") === "Claude · Ultra,Claude · Pro", "a lane per account");
ok((await dock().locator(".tl-pill.run").count()) === 1 && /Claude · Ultra is on #12 New journal layout/.test(await dock().locator(".what").innerText()), "the run going now is live, and named in the head");
ok((await dock().locator(".tl-pill").count()) >= 4, "each run a pill as long as it took");
ok((await dock().locator(".usage").innerText()).includes("Claude · Pro") && (await dock().locator(".usage .wk").count()) === 2, "This week: runs per day, runs and time, per account");
ok(/aren't reported/.test(await dock().locator(".tl-ft").innerText()), "saying plainly that tokens and what's left of each plan aren't reported");
await wait(800); await shot("17-claude-timeline");
await page.keyboard.press("Escape");
await pbutton("Pause").click();
await until(() => mock.log.workflowState.some((w) => w.repo === "tester/othello" && w.state === "disable"), "Pause turns its workflow off in each repository");
await until(async () => (await pbutton("Resume").count()) === 1, "and offers Resume");
await pbutton("Resume").click();
await until(() => mock.log.workflowState.filter((w) => w.repo === "tester/othello" && w.state === "enable").length > 0, "Resume turns it back on");
await openSection("On the canvas");
ok(/take it out of its repositories first/.test(await panelText()), "an account in repositories can't be removed from the canvas until it's taken out");
await closeAll();

console.log("Moving, undoing and tying");
await settled();
// Scroll it into view first, as you would.
const far = await block("r:tester/cms-content").boundingBox();
await page.mouse.move(720, 500); await page.mouse.wheel(0, far.y - 450); await settled();
const b0 = await block("r:tester/cms-content").boundingBox();
await page.mouse.move(b0.x + 40, b0.y + 20); await page.mouse.down(); await page.mouse.move(b0.x + 40, b0.y + 120, { steps: 6 }); await page.mouse.up();
const b1 = await block("r:tester/cms-content").boundingBox();
ok(b1.y > b0.y + 50, "a card can be dragged to a new place");
ok((await panelView()) === "", "and dragging it doesn't open it");
ok(!(await toolbar().getByRole("button", { name: /^Undo/ }).isDisabled()) && (await toolbar().getByRole("button", { name: /^Undo/ }).getAttribute("aria-label")).includes("Moved cms-content"), "the toolbar's undo knows what it would undo");
await page.keyboard.press("Control+z");
await until(async () => Math.abs((await block("r:tester/cms-content").boundingBox()).y - b0.y) < 2, "⌘Z puts it back");
await page.keyboard.press("Control+Shift+z");
await until(async () => Math.abs((await block("r:tester/cms-content").boundingBox()).y - b1.y) < 2, "⇧⌘Z moves it again");
await toolbar().getByRole("button", { name: /^Undo/ }).click();
await until(async () => Math.abs((await block("r:tester/cms-content").boundingBox()).y - b0.y) < 2, "and the toolbar's undo puts it back too");
await block("r:tester/cms-content").focus();
await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
const b2 = await block("r:tester/cms-content").boundingBox();
const zk = await page.evaluate(() => +(document.querySelector(".world").style.transform.match(/scale\(([\d.]+)\)/)?.[1] || 1));
ok(Math.abs(b2.x - b0.x - 8 * zk) < 1.5, `the arrow keys nudge a focused card 4px at a time (${(b2.x - b0.x).toFixed(1)} on screen at zoom ${zk.toFixed(2)})`);
await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
await until(async () => Math.abs((await block("r:tester/cms-content").boundingBox()).x - b0.x) < 1, "and undo takes each nudge back");
await page.keyboard.press("Enter");
await until(async () => (await headTitle()) === "cms-content", "Enter on a focused card opens it");
await closeAll();
// The hand: dragging over a card moves the canvas, not the card.
await toolbar().getByRole("button", { name: "Hand (H)" }).click();
ok((await toolbar().getByRole("button", { name: "Hand (H)" }).getAttribute("class")).includes("on"), "the hand is on");
const h0 = await block("r:tester/cms-content").boundingBox();
const tr0 = await page.evaluate(() => document.querySelector(".world").style.transform);
const left0 = await block("r:tester/cms-content").evaluate((el) => el.style.left + el.style.top);
await page.mouse.move(h0.x + 60, h0.y + 20); await page.mouse.down(); await page.mouse.move(h0.x + 160, h0.y + 60, { steps: 6 }); await page.mouse.up();
ok((await page.evaluate(() => document.querySelector(".world").style.transform)) !== tr0 && (await block("r:tester/cms-content").evaluate((el) => el.style.left + el.style.top)) === left0, "with the hand, a drag over a card pans the canvas and leaves the card where it is");
const h1 = await block("r:tester/cms-content").boundingBox();
ok(Math.abs(h1.x - h0.x - 100) < 3, "the whole canvas moved, the card with it");
await toolbar().getByRole("button", { name: "Select (V)" }).click();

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
ok((await toolbar().locator(".zoom").innerText()) === "100%", "the toolbar says 100%");
await toolbar().getByRole("button", { name: "Zoom out" }).click();
await until(async () => (await toolbar().locator(".zoom").innerText()) === "80%", "the toolbar's − zooms out");
await toolbar().getByRole("button", { name: "Zoom in" }).click();
await until(async () => (await toolbar().locator(".zoom").innerText()) === "100%", "and + zooms in");
await toolbar().getByRole("button", { name: "Fit everything (F)" }).click();
await until(async () => (await view()).k < 1, "fit brings everything into view");
await page.keyboard.press("f");
await until(async () => (await view()).k <= 1, "so does F");

console.log("Tablet");
await page.setViewportSize({ width: 820, height: 1180 });
await until(async () => (await page.locator(".world .card").count()) >= 11 && !(await page.locator(".phone-screen").count()), "a tablet gets the canvas, not the stack");
await wait(400);
await shot("11-tablet");
const cdp = await context.newCDPSession(page);
const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) });
// An empty spot: nothing but the canvas under it.
const spot = await page.evaluate(() => { for (let y = 1000; y > 200; y -= 20) for (let x = 40; x < 780; x += 20) { const el = document.elementFromPoint(x, y); if (el && !el.closest(".card, .island, .cut-hint, .toolbar, .tag") && el.closest(".screen")) return [x, y]; } });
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
await page.keyboard.press("f"); await wait(800); await settled();
// Clear of every card by a finger's width.
const inMap = await page.evaluate(() => { const free = (x, y) => { const el = document.elementFromPoint(x, y); return el && !el.closest(".card, .island, .tag, .toolbar") && el.closest(".map"); }; for (let y = 1000; y > 200; y -= 20) for (let x = 40; x < 780; x += 20) if ([[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24]].every(([dx, dy]) => free(x + dx, y + dy))) return [x, y]; });
await touch("touchStart", [inMap]); await wait(600);
ok(await page.locator(".screen.cutting").count(), "holding a finger still starts tying cables");
await touch("touchMove", [[inMap[0] + 20, inMap[1] + 20]]); await touch("touchEnd", []);
await wait(100);
ok(!(await page.locator(".screen.cutting").count()), "and letting go finishes it");
const bt = await block("r:tester/issei-en").boundingBox();
await touch("touchStart", [[bt.x + 60, bt.y + 20]]); await touch("touchEnd", []);
await until(async () => (await panelView()) === "overview" && (await headTitle()) === "issei-en", "tapping a card still opens it");
await closeAll();
await page.setViewportSize({ width: 1440, height: 900 });

console.log("Phone");
await page.setViewportSize({ width: 390, height: 844 });
await until(async () => (await page.locator(".phone-screen .chain").count()) >= 3, "on a phone, the cards stack");
ok((await page.locator(".phone-screen .chain > .tag").count()) >= 3, "each project under its tag");
ok((await page.locator(".phone-screen .card .port").count()) === 0 && (await page.locator(".phone-screen .vc").count()) >= 3, "with short cables between, no ports");
ok((await page.locator(".toolbar").count()) === 0, "and no toolbar");
ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390, "nothing spills sideways");
await page.locator('.phone-screen .card[data-b="r:tester/issei-en"]').click();
await until(async () => (await panelView()) === "overview" && (await headTitle()) === "issei-en", "tapping a card opens its panel");
await wait(700);
const sheet = await panel().boundingBox();
ok(Math.round(sheet.x) === 8 && Math.round(390 - sheet.x - sheet.width) === 8 && Math.round(844 - sheet.y - sheet.height) === 8 && sheet.height < 844 * 0.8, "as a bottom sheet, 8px from the edges");
ok((await page.locator(".island").boundingBox()).x >= 9, "the island fits above it");
await shot("11-phone");
await door("Code").click();
await until(async () => (await headTitle()) === "Code", "a section opens on a phone");
ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390, "nothing spills sideways");
await closeAll();
await page.setViewportSize({ width: 320, height: 568 });
await page.locator('.phone-screen .card[data-b="s:pjfutoiztuslvqartxnb"]').click();
await until(async () => (await door("Health").count()) === 1, "at 320 wide, a block opens too");
await wait(800);
ok(await page.evaluate(() => { const p = document.querySelector(".panel").getBoundingClientRect(); return p.left >= 8 && p.right <= 312 && [...document.querySelectorAll(".panel *")].every((el) => { const r = el.getBoundingClientRect(); return !r.width || (r.left >= p.left - 0.5 && r.right <= p.right + 0.5); }); }), "at 320 the panel fits, and nothing in it spills");
ok(await page.evaluate(() => { const i = document.querySelector(".island").getBoundingClientRect(); return i.left >= 9 && i.right <= 311 && document.documentElement.scrollWidth <= 320; }), "and the island and the page fit the window");
await shot("11-phone-320");
await closeAll();
await page.setViewportSize({ width: 1440, height: 900 });

console.log("Coming back");
await page.reload();
await until(async () => (await page.locator(".map > .card").count()) >= 11, "after a reload, still signed in");
await wait(3000);
ok(toolCommits().length === 3, "sites already on the current tools get no new commit");

console.log("Sections stay put while the clock ticks");
// Every element the section shows, to see later whether it is still the same one.
const keep = () => page.evaluate(() => { window.__kept = [...document.querySelectorAll(".panel .p-body *")]; return window.__kept.length; });
const kept = () => page.evaluate(() => window.__kept.every((n) => n.isConnected));
await openBlock("r:tester/issei-en", "Pages");
await until(async () => (await panelText()).includes("journal"), "Pages lists the site's pages");
ok((await keep()) > 5, "the section is on screen");
await wait(2200);
ok(await kept(), "two seconds on, Pages is still the same section, not one rebuilt each second");
await back();
await openSection("Domains");
await until(async () => (await panelText()).includes("issei-en.com") && (await pbutton("Remove").count()) === 1, "Domains lists the site's domain, with Remove");
await pbutton("Remove").click();
await until(async () => (await pbutton("Remove issei-en.com?").count()) === 1, "Remove asks first");
await wait(2200);
ok((await pbutton("Remove issei-en.com?").count()) === 1, "two seconds on, it is still asking");
await pbutton("Remove issei-en.com?").click();
await until(() => !mock.repos.get("tester/issei-en").files[".site.json"].includes("issei-en.com"), "the second click removes the domain from the site", 10000);

console.log("Linking into a repository someone else administers");
const linkTo = async (from, to, folder) => {
  await openBlock(`r:tester/${from}`, "Links");
  await pbutton("Copy a folder to…").click();
  await bar().getByRole("button", { name: new RegExp(`tester/${to}`) }).click();
  await until(async () => (await barText()).includes("Into folder"), `the copy step, ${from} into ${to}`);
  await until(async () => (await bar().locator('select[name="branch"]').inputValue()) === "main", "branches load");
  await bar().locator('input[name="path"]').fill(folder);
  await button("Link").click();
};
// The copy workflow will have proposed an update in notes: a pull request from the link's branch.
mock.repos.get("tester/notes").pulls.push({ number: 3, title: "Update docs from tester/blog/docs (abc1234)", user: { login: "github-actions[bot]" }, created_at: new Date().toISOString(), html_url: "https://github.com/tester/notes/pull/3", draft: false, head: { ref: "bridge/update-docs" } });
await linkTo("blog", "notes", "docs");
await until(() => mock.repos.get("tester/notes").files[".links.json"]?.includes("tester/blog"), "a public repository can still be copied into it", 10000);
ok(!mock.log.secrets.some((x) => x.repo === "tester/notes") && !mock.repos.get("tester/notes").secrets.has("SYNC_TOKEN"), "but your GitHub access is not stored there");
await until(async () => (await barText()).includes("isn't stored in notes: you don't administer it"), "and the steps say so");
await closeAll();
await linkTo("othello", "notes", "src");
await until(async () => (await barText()).includes("Bridge only stores that in repositories you administer"), "a private repository is not copied into it: that would need your access stored there");
ok(!mock.repos.get("tester/notes").files[".links.json"].includes("othello") && !mock.repos.get("tester/notes").secrets.has("SYNC_TOKEN"), "nothing was set up for it");
await closeAll();

console.log("A link that asks before updating");
const linkIn = (repo, from) => JSON.parse(mock.repos.get(`tester/${repo}`).files[".links.json"]).pull.find((l) => l.repo === `tester/${from}`);
ok(linkIn("notes", "blog").propose === true, "a link into an ordinary repository asks first, unless you turn that off");
ok(linkIn("studio", "blog").propose === undefined, "a link into a site's repository copies straight in, as content should");
await openBlock("r:tester/blog", "Links");
await until(async () => (await panelText()).includes("Updates waiting") && (await panelText()).includes("#3 Update docs from tester/blog/docs"), "the update waiting in notes shows in the Links section");
ok((await panel().getByRole("link", { name: /#3 Update docs/ }).getAttribute("href")) === "https://github.com/tester/notes/pull/3", "and opens its pull request");
ok((await panelText()).includes("update waiting in #3") && (await panelText()).includes("asks first"), "the link's own row says it asks first, and that an update waits");
await wait(700);
await shot("12-link-asks-first");
const mode = (dest) => panel().getByRole("group", { name: `Updates to docs in tester/${dest}` });
ok((await mode("notes").getByRole("button", { name: "Ask first" }).getAttribute("aria-pressed")) === "true" && (await mode("studio").getByRole("button", { name: "Copy" }).getAttribute("aria-pressed")) === "true", "each link shows how its updates arrive: notes asks first, studio copies");
await mode("notes").getByRole("button", { name: "Copy" }).click();
await until(() => linkIn("notes", "blog").propose === undefined, "choosing Copy turns asking off for that link", 10000);
ok(mock.repos.get("tester/notes").files["tools/links.mjs"].includes("proposalBranch"), "and the copy tool that knows about asking goes in with the setting");
await until(async () => (await mode("notes").getByRole("button", { name: "Copy" }).getAttribute("aria-pressed")) === "true" && !(await panelText()).includes("Updates waiting"), "the link now copies straight in, and nothing waits");
await closeAll();

console.log("Signing out");
await closeAll();
await page.evaluate(() => localStorage.setItem("framer-bridge:vercel-token", "left-behind"));
await pill().getByRole("button", { name: "Account" }).click();
await pbutton("Sign out").click();
await until(async () => (await barText()).includes("Continue with GitHub"), "signing out returns to the sign-in");

ok((await bar().getByRole("link", { name: "See everything Bridge does" }).getAttribute("href")) === "./tour", "the sign-in links to the tour, at an address without .html");

console.log("What signing out leaves in the browser");
const left = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("framer-bridge:")));
ok(!left.some((k) => /:(token|vercel-token|supabase-token|projects|links)$/.test(k)), `no access stays behind: not GitHub's, Vercel's or Supabase's (left: ${left.join(", ")})`);
ok(left.includes("framer-bridge:systems:tester") && !left.some((k) => /^framer-bridge:(sites|repo-sources|systems)$/.test(k)), "the canvas is kept under tester's name, and nowhere else");

console.log("Someone else signs in on the same browser");
mock.become("guest");
await bar().getByRole("button", { name: "Use a token instead" }).click();
await bar().locator('input[name="token"]').fill("ghp_guest");
await button("Continue").click();
await until(async () => (await barText()).includes("You're in"), "they sign in");
await button("Open the canvas").click();
await until(async () => (await page.locator(".empty-canvas").innerText()).includes("Nothing here yet"), "their canvas is empty", 10000);
ok((await page.locator(".map > .card").count()) === 0, "none of tester's blocks, Supabase projects or Claude accounts are on it");
ok(!(await page.evaluate(() => Object.keys(localStorage))).includes("framer-bridge:vercel-token"), "and tester's Vercel connection isn't theirs");
await fold();
await page.locator(".empty-canvas").getByRole("button", { name: "Add a block" }).click();
await until(async () => (await page.locator(".card.empty").count()) === 1, "Add a block, in the middle of an empty canvas, works with a click");
await closeAll();

console.log("The tour");
await page.goto(base + "tour");
await until(async () => (await page.locator("main > section").count()) === 10, "the tour: ten scenes, made from the app's own pieces");
ok((await page.locator(".t-hero .card").count()) >= 8 && (await page.locator(".t-hero .t-cables path").count()) >= 8, "its opening: a canvas of real cards and cables, in space");
await page.evaluate(() => document.querySelector(".t-island").scrollIntoView({ block: "center" }));
await wait(300);
const firstMood = await page.locator(".t-say").innerText();
await until(async () => (await page.locator(".t-say").innerText()) !== firstMood, "the pill changes its mood as you watch", 12000);
await page.locator(".t-clock").scrollIntoViewIfNeeded();
const t1 = await page.locator(".t-num").innerText();
await until(async () => (await page.locator(".t-num").innerText()) !== t1 && (await page.locator(".t-tl.k-code .tl-now").count()) === 1, "the timeline plays, with its now line");
ok((await page.getByRole("link", { name: "Try it" }).first().getAttribute("href")) === "./", "Try it opens Bridge");

ok(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join(" | ") : ""}`);
await browser.close();
server.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
