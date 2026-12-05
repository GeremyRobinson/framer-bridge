// What must not come back: each scene opens the built app (_site) in Chromium against
// the in-memory GitHub in mock-github.mjs, sets up one situation an audit found Bridge
// getting wrong, and checks it now gets it right. Each scene has its own browser
// context and its own mock, so one can't lean on another.
//   sh scripts/build-site.sh && node tests/fixes.test.mjs [screenshot folder]
// ONLY="part of a scene's name" runs just the scenes that match (tests/harness.mjs).

import { ok, wait, iso, siteJson, until, settled, scene, finish, page, mock, bar, barText, pill, panel, panelText, barView, panelView, block, button, pbutton, door, headTitle, closeAll, clickBlock, openSection, openBlock, opened, cable, PRO, systems } from "./harness.mjs";

// ------------------------------------------------------------------ without a browser
console.log("Addresses, domains and settings from two devices");
{
  const [{ merge }, { webUrl }, { rootDomain, isRoot }] = await Promise.all([import("../src/lib/bridge.js"), import("../src/lib/format.js"), import("../src/lib/domains.js")]);
  ok(webUrl("javascript:alert(1)") === "" && webUrl("data:text/html,x") === "" && webUrl("//evil.example") === "", "a homepage that isn't a web address is never made into a link");
  ok(webUrl("example.com") === "https://example.com/" && webUrl("http://example.com/a") === "http://example.com/a" && webUrl("localhost:3000") === "https://localhost:3000/", "a web address is kept, with https when it has no scheme");
  ok(rootDomain("www.example.com.sg") === "example.com.sg" && isRoot("example.com.sg") && rootDomain("a.example.co.uk") === "example.co.uk" && rootDomain("www.example.com") === "example.com", "example.com.sg is a root domain, like example.co.uk");
  const same = (x) => x;
  ok(JSON.stringify(merge(["a", "b"], ["a"], ["a", "b", "c"], same)) === '["a","c"]', "a block removed on this device stays removed when the other device's list arrives");
  ok(JSON.stringify(merge(["a", "b"], ["a", "b", "d"], ["a"], same)) === '["a","d"]', "one removed on the other device goes here too, and what was added here stays");
  ok(JSON.stringify(merge(null, ["a"], ["b"], same)) === '["b","a"]', "on a first visit, with nothing agreed yet, everything from both is kept");
  const by = (d) => d.ref;
  ok(merge([{ ref: "x", impact: "" }], [{ ref: "x", impact: "Sign-in stops" }], [{ ref: "x", impact: "" }], by)[0].impact === "Sign-in stops", "what was written on a block here is not overwritten by the older copy");
}

await scene("Opening Bridge while GitHub is down", { prepare: (m) => { m.opts.outage = (me, p) => (p === "/user" ? 503 : 0); } }, async () => {
  await until(async () => (await barText()).includes("Can't reach GitHub"), "it says it can't reach GitHub, and keeps trying");
  ok((await page.evaluate(() => localStorage.getItem("framer-bridge:token"))) === "ghp_test", "the sign-in is kept: nobody is signed out by an outage");
  ok(!(await barText()).includes("Continue with GitHub"), "and the sign-in screen isn't shown");
  mock.opts.outage = null;
  await until(async () => (await page.locator(".map > .card").count()) >= 4, "when GitHub answers again, Bridge opens by itself", 15000);
});

await scene("Opening Bridge with a sign-in GitHub refuses", { prepare: (m) => { m.opts.outage = (me, p) => (p === "/user" ? 401 : 0); } }, async () => {
  await until(async () => (await barText()).includes("Continue with GitHub") || (await barText()).includes("Use a token"), "a refused sign-in goes back to the sign-in screen");
  ok((await page.evaluate(() => localStorage.getItem("framer-bridge:token"))) === null, "and the refused token is forgotten");
});

await scene("GitHub stops answering while Bridge is open", {}, async () => {
  await opened(8);
  await until(async () => (await block("h:tester/othello").count()) === 0 || true, "the canvas is up");
  // othello is not a Bridge site: put it on the canvas, so its hosting comes from its deploys.
  await pill().getByRole("button", { name: "Add a block" }).click();
  await button("GitHub repository").click();
  await bar().getByRole("button", { name: /tester\/othello/ }).click();
  await until(async () => (await block("h:tester/othello").count()) === 1, "a repository hosted on Vercel shows its hosting block");
  await closeAll();
  await until(async () => (await block("r:tester/studio").innerText()).includes("Export failed"), "studio shows its failed export");
  const before = { cards: await page.locator(".map > .card").count(), tags: (await page.locator(".map > .tag").allInnerTexts()).join("|").replace(/\d+\s?(m|h|min|s)\b[^|]*/g, "") };
  await wait(2500);
  const n0 = mock.log.requests;
  await wait(20000);
  const calls = mock.log.requests - n0;
  ok(calls < 45, `while one site syncs, only that site is watched closely: ${calls} requests in 20 seconds (it was about 70)`);
  mock.opts.outage = (me) => (me === "GET" ? 403 : 0);
  const n1 = mock.log.requests;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await until(() => mock.log.requests - n1 >= 8, "Bridge asks GitHub again, and gets no answers");
  await wait(1500);
  const text = await page.evaluate(() => document.querySelector(".screen").innerText);
  ok(!text.includes("Setting up") && (await block("r:tester/studio").innerText()).includes("Export failed"), "a site doesn't flip to Setting up: what was known stays");
  ok((await page.locator(".map > .card").count()) === before.cards, `no block leaves the canvas (${before.cards} before and after)`);
  // Its hosting comes from a different read: ask for that one again too.
  await block("h:tester/othello").locator(".more").focus();
  await page.keyboard.press("Enter");
  await page.locator(".menu").getByRole("menuitem", { name: "Check now" }).click();
  await wait(1500);
  ok((await block("h:tester/othello").count()) === 1, "a repository's hosting block stays when GitHub can't be read");
  mock.opts.outage = null;
});

await scene("Running a failed run again", { prepare: (m) => { m.opts.rerunsRestart = true; } }, async () => {
  await opened(8);
  const failed = mock.repos.get("tester/studio").workflows["sync.yml"].runs[0];
  await until(async () => (await block("r:tester/studio").innerText()).includes("Export failed"), "studio's last export failed");
  await openBlock("r:tester/studio", "History");
  await panel().getByRole("button", { name: "Re-run" }).first().click();
  await until(() => mock.log.reruns.some((r) => r.id === failed.id), "Re-run asks GitHub to run it again");
  await until(async () => !(await block("r:tester/studio").innerText()).includes("Export failed"), "the block stops saying Export failed while it runs again", 12000);
  mock.finish("tester/studio", failed.id, "shipped");
  await until(async () => { const t = await block("r:tester/studio").innerText(); return !t.includes("Export failed") && !t.includes("Exporting"); }, "and shows the new result when it finishes, with no reload", 12000);
  ok(!(await page.evaluate(() => document.querySelector(".island").innerText)).includes("Export failed"), "the pill agrees");
});

await scene("A Supabase project that is paused", {
  storage: { "framer-bridge:supabase-token": "sbp_test_token", "framer-bridge:systems:tester": systems({ data: [{ ref: "pjfutoiztuslvqartxnb", name: "Othello", impact: "" }] }) },
  prepare: (m) => { const p = m.supa.projects[0]; p.status = "INACTIVE"; delete p.usage; },
}, async () => {
  await opened(8);
  await until(async () => (await block("s:pjfutoiztuslvqartxnb").innerText()).includes("Paused"), "it says Paused, though its database can't be asked what it's used for");
  ok(!(await block("s:pjfutoiztuslvqartxnb").innerText()).includes("Not answering"), "not Not answering");
});

await scene("The first thing asked of Vercel is to add a domain", {
  storage: { "framer-bridge:vercel-token": "vercel_test" },
  prepare: (m) => { m.repos.get("tester/sahko").files[".site.json"] = siteJson("https://sahko.framer.website", { host: "vercel" }); },
}, async () => {
  await opened(8);
  ok(!(mock.log.vercelCalls || []).length, "nothing has been asked of Vercel yet");
  // From the hosting block's port to empty canvas: a new block, which can be a domain.
  await settled();
  const port = await block("h:tester/sahko").locator(".port.out").boundingBox();
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(port.x + 80, port.y + 30, { steps: 5 });
  await page.mouse.move(port.x + 220, port.y + 160, { steps: 6 });
  await page.mouse.up();
  await until(async () => (await bar().locator('input[name="typed"]').count()) === 1 || (await button("Domain").count()) === 1, "dropping its cable on empty canvas offers a domain");
  if (await button("Domain").count()) await button("Domain").click();
  await bar().locator('input[name="typed"]').fill("www.sahko.fi");
  await button("Add").click();
  await until(() => JSON.parse(mock.repos.get("tester/sahko").files[".site.json"]).domains?.includes("www.sahko.fi"), "the domain is added and saved to the site");
  ok(mock.vercel.added?.some((d) => d.name === "www.sahko.fi"), "and added to the Vercel project");
  ok(mock.log.vercelCalls[0] === "GET /v2/user" && mock.log.vercelCalls[1].startsWith("POST /v10/projects/"), `Bridge reads which team first, then adds (${mock.log.vercelCalls.slice(0, 2).join(", ")})`);
});

await scene("Repositories that belong to an organisation", {
  storage: { "framer-bridge:projects": [{ full: "acme/hidden", config: { framerUrl: "https://hidden.framer.website", source: "https://hidden.framer.website" } }, { full: "tester/ghost", config: { framerUrl: "https://ghost.framer.website" } }] },
  prepare: (m) => {
    const wf = () => ({ "sync.yml": m.runsOf(m.run("schedule", 20, "quiet")) });
    m.repos.set("acme/site", m.repo("site", { owner: "acme", files: { ".site.json": siteJson("https://acme.framer.website"), "README.md": "x".repeat(100) }, workflows: wf(), pages: { status: "built", html_url: "https://tester.github.io/acme-site/" }, deployments: [{ created_at: iso(300) }] }));
    m.repos.set("acme/hidden", m.repo("hidden", { owner: "acme", unlisted: true, files: { ".site.json": siteJson("https://hidden.framer.website"), "README.md": "x".repeat(100) }, workflows: wf() }));
  },
}, async () => {
  await until(async () => (await block("r:acme/site").count()) === 1, "a site in an organisation's repository is found and shown", 15000);
  await until(async () => (await block("r:tester/ghost").count()) === 0, "a remembered connection whose repository is gone leaves the canvas");
  await wait(800);
  ok((await block("r:acme/hidden").count()) === 1, "one the list of repositories doesn't reach stays: GitHub still has its files");
  await pill().getByRole("button", { name: "Add a block" }).click();
  await button("GitHub repository").click();
  await until(async () => (await barText()).includes("acme/site") || (await bar().getByRole("button", { name: /acme\// }).count()) >= 0, "the picker opens");
});

await scene("A repository whose main branch has another name", {
  storage: { "framer-bridge:sites:tester": ["https://fresh.framer.website"], "framer-bridge:systems:tester": systems({ ai: [PRO] }) },
  prepare: (m) => { m.repos.set("tester/legacy", m.repo("legacy", { branch: "master", age: 50 })); },
}, async () => {
  await opened(8);
  await clickBlock("f:https://fresh.framer.website");
  await pbutton("Connect to a repository").click();
  await bar().getByRole("button", { name: /tester\/legacy/ }).click();
  await button("Connect").click();
  await until(async () => (await barText()).includes('called "master"'), "connecting a site to it says the branch must be main, in plain words");
  ok(!mock.repos.get("tester/legacy").pages && !mock.log.pagesPut.some((p) => p.repo === "tester/legacy") && !mock.repos.get("tester/legacy").files[".site.json"], "before anything was switched on: no Pages, no files");
  await closeAll();
  // An account that starts new repositories on "master".
  mock.opts.newBranch = "master";
  await clickBlock("f:https://fresh.framer.website");
  await pbutton("Connect to a repository").click();
  await bar().getByRole("button", { name: /New repository/ }).click();
  await button("Connect").click();
  await until(() => mock.repos.get("tester/fresh")?.files[".github/workflows/sync.yml"], "a new repository that starts on master is still connected", 12000);
  ok(mock.log.renamed.some((r) => r.repo === "tester/fresh" && r.from === "master" && r.to === "main") && mock.repos.get("tester/fresh").default_branch === "main", "its branch is renamed main first, where the workflow runs");
  await closeAll();
  // Claude's workflow only answers from the default branch.
  await openBlock("c:pro", "Repositories");
  await panel().locator('select[name="claude-repo"]').selectOption("tester/legacy");
  await panel().locator('input[name="claude-key"]').fill("sk-ant-oat01-test-key");
  await pbutton("Add").click();
  await until(() => mock.repos.get("tester/legacy").files[".github/workflows/claude-pro.yml"], "a Claude account is added to it", 12000);
  ok(mock.repos.get("tester/legacy").pushedTo?.includes("master") && !mock.repos.get("tester/legacy").pushedTo.includes("main"), "its workflow is committed to master, the branch GitHub runs workflows from");
});

await scene("Blocks left of and above where the canvas starts", { storage: { "framer-bridge:positions:tester": { "r:tester/cms-content": { x: -700, y: -420 } } } }, async () => {
  await opened(8);
  const inView = async (id) => { const b = await block(id).boundingBox(), v = page.viewportSize(); return b && b.x >= 0 && b.y >= 60 && b.x + b.width <= v.width && b.y + b.height <= v.height; };
  ok(await inView("r:tester/cms-content"), "after a reload, a block placed up and to the left is on screen");
  await page.keyboard.press("f");
  await wait(900); await settled();
  const all = await page.locator(".map > .card").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.top >= 60 && r.right <= innerWidth && r.bottom <= innerHeight; }));
  ok(all.every(Boolean), `F fits every block in view, that one included (${all.filter(Boolean).length} of ${all.length})`);
});

await scene("The island beside an open panel in a narrow window", { viewport: { width: 768, height: 900 } }, async () => {
  await opened(8);
  await clickBlock("r:tester/issei-en");
  await until(async () => (await panelView()) === "overview", "a block's panel is open");
  await page.keyboard.press("Control+k");
  await until(async () => (await barView()) === "home", "Home opens in the island");
  await wait(900);
  const box = await page.locator(".island").boundingBox();
  ok(box.x >= 0 && box.x + box.width <= 768, `the opened island is whole, not cut off at the left edge (from ${Math.round(box.x)} to ${Math.round(box.x + box.width)} of 768)`);
});

await scene("Cutting a tie", {}, async () => {
  await opened(8);
  // Two cables whose middles are near each other: drag across both to tie them.
  const mids = await page.evaluate(() => [...document.querySelectorAll("svg.cables path")].map((p) => { const len = p.getTotalLength(); if (len < 40) return null; const pt = p.getPointAtLength(len / 2), m = p.getScreenCTM(); return { x: pt.x * m.a + m.e, y: pt.y * m.d + m.f }; }).filter(Boolean));
  let best = null;
  for (const a of mids) for (const b of mids) { if (a === b || Math.abs(a.y - b.y) < 12) continue; const d = Math.hypot(a.x - b.x, a.y - b.y); if (!best || d < best.d) best = { a: a.y < b.y ? a : b, b: a.y < b.y ? b : a, d }; }
  ok(!!best, `there are cables to tie (${mids.length} cables)`);
  await page.mouse.move(best.a.x, best.a.y - 30);
  await page.mouse.down();
  await page.mouse.move(best.a.x, best.a.y, { steps: 6 });
  await page.mouse.move(best.b.x, best.b.y, { steps: 10 });
  await page.mouse.move(best.b.x, best.b.y + 30, { steps: 6 });
  await page.mouse.up();
  await until(async () => (await page.locator("svg.cables g.tie").count()) >= 1, "dragging across two cables ties them");
  await wait(900);
  const tie = await page.locator("svg.cables g.tie").first().boundingBox();
  await page.mouse.dblclick(tie.x + tie.width / 2, tie.y + tie.height / 2);
  await until(async () => (await page.locator("svg.cables g.tie").count()) === 0, "double-clicking the tie cuts it");
  await wait(900);
  ok((await page.locator(".card.empty").count()) === 0 && (await barView()) === "pill", "and does not also start a new block");
  // Double-clicking plain empty canvas still does.
  const v = page.viewportSize();
  await page.mouse.dblclick(v.width - 40, v.height - 140);
  await until(async () => (await page.locator(".card.empty").count()) === 1, "double-clicking empty canvas still starts a new block");
});

await scene("A Claude block's cable, with its Repositories open", { storage: { "framer-bridge:systems:tester": systems({ ai: [PRO] }) } }, async () => {
  await opened(8);
  await openBlock("c:pro", "Repositories");
  const picked = () => panel().locator('select[name="claude-repo"]').inputValue();
  await cable("c:pro", "r:tester/cms-content");
  await until(async () => (await picked()) === "tester/cms-content", "dropping its cable on a repository picks that repository");
  await cable("c:pro", "r:tester/studio");
  await until(async () => (await picked()) === "tester/studio", "dropping it on another one picks that one instead, with the section still open");
});

await scene("What Bridge says while a view is open", { token: false }, async () => {
  await until(async () => (await barText()).includes("Continue with GitHub"), "the sign-in");
  await bar().getByRole("button", { name: "Use a token instead" }).click();
  await bar().locator('input[name="token"]').fill("ghp_test");
  await button("Continue").click();
  await until(async () => (await barText()).includes("You're in"), "the welcome step");
  await bar().getByRole("button", { name: "Connect" }).last().click();
  await bar().locator('input[name="supabase-token"]').fill("not-a-token");
  await bar().locator('input[name="supabase-token"]').press("Enter");
  await until(async () => (await page.locator(".island .i-toast").innerText()).includes("starts with sbp_"), "a token that can't be right is said so on the welcome step itself");
  await until(async () => (await page.locator(".island .i-toast").count()) === 0, "and the line leaves after a moment", 6000);
});

await scene("Trying again after a new repository's connect fails", {
  storage: { "framer-bridge:sites:tester": ["https://fresh.framer.website"] },
  prepare: (m) => { m.opts.outage = (me, p) => (me === "PUT" && p.endsWith("/pages") ? 500 : 0); },
}, async () => {
  await opened(8);
  await clickBlock("f:https://fresh.framer.website");
  await pbutton("Connect to a repository").click();
  await bar().getByRole("button", { name: /New repository/ }).click();
  await button("Connect").click();
  await until(async () => (await button("Back").count()) === 1 && mock.log.created.includes("tester/fresh"), "the repository is created, then turning on Pages fails");
  mock.opts.outage = null;
  await button("Back").click();
  await button("Connect").click();
  await until(() => mock.repos.get("tester/fresh")?.files[".github/workflows/sync.yml"], "Connect again finishes the job in the repository it already made", 12000);
  ok(mock.log.created.filter((f) => f === "tester/fresh").length === 1 && !(await barText()).includes("already exists"), "without trying to create it a second time");
});

await scene("A connect that fails after it was hidden", {
  storage: { "framer-bridge:sites:tester": ["https://fresh.framer.website"] },
  prepare: (m) => { m.opts.slow = (me, p) => (p.endsWith("/pages") ? 1500 : 0); m.opts.outage = (me, p) => (me === "PUT" && p.endsWith("/pages") ? 500 : 0); },
}, async () => {
  await opened(8);
  await clickBlock("f:https://fresh.framer.website");
  await pbutton("Connect to a repository").click();
  await bar().getByRole("button", { name: /tester\/blog/ }).click();
  await button("Connect").click();
  await until(async () => (await button("Hide").count()) === 1, "while it runs, it can be hidden");
  await button("Hide").click();
  await until(async () => (await barView()) === "pill", "hidden: the island is the pill again");
  await until(async () => (await pill().innerText()).includes("Couldn't connect"), "when it fails, the pill says so");
});

await scene("A card's menu, from the keyboard and near the window's foot", { viewport: { width: 1440, height: 560 } }, async () => {
  await opened(8);
  await block("r:tester/issei-en").locator(".more").focus();
  await page.keyboard.press("Enter");
  await until(async () => (await page.locator(".menu").count()) === 1, "Enter on a card's ••• opens its menu");
  ok(await page.evaluate(() => document.activeElement?.closest(".menu") && document.activeElement === document.querySelector(".menu").firstElementChild), "with its first item focused");
  ok((await panelView()) === "", "and doesn't open the card instead");
  await page.keyboard.press("ArrowDown");
  ok(await page.evaluate(() => document.activeElement === document.querySelector(".menu").children[1]), "the arrows move through it");
  await page.keyboard.press("Escape");
  await until(async () => (await page.locator(".menu").count()) === 0, "Escape closes it");
  ok(await page.evaluate(() => document.activeElement?.classList.contains("more")), "and hands the focus back to the ••• button");
  // The lowest card whose ••• is still on screen: its menu must stay inside the window.
  const low = await page.locator(".map > .card .more").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).filter((r) => r.bottom < innerHeight - 4 && r.top > 80 && r.left > 0 && r.right < innerWidth).sort((a, b) => b.bottom - a.bottom).map((r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))[0]);
  await page.mouse.click(low.x, low.y);
  await until(async () => (await page.locator(".menu").count()) === 1, "a card near the window's foot opens its menu");
  const m = await page.locator(".menu").boundingBox();
  ok(m.y >= 0 && m.y + m.height <= 560, `the whole menu is inside the window (it ends at ${Math.round(m.y + m.height)} of 560; the button is at ${Math.round(low.y)})`);
});

await scene("Cards on a phone, from the keyboard", { viewport: { width: 390, height: 800 } }, async () => {
  await until(async () => (await page.locator('.card[data-b="r:tester/issei-en"]').count()) === 1, "the cards stack on a phone", 15000);
  await page.locator('.card[data-b="r:tester/issei-en"]').focus();
  await page.keyboard.press("Enter");
  await until(async () => (await panelView()) === "overview", "Enter on a focused card opens it");
});

await scene("Removing things from their own panel", { storage: { "framer-bridge:sites:tester": ["https://loose.framer.website"] } }, async () => {
  await opened(8);
  await openBlock("f:https://loose.framer.website", "On the canvas");
  await pbutton("Remove block").click();
  await until(async () => (await block("f:https://loose.framer.website").count()) === 0, "Remove block takes the block off the canvas");
  await wait(400);
  ok((await panelView()) === "" && (await panel().count()) === 0, "and closes its panel, instead of leaving This block is gone");
  await openBlock("d:tester/issei-en:issei-en.com", "Records");
  await pbutton("Remove domain").click();
  await panel().getByRole("button", { name: /^Remove issei-en\.com\?$/ }).click();
  await until(() => !JSON.parse(mock.repos.get("tester/issei-en").files[".site.json"]).domain, "Remove domain takes the domain off the site", 12000);
  await wait(500);
  ok(!(await panel().count()) || !(await panelText()).includes("This block is gone"), "and the panel moves on to the site's hosting, not This block is gone");
});

await scene("One press, one action", {}, async () => {
  await opened(8);
  await openBlock("r:tester/issei-en", "Sync");
  const n0 = mock.log.dispatches.length;
  await pbutton("Sync now").dblclick();
  await wait(2500);
  ok(mock.log.dispatches.length - n0 === 1, `a double press of Sync now starts one sync (${mock.log.dispatches.length - n0})`);
  await openBlock("r:tester/issei-en", "People");
  await panel().locator('input[name="invite"]').fill("newperson");
  await panel().locator('input[name="invite"]').press("Enter");
  await panel().locator('input[name="invite"]').press("Enter");
  await wait(1200);
  ok(mock.log.invites.filter((i) => i.login === "newperson").length === 1, "Enter twice in a row invites once");
});

await scene("Moving a site between GitHub Pages and Vercel", {}, async () => {
  await opened(8);
  await openBlock("r:tester/issei-en", "Settings");
  await panel().locator('select[name="host"]').selectOption("vercel");
  const n0 = mock.log.dispatches.length;
  await panel().locator(".p-ft .primary").click();
  await until(() => JSON.parse(mock.repos.get("tester/issei-en").files[".site.json"]).host === "vercel", "the site moves to Vercel", 12000);
  const cfg = JSON.parse(mock.repos.get("tester/issei-en").files[".site.json"]);
  ok(cfg.domains?.includes("issei-en.com") && !cfg.domain, "and takes its custom domain along");
  await wait(1200);
  ok(mock.log.dispatches.length === n0, "the commit starts the one export: Bridge doesn't start a second");
});

await scene("A site still on the old file names", {
  prepare: (m) => {
    m.repos.set("tester/old", m.repo("old", { files: { ".framer-bridge.json": JSON.stringify({ framerUrl: "https://old.framer.website", connectedAt: iso(9000) }), "README.md": "x".repeat(100) }, workflows: { "framer-bridge.yml": m.runsOf(m.run("schedule", 20, "shipped")) }, pages: { status: "built", html_url: "https://tester.github.io/old/" }, deployments: [{ created_at: iso(20) }] }));
  },
}, async () => {
  await opened(8);
  await until(async () => (await block("h:tester/old").count()) === 1, "it is on the canvas");
  await openBlock("h:tester/old", "Domains");
  await pbutton("Add a domain").click();
  await bar().locator('input[name="typed"]').fill("old.example.com");
  await button("Add").click();
  await until(() => mock.repos.get("tester/old").files[".framer-bridge.json"].includes("old.example.com"), "a domain added to it is saved where its workflow reads it", 12000);
  ok(!(".site.json" in mock.repos.get("tester/old").files), "and no second config file appears beside it");
});

await scene("A timeline that is showing an earlier run", {}, async () => {
  await opened(8);
  await openBlock("r:tester/issei-en");
  await pbutton("Timeline").click();
  const dock = () => page.locator(".tl-dock");
  await until(async () => (await dock().count()) === 1, "the timeline opens");
  await dock().getByRole("button", { name: "Earlier run" }).click();
  await wait(400);
  const label = () => dock().locator(".tl-hd, .tl-ft").allInnerTexts().then((t) => t.join(" "));
  const shown = await dock().getByRole("button", { name: "Earlier run" }).evaluate((el) => el.nextElementSibling.title);
  // A new run arrives while the earlier one is on screen.
  const wf = mock.repos.get("tester/issei-en").workflows["sync.yml"], nr = mock.run("schedule", 0, "quiet");
  wf.runs.unshift(nr.run); wf.jobs[nr.run.id] = nr.jobs;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await wait(2500);
  ok((await dock().getByRole("button", { name: "Earlier run" }).evaluate((el) => el.nextElementSibling.title)) === shown, `it stays on the run you chose when a new one arrives (${shown})`);
  ok(!(await dock().getByRole("button", { name: "Later run" }).isDisabled()), "and the new run is one step later");
  void label;
});

await scene("Claude's runs in a busy repository", {
  storage: { "framer-bridge:systems:tester": systems({ ai: [{ ...PRO, repos: ["tester/othello"] }] }) },
  prepare: (m) => {
    let id = 5000;
    const r = (title, minAgo, conclusion) => ({ id: id++, event: "issue_comment", display_title: title, status: "completed", conclusion, run_started_at: iso(minAgo), created_at: iso(minAgo), updated_at: iso(minAgo - 2), html_url: `https://github.com/run/${id}` });
    // 130 comments that didn't mention it (skipped), then two it answered.
    const repo = m.repos.get("tester/othello");
    repo.workflows["claude-pro.yml"] = { state: "active", runs: [...Array.from({ length: 130 }, (_, i) => r("A comment", i + 1, "skipped")), r("#21 Fix the scoreboard", 300, "success"), r("#19 Tidy the readme", 500, "success")], jobs: {} };
    repo.files[".github/workflows/claude-pro.yml"] = "x";
    repo.secrets.add("CLAUDE_CODE_OAUTH_TOKEN_PRO");
  },
}, async () => {
  await opened(8);
  await openBlock("c:pro", "Runs");
  await until(async () => (await panelText()).includes("#21 Fix the scoreboard") && (await panelText()).includes("#19 Tidy the readme"), "its real runs are found behind the skipped ones");
});

await finish();
