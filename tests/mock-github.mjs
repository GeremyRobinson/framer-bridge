import { createHash } from "node:crypto";
// An in-memory GitHub for testing Bridge in a browser. Playwright routes every request
// to api.github.com here; the state records what the app did (commits, dispatches,
// secrets), so tests can check it. Also answers the live sites' export reports and DNS.

const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
const b64 = (s) => Buffer.from(s).toString("base64");
// Git's id for a file's contents, as the contents API reports it.
const blobSha = (s) => { const body = Buffer.from(s); return createHash("sha1").update(`blob ${body.length}\0`).update(body).digest("hex"); };
let seq = 1000;

function run(event, minAgo, outcome) {
  // outcome: "shipped" | "quiet" | "export-failed" | "running"
  const id = seq++;
  const started = iso(minAgo), done = iso(minAgo - 1);
  const job = (name, conclusion, status = "completed") => ({ name, status, conclusion, started_at: started, completed_at: status === "completed" ? done : null, steps: status === "completed" ? [] : [{ name: "Run export", status: "in_progress" }] });
  const jobs = {
    shipped: [job("Check for changes", "success"), job("Export", "success"), job("Deploy", "success")],
    quiet: [job("Check for changes", "success"), job("Export", "skipped"), job("Deploy", "skipped")],
    "export-failed": [job("Check for changes", "success"), job("Export", "failure"), job("Deploy", "skipped")],
    running: [job("Check for changes", "success"), job("Export", null, "in_progress")],
  }[outcome];
  return {
    run: { id, event, status: outcome === "running" ? "in_progress" : "completed", conclusion: outcome === "running" ? null : outcome === "export-failed" ? "failure" : "success", run_started_at: started, created_at: started, updated_at: done, html_url: `https://github.com/run/${id}` },
    jobs,
  };
}

function site(framerUrl, extra = {}) {
  return JSON.stringify({ source: framerUrl, connectedAt: iso(9000), version: 2, ...extra }, null, 2);
}

export function createMock() {
  const user = { login: "tester", avatar_url: "" };
  const repo = (name, o = {}) => ({
    full: `tester/${name}`, private: !!o.private, default_branch: "main", files: o.files || { "README.md": "# " + name + "\n".repeat(80) },
    workflows: o.workflows || {}, secrets: new Set(o.secrets || []), pages: o.pages || null, deployments: o.deployments || [], statuses: o.statuses || [],
    commits: [], created_at: iso(o.age || 1000), branches: ["main", ...(o.branches || [])], homepage: o.homepage || "",
  });
  const runsOf = (...rs) => ({ state: "active", runs: rs.map((r) => r.run), jobs: Object.fromEntries(rs.map((r) => [r.run.id, r.jobs])) });
  const repos = new Map([
    ["tester/issei-en", repo("issei-en", {
      files: { ".site.json": site("https://issei-en.framer.website", { domain: "issei-en.com" }), ".links.json": JSON.stringify({ pull: [{ repo: "tester/cms-content", branch: "main", path: "posts", into: "content" }], push: [] }), "README.md": "x".repeat(100) },
      workflows: { "sync.yml": runsOf(run("schedule", 30, "quiet"), run("schedule", 45, "shipped"), run("schedule", 60, "quiet")), "pull.yml": runsOf(run("push", 50, "shipped")) },
      pages: { status: "built", html_url: "https://issei-en.com/" }, deployments: [{ created_at: iso(45) }], age: 100,
    })],
    ["tester/sahko", repo("sahko", {
      private: true,
      files: { ".site.json": site("https://sahko.framer.website", { host: "vercel", domains: ["sahko.fi"] }), "README.md": "x".repeat(100) },
      workflows: { "sync.yml": runsOf(run("workflow_dispatch", 2, "running"), run("schedule", 60, "shipped")) },
      statuses: [{ context: "Vercel", state: "success", creator: { login: "vercel[bot]" }, updated_at: iso(60), created_at: iso(60), description: "Deployment has completed", target_url: "https://sahko.vercel.app" }],
      age: 200,
    })],
    ["tester/studio", repo("studio", {
      files: { ".site.json": site("https://studio.framer.website"), "README.md": "x".repeat(100) },
      workflows: { "sync.yml": runsOf(run("schedule", 12, "export-failed"), run("schedule", 300, "shipped")) },
      pages: { status: "built", html_url: "https://tester.github.io/studio/" }, deployments: [{ created_at: iso(300) }], age: 300,
    })],
    ["tester/cms-content", repo("cms-content", { files: { ".links.json": JSON.stringify({ pull: [], push: [{ repo: "tester/issei-en", branch: "main" }] }), "posts/a.md": "a" }, age: 400 })],
    ["tester/blog", repo("blog", { files: { "docs/index.md": "hi" }, age: 500, branches: ["draft"] })],
    // Not a Bridge site: a game on Vercel that keeps its data in Supabase.
    ["tester/othello", repo("othello", {
      private: true, age: 600, homepage: "https://othello.vercel.app",
      files: { "package.json": JSON.stringify({ name: "othello", version: "0.26.1", dependencies: { "@supabase/supabase-js": "^2" } }), "supabase/migrations/0001_init.sql": "create table docs ();", "index.html": "<html></html>" },
      deployments: [
        { id: 901, environment: "Production", created_at: iso(60 * 30), sha: "66c9068aaaa", state: "success", url: "https://othello-abc.vercel.app" },
        { id: 900, environment: "Production", created_at: iso(60 * 50), sha: "e4a43c3bbbb", state: "success", url: "https://othello-def.vercel.app" },
        { id: 899, environment: "Production", created_at: iso(60 * 24 * 3), sha: "b461c36cccc", state: "failure", url: "" },
      ],
    })],
    // On Vercel too, not on the canvas yet: a Next.js app Vercel deploys from GitHub.
    ["tester/margin", repo("margin", {
      private: true, age: 700,
      files: { "package.json": JSON.stringify({ name: "margin", version: "1.4.0", dependencies: { next: "15" } }) },
      deployments: [
        { id: 951, environment: "Production", created_at: iso(60 * 5), sha: "9f1e2d3aaaa", state: "success", url: "https://margin.vercel.app" },
        { id: 950, environment: "Production", created_at: iso(60 * 30), sha: "1a2b3c4bbbb", state: "success", url: "https://margin-old.vercel.app" },
      ],
    })],
    // Notes for yourself: no hosting at all.
    ["tester/notes", repo("notes", { files: { "README.md": "# notes" }, age: 800 })],
  ]);
  // Vercel, for a browser that has saved a Vercel token: the account's projects.
  const vercel = {
    token: "vercel_test",
    projects: [
      { id: "prj_margin", name: "margin", framework: "nextjs", link: { type: "github", org: "tester", repo: "margin", repoOwnerId: 7 } },
      { id: "prj_sahko", name: "sahko", framework: null, link: { type: "github", org: "tester", repo: "sahko", repoOwnerId: 7 } },
      { id: "prj_scratch", name: "scratch", framework: "vite" },
    ],
  };
  const reports = {
    "https://issei-en.com/": { pages: Array(14).fill("/"), files: 212, mode: "static", exportedAt: iso(45), publish: { publishedAt: iso(120), build: "b4f21c", cmsCollections: 2 } },
    "https://sahko.vercel.app/": { pages: Array(6).fill("/"), files: 88, mode: "static", exportedAt: iso(60), publish: { publishedAt: iso(1500), build: "a90e3d", cmsCollections: 0 } },
    "https://tester.github.io/studio/": { pages: Array(9).fill("/"), files: 140, mode: "static", exportedAt: iso(300), publish: { publishedAt: iso(12), build: "7c11b0", cmsCollections: 1 } },
  };
  const log = { dispatches: [], commits: [], secrets: [], created: [], pagesPut: [], workflowState: [], supabase: [], vercel: [] };
  const trees = new Map();

  const json = (status, body) => ({ status, contentType: "application/json", body: body === undefined ? "" : JSON.stringify(body) });
  const notFound = () => json(404, { message: "Not Found" });
  const repoJson = (r) => ({ id: r.full, full_name: r.full, name: r.full.split("/")[1], private: r.private, default_branch: r.default_branch, permissions: { push: true }, created_at: r.created_at, pushed_at: r.created_at, homepage: r.homepage });
  function applyCommit(r, files, message) {
    for (const [path, content] of Object.entries(files)) { if (content === null) delete r.files[path]; else r.files[path] = content; }
    r.commits.push({ message, files: Object.keys(files) });
    log.commits.push({ repo: r.full, message, files: Object.keys(files) });
  }

  function handle(method, url, body) {
    const u = new URL(url);
    const path = u.pathname;
    if (path === "/user") return json(200, user);
    if (path === "/user/repos" && method === "GET") return json(200, u.searchParams.get("page") === "1" || !u.searchParams.get("page") ? [...repos.values()].map(repoJson) : []);
    if (path === "/user/repos" && method === "POST") {
      const full = `tester/${body.name}`;
      if (repos.has(full)) return json(422, { message: "name already exists on this account" });
      const r = repo(body.name, { private: body.private, age: 0 });
      r.files = { "README.md": `# ${body.name}\n` };
      repos.set(full, r);
      log.created.push(full);
      return json(201, repoJson(r));
    }
    const m = path.match(/^\/repos\/([^/]+\/[^/]+)(\/.*)?$/);
    if (!m) return notFound();
    const r = repos.get(m[1]);
    if (!r) return notFound();
    const rest = m[2] || "";
    if (!rest) return json(200, repoJson(r));
    let x;
    // The repository's top level: its files and folders.
    if (rest === "/contents/") return json(200, [...new Set(Object.keys(r.files).map((f) => f.split("/")[0]))].map((n) => ({ name: n, type: Object.keys(r.files).some((f) => f.startsWith(n + "/")) ? "dir" : "file" })));
    if ((x = rest.match(/^\/contents\/(.+)$/))) {
      const p = decodeURIComponent(x[1]);
      if (method === "PUT") { applyCommit(r, { [p]: Buffer.from(body.content, "base64").toString() }, body.message); return json(201, {}); }
      if (!(p in r.files)) {
        // A folder: its files, with their Git ids.
        const inside = Object.keys(r.files).filter((f) => f.startsWith(p + "/") && !f.slice(p.length + 1).includes("/"));
        return inside.length ? json(200, inside.map((f) => ({ path: f, name: f.split("/").pop(), type: "file", sha: blobSha(r.files[f]) }))) : notFound();
      }
      return json(200, { content: b64(r.files[p]), size: r.files[p].length });
    }
    if (rest === "/branches") return json(200, r.branches.map((name) => ({ name })));
    if ((x = rest.match(/^\/actions\/workflows\/([^/]+)(\/.*)?$/))) {
      const wf = r.workflows[x[1]];
      const sub = x[2] || "";
      if (sub === "/dispatches") {
        log.dispatches.push({ repo: r.full, workflow: x[1], inputs: body.inputs || null });
        const w = r.workflows[x[1]] || (r.workflows[x[1]] = { state: "active", runs: [], jobs: {} });
        const nr = run("workflow_dispatch", 0, "running");
        w.runs.unshift(nr.run); w.jobs[nr.run.id] = nr.jobs;
        return json(204);
      }
      if (sub === "/disable" || sub === "/enable") { if (wf) wf.state = sub === "/disable" ? "disabled_manually" : "active"; log.workflowState.push({ repo: r.full, state: sub.slice(1) }); return json(204); }
      if (!wf) return notFound();
      if (sub.startsWith("/runs")) return json(200, { workflow_runs: wf.runs });
      return json(200, { state: wf.state });
    }
    if ((x = rest.match(/^\/actions\/runs\/(\d+)\/jobs$/))) {
      for (const w of Object.values(r.workflows)) if (w.jobs[x[1]]) return json(200, { jobs: w.jobs[x[1]] });
      return json(200, { jobs: [] });
    }
    if (rest === "/actions/secrets/public-key") return json(200, { key_id: "k1", key: b64(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 1))) });
    if (rest.startsWith("/actions/secrets") && method === "GET") return json(200, { secrets: [...r.secrets].map((name) => ({ name })) });
    if ((x = rest.match(/^\/actions\/secrets\/(\w+)$/))) {
      if (method === "PUT") { r.secrets.add(x[1]); log.secrets.push({ repo: r.full, name: x[1], sealed: !!body.encrypted_value }); return json(201, {}); }
      if (method === "DELETE") { r.secrets.delete(x[1]); return json(204); }
    }
    if (rest === "/pages") {
      if (method === "GET") return r.pages ? json(200, r.pages) : notFound();
      if (method === "POST") { if (r.pages) return json(409, { message: "exists" }); r.pages = { status: null, html_url: `https://tester.github.io/${r.full.split("/")[1]}/` }; return json(201, r.pages); }
      if (method === "PUT") { log.pagesPut.push({ repo: r.full, cname: body.cname }); if (r.pages) r.pages.cname = body.cname; return json(204); }
    }
    if ((x = rest.match(/^\/deployments\/(\d+)\/statuses/))) {
      const d = r.deployments.find((y) => String(y.id) === x[1]);
      return json(200, d ? [{ state: d.state || "success", environment_url: d.url || "", created_at: d.created_at }] : []);
    }
    if (rest.startsWith("/deployments")) {
      const env = u.searchParams.get("environment");
      return json(200, r.deployments.filter((d) => !env || (d.environment || "github-pages") === env).map((d, i) => ({ id: d.id || 100 + i, sha: d.sha || "abc1234", created_at: d.created_at, environment: d.environment || "github-pages" })));
    }
    if (rest.startsWith("/commits/main/statuses")) return json(200, r.statuses);
    if (rest.startsWith("/commits")) return json(200, [{ html_url: "https://github.com/c/1", commit: { committer: { date: iso(50) } } }]);
    if ((x = rest.match(/^\/git\/ref\/heads\/(.+)$/))) return json(200, { object: { sha: `head-${r.commits.length}` } });
    if ((x = rest.match(/^\/git\/commits\/(.+)$/)) && method === "GET") return json(200, { sha: x[1], tree: { sha: "tree-" + x[1] } });
    if (rest === "/git/trees" && method === "POST") {
      const sha = `t${seq++}`;
      trees.set(sha, Object.fromEntries(body.tree.map((e) => [e.path, e.sha === null ? null : e.content])));
      return json(201, { sha });
    }
    if (rest === "/git/commits" && method === "POST") { const sha = `c${seq++}`; trees.set(sha, { tree: body.tree, message: body.message }); return json(201, { sha }); }
    if ((x = rest.match(/^\/git\/refs\/heads\/(.+)$/)) && method === "PATCH") {
      const c = trees.get(body.sha);
      applyCommit(r, trees.get(c.tree), c.message);
      return json(200, {});
    }
    return notFound();
  }

  async function install(context) {
    await context.route("https://api.github.com/**", async (route) => {
      const req = route.request();
      const body = req.postData() ? JSON.parse(req.postData()) : undefined;
      await route.fulfill(handle(req.method(), req.url(), body));
    });
    // The live sites: their export reports, and anything else answers 200.
    for (const origin of ["https://issei-en.com", "https://sahko.vercel.app", "https://tester.github.io", "https://*.framer.website"]) {
      await context.route(`${origin}/**`, (route) => {
        const url = route.request().url();
        const base = Object.keys(reports).find((k) => url === k + "export-report.json");
        if (base) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(reports[base]) });
        return route.fulfill({ status: 200, contentType: "text/html", headers: { "access-control-allow-origin": "*" }, body: "<html></html>" });
      });
    }
    // DNS: issei-en.com points at GitHub Pages; everything else isn't set up yet.
    await context.route("https://dns.google/**", (route) => {
      const u = new URL(route.request().url());
      const name = u.searchParams.get("name"), type = u.searchParams.get("type");
      const Answer = name === "issei-en.com" && type === "A" ? [{ type: 1, data: "185.199.108.153" }] : type === "NS" ? [{ type: 2, data: "ns1.squarespacedns.com." }] : [];
      return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ Answer }) });
    });
    // Bridge's server function for Supabase: projects, health and usage, from supa below.
    await context.route(/\/api\/supabase/, (route) => {
      const u = new URL(route.request().url());
      const auth = route.request().headers().authorization || "";
      const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      log.supabase.push(u.searchParams.get("op"));
      if (!/^Bearer sbp_/.test(auth)) return reply(401, { message: "Add a Supabase access token (it starts with sbp_)." });
      const op = u.searchParams.get("op"), p = supa.projects.find((x) => x.ref === u.searchParams.get("ref"));
      if (op === "projects") return reply(200, supa.projects.map(({ usage, ...x }) => x));
      if (!p) return reply(400, { message: "Which project?" });
      if (supa.down) return reply(502, { message: "Supabase didn't answer" });
      if (op === "health") return reply(200, { status: p.status, name: p.name, region: p.region, services: ["db", "auth", "realtime", "rest", "storage"].map((name) => ({ name, healthy: true, status: "ACTIVE_HEALTHY" })) });
      if (op === "usage") return reply(200, p.usage);
      return reply(400, { message: "Unknown request." });
    });
    // Vercel's API: who you are and your projects; anything else isn't there.
    await context.route("https://api.vercel.com/**", (route) => {
      const u = new URL(route.request().url());
      const reply = (status, body) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
      log.vercel.push(u.pathname);
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, DELETE" } });
      if (route.request().headers().authorization !== `Bearer ${vercel.token}`) return reply(403, { error: { code: "forbidden", message: "Not authorized" } });
      if (u.pathname === "/v2/user") return reply(200, { user: { username: "tester", defaultTeamId: null } });
      if (u.pathname === "/v9/projects") return reply(200, { projects: vercel.projects, pagination: { count: vercel.projects.length } });
      // A domain's records on Vercel, and a project's domains (none added there yet).
      if (/^\/v6\/domains\/[^/]+\/config$/.test(u.pathname)) return reply(200, { misconfigured: true, recommendedIPv4: [{ rank: 1, value: ["76.76.21.21"] }], recommendedCNAME: [{ rank: 1, value: "cname.vercel-dns.com." }] });
      if (/^\/v9\/projects\/[^/]+\/domains$/.test(u.pathname)) return reply(200, { domains: [] });
      return reply(404, { error: { code: "not_found", message: "Not found" } });
    });
    // Nothing else leaves the test (Supabase, fonts).
    await context.route(/supabase\.co/, (route) => route.fulfill({ status: 503, body: "" }));
  }

  const supa = {
    down: false,
    projects: [
      { ref: "pjfutoiztuslvqartxnb", name: "Othello", region: "us-west-2", status: "ACTIVE_HEALTHY", created: iso(9000),
        usage: { users: 456, anon: 453, active7: 22, new7: 21, daily: [324, 380, 424, 425, 425, 429, 440, 440, 441, 441, 441, 456, 456, 456], providers: ["email"], dbBytes: 14948019, tables: 2, functions: 10, realtime: 1, buckets: 0, cron: true, jobs: { jobs: 2, ran: 312, ok: 312 }, edge: 0 } },
      { ref: "azlmlldumsuejdkduxoy", name: "Bridge", region: "us-east-1", status: "ACTIVE_HEALTHY", created: iso(9000),
        usage: { users: 1, anon: 0, active7: 1, new7: 0, daily: Array(14).fill(1), providers: ["github"], dbBytes: 11e6, tables: 1, functions: 0, realtime: 0, buckets: 0, cron: false, jobs: null, edge: 0 } },
    ],
  };
  return { repos, log, install, supa, vercel };
}
