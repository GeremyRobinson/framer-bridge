// The tour (tour.html) on every size of screen: no scene changes size by itself (which
// shook everything below it on tablets), and the block that is taken apart always shows
// what its parts are. Opens the built page (_site) in Chromium.
//   sh scripts/build-site.sh && node tests/tour.test.mjs [screenshot folder]

import { join } from "node:path";
import { ok, wait, scene, finish, shots, page } from "./harness.mjs";

const open = async () => { await page.goto(new URL("tour.html", page.url()).href); await page.waitForSelector(".t-anat"); await wait(700); };
/** Every scene's height, each frame for a while: the scenes that had more than one. */
const restless = (ms) => page.evaluate(async (ms) => {
  const secs = [...document.querySelectorAll(".t-sec, .t-anat, .t-hero")], seen = secs.map(() => new Set()), layouts = new Set();
  const end = performance.now() + ms;
  while (performance.now() < end) {
    await new Promise((f) => requestAnimationFrame(f));
    secs.forEach((s, i) => seen[i].add(Math.round(s.getBoundingClientRect().height * 10) / 10));
    layouts.add([...document.querySelectorAll(".t-fit")].map((f) => f.className).join("|"));
  }
  const moving = secs.map((s, i) => (seen[i].size > 1 ? `${(s.querySelector(".t-display, .t-mega")?.innerText || "").replace(/\s+/g, " ").slice(0, 24)} ${[...seen[i]].join("/")}` : null)).filter(Boolean);
  return { moving, layouts: layouts.size, wide: document.documentElement.scrollWidth - innerWidth };
}, ms);

await scene("The tour at every width", { viewport: { width: 320, height: 900 } }, async () => {
  await open();
  const bad = [];
  let n = 0;
  // Every width a phone, a tablet or a small laptop has, 8px apart; tablets 2px apart.
  const widths = new Set();
  for (let w = 320; w <= 1300; w += 8) widths.add(w);
  for (let w = 690; w <= 830; w += 2) widths.add(w);
  for (const w of [...widths].sort((a, b) => a - b)) {
    await page.setViewportSize({ width: w, height: 900 });
    await wait(120);
    const r = await restless(260);
    n++;
    if (r.moving.length || r.layouts > 1 || r.wide > 0) bad.push(`${w}px: ${r.moving.join(", ") || (r.wide > 0 ? `page ${r.wide}px too wide` : "a scene keeps changing how it fits")}`);
  }
  ok(bad.length === 0, `at ${n} widths from 320 to 1300, no scene changes size by itself${bad.length ? ` (${bad.slice(0, 4).join(" · ")})` : ""}`);
});

for (const [w, h, what] of [[768, 1024, "an iPad held upright"], [744, 1133, "an iPad mini"], [390, 844, "a phone"]]) {
  await scene(`Scrolling the tour on ${what}`, { viewport: { width: w, height: h } }, async () => {
    await open();
    // Where each scene starts in the document, every frame, during a scroll to the end.
    await page.evaluate(() => {
      const marks = [...document.querySelectorAll(".t-sec, .t-anat, .t-hero")];
      window.__tops = marks.map(() => new Set()); window.__back = 0; window.__last = 0;
      const f = () => {
        marks.forEach((m, i) => window.__tops[i].add(Math.round(m.getBoundingClientRect().top + scrollY)));
        if (scrollY < window.__last - 0.5) window.__back++;
        window.__last = scrollY;
        requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
    const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    await page.mouse.move(w / 2, h / 2);
    for (let y = 0; y < total; y += 60) { await page.mouse.wheel(0, 60); await wait(16); }
    await wait(300);
    const r = await page.evaluate(() => ({ moved: window.__tops.filter((s) => s.size > 1).length, back: window.__back }));
    ok(r.moved === 0, "no scene moves from its place on the page while it scrolls by");
    ok(r.back === 0, "and the page never jumps back on the way down");
  });
}

// The block taken apart: spread, with a label for each of its four parts on screen.
const SIZES = [[1440, 900, "a desktop"], [1180, 820, "an iPad on its side"], [1024, 768, "a small iPad on its side"], [820, 1180, "an iPad Air upright"], [768, 1024, "an iPad upright"], [744, 1133, "an iPad mini"], [430, 932, "a large phone"], [390, 664, "a phone with its toolbars showing"], [360, 640, "a small phone"], [320, 568, "the smallest phone"]];
for (const [w, h, what] of SIZES) {
  await scene(`The block taken apart on ${what} (${w}×${h})`, { viewport: { width: w, height: h } }, async () => {
    await open();
    await page.evaluate(() => { const el = document.querySelector(".t-anat"), r = el.getBoundingClientRect(); scrollTo(0, scrollY + r.top + 0.8 * (r.height - innerHeight)); });
    await wait(400);
    if (shots) await page.screenshot({ path: join(shots, `block-${w}x${h}.png`) });
    const r = await page.evaluate(() => {
      const stage = document.querySelector(".t-anat-in").getBoundingClientRect();
      const inside = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.left >= -0.5 && b.right <= innerWidth + 0.5 && b.top >= 51 && b.bottom <= Math.min(innerHeight, stage.bottom) + 0.5; };
      const labels = [...document.querySelectorAll(".t-label")], boxes = labels.map((l) => l.querySelector("b").getBoundingClientRect());
      const parts = [...document.querySelectorAll(".t-big-card .t-part")].map((p) => p.getBoundingClientRect());
      const hit = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
      return {
        shown: labels.filter((l) => +getComputedStyle(l.parentElement).opacity > 0.95 && getComputedStyle(l.parentElement).display !== "none" && inside(l.querySelector("b"))).length,
        overParts: boxes.filter((b) => parts.some((p) => hit(b, p))).length,
        overEachOther: labels.filter((l, i) => i > 0 && l.getBoundingClientRect().top < labels[i - 1].getBoundingClientRect().bottom - 0.5).length,
        card: inside(document.querySelector(".t-big-card")), heading: inside(document.querySelector(".t-anat-text .t-display")),
        lines: Math.round(document.querySelector(".t-anat-text .t-display").getBoundingClientRect().height / parseFloat(getComputedStyle(document.querySelector(".t-anat-text .t-display")).lineHeight)),
      };
    });
    ok(r.shown === 4, `all four parts are named on screen (${r.shown} of 4)`);
    ok(r.overParts === 0 && r.overEachOther === 0, "no name sits on top of the block or of another name");
    ok(r.card && r.heading && r.lines === 2, "the whole block and its two-line heading fit on the screen");
  });
}

await finish();
