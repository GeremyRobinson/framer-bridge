// The island's steps outside a block: signing in, and making a new block (what it is, then
// only what it must ask: a repository, a Supabase project, an address, a link's folders).
// Each view gets the canvas graph (g) and nav; all reading and writing goes through lib/.

import { useEffect, useRef, useState } from "react";
import { S, say, setProject, setLinks, addRepo, addSite, removeSite, addRepoSource, removeRepoSource, oneClick, signInWithGitHub, signInWithToken, parseRepo, addWire, removeWire } from "../lib/bridge.js";
import { record } from "../lib/undo.js";
import { onVercel } from "../lib/status.js";
import { connectSite, createLink, checkLink } from "../lib/actions.js";
import { gh, friendly } from "../lib/github.js";
import { addDomains, framerDomain, hasVercelToken, domainError, vercelApi } from "../lib/domains.js";
import { KINDS } from "../lib/graph.js";
import { ClaudeNew } from "./aiViews.jsx";
import { Mark } from "./brand.jsx";
import { host, normalizeDomain, suggestName } from "../lib/format.js";
import { Spin, Dot, Btn, Actions, Inline, Group, Rows, Props, PropText, PropValue, PropSelect, PropToggle, Item, Pick, Search, Tile, Note, Err, View, Head, useSteps } from "./masters.jsx";
import { I } from "./icons.jsx";
import { BUILDERS, SITE_TYPES, isSite, sourceName } from "../lib/builders.js";
import { SupabasePick } from "./systemViews.jsx";
import { VercelConnect, SupabaseConnect, ConnectButton } from "./sections.jsx";
import { hasSupabaseToken } from "../lib/systems.js";
import { offers, connection } from "../lib/connect.js";
import { Kinds } from "./controls.jsx";
import { loadRepo } from "../lib/systems.js";
/** Whether the view is still on screen (a long action can be hidden while it runs). */
function useShown() {
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  return shown;
}
/** A view's head with Back (to Home, unless onBack) and Close. */
const BackHead = ({ title, note, onBack, nav }) => <Head back={onBack || nav.home} title={title} note={note} onClose={nav.close} />;
/** The head while a long action runs: its progress in the lead, and Hide. */
const RunHead = ({ title, state, nav }) => (
  <Head lead={state === "running" ? <Spin /> : <Dot st={state === "failed" ? "err" : "ok"} />} title={title} onClose={nav.close} closeLabel="Hide" />
);

// ------------------------------------------------------------------ signing in

/** Why Bridge is worth it, in three rows: an icon in its kind's colour, a line, a sentence. */
const REASONS = [
  ["design", I.joined, "Everything on one canvas", "Framer, Webflow, WordPress, GitHub, Vercel, Supabase and your domains, joined like blocks."],
  ["code", I.sync, "Kept in sync", "Publish in Framer and your live site follows, step by step."],
  ["ai", I.claude, "Multiplayer mode", "Put your AI accounts to work in your repos. Claude today, more soon."],
];

/** The sign-in, as a welcome: the mark, "Welcome to Bridge", three reasons, the privacy promise, one button. */
export function SignIn() {
  const [token, setToken] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [useToken, setUseToken] = useState(!oneClick());
  const go = async () => {
    if (busy) return;
    if (!token.trim()) return setErr("Paste a GitHub token first.");
    setBusy(true); setErr("");
    try { await signInWithToken(token.trim()); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div className="signin">
      <span className="br-mark"><Mark /></span>
      <p className="br-title">Welcome to Bridge</p>
      {useToken ? (
        <>
          <Props><PropText k="GitHub token" type="password" value={token} onChange={setToken} placeholder="ghp_…" onEnter={go} name="token" /></Props>
          <Note>Create one at <a href="https://github.com/settings/tokens/new?scopes=repo,workflow&description=Bridge" target="_blank" rel="noopener noreferrer">github.com</a> with repo and workflow. It stays in this browser.</Note>
          <Err>{err}</Err>
          <div className="br-acts">
            <Btn primary wide onClick={go} disabled={busy}>{busy ? "Checking…" : "Continue"}</Btn>
            {oneClick() && <Btn quiet wide onClick={() => { setUseToken(false); setErr(""); }}>Back</Btn>}
          </div>
        </>
      ) : (
        <>
          <div className="br-reasons">
            {REASONS.map(([cat, icon, title, text]) => (
              <div key={title} className="br-reason"><Tile cat={cat}>{icon}</Tile><div><p className="title">{title}</p><p className="mu">{text}</p></div></div>
            ))}
          </div>
          <p className="br-promise"><span className="ic">{I.lock}</span>Bridge reads your repositories and runs your workflows. Your sign-in stays in this browser.</p>
          <Err>{err}</Err>
          <div className="br-acts">
            <Btn primary wide onClick={() => signInWithGitHub().catch((e) => setErr(e.message))}><span className="ic">{I.github}</span>Continue with GitHub</Btn>
            <Btn quiet wide onClick={() => setUseToken(true)}>Use a token instead</Btn>
          </div>
          <a className="br-tour" href="./tour">See everything Bridge does</a>
        </>
      )}
    </div>
  );
}

/** Just signed in: what's connected, and connecting Vercel and Supabase now or later. */
export function Welcome({ nav }) {
  const [open, setOpen] = useState(null);
  const [, bump] = useState(0);
  const row = (key, title, on, note) => ({
    key, st: on ? "ok" : "", title, note: on ? "Connected" : note,
    // One click where Bridge's server is set up for it; otherwise the field for a token opens.
    end: on ? undefined : offers(key) ? <ConnectButton service={key} />
      : <Inline onClick={() => setOpen(open === key ? null : key)}>{open === key ? "Cancel" : "Connect"}</Inline>,
  });
  return (
    <div className="signin">
      <span className="br-mark"><Mark /></span>
      <p className="br-title">You're in</p>
      <p className="br-sub mu">Signed in as {S.me?.login}</p>
      <Group label="Connections">
        <Rows items={[
          { key: "gh", st: "ok", title: "GitHub", note: "Repositories and workflows" },
          row("vercel", "Vercel", hasVercelToken(), "Deploys, domains and variable names"),
          row("supabase", "Supabase", hasSupabaseToken(), "Health, sign-ins, tables and jobs"),
        ]} />
      </Group>
      {open === "vercel" && !hasVercelToken() && <VercelConnect />}
      {open === "supabase" && !hasSupabaseToken() && <SupabaseConnect onDone={() => { setOpen(null); bump((x) => x + 1); }} />}
      <Note>Both are optional, and can be connected later from Connections.</Note>
      <div className="br-acts"><Btn primary wide onClick={nav.close}>Open the canvas</Btn></div>
    </div>
  );
}

// ------------------------------------------------------------------ making a new block

const KIND_ORDER = [...SITE_TYPES, "repo", "vercel", "supabase", "claude", "domain"];
/** What a new block can be, given what its cable comes from. */
export function allowedFor(from) {
  const any = [...SITE_TYPES, "repo", "supabase", "claude"];
  if (from?.type === "pages" || from?.type === "vercel") return from.project ? ["domain", ...any] : any;
  if (isSite(from?.type)) return ["repo", ...SITE_TYPES, "supabase"];
  if (from?.type === "claude") return ["repo"];
  return any;
}

export function Choose({ ui, nav, g, phone }) {
  const pend = ui.pending;
  const from = pend?.from ? g.blocks.get(pend.from) : null;
  const allowed = pend?.allowed || allowedFor(from);
  const [kind, setKind] = useState(pend?.kind || (allowed.length === 1 ? allowed[0] : null));
  const [q, setQ] = useState("");
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const back = kind && allowed.length > 1 ? () => setKind(null) : nav.cancelNew;
  // What it can be, as widgets. Vercel comes in through its repository.
  if (!kind) {
    const kinds = KIND_ORDER.filter((t) => allowed.includes(t) || (t === "vercel" && !from && allowed.includes("repo")));
    return <Kinds kinds={kinds} from={from} nav={nav} onPick={(t) => nav.pickKind(t)} />;
  }
  if (kind === "vercel") {
    return (
      <View head={<BackHead title="Vercel" note={hasVercelToken() ? "Your projects" : "New block"} onBack={back} nav={nav} />}>
        <VercelPick g={g} nav={nav} />
      </View>
    );
  }
  if (kind === "supabase") {
    return (
      <View head={<BackHead title="Supabase" note="New block" onBack={back} nav={nav} />}>
        <SupabasePick to={pend?.to} from={from} nav={nav} g={g} />
      </View>
    );
  }
  if (kind === "claude") {
    return (
      <View head={<BackHead title="Claude" note={from ? `For ${from.name}` : "New block"} onBack={back} nav={nav} />}>
        <ClaudeNew nav={nav} from={from} />
      </View>
    );
  }
  const query = q.trim().toLowerCase();
  const fromSite = isSite(from?.type);
  // A published site connects to a repository that isn't a site yet; a repository copies into any other.
  const repos = S.allRepos.filter((r) => (fromSite ? !S.projects.has(r.full_name) : r.full_name !== from?.full) && (!query || r.full_name.toLowerCase().includes(query)));
  const pickRepo = (full, isNew = false) => {
    if (fromSite) return nav.to("setup", { setup: { framerUrl: from.url, builder: from.type, full, isNew } });
    if (from?.type === "repo") return nav.to("link", { link: { src: from.full, dest: full, isNew } });
    // From a Claude block: add that account to the repository, in its panel.
    if (from?.type === "claude") { nav.block(from.id); nav.section("repos"); nav.aiRepo(full); return; }
    const fresh = !S.looseRepos.includes(full);
    addRepoSource(full);
    if (from) addWire(from.id, `r:${full}`);
    if (fresh) record({ label: `Added ${full.split("/")[1]}`, undo: () => { removeRepoSource(full); if (from) removeWire(from.id, `r:${full}`); }, redo: () => { addRepoSource(full); if (from) addWire(from.id, `r:${full}`); } });
    nav.block(`r:${full}`);
  };
  const addTyped = async () => {
    if (busy) return;
    setErr("");
    try {
      if (isSite(kind)) {
        const url = addSite(typed, kind), id = `f:${url}`;
        if (from) addWire(from.id, id);
        record({ label: `Added ${host(url)}`, undo: () => { removeSite(url); if (from) removeWire(from.id, id); }, redo: () => { addSite(url, kind); if (from) addWire(from.id, id); } });
        return nav.block(id, true);
      }
      if (kind === "domain") {
        const p = S.projects.get(from.project);
        setBusy(true);
        const config = await addDomains(p, [normalizeDomain(typed)]);
        setProject(p.full, config);
        say(onVercel(p) && !hasVercelToken() ? "Saved. Also add it in the project's Domains on Vercel." : `Added ${normalizeDomain(typed)}`);
        return nav.block(`d:${p.full}:${normalizeDomain(typed)}`, true);
      }
    } catch (e) { setErr(kind === "domain" ? domainError(e) : e.message); setBusy(false); }
  };
  return (
    <View head={<BackHead title={KINDS[kind].name} note={from ? `From ${from.name}` : "New block"} onBack={back} nav={nav} />}>
      {isSite(kind) || kind === "domain" ? (
        <>
          <Props><PropText k={isSite(kind) ? "Published site" : "Domain"} value={typed} onChange={setTyped} placeholder={isSite(kind) ? BUILDERS[kind].placeholder : "www.example.com"} autoFocus onEnter={addTyped} name="typed" /></Props>
          <Note>{isSite(kind) ? BUILDERS[kind].hint : "Bridge then shows the DNS records to add where your domain is managed, and checks them."}</Note>
          {kind === "domain" && <DomainSuggest p={S.projects.get(from?.project)} onPick={setTyped} />}
          <Err>{err}</Err>
          <Actions><Btn primary onClick={addTyped} disabled={busy}>{busy ? "Adding…" : "Add"}</Btn></Actions>
        </>
      ) : (
        <>
          <Search value={q} onChange={setQ} placeholder="Search your repositories" autoFocus label="Search your repositories" />
          <div className="list">
            {(fromSite || from?.type === "repo") && <Pick icon={I.plus} note={fromSite ? suggestName(from.url) : "Private"} onClick={() => pickRepo(null, true)}>New repository</Pick>}
            {repos.slice(0, 30).map((r) => <Pick key={r.id || r.full_name} icon={I.repo} note={r.private ? "Private" : "Public"} onClick={() => pickRepo(r.full_name)}>{r.full_name}</Pick>)}
            {!S.allRepos.length && <Note>{S.scanning ? "Loading your repositories…" : "No repositories found."}</Note>}
            {!fromSite && !from && query.includes("/") && (
              <Pick icon={I.repo} note="Someone else's" onClick={async () => { try { const full = (await gh(`/repos/${parseRepo(q)}`)).full_name; pickRepo(full); } catch (e) { setErr(e.status === 404 ? `Couldn't find ${q}` : friendly(e)); } }}>{q.trim()}</Pick>
            )}
          </div>
          <Err>{err}</Err>
        </>
      )}
    </View>
  );
}

function DomainSuggest({ p, onPick }) {
  const [d, setD] = useState(null);
  useEffect(() => { if (p) framerDomain(p, []).then(setD, () => {}); }, [p?.full]);
  if (!d) return null;
  return <Note>The {sourceName(p)} site is published on {d[0]}. <Inline onClick={() => onPick(d[0])}>Use it</Inline></Note>;
}

const FRAMEWORKS = { nextjs: "Next.js", vite: "Vite", astro: "Astro", remix: "Remix", sveltekit: "SvelteKit", "sveltekit-1": "SvelteKit", nuxtjs: "Nuxt", gatsby: "Gatsby", "create-react-app": "React" };
/** A Vercel project's GitHub repository, as GitHub spells it. */
function repoOf(p) {
  const l = p.link;
  if (!l || l.type !== "github" || !l.repo) return null;
  const full = l.repo.includes("/") ? l.repo : l.org ? `${l.org}/${l.repo}` : null;
  return full && (S.allRepos.find((r) => r.full_name.toLowerCase() === full.toLowerCase())?.full_name || full);
}

/**
 * A Vercel block: Bridge adds the project's GitHub repository, and its Vercel block comes
 * with it from the deploys GitHub records. With a Vercel token it lists your Vercel
 * projects; without one, your repositories.
 */
function VercelPick({ g, nav }) {
  const token = hasVercelToken();
  const [list, setList] = useState(null);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(null);
  const [none, setNone] = useState(null);
  useEffect(() => {
    if (!token) return;
    setList(null); setErr("");
    vercelApi("/v9/projects?limit=100").then((r) => setList(r.projects || []), (e) => { setList([]); setErr(e.status === 401 || e.status === 403 ? connection("vercel") ? "Vercel no longer accepts the connection. Forget it in Account and connect again." : "Vercel refused the token. Forget it in Account and paste a new one." : e.message); });
  }, [token]);
  const there = (full) => g.blocks.get(`h:${full}`) || g.blocks.get(`r:${full}`);
  const add = async (full, label) => {
    const b = there(full);
    if (b) { say(`${label} is already on the canvas`, ""); return nav.block(b.id, true); }
    setBusy(full); setNone(null);
    const fresh = !S.looseRepos.includes(full);
    addRepoSource(full);
    if (fresh) record({ label: `Added ${label}`, undo: () => removeRepoSource(full), redo: () => addRepoSource(full) });
    const info = await loadRepo(full);
    setBusy(null);
    if (info.err) { say(`Couldn't read ${full} on GitHub`, "err"); return nav.block(`r:${full}`, true); }
    if (info.host === "vercel") { say(`Added ${label}: its repository and Vercel, joined`); return nav.block(`h:${full}`, true); }
    // Nothing on Vercel: say so plainly, here, with the repository it added.
    setNone({ full, label, pages: info.host === "pages" });
  };
  const noDeploys = none && (
    <Group label={`No Vercel deploys found for ${none.label}`}>
      <Note>{none.pages ? "It's hosted on GitHub Pages instead. " : ""}Its repository is on the canvas now; its Vercel block appears once GitHub records a production deploy from Vercel.</Note>
      <Note><Inline onClick={() => nav.block(none.pages ? `h:${none.full}` : `r:${none.full}`, true)}>Open {none.pages ? "its GitHub Pages" : "the repository"}</Inline></Note>
    </Group>
  );
  const query = q.trim().toLowerCase();
  if (token) {
    const shown = (list || []).filter((p) => !query || `${p.name} ${repoOf(p) || ""}`.toLowerCase().includes(query));
    return (
      <>
        <Search value={q} onChange={setQ} placeholder="Search your Vercel projects" autoFocus label="Search your Vercel projects" />
        <div className="list">
          {!list && <Note>Loading your Vercel projects…</Note>}
          {shown.map((p) => {
            const full = repoOf(p);
            return (
              <Item key={p.id || p.name} under lead={<Tile cat="host">{I.vercel}</Tile>} title={p.name}
                note={busy && busy === full ? "Adding…" : [FRAMEWORKS[p.framework] || null, full || "Not connected to GitHub", full && there(full) && "on the canvas"].filter(Boolean).join(" · ")}
                onClick={() => (full ? add(full, p.name) : setErr(`${p.name} isn't connected to a GitHub repository on Vercel, so Bridge can't follow its deploys.`))} />
            );
          })}
          {list && !list.length && !err && <Note>No projects on this Vercel account.</Note>}
        </div>
        {noDeploys}
        <Err>{err}</Err>
        <Note>From your Vercel account. Bridge adds the project's repository; its Vercel block comes from the deploys GitHub records.</Note>
      </>
    );
  }
  const repos = S.allRepos.filter((r) => !query || r.full_name.toLowerCase().includes(query));
  return (
    <>
      {noDeploys || <Note>Pick the repository Vercel deploys. Bridge finds its Vercel deploys on GitHub, or connect Vercel to list your projects.</Note>}
      <Search value={q} onChange={setQ} placeholder="Search your repositories" autoFocus label="Search your repositories" />
      <div className="list">
        {repos.slice(0, 30).map((r) => <Pick key={r.id || r.full_name} icon={I.repo} note={busy === r.full_name ? "Adding…" : there(r.full_name) ? "On the canvas" : r.private ? "Private" : "Public"} onClick={() => add(r.full_name, r.full_name.split("/")[1])}>{r.full_name}</Pick>)}
        {!S.allRepos.length && <Note>{S.scanning ? "Loading your repositories…" : "No repositories found."}</Note>}
      </div>
      <VercelConnect />
    </>
  );
}

/** Connect a published site to a repository: the details, then the steps as they run. */
export function Setup({ ui, nav }) {
  const s = ui.setup;
  const [name, setName] = useState(s.isNew ? suggestName(s.framerUrl) : "");
  const [priv, setPriv] = useState(false);
  const [domain, setDomain] = useState("");
  const [err, setErr] = useState("");
  const [state, setState] = useState("form");
  const steps = useSteps();
  const shown = useShown();
  // A new repository an earlier try already created: the next try uses it as it is.
  const made = useRef(null);
  const repo = S.allRepos.find((r) => r.full_name === s.full);
  const vercel = s.isNew ? priv : !!repo?.private;
  const go = async () => {
    if (state === "running") return;
    setErr("");
    let full = s.full;
    if (s.isNew) {
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return setErr("Give the new repository a name: letters, numbers and dashes.");
      full = `${S.me.login}/${name}`;
    }
    setState("running");
    try {
      const { config } = await connectSite({ framerUrl: s.framerUrl, builder: s.builder, full, isNew: s.isNew && made.current !== full, private: priv, domain: normalizeDomain(domain), vercel }, steps.step);
      if (s.isNew) addRepo({ full_name: full, private: priv, permissions: { push: true }, created_at: new Date().toISOString() });
      setProject(full, config);
      if (!shown.current) say(`Connected ${host(s.framerUrl)} to ${full.split("/")[1]}. The first sync is running.`);
      steps.step(vercel ? "Connected. When the first sync finishes, link the repository to Vercel from its Vercel block." : domain ? `Connected. Now point ${normalizeDomain(domain)} at ${S.me.login.toLowerCase()}.github.io: its block shows how.` : "Connected. The first sync is running.").done();
      setState(`done:${full}`);
    } catch (e) {
      if (e.created) made.current = full;
      // Hidden while it ran: the bar says what the steps would have.
      if (!shown.current) say(`Couldn't connect ${host(s.framerUrl)}: ${friendly(e)}`, "err");
      setState("failed");
    }
  };
  if (state !== "form") {
    return (
      <View head={<RunHead title={`Connecting ${host(s.framerUrl)}`} state={state === "running" || state === "failed" ? state : "done"} nav={nav} />}>
        {steps.view}
        {state.startsWith("done:") && <Actions><Btn primary onClick={() => nav.block(`r:${state.slice(5)}`)}>Done</Btn></Actions>}
        {state === "failed" && <Actions><Btn primary onClick={() => { steps.reset(); setState("form"); }}>Back</Btn></Actions>}
      </View>
    );
  }
  return (
    <View head={<BackHead title="Connect a site" onBack={() => nav.back()} nav={nav} />}>
      <Props>
        <PropValue k={(BUILDERS[s.builder] || BUILDERS.framer).kind}>{host(s.framerUrl)}</PropValue>
        {s.isNew ? <PropText k="New repository" value={name} onChange={setName} name="repo-name" /> : <PropValue k="Repository">{s.full}</PropValue>}
        {s.isNew && <PropToggle k="Private" on={priv} onChange={setPriv} />}
        {!vercel && <PropText k="Custom domain" value={domain} onChange={setDomain} placeholder="Optional" name="domain" />}
      </Props>
      <Note>{vercel ? "A private repository is hosted on Vercel, since GitHub Pages on a private repository needs a paid GitHub plan. After the first sync, link it to Vercel with one click." : `Hosted free on GitHub Pages${domain ? "" : `, at ${S.me?.login?.toLowerCase()}.github.io/${s.isNew ? name || "…" : s.full?.split("/")[1]}`}. Bridge commits a sync workflow that checks for a new publish every 15 minutes.`}</Note>
      <Err>{err}</Err>
      <Actions><Btn primary onClick={go}>Connect</Btn><Btn quiet onClick={nav.cancelNew}>Cancel</Btn></Actions>
    </View>
  );
}

/** Copy a folder from one repository into another on every push. */
export function LinkSetup({ ui, nav }) {
  const s = ui.link;
  const [name, setName] = useState("");
  const [priv, setPriv] = useState(true);
  // A site's content is meant to flow straight in; anything else asks before it changes.
  const [propose, setPropose] = useState(!S.projects.has(s.dest));
  const [branches, setBranches] = useState(null);
  const [branch, setBranch] = useState("");
  const [from, setFrom] = useState("");
  const [into, setInto] = useState(s.src.split("/")[1]);
  const [touched, setTouched] = useState(false);
  const [err, setErr] = useState("");
  const [state, setState] = useState("form");
  const steps = useSteps();
  const shown = useShown();
  const made = useRef(null);
  useEffect(() => {
    Promise.all([gh(`/repos/${s.src}`), gh(`/repos/${s.src}/branches?per_page=100`)]).then(([repo, bs]) => {
      setBranches(bs.map((x) => x.name)); setBranch(repo.default_branch);
    }, () => setBranches([]));
  }, [s.src]);
  const onFrom = (v) => { setFrom(v); if (!touched) setInto(v.trim().replace(/\/+$/, "").split("/").pop() || s.src.split("/")[1]); };
  const go = async () => {
    if (state === "running") return;
    setErr("");
    let dest = s.dest, checked;
    try {
      if (!branch) throw new Error("Pick a branch to copy from.");
      if (s.isNew) {
        if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error("Give the new repository a name: letters, numbers and dashes.");
        dest = `${S.me.login}/${name}`;
      }
      checked = checkLink({ src: s.src, dest, from, into, destIsSite: S.projects.has(dest), existing: S.linkRepos.get(dest)?.links });
    } catch (e) { return setErr(e.message); }
    setState("running");
    try {
      const r = await createLink({ src: s.src, dest, isNew: s.isNew && made.current !== dest, private: priv, branch, propose, ...checked }, steps.step);
      if (s.isNew) addRepo(r.destRepo);
      removeRepoSource(s.src);
      setLinks(dest, r.links);
      if (r.srcLinks) setLinks(s.src, r.srcLinks);
      steps.step(`Linked. Pushes to ${branch} now copy over to ${dest.split("/")[1]}/${checked.into}.`).done();
      if (!shown.current) say(`Linked ${s.src.split("/")[1]} to ${dest.split("/")[1]}`);
      setState(`done:${dest}`);
    } catch (e) {
      if (e.created) made.current = dest;
      if (!shown.current) say(`Couldn't link ${s.src.split("/")[1]} to ${dest.split("/")[1]}: ${friendly(e)}`, "err");
      setState("failed");
    }
  };
  if (state !== "form") {
    return (
      <View head={<RunHead title={`Linking ${s.src.split("/")[1]}`} state={state === "running" || state === "failed" ? state : "done"} nav={nav} />}>
        {steps.view}
        {state.startsWith("done:") && <Actions><Btn primary onClick={() => nav.block(`r:${state.slice(5)}`)}>Done</Btn></Actions>}
        {state === "failed" && <Actions><Btn primary onClick={() => { steps.reset(); setState("form"); }}>Back</Btn></Actions>}
      </View>
    );
  }
  return (
    <View head={<BackHead title="Copy a folder" onBack={() => nav.back()} nav={nav} />}>
      <Props>
        <PropValue k="From">{s.src}</PropValue>
        {branches === null ? <PropValue k="Branch">Loading…</PropValue>
          : <PropSelect k="Branch" value={branch} onChange={setBranch} name="branch" options={(branches.length ? branches : [""]).map((x) => [x, x || "Couldn't load branches"])} />}
        <PropText k="Folder to copy" value={from} onChange={onFrom} placeholder="Whole repository" name="path" />
        {s.isNew ? <PropText k="New repository" value={name} onChange={setName} placeholder="new-repository" name="dest-name" /> : <PropValue k="To">{s.dest}</PropValue>}
        {s.isNew && <PropToggle k="Private" on={priv} onChange={setPriv} />}
        <PropText k="Into folder" value={into} onChange={(v) => { setTouched(true); setInto(v); }} name="into" />
        <PropToggle k="Ask before updating" on={propose} onChange={setPropose} />
      </Props>
      <Note>{propose ? "The first copy goes straight in. After that, every push to the branch arrives as a pull request in the destination, so its own checks run before you merge it." : "Every push to the branch copies the folder over, replacing what's in the destination folder."} Bridge stores your GitHub access as an encrypted secret in each of the two repositories that you administer, so they can reach each other; in one you don't, the copy runs every 15 minutes instead.</Note>
      <Err>{err}</Err>
      <Actions><Btn primary onClick={go}>Link</Btn><Btn quiet onClick={nav.cancelNew}>Cancel</Btn></Actions>
    </View>
  );
}
