// What a connection is doing, read from GitHub: the sync workflow's runs and jobs,
// GitHub Pages or Vercel, and the live site itself.

import { gh, LEGACY, WORKFLOW_FILE, PULL_WORKFLOW } from "./github.js";
import { secs, dayFmt, timeFmt, dur } from "./format.js";
import { sourceName } from "./builders.js";

export const pub = (r) => r?.publish || r?.framer; // older exports call it "framer"
export const workflowOf = (p) => (p?.config?.legacy ? LEGACY.workflow : WORKFLOW_FILE);
// Private repositories are hosted on Vercel: GitHub Pages on a private repo needs a paid plan.
export const onVercel = (p) => p?.config?.host === "vercel";
/** Vercel's page for importing this repository as a project that serves site/. */
export const vercelImportUrl = (full) => `https://vercel.com/new/import?s=${encodeURIComponent(`https://github.com/${full}`)}&project-name=${encodeURIComponent(full.split("/")[1].toLowerCase())}&root-directory=site`;
/** Where a Vercel site may be: the address saved for it, else its likely vercel.app one. */
export const vercelCandidates = (p) => [...new Set([p.config.liveUrl, `https://${p.full.split("/")[1].toLowerCase()}.vercel.app/`].filter(Boolean))];

export function liveUrl(p) {
  if (onVercel(p)) return p.vercelUrl || vercelCandidates(p)[0];
  if (p.pages?.html_url) return p.pages.html_url.replace(/\/?$/, "/");
  if (p.config.domain) return `https://${p.config.domain}/`;
  const [owner, repo] = p.full.split("/");
  return repo.toLowerCase() === `${owner.toLowerCase()}.github.io` ? `https://${repo}/` : `https://${owner.toLowerCase()}.github.io/${repo}/`;
}

/**
 * run id and attempt -> jobs, for runs that have finished (they never change again).
 * Running a run again keeps its id and raises its attempt, so the attempt is in the key.
 */
const jobCache = new Map();
const attemptOf = (run) => `${run.id}:${run.run_attempt || 1}`;
async function jobsFor(full, run, last) {
  const key = attemptOf(run);
  if (jobCache.has(key)) return jobCache.get(key);
  // Not answered: what was known for this attempt stays.
  const jobs = await gh(`/repos/${full}/actions/runs/${run.id}/jobs`).then((r) => r.jobs || [], () => last || []);
  if (run.status === "completed" && jobs.length) jobCache.set(key, jobs);
  return jobs;
}

/** An answer GitHub didn't give. Whatever was known before stays as it was. */
const FAILED = Symbol("failed");

/**
 * Fill in a project's runs, jobs, hosting and live state. Mutates p and returns it.
 * A read GitHub doesn't answer (it is down, or the hourly limit is used up) changes
 * nothing: an empty answer would say the site was never set up. light: skip what only
 * changes by hand (GitHub Pages' settings, the workflow being paused).
 */
export async function loadStatus(p, { light = false } = {}) {
  const full = p.full;
  light = light && p.loaded;
  let failed = null;
  const fail = (err) => { failed = err; return FAILED; };
  const [runs, pages, deployments, workflow] = await Promise.all([
    gh(`/repos/${full}/actions/workflows/${workflowOf(p)}/runs?per_page=12`).catch(fail),
    onVercel(p) ? null : light ? FAILED : gh(`/repos/${full}/pages`).catch((err) => (err.status === 404 ? { missing: true } : fail(err))),
    // On Vercel, the "Vercel" statuses Vercel's GitHub app puts on main's commits (newest
    // first); finding one also shows the repository is linked.
    onVercel(p)
      ? gh(`/repos/${full}/commits/main/statuses?per_page=50`).then((ss) => ss.filter((x) => x.context?.startsWith("Vercel") && x.creator?.login?.startsWith("vercel")), fail)
      : gh(`/repos/${full}/deployments?environment=github-pages&per_page=1`).catch(fail),
    light ? FAILED : gh(`/repos/${full}/actions/workflows/${workflowOf(p)}`).catch((err) => (err.status === 404 ? null : fail(err))),
  ]);
  p.readError = failed ? failed.message : null;
  // Nothing known yet and GitHub isn't saying: still loading, not "never set up".
  if (runs === FAILED && !p.runs) return p;
  const lastJobs = p.jobs || new Map(), lastAttempt = p.attempts || new Map();
  if (runs !== FAILED) p.runs = runs.workflow_runs || [];
  const jobs = await Promise.all(p.runs.map((r) => jobsFor(full, r, lastAttempt.get(r.id) === attemptOf(r) ? lastJobs.get(r.id) : null)));
  p.jobs = new Map(p.runs.map((r, i) => [r.id, jobs[i]]));
  p.attempts = new Map(p.runs.map((r) => [r.id, attemptOf(r)]));
  if (pages !== FAILED) p.pages = pages;
  if (deployments !== FAILED) {
    p.lastDeploy = onVercel(p) ? deployments.find((x) => x.state === "success")?.updated_at || null : deployments[0]?.created_at || null;
    if (onVercel(p)) {
      p.vercelLinked = deployments.length > 0;
      p.vercelDeploys = deployments.slice(0, 5);
    }
  }
  if (workflow !== FAILED) p.paused = !!workflow?.state && workflow.state !== "active";
  // The export report lives on the live site, so fetching it doubles as an uptime check.
  if (p.lastDeploy) {
    p.liveUp = false;
    p.vercelUrl = null;
    for (const url of onVercel(p) ? vercelCandidates(p) : [liveUrl(p)]) {
      try {
        const res = await fetch(url + "export-report.json", { cache: "no-store" });
        if (res.ok) { p.report = await res.json(); p.liveUp = true; if (onVercel(p)) p.vercelUrl = url; break; }
      } catch {}
    }
    // An address that answers without the export report is serving another folder.
    p.vercelOtherFolder = onVercel(p) && !p.liveUp && (await fetch(liveUrl(p), { mode: "no-cors", cache: "no-store" }).then(() => true, () => false));
    p.liveCheckedAt = new Date().toISOString();
  }
  p.loaded = true;
  return p;
}

/** A linked repo's pull runs, and when each folder it pulls last changed. */
export async function loadLinkStatus(d) {
  if (!d.links.pull.length) { d.runs = []; d.loaded = true; return d; }
  // Not answered: the runs known before stay.
  const runs = await gh(`/repos/${d.full}/actions/workflows/${PULL_WORKFLOW}/runs?per_page=6`).catch((err) => (err.status === 404 || !d.runs ? { workflow_runs: [] } : { workflow_runs: d.runs }));
  d.runs = runs.workflow_runs || [];
  const key = JSON.stringify([d.runs[0]?.id, d.runs[0]?.status, d.links.pull]);
  if (key !== d.updatesKey) {
    d.updatesKey = key;
    d.updates = await Promise.all(d.links.pull.map((l, i) =>
      gh(`/repos/${d.full}/commits?path=${encodeURIComponent(l.into)}&per_page=1`).then((c) => c[0] || null, () => d.updates?.[i] || null)));
  }
  d.loaded = true;
  return d;
}

/** [state, words] for the links into a repo, which share one pull workflow. */
export function linkState(d) {
  if (!d?.loaded) return ["busy", "Loading"];
  const run = d.runs?.[0];
  if (!run) return ["", "Waiting"];
  if (run.status !== "completed") return ["busy", "Copying"];
  if (run.conclusion === "success") return ["ok", "In sync"];
  if (run.conclusion === "failure") return ["err", "Failed"];
  return ["", run.conclusion ? run.conclusion[0].toUpperCase() + run.conclusion.slice(1) : "Waiting"];
}

function jobState(job) {
  if (!job) return "none";
  if (job.status !== "completed") return "busy";
  if (job.conclusion === "success") return "ok";
  if (job.conclusion === "skipped" || job.conclusion === "cancelled") return "skip";
  return "err";
}

function runInfo(p, run) {
  const jobs = p.jobs?.get(run.id) || [];
  const find = (name) => jobs.find((j) => j.name === name);
  const check = find("Check for changes") || find("Check Framer"), build = find("Export"), deploy = find("Deploy");
  const s = { check: jobState(check), build: jobState(build), deploy: jobState(deploy) };
  let changed = null;
  if (s.check === "ok" && s.build !== "none") changed = s.build !== "skip";
  else if (s.build === "busy" || s.build === "ok" || s.build === "err") changed = true;
  return { run, check, build, deploy, s, changed, running: run.status !== "completed" };
}

export function currentStep(job) {
  const step = job?.steps?.find((s) => s.status === "in_progress") || job?.steps?.find((s) => s.status === "queued");
  if (!step) return job?.status === "queued" ? "Waiting for a runner" : "Starting";
  return step.name.replace(/^Run /, "");
}

/** Everything a connection shows, derived from API data. Steps are "ok", "busy", "err" or "idle". */
export function model(p) {
  const infos = (p.runs || []).map((r) => runInfo(p, r));
  const cur = infos[0] || null;
  const lastExport = infos.find((i) => i.s.build === "ok");
  const lastShip = infos.find((i) => i.s.deploy === "ok");
  const m = { cur, infos, lastExport, lastShip, running: !!cur?.running };
  m.source = !cur ? "idle" : cur.s.check === "busy" ? "busy" : cur.s.check === "err" ? "err" : "ok";
  m.branch = !cur ? null : cur.changed === true ? "yes" : cur.changed === false ? "no" : null;
  m.export = !cur ? "idle" : m.branch === "yes" ? (cur.s.build === "none" ? "busy" : cur.s.build) : lastExport ? "ok" : "idle";
  m.deploy = !cur ? "idle" : m.branch === "yes" && cur.s.build !== "err"
    ? (cur.s.deploy === "none" ? (cur.s.build === "ok" ? "busy" : "idle") : cur.s.deploy)
    : lastShip || p.lastDeploy ? "ok" : "idle";
  if (m.deploy === "skip") m.deploy = "idle";
  if (m.export === "busy" && m.deploy === "busy") m.deploy = "idle"; // the deploy job waits for the export
  if (onVercel(p) && p.loaded && !p.vercelLinked && m.deploy === "ok") m.deploy = "idle";
  if (m.export === "skip") m.export = "idle";
  const pstatus = p.pages?.status ?? (p.lastDeploy ? "built" : null);
  m.live = p.pages?.missing ? "err" : m.deploy === "busy" ? "busy" : pstatus === "built" ? "ok" : pstatus === "errored" ? "err" : "idle";
  if (m.live === "ok" && p.liveUp === false) m.live = "err";
  m.why = m.source === "err" ? `Couldn't reach ${sourceName(p)}` : m.export === "err" ? "Export failed" : m.deploy === "err" ? "Deploy failed"
    : p.pages?.missing ? "GitHub Pages is off" : m.live === "err" ? "Site is down" : null;
  m.step = !m.running ? null : m.deploy === "busy" ? "Deploying" : m.export === "busy" ? "Exporting pages" : `Checking ${sourceName(p)}`;
  const job = m.running ? [cur.deploy, cur.build, cur.check].find((j) => j && j.status === "in_progress") : null;
  m.since = job?.started_at || cur?.run.run_started_at || cur?.run.created_at || null;
  if (p.paused) m.state = ["", "Paused"];
  else if (m.why) m.state = ["err", m.why];
  else if (m.running) m.state = ["busy", m.step];
  else if (m.live === "ok") m.state = ["ok", "Live"];
  else m.state = ["", onVercel(p) && !p.vercelLinked ? "Not linked to Vercel" : "Setting up"];
  return m;
}

/** A connection's recent history, newest first. */
export function activityItems(p, m) {
  const items = [];
  const byRun = m.infos;
  for (let i = 0; i < byRun.length; i++) {
    const it = byRun[i];
    const when = it.run.run_started_at || it.run.created_at;
    const add = (x) => items.push({ when, ...x });
    const why = { workflow_dispatch: "Manual sync", push: "Settings changed", schedule: "Scheduled check" }[it.run.event] || "Check";
    if (it.running) {
      const jobs = [it.deploy, it.build, it.check].filter((j) => j && j.status !== "completed");
      const job = jobs.find((j) => j.status === "in_progress") || jobs[0];
      add({ dot: "busy", title: it.changed ? "Shipping a new publish" : `Checking ${sourceName(p)}`, meta: `${why} · ${currentStep(job)}`, href: it.run.html_url });
      continue;
    }
    if (it.s.check === "err") { add({ dot: "err", title: `Couldn't reach ${sourceName(p)}`, meta: `${dayFmt(when)} · live site kept`, href: it.run.html_url }); continue; }
    if (it.s.build === "err") { add({ dot: "err", title: "Export failed, live site kept", meta: dayFmt(when), href: it.run.html_url }); continue; }
    if (it.s.deploy === "err") { add({ dot: "err", title: "Deploy failed, live site kept", meta: dayFmt(when), href: it.run.html_url }); continue; }
    if (it.s.deploy === "ok") {
      const took = secs(it.run.run_started_at || it.run.created_at, it.run.updated_at);
      add({ dot: "ok", title: it.run.event === "schedule" ? "New publish shipped" : `${why}, shipped`, meta: `${dayFmt(when)} · took ${dur(took)}`, href: it.run.html_url });
      continue;
    }
    if (it.changed === false) {
      // Fold a streak of quiet checks into one line.
      let j = i;
      while (j + 1 < byRun.length && byRun[j + 1].changed === false && !byRun[j + 1].running) j++;
      const n = j - i + 1;
      const first = byRun[j].run.run_started_at || byRun[j].run.created_at;
      add({ dot: "", title: n > 1 ? `${n} checks, no changes` : "Checked, no changes", meta: n > 1 ? `${timeFmt(first)} to ${dayFmt(when)}` : dayFmt(when), href: it.run.html_url });
      i = j;
      continue;
    }
    add({ dot: "", title: it.run.conclusion === "cancelled" ? "Run cancelled" : why, meta: dayFmt(when), href: it.run.html_url });
  }
  return items.slice(0, 8);
}

/** History for the folders a repo copies in from others. */
export function linkActivity(d) {
  const name = d.full.split("/")[1];
  const items = [];
  const run = d.runs?.[0];
  const when = run && (run.run_started_at || run.created_at);
  if (run && run.status !== "completed") items.push({ when, dot: "busy", title: "Copying linked folders", meta: `${name} · ${dayFmt(when)}`, href: run.html_url });
  else if (run?.conclusion === "failure") items.push({ when, dot: "err", title: "Copy failed", meta: `${name} · ${dayFmt(when)}`, href: run.html_url });
  d.links.pull.forEach((l, i) => {
    const at = d.updates?.[i]?.commit?.committer?.date;
    if (at) items.push({ when: at, dot: "ok", title: `${l.into}/ updated from ${l.repo.split("/")[1]}`, meta: `${name} · ${dayFmt(at)}`, href: d.updates[i].html_url });
  });
  return items;
}
