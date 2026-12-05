// What each block shows on the canvas, built from the card masters (masters.jsx). Every
// kind has the same anatomy: header (icon in its kind's colour, title, a status only when
// there is one, •••) → figure → inset rows → Last run where something runs → chart. Its
// size adds to it: small is the header and its rows, medium adds the last run or the
// figure, large adds a chart. An address is compact: a tile, its name and its kind.

import { S } from "../lib/bridge.js";
import { KINDS, outcome } from "../lib/graph.js";
import { pub, onVercel, liveUrl } from "../lib/status.js";
import { supaUses, DAYS, perDay } from "../lib/systems.js";
import { runTitle, runSecs, runState, week } from "../lib/ai.js";
import { short, host, secs, clock, nextCheck } from "../lib/format.js";
import { Card, Compact, CardFig, Insets, Inset, LastRun, Chart, Meter, Ic } from "./masters.jsx";
import { I, kindIcon } from "./icons.jsx";
import { BUILDERS } from "../lib/builders.js";

/** "30m ago", "Just now", or "–". */
const agoW = (iso) => { const s = short(iso); return s === "–" ? "–" : s === "now" ? "Just now" : `${s} ago`; };
const inMin = () => { const m = Math.max(1, Math.round((nextCheck() - Date.now()) / 60000)); return `in ${m}m`; };
const minsSecs = (s) => clock(s || 0).replace(/^0(?=\d)/, "");
const mb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const AXIS = [`${DAYS} days ago`, "Today"];

/** A published site, whichever builder made it. */
function framerFace(b) {
  const p = b.projects.map((f) => S.projects.get(f)).find((x) => x?.report) || S.projects.get(b.projects[0]);
  const r = p && pub(p.report);
  return {
    stat: b.loose ? ["Not connected", "idle"] : b.st === "err" ? ["Couldn't reach it", "err"] : null,
    body: (
      <Insets>
        <Inset rows={[["Site", host(b.url)]]} />
        {b.size !== "s" && p?.report && <Inset rows={[["Pages", String(p.report.pages.length)], b.type === "framer" ? ["CMS collections", String(r?.cmsCollections ?? 0)] : ["Files", String(p.report.files)]]} />}
        <Inset rows={[[BUILDERS[b.type].last, r?.publishedAt ? agoW(r.publishedAt) : b.loose ? "Not exported" : "–"]]} />
      </Insets>
    ),
  };
}

function siteRepoFace(b) {
  const p = S.projects.get(b.project), m = b.m, run = p?.runs?.[0];
  const i = b.info;
  const stat = !m ? ["Loading", "busy"] : m.running ? [m.step, "busy"] : m.state[0] === "err" ? [m.state[1], "err"] : p.paused ? ["Paused", "idle"] : null;
  const at = run && (run.run_started_at || run.created_at);
  const took = m?.running ? `${minsSecs(secs(m.since, new Date()))} so far` : run ? minsSecs(secs(at, run.updated_at)) : "–";
  const last = !run || !m ? ["Not yet", ""] : m.running ? ["Now", "busy"] : [agoW(at), outcome(b) || ""];
  return {
    stat,
    body: (
      <Insets>
        <Inset rows={[["Repository", b.name], ["Visibility", i?.loaded ? (i.private ? "Private" : "Public") : "–", null, i?.private ? <Ic sm>{I.lock}</Ic> : null]]} />
        {b.size !== "s" && m && <LastRun last={last} next={p.paused ? "Paused" : m.running ? "–" : inMin()} dur={took} />}
        {m?.why && <Inset err note={`${m.why}. ${m.export === "err" || m.deploy === "err" ? "The live site still shows the last good version." : "Bridge tries again on the next check."}`} />}
        {b.size === "l" && p?.runs && <Chart bars={perDay(p.runs.map((r) => r.created_at))} axis={AXIS} />}
      </Insets>
    ),
  };
}

function repoFace(b) {
  const i = b.info;
  return {
    stat: !i?.loaded ? ["Loading", "busy"] : i.err ? ["Couldn't read it", "err"] : null,
    body: (
      <Insets>
        <Inset rows={[["Repository", b.name], ["Visibility", i?.loaded ? (i.private ? "Private" : "Public") : "–", null, i?.private ? <Ic sm>{I.lock}</Ic> : null], i?.version && ["Version", i.version]]} />
        {b.size !== "s" && i?.loaded && <Inset rows={[["Last push", agoW(i.pushedAt)], i.sha && ["Commit", i.sha]]} />}
        {b.size !== "s" && i?.message && <Inset note={i.message} />}
        {b.size === "l" && i?.loaded && <Inset label="Used for" rows={[["Hosting", i.host === "vercel" ? "Vercel" : i.host === "pages" ? "GitHub Pages" : "Not hosted"], ["Data", i.supabase ? "Uses Supabase" : "None found"]]} />}
      </Insets>
    ),
  };
}

function hostFace(b) {
  const i = b.info, proj = b.project && S.projects.get(b.project);
  const deploys = i?.deploys || [];
  const days = (b.perDay || []).reduce((a, n) => a + n, 0);
  const failed = deploys.filter((d) => ["failure", "error"].includes(d.state)).length;
  const last = deploys[0];
  const lastAt = last?.at || proj?.lastDeploy;
  const vercelWaits = proj?.loaded && b.type === "vercel" && !proj.vercelLinked;
  const stat = b.dataDown ? ["Partly up", "busy"] : b.st === "err" ? ["Down", "err"] : b.st === "busy" ? [proj && !proj.loaded ? "Loading" : "Deploying", "busy"] : vercelWaits ? ["Not linked yet", "idle"] : !b.st ? ["Waiting", "idle"] : null;
  const url = proj?.loaded ? liveUrl(proj) : b.sub;
  return {
    stat,
    fig: b.size !== "s" && <CardFig value={String(days)} note={`deploy${days === 1 ? "" : "s"} in ${DAYS} days${failed ? `, ${failed} failed` : days ? ", all succeeded" : ""}`} />,
    body: (
      <Insets>
        <Inset rows={[["Last deploy", lastAt ? agoW(proj?.lastDeploy || lastAt) : "Not yet", lastAt ? outcome(b) || "ok" : ""], (b.size === "s" || proj) && url && ["Address", host(url)], b.size !== "s" && !proj && deploys.length > 0 && ["Succeeded", `${deploys.filter((d) => d.state === "success" || d.state === "inactive").length} of ${deploys.length}`]]} />
        {b.type === "vercel" && b.size !== "s" && <Inset rows={[["Project", b.name], ["Serves", proj ? "The site folder" : "The repository"]]} />}
        {b.dataDown && <Inset err note={`Up, but ${b.dataDown} isn't answering`} />}
        {vercelWaits && <Inset note="Link the repository to Vercel once; from then on it deploys every sync." />}
        {b.size !== "s" && <Chart bars={b.perDay || Array(DAYS).fill(0)} axis={AXIS} />}
      </Insets>
    ),
  };
}

function supabaseFace(b) {
  const s = b.s, u = s?.usage;
  const uses = supaUses(s);
  const down = b.st === "err";
  const db = uses.find((r) => r.key === "db");
  return {
    stat: down ? [b.words, "err"] : b.words === "Checking" ? ["Checking", "busy"] : b.st === "busy" ? [b.words, "busy"] : !b.st && b.words !== "Healthy" ? [b.words, "idle"] : null,
    fig: u ? <CardFig value={String(u.users)} note={u.users === 1 ? "person" : "people"} /> : null,
    body: (
      <Insets>
        <Inset rows={[["Project", b.name], s?.health?.region && ["Region", s.health.region]]} />
        {down && <Inset err note={`${b.words}. ${b.impact || "Anything that reads or writes its data stops until it's back."}`} />}
        {b.size !== "s" && u && <Inset rows={[["Active this week", String(u.active7)], ["New this week", String(u.new7)], db && ["Database", mb(u.dbBytes), null, <Meter value={db.meter} />]]} />}
        {b.size !== "s" && u && uses.length > 1 && <Inset label="Used for" rows={[
          u.users > 0 && ["Sign-in", `${u.active7} this week`],
          u.realtime > 0 && ["Live updates", `${u.realtime} table${u.realtime === 1 ? "" : "s"}`],
          u.jobs && ["Jobs", u.jobs.ran ? `${u.jobs.ok} of ${u.jobs.ran} ran today` : "None ran today", u.jobs.ran > u.jobs.ok ? "busy" : null],
          u.functions > 0 && ["Functions", String(u.functions)],
          u.edge > 0 && ["Edge functions", String(u.edge)],
          u.buckets > 0 && ["Storage", `${u.buckets} bucket${u.buckets === 1 ? "" : "s"}`],
        ]} />}
        {b.size === "l" && u?.daily && !down && <Chart spark={u.daily} axis={[`${u.daily.length} days ago`, String(u.users)]} />}
      </Insets>
    ),
  };
}

function claudeFace(b) {
  const a = b.acc, d = b.d, last = d?.runs?.[0], w = d && week(d.runs);
  const noKey = d?.repos?.some((r) => r.hasKey === false);
  const stat = !d && a.repos.length ? ["Loading", "busy"] : b.busy ? [`On ${runTitle(b.busy).replace(/^(#\d+).*/, "$1")}`, "busy"] : b.paused ? ["Paused", "idle"] : last && runState(last) === "err" ? ["Last run failed", "err"] : !a.repos.length ? ["Not in a repository", "idle"] : null;
  return {
    stat,
    fig: b.size !== "s" && w && <CardFig value={String(w.n)} note={`run${w.n === 1 ? "" : "s"} this week${w.n ? `, ${minsSecs(w.secs)} of work` : ""}`} />,
    body: (
      <Insets>
        <Inset rows={[["Answers", a.trigger], ["Repositories", String(a.repos.length)]]} />
        {noKey && <Inset err note="A repository is missing its key. Add it in Repositories." />}
        {b.size !== "s" && last && <Inset label="Last run" rows={[["On", runTitle(last)], ["When", b.busy ? "Now" : agoW(last.run_started_at || last.created_at), runState(last)], ["Took", `${minsSecs(runSecs(last))}${b.busy ? " so far" : ""}`]]} />}
      </Insets>
    ),
  };
}

const FACES = { claude: claudeFace, framer: framerFace, webflow: framerFace, wordpress: framerFace, pages: hostFace, vercel: hostFace, supabase: supabaseFace };

/**
 * The card for block b. sel: selected (its panel is open). extra: the canvas's classes
 * (linking, moving). ports: whether it shows its ports. onMore: its ••• menu.
 */
export function BlockCard({ b, sel, extra, style, ports = true, onMore }) {
  const k = KINDS[b.type];
  const portWords = ports && { in: `Connect to ${b.name}`, out: k.to.length ? `Connect ${b.name} to another block` : null, outSt: outcome(b) };
  const cls = [`size-${b.size}`, b.type, extra].filter(Boolean).join(" ");
  if (b.type === "domain") {
    const words = b.dataDown ? "Partly up" : b.sub;
    return <Compact id={b.id} cat={k.cat} icon={kindIcon(b.type)} name={b.name} kind="Address" st={b.dataDown ? "busy" : b.st === "busy" ? "busy" : b.st} words={words} sel={sel} className={cls} ports={portWords} style={style} />;
  }
  const face = (b.type === "repo" ? (b.project ? siteRepoFace : repoFace) : FACES[b.type])(b);
  return (
    <Card id={b.id} cat={k.cat} icon={kindIcon(b.type)} title={k.title} label={`${k.title}: ${b.name}`} stat={face.stat} sel={sel} className={cls} ports={portWords} style={style} onMore={onMore}>
      {face.fig}
      {face.body}
    </Card>
  );
}

/** A new block waiting for its kind (the island asks): dashed and empty. */
export const EmptyCard = ({ x, y }) => (
  <div className="card empty" data-b="pending" style={{ left: x, top: y }}>
    <div className="card-hd"><Ic>{I.plus}</Ic><span className="title">New block</span></div>
    <Insets><Inset note="Pick what it is in the bar above." /></Insets>
  </div>
);
