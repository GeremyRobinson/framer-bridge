// Runs the copy tool (template/links.mjs) against git repositories on this machine and a
// stand-in for GitHub's pull request API. Covers a link that asks first: its first copy
// goes straight in, later changes arrive as one pull request, a version turned down is
// not proposed again, and a merged one tidies up after itself.
//   node tests/links.test.mjs

import { createServer } from "node:http";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

let failures = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log("  ok  ", what); } else { failures++; console.log("  FAIL", what); } };

const work = mkdtempSync(join(tmpdir(), "bridge-links-"));
const tool = resolve("template/links.mjs");
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const git = (cwd, ...args) => sh("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], cwd);
const bare = (name) => join(work, "acme", `${name}.git`);
/** What a branch of a repository holds at a path, or null. */
const at = (name, ref, file) => { try { return sh("git", ["--git-dir", bare(name), "show", `${ref}:${file}`]); } catch { return null; } };
const tip = (name, ref) => { try { return sh("git", ["--git-dir", bare(name), "rev-parse", "-q", "--verify", `refs/heads/${ref}`]); } catch { return null; } };
let n = 0;
/** Commit files to a repository's main branch, as someone pushing would. */
function commit(name, files, message) {
  const dir = join(work, `edit-${++n}`);
  git(work, "clone", "-q", bare(name), dir);
  for (const [f, text] of Object.entries(files)) { mkdirSync(join(dir, f, ".."), { recursive: true }); writeFileSync(join(dir, f), text); }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
  git(dir, "push", "-q", "origin", "HEAD:main");
}

// GitHub's pull requests for acme/app.
const prs = [];
const calls = [];
const github = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const u = new URL(req.url, "http://x");
    const send = (status, json) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(json)); };
    calls.push(`${req.method} ${u.pathname}`);
    const one = u.pathname.match(/^\/repos\/acme\/app\/pulls\/(\d+)$/);
    if (u.pathname === "/repos/acme/app/pulls" && req.method === "GET") return send(200, prs.filter((p) => `acme:${p.head.ref}` === u.searchParams.get("head")).reverse());
    if (u.pathname === "/repos/acme/app/pulls" && req.method === "POST") {
      const b = JSON.parse(body);
      const pr = { number: prs.length + 1, state: "open", merged_at: null, title: b.title, head: { ref: b.head }, base: { ref: b.base } };
      prs.push(pr);
      return send(201, pr);
    }
    if (one && req.method === "PATCH") { const pr = prs[one[1] - 1]; Object.assign(pr, JSON.parse(body)); return send(200, pr); }
    send(404, { message: "Not Found" });
  });
}).listen(0);
const made = () => calls.filter((c) => c === "POST /repos/acme/app/pulls").length;

/** One run of the workflow in acme/app: a fresh checkout of main, then the tool. */
function pull() {
  const dir = join(work, `run-${++n}`);
  git(work, "clone", "-q", bare("app"), dir);
  // Not execFileSync: the stand-in for GitHub above answers from this same process.
  return new Promise((done) => execFile(process.execPath, [tool, "pull"], {
    cwd: dir, encoding: "utf8", timeout: 60000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, LINKS_GIT_BASE: work, LINKS_API_BASE: `http://localhost:${github.address().port}`, GITHUB_REPOSITORY: "acme/app", GITHUB_REF_NAME: "main", GITHUB_TOKEN: "workflow-token" },
  }, (err, stdout, stderr) => done(err ? `FAILED\n${stdout}\n${stderr}` : stdout)));
}

mkdirSync(join(work, "acme"));
for (const name of ["engine", "app"]) sh("git", ["init", "-q", "--bare", "-b", "main", bare(name)]);
commit("engine", { "core/engine.js": "v1", "docs/guide.md": "guide 1" }, "Engine 1");
commit("app", {
  "README.md": "the app",
  ".links.json": JSON.stringify({ pull: [
    { repo: "acme/engine", branch: "main", path: "core", into: "engine", propose: true },
    { repo: "acme/engine", branch: "main", path: "docs", into: "engine docs" },
  ], push: [] }),
}, "Link the engine");
const BRANCH = "bridge/update-engine";

console.log("The first copy");
let out = await pull();
ok(!out.startsWith("FAILED"), `the tool runs${out.startsWith("FAILED") ? ": " + out.slice(0, 600) : ""}`);
ok(at("app", "main", "engine/engine.js") === "v1", "a link that asks first still copies straight in the first time");
ok(at("app", "main", "engine docs/guide.md") === "guide 1", "and so does the ordinary link");
ok(made() === 0 && !tip("app", BRANCH), "no pull request is opened for it");

console.log("The engine changes");
commit("engine", { "core/engine.js": "v2", "docs/guide.md": "guide 2" }, "Engine 2");
out = await pull();
ok(at("app", "main", "engine/engine.js") === "v1", "the app's main branch keeps the engine it has");
ok(at("app", BRANCH, "engine/engine.js") === "v2", `the new engine waits on ${BRANCH}`);
ok(made() === 1 && prs[0].head.ref === BRANCH && prs[0].base.ref === "main" && /^Update engine from acme\/engine\/core \(\w+\)$/.test(prs[0].title), "as one pull request into main");
ok(out.includes("proposed in #1"), "and the run says so");
ok(at("app", "main", "engine docs/guide.md") === "guide 2", "the ordinary link beside it still copies straight in");
ok(at("app", BRANCH, "engine docs/guide.md") === "guide 2", "and the proposal is built on top of that");

console.log("Nothing new");
let before = tip("app", BRANCH);
out = await pull();
ok(tip("app", BRANCH) === before && made() === 1, "the next run leaves the waiting proposal alone: no new push, no second pull request");

console.log("The engine changes again before anyone merged");
commit("engine", { "core/engine.js": "v3" }, "Engine 3");
const firstTitle = prs[0].title;
out = await pull();
ok(at("app", BRANCH, "engine/engine.js") === "v3" && made() === 1, "the same pull request now holds the newer engine");
ok(prs[0].title !== firstTitle, "and its title names the newer version");

console.log("The proposal is closed without merging");
prs[0].state = "closed";
sh("git", ["--git-dir", bare("app"), "update-ref", "-d", `refs/heads/${BRANCH}`]);
out = await pull();
ok(made() === 1 && !tip("app", BRANCH) && out.includes("turned down in #1"), "that version isn't proposed again");
commit("engine", { "core/engine.js": "v4" }, "Engine 4");
out = await pull();
ok(made() === 2 && at("app", BRANCH, "engine/engine.js") === "v4" && out.includes("proposed in #2"), "the next version is");

console.log("The proposal is merged");
sh("git", ["--git-dir", bare("app"), "update-ref", "refs/heads/main", `refs/heads/${BRANCH}`]);
Object.assign(prs[1], { state: "closed", merged_at: "2026-01-01T00:00:00Z" });
out = await pull();
ok(at("app", "main", "engine/engine.js") === "v4" && !tip("app", BRANCH) && made() === 2, "the app has the new engine, and the proposal's branch is tidied away");
ok(out.includes("no change") && !out.startsWith("FAILED"), "the run reports nothing left to do");

rmSync(work, { recursive: true, force: true });
github.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
