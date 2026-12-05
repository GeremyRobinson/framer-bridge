// Checks the sync workflow (template/sync.yml) without GitHub: first by reading it
// (what GitHub decides, such as queues and permissions, can only be read), then by
// running its own scripts, taken from the file, in a temp folder with a local git
// remote and a local site.
//   node tests/template-sync.test.mjs

import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

let failures = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log("  ok  ", what); } else { failures++; console.log("  FAIL", what); } };
const put = async (file, data) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, data); };
const exec = (cmd, args, opts = {}) => new Promise((done) => execFile(cmd, args, opts, (err, stdout, stderr) => done({ code: err ? err.code ?? 1 : 0, out: stdout + stderr })));

const yml = await readFile("template/sync.yml", "utf8");
const lines = yml.split("\n");
const indent = (l) => l.match(/^ */)[0].length;

// The workflow's top level (before "jobs:") and each job's own lines.
const top = yml.slice(0, yml.indexOf("\njobs:"));
const jobs = {};
for (let i = lines.indexOf("jobs:") + 1, cur = null; i < lines.length; i++) {
  const m = lines[i].match(/^  ([\w-]+):\s*$/);
  if (m) cur = jobs[m[1]] = [];
  else if (cur) cur.push(lines[i]);
}
const job = (id) => (jobs[id] || []).join("\n");
// What a job sets for itself, above its steps.
const head = (id) => job(id).split("\n    steps:")[0];

// Every script in the workflow, by the name of its step.
const scripts = [];
for (let i = 0, name = null; i < lines.length; i++) {
  const n = lines[i].match(/^\s+(?:- )?name: (.+)$/);
  if (/^\s+- /.test(lines[i])) name = n ? n[1] : null;
  else if (n && indent(lines[i]) > 4) name = n[1];
  const run = lines[i].match(/^(\s+)run: (.*)$/);
  if (!run) continue;
  let body = run[2];
  if (body === "|") {
    const block = [];
    while (i + 1 < lines.length && (!lines[i + 1].trim() || indent(lines[i + 1]) > run[1].length)) block.push(lines[++i]);
    const cut = Math.min(...block.filter((l) => l.trim()).map(indent));
    body = block.map((l) => l.slice(cut)).join("\n");
  }
  scripts.push({ name, body });
}
const script = (name) => scripts.find((s) => s.name?.startsWith(name))?.body;

// ---------------------------------------------------------------- read

console.log("What the app reads from GitHub is still called the same");
ok(["check", "build", "deploy"].every((id) => jobs[id]) && /name: Check for changes/.test(job("check")) && /name: Export\n/.test(job("build")) && /name: Deploy\n/.test(job("deploy")), "the three jobs and their names");
ok(["Fingerprint the published site", "Check whether this version is already published", "Export the site", "Check the export before publishing", "Save the design project", "Rebuild the site as a React app", "Commit the exported files", "Wait for Vercel to deploy it", "Remember this version as published"].every((s) => yml.includes(`- name: ${s}`)), "and the steps");

console.log("Values from .site.json never become part of a script");
ok(scripts.length >= 8 && scripts.every((s) => !s.body.includes("${{")), `no script has a \${{ }} in it${scripts.filter((s) => s.body.includes("${{")).map((s) => ": " + s.name).join("")}`);
const bash = (await exec("bash", ["--version"])).code === 0;
if (bash) {
  const bad = [];
  for (const s of scripts) { const r = await exec("bash", ["-n", "-c", s.body]); if (r.code) bad.push(`${s.name}: ${r.out.trim()}`); }
  ok(!bad.length, `every script is valid shell${bad.length ? ": " + bad.join("; ") : ""}`);
}

console.log("Queues, permissions and time limits");
ok(!/^concurrency:/m.test(top), "no workflow-wide queue, so a timed check can't cancel a waiting Sync now");
ok(/\n    concurrency:\n      group: .*sync-export.*\n      cancel-in-progress: false/.test(head("build")) && /\n    concurrency:\n      group: pages\n      cancel-in-progress: false/.test(head("deploy")) && !/concurrency:/.test(head("check")), "the export and the deploy each take turns; the check doesn't queue");
ok(/^permissions:\n  contents: read\n(?!  )/m.test(top) && !/pages: write|id-token/.test(top + head("check")), "the check job only reads the repository");
ok(/pages: write/.test(head("deploy")) && /id-token: write/.test(head("deploy")) && /contents: write/.test(head("build")), "the deploy and export jobs keep what they need");
ok(["check", "build", "deploy"].every((id) => /\n    timeout-minutes: \d+/.test(head(id))), "every job has a time limit");
const curls = yml.match(/curl [^\n]*/g) || [];
ok(curls.length >= 2 && curls.every((c) => /--max-time \d+/.test(c)), "and so has every curl");

console.log("Only the version published last counts as seen");
ok(!/key: site-\$\{\{ (steps|needs)\.[\w.]*fingerprint/.test(yml), "the cache key is no longer the fingerprint itself");
ok(/key: site-last-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}\n\s+restore-keys: site-last-\n/.test(job("check")) && /key: site-last-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/.test(job("deploy")), "each deploy saves under its own key and the check restores the newest");
ok(/changed: .*steps\.last\.outputs\.same != 'true'/.test(head("check")), "and the check compares it with the site's fingerprint");

// ---------------------------------------------------------------- run

const tools = {};
for (const t of ["bash", "jq", "git", "rsync", "curl", "sha256sum"]) tools[t] = (await exec(t, ["--version"])).code === 0;
const work = await mkdtemp(join(tmpdir(), "bridge-sync-"));
// Waiting between push attempts is skipped, and git ignores this machine's own settings.
await put(join(work, "bin", "sleep"), "#!/bin/sh\nexit 0\n");
await chmod(join(work, "bin", "sleep"), 0o755);
const baseEnv = {
  PATH: [join(work, "bin"), dirname(process.execPath), process.env.PATH].join(delimiter), HOME: work,
  GIT_CONFIG_GLOBAL: join(work, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0",
  GITHUB_REPOSITORY: "Tester/studio",
};
await writeFile(join(work, "gitconfig"), "[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n");
let n = 0;
/** Runs one of the workflow's scripts the way GitHub does (bash -e), and returns what it wrote to its output files. */
async function step(name, cwd, env = {}) {
  const out = join(work, `output-${++n}`), envFile = join(work, `env-${n}`);
  await writeFile(out, ""); await writeFile(envFile, "");
  const r = await exec("bash", ["-e", "-c", script(name)], { cwd, env: { ...baseEnv, GITHUB_OUTPUT: out, GITHUB_ENV: envFile, ...env } });
  return { ...r, output: await readFile(out, "utf8"), env: await readFile(envFile, "utf8") };
}
const git = (cwd, ...args) => exec("git", args, { cwd, env: baseEnv });

if (!(tools.bash && tools.jq)) console.log("\n  skip  running the scripts (needs bash and jq)");
else {
  console.log("The check");
  const dir = join(work, "check");
  await mkdir(dir);
  await writeFile(join(dir, ".site-fingerprint"), "abc123\n");
  let r = await step("Compare the fingerprint", dir, { FINGERPRINT: "abc123" });
  ok(r.code === 0 && r.output === "same=true\n", "a fingerprint equal to the one published last is not a change");
  r = await step("Compare the fingerprint", dir, { FINGERPRINT: "0ld0ld" });
  ok(r.code === 0 && r.output === "", "an earlier publish coming back is a change");
  await rm(join(dir, ".site-fingerprint"));
  r = await step("Compare the fingerprint", dir, { FINGERPRINT: "abc123" });
  ok(r.code === 0 && r.output === "", "and so is anything when nothing was published yet");

  await writeFile(join(dir, ".site.json"), JSON.stringify({ source: "-o pwned https://example.com" }));
  r = await step("Fingerprint the published site", dir);
  ok(r.code !== 0 && r.output === "" && !existsSync(join(dir, "pwned")), "a source that is not a web address stops the check before anything is fetched");
  if (tools.curl && tools.sha256sum) {
    let body = `<script src="https://cdn.example/a.1.js"></script>`;
    const site = createServer((req, res) => { res.writeHead(req.url === "/" ? 200 : 404, { "content-type": "text/html" }); res.end(req.url === "/" ? body : ""); }).listen(0);
    const source = `http://localhost:${site.address().port}`;
    await writeFile(join(dir, ".site.json"), JSON.stringify({ source: source + "/\nfingerprint=forged" }));
    const first = await step("Fingerprint the published site", dir);
    const again = await step("Fingerprint the published site", dir);
    body = `<script src="https://cdn.example/a.2.js"></script>`;
    const republished = await step("Fingerprint the published site", dir);
    site.close();
    const fp = (o) => o.output.match(/^fingerprint=(\w{16})$/m)?.[1];
    ok(first.code === 0 && first.output.split("\n").filter(Boolean).length === 2 && first.output.startsWith(`site_url=${source}\n`), `only the first line of the source is used${first.code ? ": " + first.out.slice(-300) : ""}`);
    ok(fp(first) && fp(first) === fp(again) && fp(republished) && fp(republished) !== fp(first), "the fingerprint is steady and changes with a publish");

    // Builders that keep their file names from one publish to the next.
    let stamp = "Sat Dec 05 2026 09:04:32 GMT+0000", edited = "2026-12-01T08:30:00", asked = [];
    const other = createServer((req, res) => {
      const u = new URL(req.url, "http://x");
      asked.push(u.pathname);
      const send = (status, type, text) => { res.writeHead(status, { "content-type": type }); res.end(text); };
      if (u.pathname === "/webflow/") return send(200, "text/html", `<!DOCTYPE html><!-- Last Published: ${stamp} (Coordinated Universal Time) --><html data-wf-site="s1"><link href="https://cdn.example/s1/css/site.css" rel="stylesheet"></html>`);
      if (u.pathname === "/wordpress/") return send(200, "text/html", `<!DOCTYPE html><html><link rel="https://api.w.org/" href="http://localhost:${other.address().port}/wordpress/wp-json/" /><link rel="stylesheet" href="https://cdn.example/wp-content/themes/x/style.css?ver=1"></html>`);
      if (u.pathname === "/wordpress/wp-json/wp/v2/pages") return send(200, "application/json", `[{"modified_gmt":"${edited}"}]`);
      if (u.pathname === "/wordpress/wp-json/wp/v2/posts") return send(200, "application/json", `[{"modified_gmt":"2026-11-20T10:00:00"}]`);
      send(404, "text/plain", "");
    }).listen(0);
    const at = async (path, config = {}) => {
      await writeFile(join(dir, ".site.json"), JSON.stringify({ source: `http://localhost:${other.address().port}${path}`, ...config }));
      return fp(await step("Fingerprint the published site", dir));
    };
    const wf1 = await at("/webflow"), wf1again = await at("/webflow");
    stamp = "Sun Dec 06 2026 10:00:00 GMT+0000";
    const wf2 = await at("/webflow");
    ok(wf1 && wf1 === wf1again && wf2 && wf2 !== wf1, "a Webflow site republished with the same file names is a change: its Last Published stamp counts");
    ok(!asked.some((a) => a.includes("wp-json")), "and a site that isn't WordPress is never asked for WordPress's API");
    const wp1 = await at("/wordpress", { builder: "wordpress" }), wp1again = await at("/wordpress", { builder: "wordpress" });
    edited = "2026-12-06T12:00:00";
    const wp2 = await at("/wordpress", { builder: "wordpress" }), unnamed = await at("/wordpress");
    ok(wp1 && wp1 === wp1again && wp2 && wp2 !== wp1, "a WordPress page edited in place is a change: the date of its newest edit counts");
    ok(unnamed === wp2, "also when .site.json doesn't say it is WordPress: the page itself shows it");
    other.close();
  }

  console.log("The export step");
  const repo = join(work, "export");
  // In place of the exporter: writes down the arguments it was given.
  await put(join(repo, "tools", "export.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync("args.json", JSON.stringify(process.argv.slice(2)));\n`);
  const args = async (config, env) => {
    await writeFile(join(repo, ".site.json"), JSON.stringify(config));
    await rm(join(repo, "args.json"), { force: true });
    const host = await step("Where the site is hosted", repo);
    const r = await step("Export the site", repo, { SITE_HOST: host.output.match(/^host=(.*)$/m)?.[1] || "", SOURCE_URL: "https://example.com", ...env });
    return { ...r, host: host.output, args: JSON.parse(await readFile(join(repo, "args.json"), "utf8").catch(() => "null")) };
  };
  const hostile = `https://example.com/$(touch pwned)\`touch pwned\`"; touch pwned; "`;
  r = await args({ source: "x", host: "$(touch pwned)\nsha=forged", domain: "$(touch pwned)", maxPages: "9; touch pwned" }, { SOURCE_URL: hostile });
  ok(r.code === 0 && r.args?.[0] === hostile && !existsSync(join(repo, "pwned")), `hostile values arrive as plain text and run nothing${r.code ? ": " + r.out.slice(-300) : ""}`);
  ok(r.host === "host=pages\n" && !r.args.includes("--max-pages"), "an unknown host means Pages, and a page limit that is not a number is ignored");
  r = await args({ source: "x" });
  ok(r.args?.join(" ") === "https://example.com --base-path /studio/ --out _site --live-url tester.github.io" && r.env === "SITE_BASE=/studio/\n", `on Pages the site is exported for <owner>.github.io/<repo>/ (${r.args?.join(" ")})`);
  r = await args({ source: "x", domain: "example.org", maxPages: 900 });
  ok(r.args?.join(" ") === "https://example.com --base-path / --out _site --live-url example.org --max-pages 900", "a custom domain and a higher page limit are passed on");
  r = await args({ source: "x", builder: "wordpress" });
  const odd = await args({ source: "x", builder: "word press; touch pwned" });
  ok(r.args?.slice(-2).join(" ") === "--builder wordpress" && odd.code === 0 && !odd.args.includes("--builder") && !existsSync(join(repo, "pwned")), "the builder named in .site.json is passed on; anything that isn't a plain word is not");
  r = await args({ source: "x", host: "vercel", liveUrl: "https://studio.vercel.app/" });
  const none = await args({ source: "x", host: "vercel" });
  ok(r.host === "host=vercel\n" && r.args?.join(" ") === "https://example.com --base-path / --out _site --live-url https://studio.vercel.app/" && none.args?.join(" ") === "https://example.com --base-path / --out _site", "on Vercel the address is passed when .site.json has one");
}

if (!(tools.bash && tools.jq && tools.git && tools.rsync)) console.log("\n  skip  running the commit step (needs bash, jq, git and rsync)");
else {
  // A repository as the workflow finds it after an export, with a remote that takes or refuses pushes.
  async function checkout(name, { refuses = false, big = false } = {}) {
    const origin = join(work, name + ".git"), repo = join(work, name);
    await git(work, "init", "-q", "--bare", origin);
    await git(work, "clone", "-q", origin, repo);
    await writeFile(join(repo, ".site.json"), "{}");
    await git(repo, "add", "-A");
    await git(repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "Start");
    await git(repo, "push", "-q", "origin", "HEAD:main");
    if (refuses) { await put(join(origin, "hooks", "pre-receive"), "#!/bin/sh\necho 'refused' >&2\nexit 1\n"); await chmod(join(origin, "hooks", "pre-receive"), 0o755); }
    await put(join(repo, "_site", "index.html"), "<!doctype html><title>Home</title>");
    await put(join(repo, "_site", "export-report.json"), JSON.stringify({ publish: { published: "Dec 4, 2026" } }));
    await put(join(repo, "_site", "react", "index.html"), "preview");
    if (big) {
      await put(join(repo, "_app", "src", "App.jsx"), "export default () => null;");
      await put(join(repo, "_app", "public", "assets", "a.png"), "png");
      // Only its length is set, so it takes no room on disk.
      await put(join(repo, "_app", "public", "assets", "film.mp4"), "");
      await truncate(join(repo, "_app", "public", "assets", "film.mp4"), 96 * 1024 * 1024);
    }
    return { origin, repo, onMain: async () => (await exec("git", ["--git-dir", origin, "ls-tree", "-r", "--name-only", "main"], { env: baseEnv })).out.split("\n").filter(Boolean) };
  }

  console.log("The commit step, when the push to main is refused");
  let c = await checkout("vercel-refused", { refuses: true });
  // What the step's env: block hands it from GitHub.
  const owner = { OWNER: "Tester", OWNER_ID: "42" };
  ok(/OWNER: \$\{\{ github\.repository_owner \}\}\n\s+OWNER_ID: \$\{\{ github\.repository_owner_id \}\}/.test(job("build")), "the step is given the owner's name and id");
  let r = await step("Commit the exported files", c.repo, { SITE_HOST: "vercel", ...owner });
  ok(r.code !== 0 && !r.output.includes("sha=") && r.out.includes("::error::"), `on Vercel the step fails, so the run is not green and the version is not remembered${r.code ? "" : ": " + r.out.slice(-300)}`);
  ok(!(await c.onMain()).includes("site/index.html"), "(the export did not reach main)");
  c = await checkout("pages-refused", { refuses: true });
  r = await step("Commit the exported files", c.repo, { SITE_HOST: "pages", ...owner });
  ok(r.code === 0 && !r.output.includes("sha=") && r.out.includes("::warning::"), "on Pages it only warns: the site is deployed from the upload, not from main");

  console.log("The commit step, when the push lands");
  c = await checkout("vercel-lands", { big: true });
  r = await step("Commit the exported files", c.repo, { SITE_HOST: "vercel", ...owner });
  const main = await c.onMain();
  const author = (await exec("git", ["--git-dir", c.origin, "log", "-1", "--format=%an <%ae> %s", "main"], { env: baseEnv })).out.trim();
  ok(author === "Tester <42+Tester@users.noreply.github.com> Update site (published Dec 4, 2026)", `on Vercel the commit is the owner's (${author})`);
  ok(r.code === 0 && /^sha=[0-9a-f]{40}$/m.test(r.output) && main.includes("site/index.html") && main.includes("site/vercel.json") && !main.some((f) => f.startsWith("site/react/")), `the export is on main and its commit is handed to the deploy job${r.code ? ": " + r.out.slice(-300) : ""}`);
  ok(main.includes("app/public/assets/a.png") && !main.includes("app/public/assets/film.mp4") && r.out.includes("left out of app/"), "app/ is committed without the file GitHub would refuse, and the run says so");
  r = await step("Commit the exported files", c.repo, { SITE_HOST: "vercel", ...owner });
  ok(r.code === 0 && r.output === "" && r.out.includes("Nothing changed"), "the same export again commits nothing and still succeeds");
}

await rm(work, { recursive: true, force: true });
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
