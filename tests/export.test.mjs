// Runs the exporter (template/export.mjs) against a small site served from this machine,
// then the workflow's own "Check the export before publishing" script from
// template/sync.yml on what it wrote. Covers what must never happen: a file written
// outside the output folder, and an incomplete export passing the check.
//   node tests/export.test.mjs

import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

let failures = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log("  ok  ", what); } else { failures++; console.log("  FAIL", what); } };
const run = (args, cwd) => new Promise((done) => execFile(process.execPath, args, { cwd }, (err, stdout, stderr) => done({ code: err ? err.code ?? 1 : 0, out: stdout + stderr })));

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const HOME = `<!doctype html><html><head><title>Home</title><script src="/js/app.js"></script></head><body>
<a href="/about">About</a>
<a href="/..%2f..%2f..%2fescaped">An encoded way out</a>
<img src="/img/ok.png"><img src="/img/missing.png">
<img src="/img/..%2f..%2f..%2f..%2f..%2fescaped.png">
</body></html>`;

// What the site answers for its script: 500 while "down", the file once it is back.
let scriptDown = true;
const site = createServer((req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  const send = (status, type, body) => { res.writeHead(status, { "content-type": type }); res.end(body); };
  if (p === "/sitemap.xml") return send(404, "text/plain", "");
  if (p === "/js/app.js") return scriptDown ? send(500, "text/plain", "down") : send(200, "text/javascript", "console.log(1)");
  if (p === "/img/missing.png") return send(404, "text/plain", "");
  if (p.endsWith(".png")) return send(200, "image/png", PNG);
  if (p === "/404") return send(404, "text/html", "<!doctype html><title>Not found</title>");
  if (p === "/") return send(200, "text/html", HOME);
  if (p === "/about") return send(200, "text/html", `<!doctype html><title>About</title><a href="/sale-50%">A stray percent sign</a>`);
  send(200, "text/html", `<!doctype html><title>${p}</title><a href="/">Home</a>`);
}).listen(0);
const origin = `http://localhost:${site.address().port}`;

const exporter = resolve("template/export.mjs");
const work = await mkdtemp(join(tmpdir(), "bridge-export-"));
const dir = join(work, "a", "b", "c"); // room above the output folder for an escape to land in
await mkdir(dir, { recursive: true });
const everything = async () => (await readdir(work, { recursive: true })).map((f) => f.split("\\").join("/"));
const check = (await readFile("template/sync.yml", "utf8")).match(/node -e '\n([\s\S]*?)\n\s*'\n/)?.[1];
ok(Boolean(check), "the workflow's check script is found in sync.yml");

console.log("An export of a site with hostile links and a script that is down");
let r = await run([exporter, origin, "--out", join(dir, "_site")], dir);
ok(r.code === 0, `the exporter finishes${r.code ? ": " + r.out.slice(-400) : ""}`);
let report = JSON.parse(await readFile(join(dir, "_site", "export-report.json"), "utf8"));
let files = await everything();
ok(files.filter((f) => !f.startsWith("a/b/c/_site") && !["a", "a/b", "a/b/c"].includes(f)).length === 0, "nothing is written outside the output folder");
ok(!files.some((f) => /escaped/.test(f)), "the addresses with an encoded ../ are not written anywhere");
ok(report.skipped?.length === 2 && report.skipped.every((u) => u.includes("%2f")), "they are listed in the report as left out");
ok(report.pages.includes("index.html") && report.pages.includes("about/index.html"), "the ordinary pages are exported");
ok(report.pages.some((f) => f.startsWith("sale-50")), "a link with a stray % is exported instead of stopping the export");
ok(files.some((f) => f.endsWith("/img/ok.png")), "and so are the images");
ok(report.failures.some((f) => f.includes("/js/app.js") && f.includes("HTTP 500")), "the script that was down is listed as failed");
ok(report.failures.some((f) => f.includes("/img/missing.png") && f.includes("HTTP 404")), "and so is the image the site doesn't have");

r = await run(["-e", check], dir);
ok(r.code !== 0 && r.out.includes("/js/app.js") && !r.out.includes("OK:"), "the check stops the deploy: a file failed to download");

console.log("The same site once its script is back");
scriptDown = false;
r = await run([exporter, origin, "--out", join(dir, "_site")], dir);
report = JSON.parse(await readFile(join(dir, "_site", "export-report.json"), "utf8"));
ok(r.code === 0 && !report.failures.some((f) => f.includes("/js/app.js")), "the export has the script");
r = await run(["-e", check], dir);
ok(r.code === 0 && r.out.includes("OK:"), `the check passes; an image the site itself answers 404 for doesn't block${r.code ? ": " + r.out.slice(-300) : ""}`);

await rm(work, { recursive: true, force: true });
site.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
