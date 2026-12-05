// Picking a Supabase project for a new block.

import { useEffect, useState } from "react";
import { S, say, addData, removeData, addWire, removeWire, setImpact } from "../lib/bridge.js";
import { record } from "../lib/undo.js";
import { supa, loadSupabase, hasSupabaseToken } from "../lib/systems.js";
import { Pick, Note, Err } from "./masters.jsx";
import { I } from "./icons.jsx";
import { SupabaseConnect } from "./sections.jsx";
import { offers } from "../lib/connect.js";

/** Pick one of your Supabase projects for a new block; the one named like the app first. */
export function SupabasePick({ to, from, nav, g }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState("");
  const [, bump] = useState(0);
  const target = to && g.blocks.get(to);
  const load = () => { setErr(""); supa("projects").then(setList, (e) => setErr(e.message)); };
  useEffect(() => { if (hasSupabaseToken()) load(); }, []);
  if (!hasSupabaseToken()) {
    return (
      <>
        <Note>{offers("supabase") ? "Connect Supabase to choose from your projects." : "Bridge reads your Supabase projects with an access token."}</Note>
        <SupabaseConnect onDone={() => { bump((x) => x + 1); load(); }} />
      </>
    );
  }
  const name = (target?.full || target?.name || "").split("/").pop().toLowerCase();
  const sorted = (list || []).slice().sort((a, b) => (b.name.toLowerCase() === name) - (a.name.toLowerCase() === name));
  const pick = (p) => {
    const fresh = !S.data.some((d) => d.ref === p.ref);
    addData(p, to);
    if (from) addWire(from.id, `s:${p.ref}`);
    // Undo keeps what was written on the block and the cables drawn from it, for redo.
    let kept = null;
    if (fresh) record({
      label: `Added ${p.name}`,
      undo: () => { kept = { impact: S.data.find((d) => d.ref === p.ref)?.impact || "", wires: S.wires.filter((w) => w.from === `s:${p.ref}` || w.to === `s:${p.ref}`) }; removeData(p.ref); for (const w of kept.wires) removeWire(w.from, w.to); },
      redo: () => { addData(p, to); if (from) addWire(from.id, `s:${p.ref}`); for (const w of kept?.wires || []) addWire(w.from, w.to); if (kept?.impact) setImpact(p.ref, kept.impact); loadSupabase(p.ref, { usage: true }); },
    });
    say(target ? `${p.name} now feeds ${target.name}` : from ? `Connected ${from.name} to ${p.name}` : `Added ${p.name}`);
    loadSupabase(p.ref, { usage: true });
    nav.block(`s:${p.ref}`);
  };
  return (
    <>
      {target && <Note>Which Supabase project does {target.name} use?</Note>}
      <div className="list">
        {!list && !err && <Note>Loading your projects…</Note>}
        {sorted.map((p) => {
          const on = S.data.some((d) => d.ref === p.ref);
          return <Pick key={p.ref} icon={I.data} note={`${p.status === "ACTIVE_HEALTHY" ? "Healthy" : p.status === "INACTIVE" ? "Paused" : p.status.toLowerCase().replace(/_/g, " ")} · ${p.region}${on ? " · on the canvas" : ""}`} onClick={() => pick(p)}>{p.name}</Pick>;
        })}
        {list && !list.length && <Note>No projects on this Supabase account.</Note>}
      </div>
      <Err>{err}</Err>
    </>
  );
}
