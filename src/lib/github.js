// GitHub, from the browser, with the user's own token. Bridge has no server of its
// own: every read and write below goes straight to the GitHub REST API.

export const API = "https://api.github.com";
// What Bridge installs in a repo. The names only describe the site, so nothing in the
// repo mentions the tool the site was designed in. Repos connected before the rename
// use the legacy names until they are reconnected.
export const WORKFLOW_FILE = "sync.yml";
export const WORKFLOW_PATH = `.github/workflows/${WORKFLOW_FILE}`;
export const CONFIG_PATH = ".site.json";
export const EXPORTER_PATH = "tools/export.mjs";
export const PROJECT_TOOL_PATH = "tools/project.mjs";
export const REACT_TOOL_PATH = "tools/react.mjs";
// Repo-to-repo links: .links.json lists the folders a repo pulls from others ("pull")
// and the repos to tell when it changes ("push").
export const LINKS_PATH = ".links.json";
export const PULL_WORKFLOW = "pull.yml";
export const NOTIFY_WORKFLOW = "notify.yml";
export const LINKS_TOOL_PATH = "tools/links.mjs";
export const SYNC_SECRET = "SYNC_TOKEN";
export const LEGACY = { workflow: "framer-bridge.yml", config: ".framer-bridge.json", exporter: "tools/framer-export.mjs" };
// The design project (link + API key) lives only in the repo's Actions secrets.
export const SECRET = { project: "SITE_PROJECT", key: "SITE_API_KEY" };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let token = null;
export const setToken = (t) => { token = t; };
export const getToken = () => token;

export class GitHubError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function gh(path, { method = "GET", body, raw = false } = {}) {
  const res = await fetch(path.startsWith("http") ? path : API + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (raw) return res;
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new GitHubError(res.status, data?.message || res.statusText);
  return data;
}

export const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0)));

/**
 * The names at the top of a repo, as a Set: one request that always answers, so the
 * files Bridge looks for are only fetched when they're there. Asking for a file that
 * isn't there costs a 404, which the browser reports as an error on every visit.
 */
export async function topLevel(full) {
  try { return new Set((await gh(`/repos/${full}/contents/`)).map((f) => f.name)); } catch (err) { if (err.status === 404) return new Set(); throw err; }
}

/** The repo's site config, as { framerUrl, domain, …, legacy }. names: its top level, when known. */
export async function readConfig(full, names) {
  for (const [path, legacy] of [[CONFIG_PATH, false], [LEGACY.config, true]]) {
    if (names && !names.has(path)) continue;
    try {
      const c = JSON.parse(b64decode((await gh(`/repos/${full}/contents/${path}`)).content));
      return { ...c, framerUrl: c.source || c.framerUrl, legacy };
    } catch (err) {
      if (err.status !== 404) throw err;
    }
  }
  return null;
}

/** The repo's links, as { pull: [...], push: [...] }, or null without a .links.json. */
export async function readLinks(full, ref, names) {
  if (names && !names.has(LINKS_PATH)) return null;
  try {
    const c = JSON.parse(b64decode((await gh(`/repos/${full}/contents/${LINKS_PATH}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`)).content));
    return { pull: c.pull || [], push: c.push || [] };
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}
export const linksFile = (links) => JSON.stringify({ pull: links.pull, push: links.push }, null, 2) + "\n";

export function configFile(config) {
  const { framerUrl, legacy, source, ...rest } = config;
  return JSON.stringify(legacy ? { framerUrl, ...rest } : { source: framerUrl, ...rest }, null, 2) + "\n";
}

/** Write several files to a branch as a single commit. A null content deletes the file. */
export async function commitFiles(full, files, message, branch = "main") {
  let ref;
  try {
    // A just-created repository can take a moment to get its first branch.
    for (let i = 0; ; i++) {
      try {
        ref = await gh(`/repos/${full}/git/ref/heads/${branch}`);
        break;
      } catch (err) {
        if (i >= 4 || (err.status !== 404 && err.status !== 409)) throw err;
        await sleep(1500);
      }
    }
  } catch (err) {
    if (err.status !== 404 && err.status !== 409) throw err;
    // Empty repository: the Git Data API needs one commit to exist first.
    await gh(`/repos/${full}/contents/README.md`, {
      method: "PUT",
      body: { message: "Initial commit", content: btoa("# " + full.split("/")[1] + "\n"), branch },
    });
    ref = await gh(`/repos/${full}/git/ref/heads/${branch}`);
  }
  const parent = await gh(`/repos/${full}/git/commits/${ref.object.sha}`);
  const tree = await gh(`/repos/${full}/git/trees`, {
    method: "POST",
    body: {
      base_tree: parent.tree.sha,
      tree: Object.entries(files).map(([path, content]) =>
        content === null ? { path, mode: "100644", type: "blob", sha: null } : { path, mode: "100644", type: "blob", content }),
    },
  });
  const commit = await gh(`/repos/${full}/git/commits`, { method: "POST", body: { message, tree: tree.sha, parents: [parent.sha] } });
  await gh(`/repos/${full}/git/refs/heads/${branch}`, { method: "PATCH", body: { sha: commit.sha } });
}

export async function enablePages(full, domain) {
  try {
    await gh(`/repos/${full}/pages`, { method: "POST", body: { build_type: "workflow" } });
  } catch (err) {
    if (err.status !== 409) throw err; // 409: Pages already exists
  }
  await gh(`/repos/${full}/pages`, { method: "PUT", body: { build_type: "workflow", cname: domain || null } });
}

export async function secretNames(full) {
  const r = await gh(`/repos/${full}/actions/secrets?per_page=100`);
  return new Set((r.secrets || []).map((s) => s.name));
}

/** Store an Actions secret, sealed in the browser with the repo's public key. */
export async function putSecret(full, name, value) {
  const [{ key_id, key }, { seal }] = await Promise.all([
    gh(`/repos/${full}/actions/secrets/public-key`),
    import("../vendor/seal.js"),
  ]);
  const sealed = seal(new TextEncoder().encode(value), Uint8Array.from(atob(key), (c) => c.charCodeAt(0)));
  let bin = "";
  for (const b of sealed) bin += String.fromCharCode(b);
  await gh(`/repos/${full}/actions/secrets/${name}`, { method: "PUT", body: { encrypted_value: btoa(bin), key_id } });
}

/** Plain words for a GitHub error. */
export function friendly(err) {
  if (err.status === 401) return "GitHub rejected the sign-in. Sign out and sign in again.";
  if (err.status === 403 || err.status === 404) return `${err.message}. Bridge needs access to your repositories and workflows.`;
  if (err.status === 422 && /name already exists/i.test(err.message)) return "A repository with that name already exists. Pick another name or use the existing one.";
  return err.message;
}

/** Fetch one of the files Bridge installs (template/), served next to the app. */
export async function templates(names) {
  const texts = await Promise.all(names.map((f) =>
    fetch(`template/${f}`, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`Couldn't load ${f}`);
      return r.text();
    })));
  return Object.fromEntries(names.map((n, i) => [n, texts[i]]));
}
