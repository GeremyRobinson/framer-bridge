// Runs the exporter (template/export.mjs) against a small site served from this machine,
// then the workflow's own "Check the export before publishing" script from
// template/sync.yml on what it wrote. Covers what must never happen: a file written
// outside the output folder, and an incomplete export passing the check. Then a second
// site: a link that leaves it, a page named after the builder, more pages than the
// limit, and the addresses other sites read (link previews, canonical, sitemap).
//   node tests/export.test.mjs

import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { lookup } from "node:dns/promises";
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

// ---------------------------------------------------------------- the second site

// Another site altogether: where a vanity link leads, and (as --extra-host) the
// builder's file host. Nothing but its files should ever be asked of it.
const asked = [];
const elsewhere = createServer((req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  asked.push(p);
  const send = (status, type, body) => { res.writeHead(status, { "content-type": type }); res.end(body); };
  if (p === "/framer.ABC123.mjs") return send(200, "text/javascript", `import "./framer-lib.XYZ789.mjs";document.querySelector(".framer-abc12");`);
  if (p === "/framer-lib.XYZ789.mjs") return send(200, "text/javascript", "export default 1;");
  send(200, "text/html", `<!doctype html><title>Their page</title><a href="/their-pricing">Their pricing</a>`);
}).listen(0);
const away = `http://127.0.0.1:${elsewhere.address().port}`;

// The builder hosts sites on addresses with its name in them. A name under
// .localhost stands in for one, where this machine resolves it.
const hosted = await lookup("mysite.framer.app.localhost").then(() => true, () => false);
let origin2;
const page2 = (title, body = "") => `<!doctype html><html><head><title>${title}</title></head><body><div id="main">${body}<a href="/">Home</a></div></body></html>`;
const site2 = createServer((req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  const send = (status, type, body, extra = {}) => { res.writeHead(status, { "content-type": type, ...extra }); res.end(body); };
  if (p === "/") return send(200, "text/html", `<!doctype html><html><head><title>Home</title>
<meta name="generator" content="Framer abc1234">
<meta property="og:url" content="${origin2}/">
<meta property="og:image" content="${origin2}/img/cover.png">
<meta name="twitter:image" content="/img/cover.png">
<link rel="canonical" href="${origin2}/about">
<script type="module" src="${away}/framer.ABC123.mjs"></script>
</head><body><div id="main" class="framer-abc12" data-framer-name="Hero">
<a href="/framer-templates">Templates</a> <a href="/about">About</a> <a href="/book">Book a call</a>
<a href="https://github.com/framer/motion">The library</a> <a href="mailto:hi@framer-fans.example">Write</a>
<a href="https://www.framer.com/?via=x">Made here</a>
</div></body></html>`);
  if (p === "/about") return send(200, "text/html", page2("About"));
  if (p === "/framer-templates") return send(200, "text/html", page2("Templates"));
  if (p === "/book") return send(302, "text/plain", "", { location: `${away}/landing?from=site` });
  if (p === "/img/cover.png") return send(200, "image/png", PNG);
  if (p === "/sitemap.xml") return send(200, "application/xml", `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${["", "/about", "/framer-templates"].map((x) => `<url><loc>${origin2}${x}</loc></url>`).join("")}</urlset>`);
  if (p === "/robots.txt") return send(200, "text/plain", `User-agent: *\nAllow: /\nSitemap: ${origin2}/sitemap.xml\n`);
  if (p === "/404") return send(404, "text/html", page2("Not found"));
  send(404, "text/plain", "");
}).listen(0);
origin2 = `http://${hosted ? "mysite.framer.app.localhost" : "localhost"}:${site2.address().port}`;
const awayDir = `127.0.0.1_${elsewhere.address().port}`;

console.log("A site with a link that leaves it, and a page and a link named after the builder");
const second = join(work, "second");
await mkdir(second);
r = await run([exporter, origin2, "--out", join(second, "_site"), "--extra-host", "127.0.0.1"], second);
ok(r.code === 0, `the exporter finishes${r.code ? ": " + r.out.slice(-400) : ""}`);
report = JSON.parse(await readFile(join(second, "_site", "export-report.json"), "utf8"));
const read2 = (f) => readFile(join(second, "_site", f), "utf8").catch(() => "");
let home = await read2("index.html");
ok(!report.pages.includes("book/index.html") && !report.pages.some((f) => f.startsWith("their-pricing")), "the address that leads to another site is not exported as a page of this one");
ok(!asked.includes("/landing"), "and the other site is never fetched");
ok(report.failures.length === 0, `nothing is reported as failed${report.failures.length ? ": " + report.failures.join(", ") : ""}`);
ok(report.redirects?.length === 1 && report.redirects[0].from === origin2 + "/book" && report.redirects[0].to === `${away}/landing?from=site`, "the report says where it leads");
ok((await read2("book/index.html")).includes(`url=${away}/landing?from=site"`), "and its address still sends the visitor there");
r = await run(["-e", check], second);
ok(r.code === 0 && r.out.includes("OK:"), `the check passes${r.code ? ": " + r.out.slice(-300) : ""}`);
ok(report.pages.includes("framer-templates/index.html") && existsSync(join(second, "_site", "framer-templates", "index.html")) && home.includes(`href="/framer-templates"`), "a page with the builder's name in its address keeps that address");
ok(home.includes(`href="https://github.com/framer/motion"`) && home.includes(`href="mailto:hi@framer-fans.example"`), "a link and an e-mail address elsewhere are left as written");
ok(home.includes(`class="studio-abc12"`) && home.includes("data-studio-name") && !/generator/.test(home) && !home.includes("www.framer.com"), "what the builder generated is still renamed, and its own link dropped");
const script = await read2(`assets/${awayDir}/studio.ABC123.mjs`);
ok(home.includes(`/assets/${awayDir}/studio.ABC123.mjs`) && script.includes(`"./studio-lib.XYZ789.mjs"`) && script.includes(".studio-abc12") && existsSync(join(second, "_site", "assets", awayDir, "studio-lib.XYZ789.mjs")), "its files are renamed together with every reference to them");
if (hosted) ok(home.includes(`property="og:url" content="${origin2}/"`), "the site's own address survives on a host named after the builder");
else console.log("  skip  the site's own address on a host named after the builder (mysite.framer.app.localhost does not resolve here)");
ok(home.includes(`rel="canonical" href="${origin2}/about"`) && home.includes(`property="og:image" content="${origin2}/img/cover.png"`) && home.includes(`name="twitter:image" content="${origin2}/img/cover.png"`), "canonical and link-preview images keep a full address");
ok((await read2("sitemap.xml")).includes(`<loc>${origin2}/about</loc>`) && (await read2("robots.txt")).includes("User-agent"), "sitemap.xml and robots.txt are exported");

console.log("The same site, told where it will be served");
r = await run([exporter, origin2, "--out", join(second, "_site"), "--extra-host", "127.0.0.1", "--base-path", "/sub/", "--live-url", "example.org"], second);
ok(r.code === 0, `the exporter finishes${r.code ? ": " + r.out.slice(-400) : ""}`);
home = await read2("index.html");
ok(home.includes(`rel="canonical" href="https://example.org/sub/about/"`) && home.includes(`property="og:url" content="https://example.org/sub/"`), "canonical and og:url point at the new address");
const cover = home.match(/property="og:image" content="https:\/\/example\.org\/sub\/([^"]+)"/)?.[1];
ok(cover && existsSync(join(second, "_site", cover)) && home.includes(`name="twitter:image" content="https://example.org/sub/${cover}"`), `the link-preview image is a full address of a file in the export${cover ? "" : ": " + home.match(/<meta[^>]*og:image[^>]*>/)?.[0]}`);
ok(home.includes(`href="/sub/framer-templates"`) && existsSync(join(second, "_site", "framer-templates", "index.html")), "page links carry the base path and still keep their own name");
const sitemap = await read2("sitemap.xml");
ok(sitemap.includes("<loc>https://example.org/sub/</loc>") && sitemap.includes("<loc>https://example.org/sub/framer-templates/</loc>") && (await read2("robots.txt")).includes("Sitemap: https://example.org/sub/sitemap.xml"), "the sitemap and robots.txt list the new addresses");

console.log("The same site with a page limit below its size");
r = await run([exporter, origin2, "--out", join(second, "_site"), "--extra-host", "127.0.0.1", "--max-pages", "3"], second);
report = JSON.parse(await readFile(join(second, "_site", "export-report.json"), "utf8"));
ok(r.code === 0 && report.pages.length === 3 && report.maxPages === 3 && report.overLimit?.length >= 2 && report.overLimit.every((u) => u.startsWith(origin2)), "the pages past the limit are listed in the report");
r = await run(["-e", check], second);
ok(r.code !== 0 && r.out.includes("maxPages") && !r.out.includes("OK:"), "the check stops the deploy and says which setting to change");

await rm(work, { recursive: true, force: true });
site.close();
site2.close();
elsewhere.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
