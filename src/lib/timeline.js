// Timelines, as data: lanes (one per system), pills (work, sized by how long it took),
// dashed waits, joins (a step that waits on others, counting them in) and marks (moments).
// Built from what GitHub reports about a site's sync runs, their jobs and their steps.
// Times are seconds from the start of a run (a sync), or minutes before now (activity).

import { model, onVercel, liveUrl } from "./status.js";
import { host } from "./format.js";
import { runTitle, runState } from "./ai.js";
import { BUILDERS, builderOfProject } from "./builders.js";

const ms = (iso) => (iso ? Date.parse(iso) : NaN);
export const mmss = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;

/** A site's four systems, as lanes: where it's designed, its code, its host, its address. */
export function siteLanes(p) {
  const name = p.full.split("/")[1];
  const framer = p.config?.framerUrl ? host(p.config.framerUrl) : "";
  return [
    { key: "framer", cat: "design", icon: builderOfProject(p), name: BUILDERS[builderOfProject(p)].name, note: framer },
    { key: "github", cat: "code", icon: "repo", name: "GitHub", note: name },
    { key: "host", cat: "host", icon: onVercel(p) ? "vercel" : "globe", name: onVercel(p) ? "Vercel" : "GitHub Pages" },
    { key: "address", cat: "address", icon: "domain", name: host(p.config?.domain ? `https://${p.config.domain}/` : liveUrl(p)) },
  ];
}

// Which lane each of the sync's steps belongs to, and what it's called there. Steps not
// listed (setting up a job, checking out, caching) are GitHub's housekeeping and are left out.
const STEPS = [
  [/fingerprint|already published/i, 0, "Check"],
  [/export the site/i, 0, "Export"],
  // Seconds-long steps join the pill before them, so every pill can be read.
  [/check the export/i, 0, "Export"],
  [/save the design/i, 1, "Rebuild the React version"],
  [/rebuild/i, 1, "Rebuild the React version"],
  [/commit/i, 1, "Commit"],
  [/deploy-pages|wait for vercel|remember this version/i, 2, "Deploy"],
];
const JOBS = { "Check for changes": [0, "Check"], "Check Framer": [0, "Check"], Export: [0, "Export"], Deploy: [2, "Deploy"] };
const outcome = (c) => (c === "success" ? "ok" : c === "failure" || c === "timed_out" ? "err" : c === "skipped" || c === "cancelled" ? "skip" : null);

/** The runs that shipped, and how long a sync typically takes: the median of those. */
export function typical(p) {
  const d = (p.runs || []).filter((r) => r.status === "completed" && r.conclusion === "success")
    .map((r) => ({ r, jobs: p.jobs?.get(r.id) || [] }))
    .filter(({ jobs }) => jobs.find((j) => j.name === "Deploy")?.conclusion === "success")
    .map(({ r }) => (ms(r.updated_at) - ms(r.run_started_at || r.created_at)) / 1000)
    .filter((s) => s > 0).sort((a, b) => a - b);
  return d.length ? d[Math.floor(d.length / 2)] : null;
}

/** One sync run as a timeline. now: seconds since it started, while it runs. */
export function syncSpec(p, run, nowMs = Date.now()) {
  const t0 = ms(run.run_started_at || run.created_at);
  const at = (iso) => (ms(iso) - t0) / 1000;
  const running = run.status !== "completed";
  const now = running ? Math.max(0, (nowMs - t0) / 1000) : null;
  const jobs = p.jobs?.get(run.id) || [];
  const items = [];
  const push = (lane, label, s, e, o) => {
    // Steps in a row with the same name become one pill.
    const last = items.findLast((i) => i.lane === lane);
    if (last && last.label === label && last.e != null && s - last.e < 2) { last.e = e; last.o = o === "err" || last.o === "err" ? "err" : o; return; }
    items.push({ lane, label, s, e, o });
  };
  for (const job of jobs) {
    if (!job.started_at || outcome(job.conclusion) === "skip") continue;
    const steps = (job.steps || []).filter((s) => s.started_at).map((s) => [STEPS.find(([re]) => re.test(s.name)), s]).filter(([m]) => m);
    if (steps.length) for (const [[, lane, label], s] of steps) push(lane, label, at(s.started_at), s.completed_at ? at(s.completed_at) : null, outcome(s.conclusion));
    else if (JOBS[job.name]) push(JOBS[job.name][0], JOBS[job.name][1], at(job.started_at), job.completed_at ? at(job.completed_at) : null, outcome(job.conclusion));
  }
  // The export's size, on the export of the version that's live now.
  const ex = items.find((i) => i.label === "Export");
  const lastExport = model(p).lastExport;
  if (ex && p.report?.pages && lastExport?.run.id === run.id) ex.label = `Export ${p.report.pages.length} page${p.report.pages.length === 1 ? "" : "s"}`;
  // Did the address answer with the new version? Bridge checks it after every deploy.
  const dep = items.find((i) => i.lane === 2);
  const marks = [];
  if (dep?.e != null && p.liveCheckedAt) {
    const c = at(p.liveCheckedAt);
    if (c >= dep.e && c - dep.e < 300) marks.push({ lane: 3, t: c, label: p.liveUp ? "Answers" : "Not answering", o: p.liveUp ? "ok" : "err" });
  }
  const ends = items.map((i) => i.e ?? now ?? 0).concat(marks.map((m) => m.t));
  const end = Math.max(0, ...ends);
  const typ = typical(p);
  const t1 = Math.max(20, end + 4, running ? Math.max(now + 6, typ || 0) : 0);
  // Waits: each lane is dashed from the start until its first pill. A lane still waiting
  // while the run goes on is dashed up to now.
  const waits = [];
  for (let l = 0; l < 4; l++) {
    const first = items.find((i) => i.lane === l);
    if (first && first.s > 1) waits.push({ lane: l, s: 0, e: first.s });
    else if (!first && running && l < 3) waits.push({ lane: l, s: 0, e: now });
  }
  if (dep?.e != null) waits.push({ lane: 3, s: 0, e: marks[0]?.t ?? (running ? now : dep.e) });
  // The deploy waits for the check and the export: a join that counts them in.
  const joins = [];
  if (dep) {
    const from = [0, 1].map((l) => items.filter((i) => i.lane === l && i.e != null && i.e <= dep.s + 0.5).pop()).filter(Boolean).map((i) => ({ lane: i.lane, t: i.e }));
    if (from.length) joins.push({ lane: 2, at: Math.max(...from.map((f) => f.t)) + (dep.s - Math.max(...from.map((f) => f.t))) / 2, from });
  }
  const step = [5, 10, 15, 30, 60, 120, 300, 600, 1800].find((s) => t1 / s <= 6) || 3600;
  const ticks = [];
  for (let t = 0; t <= t1; t += step) ticks.push([t, mmss(t)]);
  return { t0: 0, t1, ticks, lanes: siteLanes(p), items, waits, joins, marks, now, typical: typ, end, running, failed: items.some((i) => i.o === "err") };
}

const DOING = { Check: "Checking for changes", "Rebuild the React version": "Rebuilding the React version", Commit: "Committing the export", Deploy: "Deploying" };
/** What a run is doing at a time t (seconds into it), in a few words. */
export function doing(spec, t) {
  const cur = spec.items.find((i) => t >= i.s && (i.e == null || t < i.e));
  if (!cur) return null;
  return DOING[cur.label] || cur.label.replace(/^Export/, "Exporting");
}

/** How long each system worked in a run: [{ lane, secs }], and the run's length. */
export function perSystem(spec) {
  return spec.lanes.slice(0, 3).map((ln, i) => ({ ...ln, secs: spec.items.filter((x) => x.lane === i).reduce((a, x) => a + ((x.e ?? spec.now ?? x.s) - x.s), 0) }));
}

/** The last hours of a site, as moments on its four lanes. Times in minutes before now. */
export function activitySpec(p, hours = 6, nowMs = Date.now()) {
  const ago = (iso) => (ms(iso) - nowMs) / 60000;
  const marks = [];
  const counts = [0, 0, 0, 0].map(() => ({}));
  const add = (lane, t, kind, mark) => { if (t >= -hours * 60 && t <= 0) { marks.push({ lane, t, ...mark }); counts[lane][kind] = (counts[lane][kind] || 0) + 1; } };
  for (const it of model(p).infos) {
    const at = it.run.run_started_at || it.run.created_at;
    const took = (ms(it.run.updated_at) - ms(at)) / 1000;
    if (it.changed) add(0, ago(it.check?.completed_at || at), "publish", { label: "New publish" });
    if (it.running) add(1, ago(at), "sync", { label: "Syncing", o: "busy" });
    else if (it.s.check === "err" || it.s.build === "err" || it.s.deploy === "err") add(1, ago(at), "failed", { label: it.s.check === "err" ? "Couldn't reach Framer" : it.s.build === "err" ? "Export failed" : "Deploy failed", o: "err" });
    else if (it.s.deploy === "ok") add(1, ago(at), "sync", { label: `Synced · ${mmss(took)}` });
    else add(1, ago(at), "check", { q: true });
    if (it.s.deploy === "ok") add(2, ago(it.deploy.completed_at || it.run.updated_at), "deploy", { label: "Deployed" });
    if (it.s.deploy === "err") add(2, ago(it.deploy.completed_at || it.run.updated_at), "failed", { label: "Failed", o: "err" });
  }
  if (p.liveCheckedAt) add(3, ago(p.liveCheckedAt), "check", { q: true, o: p.liveUp ? null : "err", label: p.liveUp ? null : "Not answering" });
  marks.sort((a, b) => a.t - b.t);
  const ticks = [];
  for (let h = hours; h >= 1; h--) ticks.push([-h * 60, `−${h}h`]);
  const say = (c, words) => words.map(([k, one, many]) => c[k] && `${c[k]} ${c[k] === 1 ? one : many}`).filter(Boolean).join(" · ") || "Nothing";
  const lanes = siteLanes(p).map((ln, i) => ({ ...ln, sum: say(counts[i], [
    [["publish", "new publish", "new publishes"]], [["sync", "sync", "syncs"], ["check", "quiet check", "quiet checks"], ["failed", "failed", "failed"]],
    [["deploy", "deploy", "deploys"], ["failed", "failed", "failed"]], [["check", "check", "checks"]],
  ][i]) }));
  // How far back GitHub's runs reach: older moments aren't loaded.
  const oldest = (p.runs || []).at(-1);
  const from = oldest ? ago(oldest.run_started_at || oldest.created_at) : 0;
  return { t0: -hours * 60, t1: 0, nowAt: 0, ticks, lanes, items: [], waits: [], joins: [], marks, from: p.runs?.length >= 12 && from > -hours * 60 ? from : null };
}


// ------------------------------------------------------------------ Claude's runs


const WINDOWS = [[120, "2 hours"], [180, "3 hours"], [360, "6 hours"], [1440, "24 hours"], [10080, "7 days"]];
/**
 * Every Claude account as a lane, each run a pill as long as it took. The window is the
 * shortest that holds the latest five runs. Times in minutes before now.
 */
export function aiSpec(accounts, nowMs = Date.now()) {
  const ago = (iso) => (ms(iso) - nowMs) / 60000;
  const all = accounts.flatMap(({ d }) => d?.runs || []);
  const latest = all.map((r) => ago(r.run_started_at || r.created_at)).sort((a, b) => b - a).slice(0, 5);
  const oldest = latest.length ? latest[latest.length - 1] : 0;
  const [span, words] = WINDOWS.find(([m]) => -oldest * 1.04 <= m) || WINDOWS[WINDOWS.length - 1];
  const items = [];
  accounts.forEach(({ d }, lane) => {
    for (const r of d?.runs || []) {
      const s = ago(r.run_started_at || r.created_at);
      if (s < -span) continue;
      const st = runState(r);
      items.push({ lane, s, e: st === "busy" ? null : Math.min(0, Math.max(s + span / 400, ago(r.updated_at))), label: runTitle(r), o: st || null, run: r });
    }
  });
  const step = span <= 180 ? 30 : span <= 360 ? 60 : span <= 1440 ? 240 : 1440;
  const ticks = [];
  for (let t = -span; t < 0; t += step) ticks.push([t, step >= 1440 ? `−${-t / 1440}d` : t % 60 ? `−${Math.floor(-t / 60) ? `${Math.floor(-t / 60)}h ` : ""}${-t % 60}m` : `−${-t / 60}h`]);
  const lanes = accounts.map(({ a }) => ({ key: a.id, cat: "ai", icon: "claude", name: a.name, note: a.trigger }));
  return { t0: -span, t1: 0, nowAt: 0, ticks, lanes, items, waits: [], joins: [], marks: [], end: 0, running: items.some((i) => i.e == null), words };
}
