// What the browser tests share: the built app (_site) served from this machine, a
// Chromium to open it in, the in-memory GitHub from mock-github.mjs, and the words the
// tests are written in (bar, panel, block, openBlock, cable ...). A test file is a list
// of scenes; each scene gets its own browser context and its own mock.
// SITE=another build serves that one instead; ONLY="part of a name" runs matching scenes.

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { createMock } from "./mock-github.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = resolve(process.env.SITE || "_site"); // SITE=another build, to see these checks fail on it
/** A folder for screenshots, when the test was started with one. */
export const shots = process.argv[2];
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

export let failures = 0, passes = 0;
export const ok = (cond, what) => { if (cond) { passes++; console.log("  ok  ", what); } else { failures++; console.log("  FAIL", what); } };
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
export const siteJson = (url, extra = {}) => JSON.stringify({ source: url, connectedAt: iso(9000), version: 2, ...extra }, null, 2);

const browser = await chromium.launch();
const errors = [];
export let page, mock;

export async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return ok(true, what); } catch {} await wait(100); }
  ok(false, what);
  try { console.log("   view:", await page.evaluate(() => `${document.body.dataset.view} panel=${document.body.dataset.panel}`), "| bar:", (await barText()).replace(/\s+/g, " ").slice(0, 200)); } catch {}
  if (shots) await page.screenshot({ path: join(shots, `fail-${failures}.png`) });
}
export async function settled() {
  let last = "";
  for (let i = 0; i < 30; i++) {
    const now = await page.evaluate(() => document.querySelector(".world")?.style.transform + [...document.querySelectorAll(".map > .card")].map((b) => b.style.left + b.style.top + b.className).join());
    if (now === last) return;
    last = now; await wait(150);
  }
}
export const bar = () => page.locator(".island .inner:not(.leave)");
export const barText = () => bar().innerText();
export const pill = () => page.locator(".island .pill");
export const panel = () => page.locator(".panel");
export const panelText = () => panel().innerText();
export const barView = () => page.evaluate(() => document.body.dataset.view);
export const panelView = () => page.evaluate(() => document.body.dataset.panel);
export const block = (id) => page.locator(`.map > .card[data-b="${id}"]`);
export const button = (name) => bar().getByRole("button", { name, exact: true });
export const pbutton = (name) => panel().getByRole("button", { name, exact: true });
export const door = (name) => panel().getByRole("button", { name: new RegExp(`^${name}:`) });
export const headTitle = () => panel().locator(".p-hd .title").innerText();
export const fold = async () => { for (let i = 0; i < 3 && (await barView()) !== "pill"; i++) { await page.keyboard.press("Escape"); await wait(250); } };
export const closeAll = async () => { await fold(); for (let i = 0; i < 3 && (await panelView()); i++) { await page.keyboard.press("Escape"); await wait(250); } };
export const clickBlock = async (id) => {
  await closeAll();
  await settled();
  let b = await block(id).boundingBox();
  if (b.y < 70 || b.y + 40 > page.viewportSize().height - 70 || b.x < 0 || b.x + b.width > page.viewportSize().width) { await page.keyboard.press("f"); await wait(900); await settled(); b = await block(id).boundingBox(); }
  await page.mouse.click(b.x + Math.min(60, b.width / 2), b.y + Math.min(20, b.height / 2));
};
export const openSection = async (name) => {
  await until(async () => (await door(name).count()) === 1, `the overview has a ${name} doorway`);
  await door(name).click();
  await until(async () => (await headTitle()) === name && (await pbutton("Back").count()) === 1, `${name} opens in the panel`);
};
export const openBlock = async (id, section) => {
  await clickBlock(id);
  await until(async () => (await panelView()) === "overview" && (await panel().locator(".p-row.door").count()) >= 1, `${id}'s overview in the panel`);
  if (section) await openSection(section);
};
/** The canvas with its first cards on it, and the scan finished. */
export const opened = async (n = 4) => { await until(async () => (await page.locator(".map > .card").count()) >= n && !(await barText()).includes("Looking through"), "Bridge opens on the canvas", 15000); await settled(); };
/** Drag block a's out port onto block b. */
export const cable = async (a, b) => {
  const port = await block(a).locator(".port.out").boundingBox(), target = await block(b).boundingBox();
  await page.mouse.move(port.x + port.width / 2, port.y + port.height / 2);
  await page.mouse.down();
  await page.mouse.move(port.x + 60, port.y + 20, { steps: 5 });
  await page.mouse.move(target.x + Math.min(60, target.width / 2), target.y + Math.min(20, target.height / 2), { steps: 8 });
  await page.mouse.up();
};

/**
 * One situation. storage: what the browser already holds (a token unless token: false);
 * prepare(mock): change GitHub before Bridge opens.
 */
const only = process.env.ONLY;
export async function scene(name, { viewport = { width: 1440, height: 900 }, storage = {}, token = true, prepare } = {}, fn) {
  if (only && !name.includes(only)) return;
  console.log(name);
  mock = createMock();
  prepare?.(mock);
  const context = await browser.newContext({ viewport });
  await mock.install(context);
  const seed = { ...(token ? { "framer-bridge:token": "ghp_test" } : {}), ...storage };
  await context.addInitScript((kv) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  }, seed);
  page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|503|net::ERR/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
  try {
    await page.goto(base);
    await fn();
  } catch (e) {
    ok(false, `${name} stopped: ${e.message.split("\n")[0]}`);
    if (shots) await page.screenshot({ path: join(shots, `stopped-${failures}.png`) }).catch(() => {});
  }
  await context.close();
}
export const PRO = { id: "pro", name: "Claude · Pro", trigger: "@claude", repos: [] };
export const systems = (o) => ({ data: [], wires: [], sizes: {}, ai: [], ...o });


/** After the last scene: no errors in any page, the totals, and the exit code. */
export async function finish() {
  ok(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join(" | ") : ""}`);
  await browser.close();
  server.close();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
