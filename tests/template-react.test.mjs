// Runs the React rebuild (template/react.mjs) on a small exported site written here,
// compiles every file it generates and builds the project with this repository's own
// Vite. Covers: attribute values with quotes in them, pages named like the app's own
// parts, a file too large for GitHub, and a page's address after a refresh.
//   node tests/template-react.test.mjs
//
// react.mjs parses HTML with parse5, which it installs on first use. Where that has
// already happened the real parser is used; otherwise a small stand-in written below,
// so the test never touches the network.

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, truncate, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { transform } from "esbuild";

let failures = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log("  ok  ", what); } else { failures++; console.log("  FAIL", what); } };
const run = (args, cwd, env = {}) => new Promise((done) => execFile(process.execPath, args, { cwd, env: { ...process.env, ...env } }, (err, stdout, stderr) => done({ code: err ? err.code ?? 1 : 0, out: stdout + stderr })));
const put = async (file, data) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, data); };

const tool = resolve("template/react.mjs");
const work = await mkdtemp(join(tmpdir(), "bridge-react-"));

// ---------------------------------------------------------------- the parser

const real = ["parse5/dist/index.js", "acorn/dist/acorn.mjs", "acorn-walk/dist/walk.mjs"].every((f) => existsSync(join(tmpdir(), "site-react-deps", "node_modules", f)));
const env = {};
if (!real) {
  // Enough of parse5's tree for well-formed markup: elements, attributes, text.
  const deps = join(work, "tmp", "site-react-deps", "node_modules");
  await put(join(deps, "parse5", "package.json"), `{"type":"module"}`);
  await put(join(deps, "parse5", "dist", "index.js"), `
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const decode = (s) => s.replace(/&(quot|amp|lt|gt|#39);/g, (m, e) => ({ quot: '"', amp: "&", lt: "<", gt: ">", "#39": "'" })[e]);
export function parse(html) {
  const doc = { nodeName: "#document", childNodes: [] };
  const stack = [doc];
  for (const m of html.matchAll(/<!--[\\s\\S]*?-->|<![^>]*>|<\\/([a-z0-9]+)\\s*>|<([a-z0-9]+)((?:\\s+[^\\s=>\\/]+(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?)*)\\s*\\/?>|[^<]+/gi)) {
    if (m[0].startsWith("<!")) continue;
    if (m[1]) { while (stack.length > 1 && stack.pop().tagName !== m[1].toLowerCase()); continue; }
    if (!m[2]) { stack.at(-1).childNodes.push({ nodeName: "#text", value: decode(m[0]) }); continue; }
    const tagName = m[2].toLowerCase();
    const attrs = [...m[3].matchAll(/([^\\s=>\\/]+)(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?/g)].map((a) => ({ name: a[1].toLowerCase(), value: decode(a[2] ?? a[3] ?? a[4] ?? "") }));
    const node = { nodeName: tagName, tagName, attrs, childNodes: [], namespaceURI: "http://www.w3.org/1999/xhtml" };
    stack.at(-1).childNodes.push(node);
    if (!VOID.has(tagName)) stack.push(node);
  }
  return doc;
}
`);
  // Only read when the project has code components, and this one has none.
  await put(join(deps, "acorn", "dist", "acorn.mjs"), "export const parse = () => { throw new Error('not in this test'); };\n");
  await put(join(deps, "acorn-walk", "dist", "walk.mjs"), "export const simple = () => {}, ancestor = () => {};\n");
  Object.assign(env, { TMPDIR: join(work, "tmp"), TEMP: join(work, "tmp"), TMP: join(work, "tmp") });
}
console.log(real ? "Parsing with parse5" : "Parsing with the test's stand-in for parse5 (the real one isn't installed on this machine)");

// ---------------------------------------------------------------- the exported site

const html = (title, body) => `<!doctype html><html><head><title>${title}</title><style data-page-css>.x{color:red}</style></head><body><div id="main">${body}</div></body></html>`;
const pages = {
  "index.html": html("Home", `<img src="/repo/assets/media/a.png" alt='The "old" mill'><a href="/repo/app/" aria-label="Say &quot;hi&quot;" title="back\\slash">App</a><p title="Fish &amp;amp; chips">Plain words</p>`),
  "app/index.html": html("The app", "<p>A page called app</p>"),
  "suspense/index.html": html("Suspense", "<p>A page called suspense</p>"),
  "home/index.html": html("Another home", "<p>A page called home</p>"),
  "not-found/index.html": html("Lost and found", "<p>A page called not-found</p>"),
  "404/index.html": html("Not found", "<p>Nothing here</p>"),
};
const site = join(work, "site");
for (const [file, text] of Object.entries(pages)) await put(join(site, file), text);
await put(join(site, "export-report.json"), JSON.stringify({ pages: Object.keys(pages) }));
await put(join(site, "assets", "media", "a.png"), "png");
await put(join(site, "assets", "media", "runtime.mjs"), "export {}");
// A video over GitHub's limit. Only its length is set, so it takes no room on disk.
await put(join(site, "assets", "media", "film.mp4"), "");
await truncate(join(site, "assets", "media", "film.mp4"), 96 * 1024 * 1024);

// ---------------------------------------------------------------- the rebuild

console.log("A site with quotes in its attributes and pages named like the app's own parts");
const app = join(work, "app");
let r = await run([tool, "--site", "site", "--out", "app", "--base", "/repo/react/"], work, env);
ok(r.code === 0, `the rebuild finishes${r.code ? ": " + r.out.slice(-600) : ""}`);
const read = (f) => readFile(join(app, f), "utf8").catch(() => "");
const generated = existsSync(app) ? (await readdir(app, { recursive: true })).map((f) => f.split("\\").join("/")) : [];

const broken = [];
for (const f of generated.filter((f) => f.endsWith(".jsx"))) {
  await transform(await read(f), { loader: "jsx", jsx: "automatic" }).catch((err) => broken.push(`${f}: ${err.errors?.[0]?.text || err.message}`));
}
ok(generated.some((f) => f.endsWith(".jsx")) && !broken.length, `every generated file compiles${broken.length ? ": " + broken.join("; ") : ""}`);

const homePage = await read("src/pages/Home.jsx");
ok(homePage.includes(`alt={"The \\"old\\" mill"}`) && homePage.includes(`aria-label={"Say \\"hi\\""}`), "a quote in an alt text or a label is kept, as an expression");
ok(homePage.includes(`title={"back\\\\slash"}`) && homePage.includes(`title={"Fish &amp; chips"}`), "so are a backslash and text that reads like an entity");
ok(homePage.includes(`src="/repo/assets/media/a.png"`) && homePage.includes(`href="/repo/react/app/"`), "plain values stay plain strings");

const main = await read("src/App.jsx");
const pageFiles = generated.filter((f) => /^src\/pages\/.*\.jsx$/.test(f));
ok(pageFiles.length === 6, `each of the 6 pages has its component (${pageFiles.length}: ${pageFiles.map((f) => f.slice(10, -4)).join(", ")})`);
ok(["/app/", "/suspense/", "/home/", "/not-found/"].every((route) => main.includes(`${JSON.stringify(route)}: { page: `)), "and its route, whatever it is called");
ok(/const NOT_FOUND = \{ page: \w+, title: "Not found"/.test(main), "the not-found page is still the site's 404");

const tooBig = [];
for (const f of generated) if ((await stat(join(app, f))).size > 95 * 1024 * 1024) tooBig.push(f);
ok(generated.includes("public/assets/media/a.png") && !generated.some((f) => f.endsWith("film.mp4")) && !tooBig.length, "the project keeps the images but no file GitHub would refuse");
ok(r.out.includes("film.mp4"), "and says which one it left out");

// ---------------------------------------------------------------- the build

console.log("The project, built with Vite");
const have = ["vite", "@vitejs/plugin-react", "react", "react-dom"].every((d) => existsSync(resolve("node_modules", d)));
if (!have || r.code) console.log("  skip  (needs this repository's node_modules and a finished rebuild)");
else {
  for (const d of ["vite", "@vitejs/plugin-react", "react", "react-dom"]) {
    await mkdir(dirname(join(app, "node_modules", d)), { recursive: true });
    await symlink(resolve("node_modules", d), join(app, "node_modules", d), "dir");
  }
  r = await run([join(app, "node_modules", "vite", "bin", "vite.js"), "build", "--logLevel", "error"], app);
  ok(r.code === 0, `the build finishes${r.code ? ": " + r.out.slice(-600) : ""}`);
  const index = await read("dist/index.html");
  const copies = await Promise.all(["app", "suspense", "home", "not-found"].map((p) => read(`dist/${p}/index.html`)));
  ok(index.includes("/repo/react/assets/") && copies.every((c) => c === index), "every page's address has the app's index.html, so a refresh there opens the app");
}

await rm(work, { recursive: true, force: true });
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
