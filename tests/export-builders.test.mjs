// Runs the exporter (template/export.mjs) against a stand-in Webflow site and a
// stand-in WordPress site served from this machine, then the workflow's own "Check
// the export before publishing" script on what it wrote. The stand-ins are written
// the way those builders publish (read off live sites in December 2026): Webflow's
// checksummed tags and its loader that fetches the rest of its code by number;
// WordPress's feeds, API and sign-in beside its pages, and its files named in full.
//   node tests/export-builders.test.mjs

import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { lookup } from "node:dns/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

let failures = 0, passes = 0;
const ok = (cond, what) => { if (cond) { passes++; console.log("  ok  ", what); } else { failures++; console.log("  FAIL", what); } };
const run = (args, cwd) => new Promise((done) => execFile(process.execPath, args, { cwd }, (err, stdout, stderr) => done({ code: err ? err.code ?? 1 : 0, out: stdout + stderr })));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

// The exporter only reads an address inside a script or stylesheet as one when its
// host has a dot in it, so the stand-ins are served under names ending in .localhost.
const named = await lookup("cdn.localhost").then(() => true, () => false);
if (!named) { console.log("  skip  names ending in .localhost don't resolve on this machine, so the stand-in sites can't be served"); process.exit(0); }

const exporter = resolve("template/export.mjs");
const check = (await readFile("template/sync.yml", "utf8")).match(/node -e '\n([\s\S]*?)\n\s*'\n/)?.[1];
const work = await mkdtemp(join(tmpdir(), "bridge-builders-"));
const serve = (answer) => {
  const hits = [];
  const server = createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    hits.push(u.pathname + u.search);
    const send = (status, type, body, extra = {}) => { res.writeHead(status, { "content-type": type, ...extra }); res.end(body); };
    answer(u, send);
  }).listen(0);
  return { server, hits, port: server.address().port };
};
const exported = async (dir, origin, ...more) => {
  await mkdir(dir, { recursive: true });
  const r = await run([exporter, origin, "--out", join(dir, "_site"), ...more], dir);
  const report = r.code ? {} : JSON.parse(await readFile(join(dir, "_site", "export-report.json"), "utf8"));
  const files = r.code ? [] : (await readdir(join(dir, "_site"), { recursive: true })).map((f) => f.split("\\").join("/"));
  const read = (f) => readFile(join(dir, "_site", f), "utf8");
  return { ...r, report, files, read, verdict: await run(["-e", check], dir) };
};

// ------------------------------------------------------------------ Webflow

let cdn; // its media host, where the stylesheet, the scripts and the images live
const media = serve((u, send) => {
  const p = u.pathname;
  if (p === "/s1/css/studio.webflow.shared.abc123.min.css") return send(200, "text/css", `.hero{background-image:url(${cdn}/s1/bg.jpg)}@font-face{font-family:X;src:url("${cdn}/s1/font.woff2")}`);
  // The loader: everything else Webflow runs is fetched from its own folder, by number.
  if (p === "/s1/js/webflow.aaa111.bbb222.js") return send(200, "text/javascript", `(()=>{var r={};r.u=e=>"webflow.achunk."+({0:"c0ffee0000000001",102:"c0ffee0000000002"})[e]+".js",r.p=document.currentScript.src.replace(/\\/[^\\/]+$/,"/")})();`);
  if (p === "/s1/js/webflow.achunk.c0ffee0000000001.js") return send(200, "text/javascript", `(self.webpackChunk=self.webpackChunk||[]).push([["0"],{1:function(){var f="https://webflow.com/api/v1/form/"+document.documentElement.getAttribute("data-wf-site")}}]);`);
  if (p === "/s1/js/webflow.achunk.c0ffee0000000002.js") return send(200, "text/javascript", `(self.webpackChunk=self.webpackChunk||[]).push([["102"],{2:function(){var icon="${cdn}/img/webflow-badge-icon.svg",Webflow=window.Webflow||[]}}]);`);
  if (p === "/js/jquery-3.5.1.min.js") return send(200, "text/javascript", "window.jQuery=function(){}");
  if (p === "/img/webflow-badge-icon.svg") return send(200, "image/svg+xml", "<svg xmlns='http://www.w3.org/2000/svg'/>");
  if (/\.(png|jpg)$/.test(p)) return send(200, "image/png", PNG);
  if (/\.(woff2|mp4|webm)$/.test(p)) return send(200, "application/octet-stream", "x");
  send(404, "text/plain", "");
});
cdn = `http://cdn.localhost:${media.port}`;

let wf;
const wfPage = (title, body = "") => `<!DOCTYPE html><!-- This site was created in Webflow. https://webflow.com --><!-- Last Published: Sat Dec 05 2026 09:04:32 GMT+0000 (Coordinated Universal Time) --><html data-wf-domain="studio.webflow.io" data-wf-page="p1" data-wf-site="s1" lang="en"><head><meta charset="utf-8"/><title>${title}</title>
<meta content="Webflow" name="generator"/>
<link href="${cdn}/s1/css/studio.webflow.shared.abc123.min.css" rel="stylesheet" type="text/css" integrity="sha384-61jDwwJd6zga6ZojoVznD" crossorigin="anonymous"/>
<link rel="stylesheet" href="https://unpkg.example/swiper.css" integrity="sha384-someoneElses"/>
</head><body>
<div class="w-nav"><a href="/" class="w-nav-link">Home</a><a href="/about" class="w-nav-link">About</a><a href="/blog/first-post">A post</a></div>
${body}
<script src="${cdn}/js/jquery-3.5.1.min.js?site=s1" type="text/javascript" integrity="sha256-9/aliU8dGd2tb6OSsuzixeV4y" crossorigin="anonymous"></script>
<script src="${cdn}/s1/js/webflow.aaa111.bbb222.js" type="text/javascript" integrity="sha384-MGs9IXygUFCBRRHiq0rO9" crossorigin="anonymous"></script>
</body></html>`;
const wfSite = serve((u, send) => {
  const p = u.pathname;
  if (p === "/") return send(200, "text/html", wfPage("Studio", `
<img src="${cdn}/s1/hero.png" loading="lazy" sizes="100vw" srcset="${cdn}/s1/hero-p-500.png 500w, ${cdn}/s1/hero.png 800w" alt=""/>
<div data-poster-url="${cdn}/s1/video-poster.jpg" data-video-urls="${cdn}/s1/video.mp4,${cdn}/s1/video.webm" class="w-background-video"></div>
<div class="w-form"><form id="email-form" name="email-form" data-name="Email Form" method="get" data-wf-page-id="p1" data-wf-element-id="e1"><input class="w-input" type="email" name="email"/><input type="submit" class="w-button" value="Send"/></form></div>
<form action="/search" class="w-form"><input class="w-input" type="search" name="query"/></form>`));
  if (p === "/about") return send(200, "text/html", wfPage("About"));
  if (p === "/blog/first-post") return send(200, "text/html", wfPage("A post"));
  if (p === "/search") return send(200, "text/html", wfPage("Search results"));
  if (p === "/404") return send(404, "text/html", wfPage("Not Found"));
  if (p === "/sitemap.xml") return send(200, "application/xml", `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${["", "/about", "/blog/first-post"].map((x) => `<url><loc>${wf}${x}</loc></url>`).join("")}</urlset>`);
  send(404, "text/html", "<!doctype html><title>Not Found</title>");
});
wf = `http://localhost:${wfSite.port}`;

console.log("A Webflow site");
let x = await exported(join(work, "webflow"), wf, "--extra-host", "cdn.localhost");
ok(x.code === 0, `the exporter finishes${x.code ? ": " + x.out.slice(-600) : ""}`);
ok(x.report.builder === "webflow", `it works out from the homepage that Webflow made it (${x.report.builder})`);
ok(["index.html", "about/index.html", "blog/first-post/index.html"].every((f) => x.report.pages?.includes(f)), "its pages are exported");
const mediaDir = `assets/cdn.localhost_${media.port}`;
let home = x.code ? "" : await x.read("index.html");
ok(x.files.includes(`${mediaDir}/s1/js/webflow.aaa111.bbb222.js`) && ["c0ffee0000000001", "c0ffee0000000002"].every((h) => x.files.includes(`${mediaDir}/s1/js/webflow.achunk.${h}.js`)), "the parts of its script that the loader fetches by number are downloaded, beside the loader that looks for them there");
ok(x.files.includes(`${mediaDir}/img/webflow-badge-icon.svg`), "and so is what those parts load in turn");
ok(["s1/hero.png", "s1/hero-p-500.png", "s1/video-poster.jpg", "s1/video.mp4", "s1/video.webm", "s1/bg.jpg", "s1/font.woff2"].every((f) => x.files.includes(`${mediaDir}/${f}`)), "images at every size, the background video and its poster, and what the stylesheet uses are all there");
ok(x.files.some((f) => f.startsWith(`${mediaDir}/js/jquery-3.5.1.min__`) && f.endsWith(".js")), "jQuery, which Webflow serves from another host with a query, is local too");
ok(!home.includes(cdn) && home.includes(`data-video-urls="/${mediaDir}/s1/video.mp4,/${mediaDir}/s1/video.webm"`), "the homepage loads none of it from Webflow's media host any more");
const tags = home.match(/<(?:script|link)\b[^>]*>/g) || [];
ok(tags.filter((t) => t.includes(mediaDir)).length === 3 && tags.filter((t) => t.includes(mediaDir)).every((t) => !/integrity=/.test(t)), "the checksums are gone from the tags of files the export rewrote, so browsers don't refuse them");
ok(tags.some((t) => t.includes("unpkg.example") && t.includes('integrity="sha384-someoneElses"')), "a file still loaded from someone else's host keeps its checksum");
ok(home.includes('data-wf-site="s1"') && home.includes("w-nav-link") && (await x.read(`${mediaDir}/s1/js/webflow.achunk.c0ffee0000000002.js`)).includes("window.Webflow"), "Webflow's own names stay: its script looks them up while it runs");
ok(!/name="generator"/.test(home) && home.includes("Last Published"), "the generator tag is dropped; the publish stamp stays");
ok(!home.includes('searchParams.get("range")'), "the CMS helper another builder needs isn't added to its pages");
ok(x.report.publish?.publishedAt === "2026-12-05T09:04:32.000Z", `the report says when it was last published in Webflow (${x.report.publish?.publishedAt})`);
ok(x.report.notes?.length === 2 && /Forms on 1 page still send to Webflow/.test(x.report.notes[0]) && /Site search \(on 1 page\)/.test(x.report.notes[1]), `and what won't work in the copy: its form and its search (${x.report.notes?.length} notes)`);
ok(x.verdict.code === 0 && x.verdict.out.includes("OK: 4 pages") && (x.verdict.out.match(/::notice::/g) || []).length === 2, "the workflow's check passes it, and shows those notes on the run");
x = await exported(join(work, "webflow-static"), wf, "--extra-host", "cdn.localhost", "--static");
ok(x.code === 0 && x.report.notes?.length === 0 && !x.files.some((f) => f.endsWith(".js")), "exported without scripts, there is nothing of Webflow's left to warn about");

// ------------------------------------------------------------------ WordPress

let wp;
const wpPage = (title, body = "") => `<!DOCTYPE html><html lang="en-US"><head><meta charset="UTF-8" /><title>${title}</title>
<meta name="generator" content="WordPress 6.8.1" />
<link rel="alternate" type="application/rss+xml" title="Studio &raquo; Feed" href="${wp}/feed/" />
<link rel="alternate" type="application/rss+xml" title="Studio &raquo; Comments Feed" href="${wp}/comments/feed/" />
<link rel="alternate" title="oEmbed (JSON)" type="application/json+oembed" href="${wp}/wp-json/oembed/1.0/embed?url=${encodeURIComponent(wp + "/")}" />
<link rel="alternate" title="oEmbed (XML)" type="text/xml+oembed" href="${wp}/wp-json/oembed/1.0/embed?url=${encodeURIComponent(wp + "/")}&#038;format=xml" />
<link rel="https://api.w.org/" href="${wp}/wp-json/" />
<link rel="alternate" title="JSON" type="application/json" href="${wp}/wp-json/wp/v2/pages/2" />
<link rel="EditURI" type="application/rsd+xml" title="RSD" href="${wp}/xmlrpc.php?rsd" />
<link rel='shortlink' href='${wp}/?p=2' />
<link rel="alternate" hreflang="fi" href="${wp}/fi/" />
<link rel="canonical" href="${wp}/" />
<link rel='stylesheet' id='theme-css' href='${wp}/wp-content/themes/studio/style.css?ver=1.2' media='all' />
<link rel='stylesheet' id='wp-block-library-css' href='${wp}/wp-includes/css/dist/block-library/style.min.css?ver=6.8.1&#038;x=1' media='all' />
<script src="${wp}/wp-includes/js/jquery/jquery.min.js?ver=3.7.1" id="jquery-core-js"></script>
<script>var studio = {"ajaxurl":"${wp.replace(/\//g, "\\/")}\\/wp-admin\\/admin-ajax.php","logo":"${wp.replace(/\//g, "\\/")}\\/wp-content\\/uploads\\/2026\\/11\\/logo.png"};</script>
</head><body class="home blog wp-embed-responsive">
<a href="${wp}/">Home</a> <a href="${wp}/about/">About</a> <a href="${wp}/2026/11/hello-world/">Hello world</a> <a href="${wp}/category/news/">News</a>
<a href="${wp}/feed/">RSS</a> <a href="${wp}/wp-login.php">Log in</a> <a href="${wp}/wp-admin/">Site admin</a>
<a href="${wp}/old-page/">A page that was deleted</a> <a href="${wp}/downloads/price-list">Price list</a>
<form role="search" method="get" class="search-form" action="${wp}/"><input type="search" name="s" /></form>
${body}
</body></html>`;
const wpSite = serve((u, send) => {
  const p = u.pathname;
  if (p === "/") return send(200, "text/html", wpPage("Studio", `
<img src="${wp}/wp-content/uploads/2026/11/photo-300x200.jpg" srcset="${wp}/wp-content/uploads/2026/11/photo-300x200.jpg 300w, ${wp}/wp-content/uploads/2026/11/photo.jpg 1200w" alt="" />
<img class="lazy" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-lazy-src="${wp}/wp-content/uploads/2026/11/lazy.jpg" alt="" />`));
  if (p === "/about/" || p === "/about") return send(200, "text/html", wpPage("About", `<div class="wpcf7" id="wpcf7-f12"><form action="/about/#wpcf7-f12" method="post" class="wpcf7-form"><input name="your-email" /></form></div>`));
  if (p === "/2026/11/hello-world/" || p === "/2026/11/hello-world") return send(200, "text/html", wpPage("Hello world", `<form action="${wp}/wp-comments-post.php" method="post" id="commentform" class="comment-form"><textarea name="comment"></textarea></form>`));
  if (p === "/category/news/" || p === "/category/news") return send(200, "text/html", wpPage("News"));
  if (p === "/fi/" || p === "/fi") return send(200, "text/html", wpPage("Studio (suomeksi)"));
  if (p === "/downloads/price-list") return send(200, "application/pdf", "%PDF-1.4");
  if (p === "/feed/" || p === "/comments/feed/") return send(200, "application/rss+xml; charset=UTF-8", "<rss/>");
  if (p === "/wp-login.php") return send(200, "text/html", "<!doctype html><title>Log In</title><form></form>");
  if (p.startsWith("/wp-admin")) return send(302, "text/html", "", { location: `${wp}/wp-login.php` });
  if (p === "/xmlrpc.php") return send(200, "text/xml", "<rsd/>");
  if (p === "/wp-json/wp/v2/posts") return send(200, "application/json", `[{"modified_gmt":"2026-11-20T10:00:00"}]`);
  if (p === "/wp-json/wp/v2/pages") return send(200, "application/json", `[{"modified_gmt":"2026-12-01T08:30:00"}]`);
  if (p.startsWith("/wp-json")) return send(200, "application/json", "{}");
  if (p === "/wp-content/themes/studio/style.css") return send(200, "text/css", "body{background:url(images/bg.png)}");
  if (p === "/wp-includes/css/dist/block-library/style.min.css") return send(200, "text/css", ".wp-block{margin:0}");
  if (p.endsWith(".js")) return send(200, "text/javascript", "window.jQuery=function(){}");
  if (/\.(png|jpg)$/.test(p)) return send(200, "image/png", PNG);
  // WordPress sends /sitemap.xml on to its own index, which lists one sitemap per kind of page.
  if (p === "/sitemap.xml") return send(302, "text/plain", "", { location: `${wp}/wp-sitemap.xml` });
  if (p === "/wp-sitemap.xml") return send(200, "application/xml", `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${wp}/wp-sitemap-posts-post-1.xml</loc></sitemap><sitemap><loc>${wp}/wp-sitemap-posts-page-1.xml</loc></sitemap></sitemapindex>`);
  if (p === "/wp-sitemap-posts-post-1.xml") return send(200, "application/xml", `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${wp}/2026/11/hello-world/</loc></url></urlset>`);
  if (p === "/wp-sitemap-posts-page-1.xml") return send(200, "application/xml", `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${wp}/</loc></url><url><loc>${wp}/about/</loc></url></urlset>`);
  send(404, "text/html", "<!doctype html><title>Page not found</title>");
});
wp = `http://blog.localhost:${wpSite.port}`;

console.log("A WordPress site");
x = await exported(join(work, "wordpress"), wp);
ok(x.code === 0, `the exporter finishes${x.code ? ": " + x.out.slice(-600) : ""}`);
ok(x.report.builder === "wordpress", `it works out from the homepage that WordPress made it (${x.report.builder})`);
ok(["index.html", "about/index.html", "2026/11/hello-world/index.html", "category/news/index.html", "fi/index.html"].every((f) => x.report.pages?.includes(f)), "its pages, posts and archives are exported, found through its sitemaps and its links");
const asked = wpSite.hits.filter((h) => /^\/(wp-login\.php|wp-admin|xmlrpc\.php|feed|comments\/feed|wp-json\/oembed|wp-json\/$|wp-json\/wp\/v2\/pages\/2)/.test(h));
ok(asked.length === 0, `the sign-in, the admin, the feeds and the API are never fetched as if they were pages${asked.length ? ": " + asked.join(", ") : ""}`);
const own = `assets/blog.localhost_${wpSite.port}`;
ok(x.files.some((f) => f.startsWith(`${own}/wp-content/themes/studio/style__`) && f.endsWith(".css")) && x.files.includes(`${own}/wp-content/themes/studio/images/bg.png`), "the theme's stylesheet and what it uses are downloaded");
ok(x.files.some((f) => f.startsWith(`${own}/wp-includes/css/dist/block-library/style.min__`)) && x.files.some((f) => f.startsWith(`${own}/wp-includes/js/jquery/jquery.min__`)), "and WordPress's own styles and scripts, whose addresses carry a version and an &#038;");
ok(["photo.jpg", "photo-300x200.jpg", "lazy.jpg", "logo.png"].every((f) => x.files.includes(`${own}/wp-content/uploads/2026/11/${f}`)), "uploads at every size, including one a lazy-loading plug-in names and one named inside a script");
home = x.code ? "" : await x.read("index.html");
ok(home.includes(`data-lazy-src="/${own}/wp-content/uploads/2026/11/lazy.jpg"`) && home.includes(`"logo":"\\/${own.replace(/\//g, "\\/")}\\/wp-content\\/uploads\\/2026\\/11\\/logo.png"`) && !new RegExp(`${wp}/wp-(content|includes)/`).test(home), "the homepage loads all of them from the copy");
ok(!/application\/rss\+xml|api\.w\.org|EditURI|oembed|shortlink|wp-json\/wp\/v2/.test(home) && !/name="generator"/.test(home), "the <head> no longer points at feeds, the API or the editing tools, which aren't in the copy");
ok(home.includes(`<link rel="canonical" href="${wp}/" />`) && home.includes(`hreflang="fi" href="${wp}/fi/"`), "its canonical address and its other languages stay");
ok(home.includes(`href="/about/"`) && home.includes(`href="${wp}/feed/"`) && home.includes(`href="${wp}/wp-login.php"`), "links to pages stay in the copy; the feed and the sign-in still lead to the WordPress site");
ok(x.report.failures?.length === 1 && x.report.failures[0] === `${wp}/old-page (linked page, HTTP 404)`, `a dead link on the site is reported as a dead link (${x.report.failures?.join("; ")})`);
ok(x.report.notPages?.length === 1 && x.report.notPages[0] === `${wp}/downloads/price-list`, "a link that answers with a download is listed as not a page, not as a failure");
ok(x.report.publish?.publishedAt === "2026-12-01T08:30:00.000Z", `the report gives the date of the newest edit, asked of WordPress (${x.report.publish?.publishedAt})`);
const notes = x.report.notes || [];
ok(notes.length === 3 && /Comment forms \(on 1 page\)/.test(notes[0]) && /search box \(on 5 pages\)/.test(notes[1]) && /Contact forms \(on 1 page\)/.test(notes[2]), `and what won't work in the copy: comments, search and a contact form (${notes.length} notes)`);
ok(x.verdict.code === 0 && x.verdict.out.includes("OK: 6 pages") && x.verdict.out.includes(`::notice::1 link on the site leads to a page that is not there: ${wp}/old-page`), `the workflow's check passes it: the dead link is said on the run and doesn't block a publish${x.verdict.code ? ": " + x.verdict.out.slice(0, 300) : ""}`);

console.log("The same site, with a page its sitemap lists gone missing");
let lost = true;
const flaky = serve((u, send) => {
  if (u.pathname === "/sitemap.xml") return send(200, "application/xml", `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>http://localhost:${flaky.port}/</loc></url><url><loc>http://localhost:${flaky.port}/pricing</loc></url></urlset>`);
  if (u.pathname === "/") return send(200, "text/html", `<!doctype html><title>Home</title><a href="/pricing">Pricing</a>`);
  if (u.pathname === "/pricing" && !lost) return send(200, "text/html", `<!doctype html><title>Pricing</title>`);
  send(404, "text/html", "<!doctype html><title>Not found</title>");
});
x = await exported(join(work, "plain"), `http://localhost:${flaky.port}`);
ok(x.report.builder === "site", `a site made with neither is exported as it is (${x.report.builder})`);
ok(x.report.failures?.some((f) => f.endsWith("/pricing (page, HTTP 404)")) && x.verdict.code !== 0 && x.verdict.out.includes("pages failed"), "a page the site itself lists must be there: the check stops the publish");
lost = false;
x = await exported(join(work, "plain"), `http://localhost:${flaky.port}`, "--builder", "nonsense");
ok(x.code === 0 && x.report.builder === "site" && x.out.includes('--builder "nonsense" is not one of') && x.verdict.code === 0, "an unknown --builder is said so, and the exporter works it out itself");

for (const s of [media, wfSite, wpSite, flaky]) s.server.close();
await rm(work, { recursive: true, force: true });
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
