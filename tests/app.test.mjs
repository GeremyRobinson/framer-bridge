// Drives the built app (_site, from scripts/build-site.sh) in Chromium against the
// in-memory GitHub in mock-github.mjs, through every feature: signing in, the canvas,
// the island's widgets and their pages, syncing, pausing, settings, connecting a site,
// linking repositories, domains, unlinking, adding Vercel, the phone layout and signing out.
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
// Escape until the bar is the pill again (a section, then its overview).
const fold = async () => { for (let i = 0; i < 3 && (await page.evaluate(() => document.body.dataset.view)) !== "pill"; i++) { await page.keyboard.press("Escape"); await wait(300); } };
// Close the bar and let it settle first: a block under the open bar can't be clicked.
const clickBlock = async (id) => {
  await fold();
  for (let i = 0; i < 40 && (await page.locator(".island").boundingBox()).height > 60; i++) await wait(50);
  await settled();
  let b = await block(id).boundingBox();
  // Off screen (the canvas flew somewhere else): fit everything in first, as you would.
  if (b.y < 90 || b.y + 40 > page.viewportSize().height || b.x < 0 || b.x + b.width > page.viewportSize().width) { await page.keyboard.press("f"); await wait(900); await settled(); b = await block(id).boundingBox(); }
  await page.mouse.click(b.x + b.width / 2, b.y + 22);
};
const button = (name) => bar().getByRole("button", { name, exact: true });
// A widget, by the words it starts with.
const tile = (re) => bar().locator(".m-tile").filter({ hasText: re });
const barView = () => page.evaluate(() => document.body.dataset.view);
const pageIndex = () => bar().locator(".m-pdot").evaluateAll((ds) => ds.findIndex((d) => d.classList.contains("on")));
// A doorway into a section, by the section's name (its accessible name starts "Name:").
const door = (name) => bar().getByRole("button", { name: new RegExp(`^${name}:`), includeHidden: true });
const headTitle = () => bar().locator(".m-head .title").innerText();
// Open a section from the overview the island shows: turn to the doorway's page, tap it.
const openSection = async (name) => {
  await until(async () => (await door(name).count()) === 1, `the overview has a ${name} doorway`);
  const pi = await door(name).evaluate((el) => [...el.closest(".m-track").children].indexOf(el.closest(".m-page")));
  if (pi > 0) { await bar().locator(".m-pdot").nth(pi).click(); await wait(600); }
  await door(name).click();
  await until(async () => (await headTitle()) === name && (await bar().getByRole("button", { name: "Back" }).count()) === 1, `${name} opens as a section, with Back`);
};
// A block's section: select the block (its overview in the bar), then the doorway.
const openBlock = async (id, section) => {
  await clickBlock(id);
  await until(async () => (await bar().locator(".m-tile.door").count()) >= 1, `${id}'s overview`);
  if (section) await openSection(section);
};
const back = async () => { await bar().getByRole("button", { name: "Back" }).click(); await until(async () => (await bar().locator(".m-tile.door").count()) >= 1, "Back returns to the overview"); };
// A new block: + in the bar puts it on the canvas, and the island asks what it is.
const newBlock = async (kind) => {
  await fold();
  await page.locator(".island .pill").getByRole("button", { name: "Add a block" }).click();
  await until(async () => (await page.locator(".blk.empty").count()) === 1, "+ puts a new block on the canvas");
  await until(async () => (await button(kind).count()) === 1, `the island offers ${kind} as a widget`);
  await button(kind).click();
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
const SITE_DOORS = ["Sync", "History", "Pages", "Code", "Links", "Domains", "Settings", "People", "On the canvas"];
await until(async () => { for (const d of SITE_DOORS) if ((await door(d).count()) !== 1) return false; return true; }, "issei-en's overview: a doorway per section, Sync, History, Pages, Code, Links, Domains, Settings, People, On the canvas");
ok((await bar().locator(".m-tile.ink").count()) === 1 && /^Sync now/.test(await bar().locator(".m-tile.ink").innerText()), "first, one ink action: Sync now, the thing you'd most likely do");
ok((await tile(/^View site/).getAttribute("href")) === "https://issei-en.com/", "then View site, which opens it");
ok((await bar().locator(".m-tile.door").count()) === SITE_DOORS.length && (await bar().getByRole("button", { name: "More" }).count()) === 0, "every other tile is a doorway; no More");
ok(/\d\d:\d\d/.test(await door("Sync").innerText()) && /Next check/.test(await door("Sync").innerText()), "Sync's doorway counts down to the next check");
await until(async () => /2 PRs/.test(await door("Code").innerText()) && /1 issue/.test(await door("Code").innerText()), "Code's doorway says what's open: 2 PRs, 1 issue (pull requests aren't counted as issues)");
ok(/14 pages/.test(await door("Pages").innerText()) && /2 CMS/.test(await door("Pages").innerText()), "Pages: 14 pages, 2 CMS");
ok((await bar().locator(".m-tile .w-bars, .m-tile .w-spark, .m-tile .w-meter").count()) === 0, "nothing repeats the canvas widget's chart");
await wait(800);
const isl1 = await page.locator(".island").boundingBox();
ok(Math.abs(isl1.width - 430) <= 1, "the overview is exactly four 100px widgets wide, nothing stretched");
ok(isl1.height > 250 && isl1.height < 330, "and two rows of them tall, under its head, with page dots");
ok((await bar().locator(".m-tile").first().boundingBox()).width === 100, "a widget is a 100px square");
ok((await bar().locator(".m-pdot").count()) === 2, "the doorways that don't fit go on a second page");
await bar().getByRole("button", { name: /^Sync now/ }).click();
await until(() => mock.log.dispatches.some((d) => d.repo === "tester/issei-en" && !d.inputs), "the Sync widget starts the sync workflow");
await until(async () => (await bar().locator(".m-tile.run").count()) === 1 && /Exporting…|Checking…/.test(await barText()), "while it runs, Sync turns amber with a running timer");
// The Sync section: the doorway grows into the island.
await door("Sync").click();
await until(async () => (await page.locator(".island .m-ghost").count()) === 1, "tapping a doorway grows it into the island");
await until(async () => (await headTitle()) === "Sync" && (await bar().locator(".m-head .note").innerText()) === "issei-en", "the head says the section and the block: Sync · issei-en");
await until(async () => (await page.locator(".island .m-ghost").count()) === 0, "and the growing card gives way to the section's own", 3000);
await wait(700);
const isl2s = await page.locator(".island").boundingBox();
ok(Math.abs(isl2s.width - 460) <= 1, "a section is 460 wide");
ok(await page.evaluate(() => { const isl = document.querySelector(".island").getBoundingClientRect(); return [...document.querySelectorAll(".island .inner:not(.leave) *")].every((el) => { const r = el.getBoundingClientRect(); return !r.width || (r.left >= isl.left - 0.5 && r.right <= isl.right + 0.5); }); }), "and nothing in it spills past the island");
ok((await bar().locator(".w-line .t > .t-text").allInnerTexts()).join(",") === "Check,Export,Deploy,Live", "it shows each step: Check, Export, Deploy, Live");
const syncText = await barText();
ok(/Export\s+[^\n]*took 1m 00s/.test(syncText) || syncText.includes("took 1m 00s"), "with when each ran and how long it took");
ok(/\d:\d\d/.test(await bar().locator(".m-panel .w-fig").first().innerText()), "and a running timer while it syncs");
ok((await bar().getByRole("button", { name: "Copy address" }).count()) === 1, "the live step copies the address");
await button("Check now").click();
await until(() => mock.log.dispatches.some((d) => d.repo === "tester/issei-en" && d.inputs?.force === "false"), "Check now starts a check");
await button("Pause").click();
await until(() => mock.log.workflowState.some((w) => w.repo === "tester/issei-en" && w.state === "disable"), "Pause turns auto-sync off");
await until(async () => (await barText()).includes("Resume auto-sync"), "and offers to resume");
await button("Resume auto-sync").click();
await until(() => mock.log.workflowState.some((w) => w.state === "enable"), "Resume turns it back on");
await shot("04-repo");
await page.keyboard.press("Escape");
await until(async () => (await barView()) === "block" && (await door("Sync").count()) === 1, "Escape goes back to the overview");
await wait(700);
ok(Math.abs((await page.locator(".island").boundingBox()).width - 430) <= 1, "which springs back to its tile width");
await openSection("History");
await until(async () => (await barText()).includes("Shipped a new publish") && (await barText()).includes("No change"), "History lists each sync run and what came of it");
ok((await bar().locator(".w-line a").first().getAttribute("href")).startsWith("https://github.com/run/"), "each opens its log");
await back();
await openSection("Pages");
await until(async () => (await bar().locator('a[href="https://issei-en.com/about/"]').count()) === 1, "Pages links every exported page on the live site");
await until(async () => (await barText()).includes("CMS collections") && (await barText()).includes("212"), "with its CMS collections and files");
await back();
await openSection("Code");
await until(async () => (await barText()).includes("New journal layout") && (await barText()).includes("Contact form doesn't send"), "Code: open pull requests and issues");
ok((await barText()).match(/Try a darker footer/g).length === 1, "a pull request isn't listed again as an issue");
ok((await barText()).includes("Update copy on the about page") && (await barText()).includes("a1b2c3d"), "and the recent commits");
ok((await bar().getByRole("link", { name: "Open on GitHub" }).getAttribute("href")) === "https://github.com/tester/issei-en", "and Open on GitHub");
await back();

console.log("People");
await openSection("People");
await until(async () => (await barText()).includes("mika") && (await barText()).includes("Can push"), "People lists who can work on it");
ok((await barText()).includes("sanna") && (await barText()).includes("waiting for them to accept"), "and who's invited");
await bar().locator('input[name="invite"]').fill("newfriend");
await button("Invite").click();
await until(() => mock.log.invites.some((i) => i.repo === "tester/issei-en" && i.login === "newfriend" && i.permission === "push"), "Invite asks GitHub to add them with push access");
await until(async () => (await barText()).includes("newfriend"), "and they show as invited");
ok((await barText()).includes("They'll get an email from GitHub to accept"), "in plain words");
await bar().locator(".w-line").filter({ hasText: "sanna" }).getByRole("button", { name: "Cancel" }).click();
await bar().getByRole("button", { name: "Cancel invitation?" }).click();
await until(() => mock.log.cancelled.some((c) => c.repo === "tester/issei-en" && c.id === 77), "an invitation can be cancelled");
await until(async () => !(await barText()).includes("sanna"), "and it goes");
await bar().locator('input[name="invite"]').fill("nobody-here");
await button("Invite").click();
await until(async () => (await barText()).includes("GitHub has no one called nobody-here"), "someone GitHub doesn't know: said plainly");
await shot("04b-people");
await back();

console.log("Settings: design project");
await openSection("Settings");
await until(async () => (await barText()).includes("Design project"), "the Settings section");
await bar().locator('input[name="project"]').fill("https://framer.com/projects/Site--abc");
await bar().locator('input[name="api-key"]').fill("fr_key");
await button("Save").click();
await until(() => mock.log.secrets.filter((s) => s.repo === "tester/issei-en").length >= 2, "the design project is saved as two sealed secrets");
await until(() => mock.log.commits.some((c) => c.repo === "tester/issei-en" && c.message === "Update site settings"), "and the settings are committed");

console.log("A failing site");
await fold();
await clickBlock("r:tester/studio");
await until(async () => (await barText()).includes("Export failed"), "studio says its export failed");
ok((await bar().locator(".m-tile.err").count()) === 1 && /^Retry/.test(await bar().locator(".m-tile.err").innerText()), "its Sync widget is a red Retry");
ok((await tile(/^Run log/).getAttribute("href")).startsWith("https://github.com/run/"), "and View site gives way to the run log");
await openSection("Sync");
await until(async () => (await barText()).includes("Export failed") && (await button("Try again").count()) === 1, "its Sync section says what failed, and offers Try again");
await back();
await openSection("History");
await bar().getByRole("button", { name: "Re-run" }).first().click();
await until(() => mock.log.reruns.some((x) => x.repo === "tester/studio"), "a failed run can be run again from History");
await page.keyboard.press("Escape");
await until(async () => (await barView()) === "block" && (await door("History").count()) === 1, "Escape leaves the section for the overview");
await shot("05-failing");
await fold();
await until(async () => (await page.locator(".island .pill").innerText()).includes("Try again"), "the pill still puts the problem first, with its fix");
const studioRuns = () => mock.log.dispatches.filter((d) => d.repo === "tester/studio").length;
await page.locator(".island .pill").getByRole("button", { name: "Try again" }).click();
await until(async () => (await barView()) === "block" && (await barText()).includes("studio") && studioRuns() === 1, "Try again opens studio and starts its sync");
await until(async () => (await bar().locator(".m-tile.run").count()) === 1, "and its Sync widget runs");
// The new export fails too: Sync is Retry again, and Retry syncs.
const sw = mock.repos.get("tester/studio").workflows["sync.yml"], r0 = sw.runs[0];
Object.assign(r0, { status: "completed", conclusion: "failure" });
sw.jobs[r0.id] = ["Check for changes", "Export", "Deploy"].map((name, i) => ({ name, status: "completed", conclusion: ["success", "failure", "skipped"][i], started_at: r0.created_at, completed_at: r0.created_at, steps: [] }));
await until(async () => (await bar().locator(".m-tile.err").count()) === 1, "when the export fails, Sync turns into a red Retry", 12000);
await bar().getByRole("button", { name: /^Retry/ }).click();
await until(() => studioRuns() === 2, "Retry starts the sync again");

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
await fold();
await until(async () => (await block("f:https://other.framer.website").count()) === 1, "a second loose site");
// The blog repository, added as a block, then the site's cable dragged onto it.
await newBlock("GitHub repository");
await bar().getByRole("button", { name: /tester\/blog/ }).click();
await fold();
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
await openBlock("r:tester/blog", "Links");
await until(async () => (await button("Copy a folder to…").count()) === 1, "the blog's Links offer to copy a folder");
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
await fold();
await openBlock("r:tester/issei-en", "Links");
await until(async () => (await barText()).includes("Unlink"), "the link shows in issei-en's Links");
await bar().getByRole("button", { name: "Unlink" }).click();
await bar().getByRole("button", { name: /Stop copying\?/ }).click();
await until(() => !mock.repos.get("tester/issei-en").files[".links.json"], "Unlink removes the copy setup", 10000);
await until(async () => (await block("r:tester/cms-content").count()) === 1, "and the source stays on the canvas");

console.log("Domains");
await fold();
await openBlock("h:tester/sahko");
for (const d of ["Deploys", "Domains", "Data", "On the canvas"]) ok((await door(d).count()) === 1, `the Vercel block has a ${d} doorway`);
await openSection("Deploys");
await until(async () => (await barText()).includes("Deployment has completed"), "Deploys lists its deploys");
await back();
await openSection("Domains");
await until(async () => (await barText()).includes("sahko.fi") && (await barText()).includes("Not set up yet"), "Domains lists its domains with their DNS");
ok((await barText()).includes("76.76.21.21") && (await bar().getByRole("button", { name: "Copy" }).count()) >= 1, "with the records to set, and Copy");
await button("Add a domain").click();
await bar().locator('input[name="typed"]').fill("www.sahko.fi");
await button("Add").click();
await until(() => JSON.parse(mock.repos.get("tester/sahko").files[".site.json"]).domains?.includes("www.sahko.fi"), "the domain is saved to the site");
await openSection("Records");
await until(async () => (await barText()).includes("cname.vercel-dns.com"), "its Records show the record to add");
await shot("09-domain");
await back();
await openSection("On the canvas");
await until(async () => (await barText()).includes("Gets from · Vercel"), "On the canvas: what it's joined to");
await fold();
await fold();
await openBlock("d:tester/issei-en:issei-en.com");
ok(/^View site/.test(await bar().locator(".m-tile.ink").innerText()), "a domain's ink action: View site");
await until(async () => /All set/.test(await door("Records").innerText()), "its Records doorway says nothing needs setting");
await openSection("Checks");
await until(async () => (await barText()).includes("Points here") && (await barText()).includes("HTTPS") && (await barText()).includes("Squarespace"), "Checks: DNS points here, HTTPS follows, where DNS is managed");
await button("Check again").click();
await until(async () => /Checked (just now|1 min ago)/.test(await barText()), "and when it was last checked");
await openBlock("f:https://issei-en.framer.website");
for (const d of ["Publish", "Pages", "On the canvas"]) ok((await door(d).count()) === 1, `a Framer site has ${d}`);
ok(/^View site/.test(await bar().locator(".m-tile.ink").innerText()) && (await tile(/^issei-en/).count()) === 1, "its actions: View site, and the repository it exports to");
await openSection("Publish");
await until(async () => (await barText()).includes("Build b4f21c") && (await barText()).includes("Exports into this repository"), "Publish: the last publish, its build, where it exports");
ok((await button("Connect to a repository").count()) === 1, "and connecting it to another repository");

console.log("Activity, account, search");
await fold();
await page.keyboard.press("Control+k");
await until(async () => { const t = await barText(); return ["issei-en", "Add", "Check", "Activity", "Logins", "Appearance"].every((w) => t.includes(w)); }, "⌘K opens Home: projects, then what you'd do anywhere");
ok(/^Add/.test(await bar().locator(".m-tile.ink").innerText()), "Add is Home's ink widget");
ok((await bar().locator(".m-tile.w2 .w-bars").count()) >= 2, "each project is a wide widget with its activity");
const homeDots = await bar().locator(".m-pdot").count();
ok(homeDots >= 2, "more projects than fit go on more pages");
await bar().locator(".m-pdot").nth(1).click();
await until(async () => (await pageIndex()) === 1, "tapping a dot turns the page");
await until(async () => (await bar().locator('.m-page:not([aria-hidden="true"]) .m-tile').count()) >= 1 && !(await bar().locator('.m-page[aria-hidden="true"]').first().evaluate((el) => el.inert === false)), "only the page in view can be used");
await page.keyboard.press("ArrowLeft");
await until(async () => (await pageIndex()) === 0, "← goes back a page while the island has focus");
await page.keyboard.press("ArrowRight");
await until(async () => (await pageIndex()) === 1, "→ goes forward");
await page.keyboard.press("ArrowLeft");
await until(async () => (await pageIndex()) === 0, "and back");
let vp = await bar().locator(".m-pages").boundingBox();
await page.mouse.move(vp.x + vp.width * 0.85, vp.y + vp.height / 2); await page.mouse.down();
await page.mouse.move(vp.x + vp.width * 0.35, vp.y + vp.height / 2 + 4, { steps: 8 }); await page.mouse.up();
await until(async () => (await pageIndex()) === 1, "swiping left turns the page");
ok((await barView()) === "home", "and the swipe doesn't tap the widget under it");
vp = await bar().locator(".m-pages").boundingBox();
await page.mouse.move(vp.x + vp.width * 0.5, vp.y + vp.height / 2);
await page.mouse.wheel(-120, 0);
await until(async () => (await pageIndex()) === 0, "a sideways trackpad scroll turns it back");
const isl2 = await page.locator(".island").boundingBox();
ok(isl2.height < 52 + 2 * 106 + 40, "the island is one page tall");
await openSection("Activity");
await until(async () => (await barText()).includes("Every project") && /deployed|shipped|no change/i.test(await barText()), "Activity: a live feed across every project");
ok((await barText()).includes("othello deployed") || (await barText()).includes("margin deployed") || (await barText()).includes("shipped"), "syncs and deploys alike");
await back();
await openSection("Connections");
await until(async () => (await barText()).includes("Signed in with GitHub") && (await barText()).includes("Vercel") && (await barText()).includes("Supabase"), "Connections: GitHub, Vercel and Supabase, connected or not");
await back();
await button("Dark appearance").click();
await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", "Appearance switches to dark");
await button("Light appearance").click();
await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === "light", "and back to light");
await bar().locator('input[aria-label="Search"]').fill("sahk");
await until(async () => (await bar().locator(".pal-item").count()) >= 2 && (await bar().locator(".m-grid").count()) === 0, "typing turns the widgets into a list");
await bar().locator('input[aria-label="Search"]').fill("blog");
await until(async () => (await barText()).includes("blog"), "search finds blocks");
await bar().locator('input[aria-label="Search"]').fill("sahko.fi");
await page.keyboard.press("Enter");
await until(async () => (await barText()).includes("sahko.fi") && (await page.evaluate(() => document.body.dataset.view)) === "block", "Enter jumps to the block");
await fold();
await page.locator(".island .pill").getByRole("button", { name: "Account" }).click();
await until(async () => (await barText()).includes("Signed in with GitHub") && (await headTitle()) === "Connections", "Account opens Connections");
await bar().getByRole("button", { name: "Dark" }).click();
await until(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", "dark appearance");
await page.keyboard.press("Escape");
await until(async () => (await barView()) === "home" && (await door("Connections").count()) === 1, "Escape leaves Connections for Home");
await fold();
await until(async () => (await barView()) === "pill", "and again folds the bar");
await wait(900);
await shot("10-dark");
await page.locator(".island .pill").getByRole("button", { name: "Account" }).click();
await bar().getByRole("button", { name: "Auto" }).click();

console.log("Projects beyond the pipeline");
await fold();
await fold();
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
for (const d of ["Code", "Actions", "Hosting", "Data", "Links", "People", "On the canvas"]) await until(async () => (await door(d).count()) === 1, `a plain repository has ${d}`);
ok(/^View site/.test(await bar().locator(".m-tile.ink").innerText()) && /Vercel/.test(await door("Hosting").innerText()), "its ink action is its site; Hosting says Vercel");
await until(async () => /Uses Supabase/.test(await door("Data").innerText()), "it noticed the repository uses Supabase");
await openSection("Code");
await until(async () => (await barText()).includes("0.26.1"), "Code shows its version");
await back();
await openSection("Actions");
await until(async () => (await barText()).includes("CI") && (await barText()).includes("Failed"), "Actions lists its workflow runs");
await bar().getByRole("button", { name: "Re-run" }).click();
await until(() => mock.log.reruns.some((x) => x.repo === "tester/othello"), "and runs a failed one again");
await back();
await openSection("Hosting");
await until(async () => (await barText()).includes("66c9068") && (await bar().getByRole("link", { name: "View site" }).count()) === 1, "Hosting: its deploys, and its site");
await back();
await openSection("Data");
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
await until(async () => /^Check now/.test(await bar().locator(".m-tile.ink").innerText()) && (await barText()).includes("Healthy"), "its ink action is Check now; the head says it's healthy");
await until(async () => /5 of 5/.test(await door("Health").innerText()), "Health's doorway: 5 of 5 services answering");
for (const d of ["Tables", "Sign-in", "Jobs", "Functions", "Storage", "If it stops", "On the canvas"]) ok((await door(d).count()) === 1, `a Supabase block has ${d}`);
ok(/1 failed/.test(await door("Jobs").innerText()), "Jobs' doorway says one failed today");
ok((await bar().locator(".m-tile .w-bars, .m-tile .w-spark, .m-tile .w-meter").count()) === 0, "no tile repeats the canvas's people spark or database meter");
await until(async () => (await block(S_ID).innerText()).includes("311 of 312 ran today"), "the canvas shows what it's used for, scheduled jobs included");
await until(async () => (await page.locator("svg.cables .core.k-data").count()) === 1, "a pink cable carries its data to the Vercel block");
await openSection("Health");
await until(async () => (await barText()).includes("Database") && (await barText()).includes("Answering") && (await barText()).includes("us-west-2"), "Health: each service and whether it answers");
await back();
await openSection("Tables");
await until(async () => (await barText()).includes("games") && (await barText()).includes("18,234") && (await barText()).includes("players"), "Tables: each table, its rows and size");
ok(mock.log.supabase.includes("tables"), "asked through Bridge's server");
await back();
await openSection("Sign-in");
await until(async () => (await bar().locator(".w-bars i").count()) === 13 && (await barText()).includes("signed in this week"), "Sign-in: people, and new people per day as bars");
await back();
await openSection("Jobs");
await until(async () => (await barText()).includes("weekly-ladder") && (await barText()).includes("Every 5 minutes") && (await barText()).includes("1 failed"), "Jobs: each scheduled job, its schedule in words, failures in a day");
ok((await bar().locator(".w-line").filter({ hasText: "weekly-ladder" }).locator(".m-dot.err").count()) === 1, "a job whose last run failed is red");
await back();
await openSection("Functions");
await until(async () => (await barText()).includes("make_move") && (await barText()).includes("invite-friend"), "Functions: in the database, and edge functions");
await back();
await openSection("Storage");
await until(async () => (await barText()).includes("avatars") && (await barText()).includes("Public"), "Storage: buckets, public or private");
await shot("12b-othello-storage");
await back();
await openSection("If it stops");
await bar().locator('input[name="impact"]').fill("Online play and This week stop; Solo still works.");
await bar().locator('input[name="impact"]').press("Enter");
await back();
await openSection("On the canvas");
await bar().getByRole("button", { name: "Medium", exact: true }).click();
await until(async () => (await block(S_ID).getAttribute("class")).includes("size-m"), "a block can be made smaller");
await bar().getByRole("button", { name: "Large", exact: true }).click();
await until(async () => (await block(S_ID).getAttribute("class")).includes("size-l"), "and back to large");
await shot("12-othello");
// Supabase stops answering: the block, its cable and everything it feeds say so.
mock.supa.down = true;
await back();
ok((await pageIndex()) === 1, "Back lands on the page the doorway was on");
await bar().locator(".m-pdot").first().click(); await wait(500);
await bar().getByRole("button", { name: "Check now", exact: true }).first().click();
await until(async () => (await block(S_ID).getAttribute("class")).includes("err-c"), "when Supabase stops answering, its block turns red");
await until(async () => (await block(S_ID).innerText()).includes("Online play and This week stop"), "and says what stops, in your words");
await until(async () => (await page.locator("svg.cables .core.k-data.err").count()) === 1, "its cable turns red");
await until(async () => (await block("h:tester/othello").getAttribute("class")).includes("warn-c") && (await block("h:tester/othello").innerText()).includes("isn't answering"), "the app it feeds is only partly up");
await until(async () => (await block("a:tester/othello").innerText()).includes("Partly"), "and so is its address");
await openBlock("a:tester/othello", "Checks");
await until(async () => (await barText()).includes("isn't answering, so parts that need data are down"), "an address's Checks say its data is down");
await fold();
await until(async () => (await page.locator(".island .pill").innerText()).includes("Supabase isn't answering"), "the bar names the problem");
await wait(900);
await shot("13-supabase-down");
const pillBox = await page.locator(".island").boundingBox(), pillInner = await page.locator(".island .pill").boundingBox();
ok(pillInner.width <= pillBox.width + 1, "the problem fits in the pill");
mock.supa.down = false;
await page.locator(".island .pill").getByRole("button", { name: "Look", exact: true }).click();
await until(async () => (await barText()).includes("Not answering"), "Look opens the Supabase block");
ok((await bar().locator(".m-impact").innerText()).includes("Online play and This week stop"), "under its widgets, what stops while it's down");
await button("Check now").click();
await until(async () => !(await block(S_ID).getAttribute("class")).includes("err-c") && !(await block("h:tester/othello").getAttribute("class")).includes("warn-c"), "and it all clears when it's back");
// Anything connects to anything: a cable Bridge doesn't act on is kept as drawn.
await fold();
await page.keyboard.press("f");
await wait(1500); await settled();
const ap = await block("a:tester/othello").locator(".m-port.out").boundingBox();
const bb = await block("r:tester/blog").boundingBox();
await page.mouse.move(ap.x + ap.width / 2, ap.y + ap.height / 2);
await page.mouse.down();
await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 10 });
await page.mouse.up();
await openSection("On the canvas");
await until(async () => (await barText()).includes("Drawn by you"), "an address can connect to a repository, kept as drawn");
await button("Disconnect").click();
await until(async () => !(await barText()).includes("Drawn by you"), "and disconnected again");
// The bar's + puts the new block in the middle of the view.
await fold();
await settled();
await page.locator(".island .pill").getByRole("button", { name: "Add a block" }).click();
await until(async () => (await page.locator(".blk.empty").count()) === 1, "+ makes an empty block");
const eb = await page.locator(".blk.empty").boundingBox();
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
await until(async () => (await barView()) === "block" && (await barText()).includes("Vercel") && (await bar().locator(".m-head .title").innerText()) === "sahko", "a project already on the canvas flies to its Vercel block");
await newBlock("Vercel");
await until(async () => (await bar().getByRole("button", { name: /^margin/ }).count()) === 1, "the projects again");
await bar().getByRole("button", { name: /^margin/ }).click();
await until(async () => (await block("r:tester/margin").count()) === 1 && (await block("h:tester/margin").count()) === 1, "picking a new one adds its repository, and its Vercel block comes with it");
await until(async () => (await page.locator('svg.cables .core.k-code').count()) >= 3 && (await barView()) === "block" && (await bar().locator(".m-head .title").innerText()) === "margin", "joined by a cable, with the island on its Vercel block");
await shot("16-vercel-added");
await openSection("Deploys");
await until(async () => (await barText()).includes("Faster search") && (await barText()).includes("From Vercel"), "with a Vercel token, Deploys come from Vercel, with their commits");
await button("Redeploy").click();
await button("Redeploy the latest now?").click();
await until(() => mock.log.redeploys.some((x) => x.name === "margin" && x.deploymentId === "dpl_new" && x.target === "production"), "Redeploy deploys the latest production deploy again");
await back();
await openSection("Settings");
await until(async () => (await barText()).includes("DATABASE_URL") && (await barText()).includes("Production, Preview"), "Settings: its environment variables' names and where they apply");
ok(!(await barText()).includes("never-shown") && !(await barText()).includes("enc:"), "never their values");
await back();
await openSection("Domains");
await until(async () => (await barText()).includes("margin.app") && (await barText()).includes("Sends visitors to margin.app"), "Domains: the project's domains on Vercel");
await fold();
await page.locator(".island .pill").getByRole("button", { name: "Account" }).click();
await bar().getByRole("button", { name: "Forget" }).first().click();
await until(async () => (await bar().locator('input[name="vercel-token"]').count()) === 1, "the Vercel token can be forgotten again");
await fold();

console.log("Moving and tying");
await fold();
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
await fold();
await page.keyboard.press("f");
await page.setViewportSize({ width: 1440, height: 900 });

console.log("Phone");
await page.setViewportSize({ width: 390, height: 844 });
await until(async () => (await page.locator(".phone-screen .chain").count()) >= 3, "on a phone, the blocks stack");
ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390, "nothing spills sideways");
await page.locator('.phone-screen .blk[data-b="r:tester/issei-en"]').click();
await until(async () => (await barText()).includes("issei-en"), "tapping a block opens it");
// The island fits the window: four widgets across, smaller, ~10px from each side.
const fits = (W) => page.evaluate((W) => {
  const isl = document.querySelector(".island").getBoundingClientRect();
  const t = document.querySelector(".island .inner:not(.leave) .m-tile").getBoundingClientRect();
  const cut = [...document.querySelectorAll('.island .inner:not(.leave) .m-page:not([aria-hidden="true"]) .m-tile')].some((el) => {
    const r = el.getBoundingClientRect();
    return [...el.querySelectorAll(".val, .lab, .hd, .chart")].some((c) => { const q = c.getBoundingClientRect(); return q.width && (q.right > r.right + 0.5 || q.bottom > r.bottom + 0.5); });
  });
  return { left: isl.left, right: W - isl.right, t: t.width, cut, scroll: document.documentElement.scrollWidth };
}, W);
await wait(800);
let f = await fits(390);
ok(f.left >= 9 && f.right >= 9 && f.t >= 80 && f.t < 100, `at 390 wide the island fits, ${Math.round(f.left)}px from each side, its widgets ${Math.round(f.t)}px`);
ok(!f.cut && f.scroll <= 390, "nothing in a widget spills, and nothing spills sideways");
await shot("11-phone");
await door("Code").click();
await until(async () => (await headTitle()) === "Code", "a section opens on a phone");
await wait(900);
const ps = await page.evaluate(() => { const r = document.querySelector(".island").getBoundingClientRect(); return { left: r.left, right: innerWidth - r.right, scroll: document.documentElement.scrollWidth }; });
ok(ps.left >= 9 && ps.right >= 9 && ps.scroll <= 390, "the section shrinks to the window, 10px from each side");
await fold();
await fold();
await page.setViewportSize({ width: 320, height: 568 });
await page.locator('.phone-screen .blk[data-b="s:pjfutoiztuslvqartxnb"]').click();
await until(async () => (await barText()).includes("Health"), "at 320 wide, a block opens too");
await wait(800);
f = await fits(320);
ok(f.left >= 9 && f.right >= 9 && f.t >= 60, `at 320 the island still fits, its widgets ${Math.round(f.t)}px`);
ok(!f.cut && f.scroll <= 320, "and nothing spills out of a widget or the window");
await bar().locator(".m-pdot").nth(1).click();
await until(async () => (await pageIndex()) === 1, "pages turn on a phone too");
await shot("11-phone-320");
await fold();
await page.setViewportSize({ width: 1440, height: 900 });

console.log("Coming back");
await page.reload();
await until(async () => (await page.locator(".blk").count()) >= 11, "after a reload, still signed in");
await wait(3000);
ok(toolCommits().length === 3, "sites already on the current tools get no new commit");

console.log("Signing out");
await fold();
await page.locator(".island .pill").getByRole("button", { name: "Account" }).click();
await button("Sign out").click();
await until(async () => (await barText()).includes("Sign in with GitHub"), "signing out returns to the sign-in");

ok(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join(" | ") : ""}`);
await browser.close();
server.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
