// Runs the design project saver (template/project.mjs) against a stand-in for the
// builder's API client, which it would otherwise install and call over the network.
// Covers: a read that fails part-way must not replace the last good copy.
//   node tests/template-project.test.mjs

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

let failures = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log("  ok  ", what); } else { failures++; console.log("  FAIL", what); } };
const put = async (file, data) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, data); };

const tool = resolve("template/project.mjs");
const work = await mkdtemp(join(tmpdir(), "bridge-project-"));

// The client project.mjs looks for in the temp folder. FAILING names the one read that throws.
const client = join(work, "tmp", "site-project-deps", "node_modules", "fr" + "amer-api");
await put(join(client, "package.json"), `{"type":"module"}`);
await put(join(client, "dist", "index.js"), `
const failing = process.env.FAILING || "";
const read = (name, value) => async () => { if (failing === name) throw new Error(name + " is unavailable"); return value; };
const page = { id: "node1", path: "/", name: "Home", getChildren: async () => [] };
export const connect = async () => ({
  getProjectInfo: read("info", { name: "Site" }),
  getPublishInfo: read("publish", {}),
  getNodesWithType: (type) => read("nodes", type === "WebPageNode" ? [page] : [])(),
  getNode: async () => page,
  getCollections: read("collections", [{ id: "c1", name: "Posts", getFields: read("fields", [{ id: "f1", name: "Title" }]), getItems: read("items", [{ slug: "first", fieldData: {} }, { slug: "second", fieldData: {} }]) }]),
  getCodeFiles: read("code", [{ path: "Clock.tsx", content: "export default function Clock() { return null }" }]),
  getColorStyles: read("colors", []),
  getTextStyles: read("text", []),
  getFonts: read("fonts", []),
  getRedirects: read("redirects", []),
  getLocales: read("locales", []),
  disconnect: async () => {},
});
`);
const env = { ...process.env, SITE_PROJECT: "https://example.com/projects/abc", SITE_API_KEY: "test-key", TMPDIR: join(work, "tmp"), TEMP: join(work, "tmp"), TMP: join(work, "tmp") };
const run = (args, failing = "") => new Promise((done) => execFile(process.execPath, [tool, ...args], { cwd: work, env: { ...env, FAILING: failing } }, (err, stdout, stderr) => done({ code: err ? err.code ?? 1 : 0, out: stdout + stderr })));
const json = async (f) => JSON.parse(await readFile(join(work, f), "utf8").catch(() => "null"));

console.log("A project that reads in full");
let r = await run(["--out", "project"]);
ok(r.code === 0, `the save finishes${r.code ? ": " + r.out.slice(-400) : ""}`);
const saved = await json("project/project.json");
ok(saved?.savedAt && existsSync(join(work, "project", "pages", "index.json")) && existsSync(join(work, "project", "code", "Clock.tsx")), "pages and code files are saved");
ok((await json("project/cms/Posts.json"))?.items.length === 2, "and the CMS collection with its items");

console.log("The same project when the CMS items can't be read");
r = await run(["--out", "project"], "items");
ok(r.code !== 0 && r.out.includes("items is unavailable"), "the save fails and says which read failed");
ok((await json("project/project.json"))?.savedAt === saved?.savedAt && (await json("project/cms/Posts.json"))?.items.length === 2, "the last good copy is still there, items included");
r = await run(["--out", "_project"], "items");
ok(r.code !== 0 && !existsSync(join(work, "_project", "project.json")), "a fresh folder gets no project.json, which is what the workflow looks for before replacing project/");

console.log("The same project when the pages can't be listed");
r = await run(["--out", "project"], "nodes");
ok(r.code !== 0 && (await json("project/project.json"))?.savedAt === saved?.savedAt, "the last good copy is kept as well");

console.log("The same project when only an extra (redirects) can't be read");
r = await run(["--out", "project"], "redirects");
const after = await json("project/project.json");
ok(r.code === 0 && after?.savedAt && after.savedAt !== saved?.savedAt, "the project is saved");
ok((await json("project/report.json"))?.failures.some((f) => f.includes("redirects")), "and its report lists what was missing");

await rm(work, { recursive: true, force: true });
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
