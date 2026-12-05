// Webflow and WordPress sites in the app: each is its own kind of block, added, connected
// and read the same way a Framer site is, with its own name, wording and limits. Opens
// the built app (_site) in Chromium against the in-memory GitHub in mock-github.mjs.
//   sh scripts/build-site.sh && node tests/builders.test.mjs [screenshot folder]
// The exporter's side of the same connectors is tests/export-builders.test.mjs.

import { join } from "node:path";
import { ok, wait, iso, siteJson, until, scene, finish, shots, page, mock, bar, barText, pill, panel, panelText, block, button, pbutton, headTitle, closeAll, openBlock, opened } from "./harness.mjs";

// ------------------------------------------------------------------ without a browser
console.log("Which builder a site was made with");
{
  const [{ builderOf, guessBuilder, setSaid, BUILDERS }, { normalizeSiteUrl, suggestName }] = await Promise.all([import("../src/lib/builders.js"), import("../src/lib/format.js")]);
  ok(guessBuilder("https://acme.webflow.io") === "webflow" && guessBuilder("https://acme.wordpress.com/") === "wordpress" && guessBuilder("https://acme.framer.website") === "framer" && guessBuilder("https://www.acme.com") === null, "an address on a builder's own hosting settles it; a custom domain doesn't");
  ok(builderOf("https://www.acme.com") === "framer", "a site nothing is known about is Framer's, as every site was before");
  ok(builderOf("https://www.acme.com", { builder: "webflow" }) === "webflow", "what the repository's .site.json says is used");
  ok(builderOf("https://www.acme.com", {}, { builder: "wordpress" }) === "wordpress" && builderOf("https://www.acme.com", {}, { builder: "site" }) === "framer", "then what the last export found, unless it found no builder");
  ok(builderOf("https://www.acme.com", { builder: "nonsense" }) === "framer", "a builder Bridge doesn't know is ignored");
  setSaid({ "https://www.acme.com": "wordpress" });
  ok(builderOf("https://www.acme.com") === "wordpress" && builderOf("https://acme.webflow.io") === "webflow", "for a site not connected yet, what was chosen when it was added");
  setSaid({});
  ok(normalizeSiteUrl("acme.webflow.io/", "webflow") === "https://acme.webflow.io" && normalizeSiteUrl("https://www.acme.com/blog/", "wordpress").startsWith("https://www.acme.com"), "a typed address becomes a full one");
  const refuses = (v, b) => { try { normalizeSiteUrl(v, b); return ""; } catch (e) { return e.message; } };
  ok(refuses("https://webflow.com/dashboard/sites/acme", "webflow").includes("Designer or dashboard") && refuses("acme.design.webflow.com", "webflow").includes("Designer"), "a Webflow Designer or dashboard link is refused, with what to use instead");
  ok(refuses("https://wordpress.com/home/acme.wordpress.com", "wordpress").includes("dashboard") && refuses("acme.wordpress.com", "wordpress") === "", "the WordPress.com dashboard is refused; a site on WordPress.com is not");
  ok(suggestName("https://acme.webflow.io") === "acme" && suggestName("https://acme.wordpress.com") === "acme", "a new repository is named after the site, without the builder's domain");
  ok(Object.values(BUILDERS).every((b) => b.name && b.kind && b.placeholder && b.hint && b.what && b.last && b.since && b.stamped), "every builder has all its words");
}

const newBlock = async (kind) => {
  await closeAll();
  await pill().getByRole("button", { name: "Add a block" }).click();
  await until(async () => (await button(kind).count()) === 1, `Add a block offers ${kind}`);
  if (kind === "Webflow site") await shot("kinds");
  await button(kind).click();
};
/** A picture of the page once it has stopped moving, when the test was given a folder for them. */
const shot = async (name) => { if (!shots) return; await wait(700); await page.screenshot({ path: join(shots, name + ".png") }); };
const typed = () => bar().locator('input[name="typed"]');
const files = (full) => mock.repos.get(full)?.files || {};

await scene("Adding a Webflow site and connecting it to a new repository", {}, async () => {
  await opened(8);
  await newBlock("Webflow site");
  await until(async () => (await typed().getAttribute("placeholder")) === "yoursite.webflow.io", "the form asks for a Webflow address");
  ok((await barText()).includes("not the Designer link"), "and says which address it wants");
  await typed().fill("https://webflow.com/dashboard/sites/acme");
  await button("Add").click();
  await until(async () => (await barText()).includes("Designer or dashboard link"), "the dashboard link is refused, in words");
  ok((await page.locator('.map > .card[data-b^="f:"]').count()) === 3, "and nothing is added");
  await typed().fill("acme.webflow.io");
  await button("Add").click();
  await until(async () => (await block("f:https://acme.webflow.io").count()) === 1, "the published address is added as a card");
  await until(async () => (await headTitle()) === "acme.webflow.io", "with its panel open");
  ok((await block("f:https://acme.webflow.io").innerText()).includes("Webflow"), "the card says Webflow");
  await shot("webflow-loose");
  await pbutton("Connect to a repository").click();
  await bar().getByRole("button", { name: /New repository/ }).click();
  await until(async () => (await bar().locator('input[name="repo-name"]').inputValue()) === "acme", "the new repository is named after the site");
  ok((await barText()).includes("Webflow site"), "the summary calls it a Webflow site");
  await button("Connect").click();
  await until(() => files("tester/acme")[".github/workflows/sync.yml"], "the repository gets the sync workflow", 12000);
  const cfg = JSON.parse(files("tester/acme")[".site.json"]);
  ok(cfg.source === "https://acme.webflow.io" && cfg.builder === "webflow", ".site.json names the site and says it is Webflow's");
  ok("tools/export.mjs" in files("tester/acme") && !("tools/project.mjs" in files("tester/acme")) && !("tools/react.mjs" in files("tester/acme")), "it gets the exporter, and not the two tools that only read Framer's output");
  await until(async () => (await barText()).includes("Connected"), "the island says it's connected");
  await button("Done").click();
  await until(async () => (await block("h:tester/acme").count()) === 1, "its hosting card appears");
  ok((await block("f:https://acme.webflow.io").count()) === 1 && (await block("f:https://acme.webflow.io").innerText()).includes("Webflow"), "and the site is still a Webflow block");
});

await scene("A WordPress site on its own domain", {}, async () => {
  await opened(8);
  await newBlock("WordPress site");
  await until(async () => (await typed().getAttribute("placeholder")) === "www.yoursite.com", "the form asks for the site's address");
  await typed().fill("wordpress.com/home/journal");
  await button("Add").click();
  await until(async () => (await barText()).includes("WordPress.com dashboard link"), "the WordPress.com dashboard is refused");
  await typed().fill("www.journal-example.com");
  await button("Add").click();
  const id = "f:https://www.journal-example.com";
  await until(async () => (await block(id).count()) === 1, "a site on its own domain is added");
  ok((await block(id).innerText()).includes("WordPress"), "as a WordPress block");
  await page.reload();
  await opened(9);
  await until(async () => (await block(id).count()) === 1 && (await block(id).innerText()).includes("WordPress"), "after a reload it is still a WordPress block, though its address doesn't say so");
  await openBlock(id);
  ok((await panelText()).includes("Not connected yet"), "its panel says it isn't connected yet");
  await shot("wordpress-loose");
  await pbutton("Connect to a repository").click();
  await bar().getByRole("button", { name: /tester\/blog/ }).click();
  await until(async () => (await barText()).includes("WordPress site"), "the summary calls it a WordPress site");
  await button("Connect").click();
  await until(() => files("tester/blog")[".site.json"], "connecting writes .site.json into the repository", 12000);
  const cfg = JSON.parse(files("tester/blog")[".site.json"]);
  ok(cfg.source === "https://www.journal-example.com" && cfg.builder === "wordpress", "which says the site is WordPress's");
  ok(!("tools/project.mjs" in files("tester/blog")) && !("tools/react.mjs" in files("tester/blog")) && "tools/export.mjs" in files("tester/blog"), "and the Framer-only tools are left out");
  await until(async () => (await barText()).includes("Connected"), "the island says it's connected");
  await button("Done").click();
  await page.reload();
  await opened(9);
  await until(async () => (await block(id).count()) === 1 && (await block(id).innerText()).includes("WordPress"), "connected, and after another reload, it is one WordPress block");
});

// As tools/export.mjs words them (export-report.json, "notes").
const NOTES = [
  "Forms on 2 pages (/contact, /pricing) still send to Webflow. Webflow may not accept them from another address: send a test one after the first sync, and use a form service of your own if it doesn't arrive.",
  "Site search (on /search) is answered by Webflow's hosting, so it finds nothing in the copy.",
];
await scene("A connected Webflow site", {
  prepare: (m) => {
    m.repos.set("tester/shop", m.repo("shop", {
      files: { ".site.json": siteJson("https://www.acme-shop.com", { builder: "webflow" }), "README.md": "x".repeat(100) },
      workflows: { "sync.yml": m.runsOf(m.run("schedule", 25, "shipped")) },
      pages: { status: "built", html_url: "https://tester.github.io/shop/" }, deployments: [{ created_at: iso(25) }],
    }));
    m.reports["https://tester.github.io/shop/"] = { pages: ["index.html", "pricing/index.html", "contact/index.html"], files: 61, mode: "static", exportedAt: iso(25), builder: "webflow", publish: { publishedAt: iso(40) }, notes: NOTES };
  },
}, async () => {
  await opened(9);
  const id = "f:https://www.acme-shop.com";
  await until(async () => (await block(id).count()) === 1 && (await block(id).innerText()).includes("Webflow"), "a repository whose .site.json says Webflow shows a Webflow block");
  await until(async () => (await block(id).innerText()).includes("Last publish"), "its card shows the last publish");
  ok(!(await block(id).innerText()).includes("CMS collections"), "and no CMS collections, which only Framer reports");
  await openBlock(id, "Publish");
  await until(async () => (await panelText()).includes("Published in Webflow"), "Publish says when it was published in Webflow");
  const text = await panelText();
  ok(/won't work in the copy/i.test(text) && NOTES.every((n) => text.includes(n)), "and lists what the exporter said won't work in the copy");
  ok(text.includes("3 pages") && !text.includes("CMS collection"), "with the pages and files it exported");
  await shot("webflow-publish");
  await openBlock("r:tester/shop", "Settings");
  await until(async () => (await panel().locator('input[name="max-pages"]').count()) === 1, "Settings has a page limit");
  const st = await panelText();
  ok(st.includes("Webflow site") && !st.includes("Design project") && (await panel().locator('input[name="api-key"]').count()) === 0, "it calls the address a Webflow site, and doesn't ask for a Framer project");
  await panel().locator('input[name="max-pages"]').fill("1200");
  await pbutton("Save").click();
  await until(() => JSON.parse(files("tester/shop")[".site.json"]).maxPages === 1200, "a page limit is saved in .site.json", 12000);
  ok(JSON.parse(files("tester/shop")[".site.json"]).builder === "webflow", "and the builder is kept");
  await wait(600);
  await panel().locator('input[name="max-pages"]').fill("");
  await pbutton("Save").click();
  await until(() => !("maxPages" in JSON.parse(files("tester/shop")[".site.json"])), "emptying it goes back to the usual limit", 12000);
});

await scene("A WordPress site whose repository doesn't say what made it", {
  prepare: (m) => {
    const checking = m.run("workflow_dispatch", 1, "running");
    checking.jobs = [{ name: "Check for changes", status: "in_progress", conclusion: null, started_at: iso(1), completed_at: null, steps: [] }];
    m.repos.set("tester/journal", m.repo("journal", {
      files: { ".site.json": siteJson("https://www.journal-example.com"), "README.md": "x".repeat(100) },
      workflows: { "sync.yml": m.runsOf(checking, m.run("schedule", 90, "shipped")) },
      pages: { status: "built", html_url: "https://tester.github.io/journal/" }, deployments: [{ created_at: iso(90) }],
    }));
    m.reports["https://tester.github.io/journal/"] = { pages: Array.from({ length: 12 }, (_, i) => `p${i}/index.html`), files: 140, mode: "static", exportedAt: iso(90), builder: "wordpress", publish: { publishedAt: iso(200) }, notes: ["Comment forms (on 5 pages) send to WordPress. Comments left there show in the copy after the next sync."] };
  },
}, async () => {
  await opened(9);
  const id = "f:https://www.journal-example.com";
  await until(async () => (await block(id).count()) === 1 && (await block(id).innerText()).includes("WordPress"), "what the last export found makes it a WordPress block");
  await until(async () => (await block(id).innerText()).includes("Last edit"), "its card shows the last edit, not a publish");
  await until(async () => (await page.locator(".screen").innerText()).includes("Checking WordPress"), "while a sync checks the site, it says Checking WordPress");
  ok(!(await page.locator(".screen").innerText()).includes("Checking Framer"), "and nothing says Framer");
  await openBlock(id, "Publish");
  await until(async () => (await panelText()).includes("Edited in WordPress"), "Publish says when it was last edited in WordPress");
  ok((await panelText()).includes("Comment forms (on 5 pages) send to WordPress"), "and what the exporter said about its comment forms");
  await shot("wordpress-publish");
  await openBlock("r:tester/journal", "Settings");
  await until(async () => (await panelText()).includes("WordPress site"), "Settings calls the address a WordPress site");
  ok(!(await panelText()).includes("Design project"), "and has no Framer project to add");
});

await finish();
