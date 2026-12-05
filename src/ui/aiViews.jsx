// A Claude account's block in the panel: the repositories it answers in (adding one
// commits its workflow and seals its key there), its settings, its runs, and making a new
// one from the bar.

import { useEffect, useState } from "react";
import { S, say } from "../lib/bridge.js";
import { friendly } from "../lib/github.js";
import { rerun } from "../lib/systems.js";
import { record } from "../lib/undo.js";
import { APP_URL, addAccount, removeAccount, restoreAccount, install, uninstall, update, setPaused, loadAccount, secretOf, okTrigger, runTitle, runSecs, runState, week } from "../lib/ai.js";
import { dayFmt, short, clock } from "../lib/format.js";
import { Btn, Actions, Link, Inline, Props, PropText, PropValue, PropSelect, PropSeg, Note, Err, Group, Rows, Figures } from "./masters.jsx";
import { I } from "./icons.jsx";

const n_ = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const took = (s) => clock(s).replace(/^0(?=\d)/, "");
const agoShort = (iso) => { const s = short(iso); return s === "now" ? "Just now" : `${s} ago`; };

/** The key's field, with how to get one. */
function KeyField({ value, onChange, a, optional }) {
  return (
    <>
      <PropText k="Key" type="password" value={value} onChange={onChange} placeholder={optional ? "Leave empty to keep the saved one" : "Paste the key"} name="claude-key" />
      <Note>In a terminal, signed in to {a.name}, run claude setup-token and paste the key it prints. Bridge seals it straight into the repository's secrets ({secretOf(a)}) and doesn't keep it.</Note>
    </>
  );
}

/** The repositories it answers in, and adding it to another. */
function ReposSection({ b, ui }) {
  const a = b.acc, d = b.d;
  const [full, setFull] = useState(ui?.aiRepo || "");
  // Its cable dropped on another repository while this is open: that one is picked.
  useEffect(() => { if (ui?.aiRepo) setFull(ui.aiRepo); }, [ui?.aiRepo]);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState("");
  const have = d?.repos?.find((r) => r.full === full);
  const go = async (what, f) => {
    if (busy) return;
    setErr(""); setBusy(what);
    try { await f(); } catch (e) { setErr(friendly(e)); }
    setBusy(null);
  };
  const add = () => go("add", async () => {
    if (!full) throw new Error("Pick a repository.");
    if (!key.trim() && !have?.hasKey) throw new Error("Paste the key from claude setup-token.");
    const fresh = !a.repos.includes(full);
    await install(a, full, key);
    setKey("");
    say(fresh ? `${a.name} answers ${a.trigger} in ${full.split("/")[1]}` : `Updated ${a.name} in ${full.split("/")[1]}`);
  });
  const remove = (r) => go(r, async () => { await uninstall(a, r); say(`${a.name} is out of ${r.split("/")[1]}`); });
  const rows = a.repos.map((r) => {
    const x = d?.repos?.find((y) => y.full === r);
    const st = !x ? "busy" : !x.installed || x.hasKey === false ? "err" : x.paused ? "" : "ok";
    return {
      key: r, st, title: r.split("/")[1],
      note: !x ? "Reading" : !x.installed ? "Its workflow is missing. Add it again." : x.hasKey === false ? "No key yet" : [x.paused ? "Paused" : "Key saved", n_(x.runs.length, "run")].join(" · "),
      end: <Inline disabled={busy === r} onClick={() => remove(r)}>{busy === r ? "Removing…" : "Remove"}</Inline>,
    };
  });
  const options = [["", "Pick a repository"], ...S.allRepos.map((r) => [r.full_name, `${r.full_name}${a.repos.includes(r.full_name) ? " · added" : ""}`])];
  if (full && !options.some(([v]) => v === full)) options.push([full, full]);
  return (
    <>
      <Group label="Answers in" end={n_(a.repos.length, "repository").replace("repositorys", "repositories")}>
        <Rows items={rows} empty="No repositories yet." />
      </Group>
      <Props label={have ? "Update it in a repository" : "Add to a repository"}>
        <PropSelect k="Repository" value={full} onChange={setFull} options={options} name="claude-repo" />
        <KeyField value={key} onChange={setKey} a={a} optional={have?.hasKey} />
      </Props>
      <Note>Once per repository, the Claude app on GitHub posts the answers. It's the same app for every account. <Link quiet sm href={APP_URL}>Install the Claude app</Link></Note>
      <Err>{err}</Err>
      <Actions><Btn primary onClick={add} disabled={!!busy}>{busy === "add" ? "Adding…" : have ? "Update" : "Add"}</Btn></Actions>
    </>
  );
}

/** Its name, its phrase, and how it answers. */
function SettingsSection({ b }) {
  const a = b.acc;
  const [name, setName] = useState(a.name);
  const [trigger, setTrigger] = useState(a.trigger);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const clash = S.ai.find((o) => o.id !== a.id && o.trigger.toLowerCase() === trigger.trim().toLowerCase());
  const save = async () => {
    if (busy) return;
    setErr("");
    if (!okTrigger(trigger.trim())) return setErr("A phrase is @ and a name, like @claude-pro.");
    if (clash) return setErr(`${clash.name} already answers ${clash.trigger}.`);
    setBusy(true);
    try { await update(a, { name: name.trim() || a.name, trigger: trigger.trim() }); say(`${a.name} answers ${a.trigger}`); } catch (e) { setErr(friendly(e)); }
    setBusy(false);
  };
  return (
    <>
      <Props label="Account">
        <PropText k="Name" value={name} onChange={setName} name="claude-name" />
        <PropText k="Answers" value={trigger} onChange={setTrigger} name="claude-trigger" onEnter={save} />
      </Props>
      <Props label="How it works">
        <PropValue k="Answers in">A comment on the issue or pull request</PropValue>
        <PropValue k="Who can ask">People who can push to the repository</PropValue>
        <PropValue k="Key">Saved as an encrypted secret</PropValue>
      </Props>
      <Note>Write {a.trigger} in an issue, a pull request or a comment, and {a.name} picks it up. A new phrase is written to every repository it's in.</Note>
      <Err>{err}</Err>
      <Actions><Btn primary onClick={save} disabled={busy || (name === a.name && trigger === a.trigger)}>{busy ? "Saving…" : "Save"}</Btn></Actions>
    </>
  );
}

/** Each run: what it was about, where, when, how long. */
function RunsSection({ b }) {
  const runs = b.d?.runs || [];
  const [busy, setBusy] = useState(null);
  const again = async (r) => {
    setBusy(r.id);
    try { await rerun(r.full, r.id); say("Running it again", "busy"); await loadAccount(b.acc); } catch (e) { say(friendly(e), "err"); }
    setBusy(null);
  };
  const w = week(runs);
  return (
    <Group label="Runs" end={`Last ${runs.length}`}>
      <Figures items={[[String(w.n), "this week"], [took(w.secs), "of work"], [String(runs.filter((r) => runState(r) === "err").length), "failed"]]} />
      <Rows empty="No runs yet. Mention it in an issue to start one." items={runs.slice(0, 30).map((r) => {
        const st = runState(r);
        return {
          key: r.id, st, title: runTitle(r), href: r.html_url,
          note: [r.full.split("/")[1], dayFmt(r.run_started_at || r.created_at), `${st === "busy" ? "for " : "took "}${took(runSecs(r))}`].join(" · "),
          end: st === "err" ? <Inline disabled={busy === r.id} onClick={() => again(r)}>{busy === r.id ? "Starting…" : "Re-run"}</Inline> : short(r.run_started_at || r.created_at),
        };
      })} />
    </Group>
  );
}

/** The panel's plan for a Claude block. */
export function claudePlan(b, g, nav, canvasDoor) {
  const a = b.acc, d = b.d, runs = d?.runs || [], last = runs[0], w = week(runs);
  const busyNow = b.busy;
  const go = async (f, ok) => { try { await f(); say(ok); } catch (e) { say(friendly(e), "err"); } };
  const actions = !a.repos.length
    ? [{ key: "add", label: "Add to a repository", icon: I.plus, primary: true, onClick: () => nav.section("repos") }]
    : [
      { key: "timeline", label: "Timeline", icon: I.timeline, primary: true, onClick: () => nav.timeline(`c:${a.id}`, "ai") },
      { key: "rerun", label: "Re-run last", icon: I.sync, disabled: !last || !!busyNow, onClick: () => go(async () => { await rerun(last.full, last.id); await loadAccount(a); }, "Running it again") },
      { key: "pause", label: b.paused ? "Resume" : "Pause", icon: b.paused ? I.play : I.pause, onClick: () => go(() => setPaused(a, !b.paused), b.paused ? `${a.name} is back` : `${a.name} is paused`) },
    ];
  const figs = d ? [[String(w.n), "runs this week"], [busyNow ? took(runSecs(busyNow)) : last ? agoShort(last.run_started_at || last.created_at) : "–", busyNow ? `on ${runTitle(busyNow).replace(/^(#\d+).*/, "$1")}` : last ? "since the last run" : "no runs yet", !!busyNow]] : null;
  const missing = d?.repos?.filter((r) => r.hasKey === false || !r.installed).length;
  const doors = [
    { key: "repos", title: "Repositories", icon: I.repo, Body: ReposSection, value: String(a.repos.length), label: missing ? `${missing} need${missing === 1 ? "s" : ""} a key` : a.repos.length ? "Key saved" : "None yet", dot: missing ? "err" : undefined },
    { key: "runs", title: "Runs", icon: I.log, Body: RunsSection, value: last ? agoShort(last.run_started_at || last.created_at) : "None", label: last ? (runState(last) === "err" ? "Failed" : runState(last) === "busy" ? "Working" : "Done") : "Mention it to start", dot: last ? runState(last) || undefined : undefined },
    { key: "settings", title: "Settings", icon: I.key, Body: SettingsSection, value: a.trigger, label: b.paused ? "Paused" : "Answers" },
    canvasDoor(b, g),
  ];
  return { figs, actions, doors };
}

// ------------------------------------------------------------------ a new one, from the bar

const PRESETS = [["Claude · Ultra", "@claude"], ["Claude · Pro", "@claude-pro"]];

/** A new Claude account block: its name and the phrase it answers. */
export function ClaudeNew({ nav, from }) {
  const used = new Set(S.ai.map((a) => a.trigger.toLowerCase()));
  const first = PRESETS.find(([, t]) => !used.has(t)) || ["Claude", ""];
  const [name, setName] = useState(first[0]);
  const [trigger, setTrigger] = useState(first[1]);
  const [err, setErr] = useState("");
  const make = () => {
    setErr("");
    const t = trigger.trim();
    if (!name.trim()) return setErr("Give it a name.");
    if (!okTrigger(t)) return setErr("A phrase is @ and a name, like @claude-pro.");
    if (used.has(t.toLowerCase())) return setErr(`Another account already answers ${t}.`);
    const a = addAccount({ name, trigger: t });
    record({ label: `Added ${a.name}`, undo: () => removeAccount(a.id), redo: () => restoreAccount(a) });
    nav.block(`c:${a.id}`, true);
    nav.section("repos");
    if (from?.type === "repo") nav.aiRepo(from.full);
  };
  return (
    <>
      <Props>
        <PropSeg k="Plan" items={PRESETS.map(([n]) => [n, n.replace("Claude · ", "")])} value={PRESETS.some(([n]) => n === name) ? name : ""} onChange={(v) => { const p = PRESETS.find(([n]) => n === v); setName(p[0]); setTrigger(p[1]); }} label="Plan" />
        <PropText k="Name" value={name} onChange={setName} name="claude-name" autoFocus />
        <PropText k="Answers" value={trigger} onChange={setTrigger} name="claude-trigger" onEnter={make} />
      </Props>
      <Note>One block per Claude account. Each answers its own phrase, with its own key, in the repositories you add it to.</Note>
      <Err>{err}</Err>
      <Actions><Btn primary onClick={make}>Add</Btn></Actions>
    </>
  );
}
