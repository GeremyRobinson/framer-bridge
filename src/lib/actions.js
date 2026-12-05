// What Bridge does to a repository: connect a site, sync it, pause it, change its
// settings, and copy folders between repositories. Each long action reports its
// progress through step(text), which returns { done(note), fail(note) }.

import {
  gh, commitFiles, enablePages, readConfig, readLinks, topLevel, linksFile, configFile, putSecret, secretNames, templates, friendly, getToken,
  WORKFLOW_FILE, WORKFLOW_PATH, CONFIG_PATH, EXPORTER_PATH, PROJECT_TOOL_PATH, REACT_TOOL_PATH, LEGACY, SECRET,
  LINKS_PATH, PULL_WORKFLOW, NOTIFY_WORKFLOW, LINKS_TOOL_PATH, SYNC_SECRET,
} from "./github.js";
import { workflowOf, onVercel } from "./status.js";
import { host, cleanDir } from "./format.js";
import { builderOf } from "./builders.js";

const silent = () => ({ done() {}, fail() {} });

/** The files Bridge installs, replacing a legacy setup's files in the same commit. */
export function installFiles(t, config, legacy) {
  const files = {
    [WORKFLOW_PATH]: t["sync.yml"],
    [EXPORTER_PATH]: t["export.mjs"],
    [PROJECT_TOOL_PATH]: t["project.mjs"],
    [REACT_TOOL_PATH]: t["react.mjs"],
    [CONFIG_PATH]: configFile({ ...config, legacy: false }),
  };
  // The design-project and React tools read one builder's own output: the others' repositories go without.
  if (builderOf(config.framerUrl, config) !== "framer") { delete files[PROJECT_TOOL_PATH]; delete files[REACT_TOOL_PATH]; }
  if (legacy) Object.assign(files, { [`.github/workflows/${LEGACY.workflow}`]: null, [LEGACY.exporter]: null, [LEGACY.config]: null });
  return files;
}
const siteTemplates = () => templates(["export.mjs", "sync.yml", "project.mjs", "react.mjs"]);

/** Git's id for a file's contents, so a repository's copy can be compared without downloading it. */
async function blobSha(text) {
  const body = new TextEncoder().encode(text);
  const head = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head);
  all.set(body, head.length);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-1", all))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let latestTools;
/** Bridge's current workflow and tools, with their Git ids. Loaded once per visit. */
function latest() {
  latestTools ||= siteTemplates().then(async (t) => {
    const files = { [WORKFLOW_PATH]: t["sync.yml"], [EXPORTER_PATH]: t["export.mjs"], [PROJECT_TOOL_PATH]: t["project.mjs"], [REACT_TOOL_PATH]: t["react.mjs"] };
    const shas = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([path, text]) => [path, await blobSha(text)])));
    return { files, shas };
  });
  latestTools.catch(() => { latestTools = null; });
  return latestTools;
}

/**
 * Brings a site's workflow and tools up to Bridge's current versions, in one
 * commit, when any differ. The push starts a sync, which re-exports the site
 * with them. Legacy setups are left for reconnecting. Returns true if it updated.
 */
export async function updateTools(full, config) {
  if (!config || config.legacy) return false;
  const { files: all, shas } = await latest();
  const framer = builderOf(config.framerUrl, config) === "framer";
  const files = Object.fromEntries(Object.entries(all).filter(([path]) => framer || (path !== PROJECT_TOOL_PATH && path !== REACT_TOOL_PATH)));
  // Only folders that are there: a missing one would be a 404 on every visit.
  const names = await topLevel(full);
  const listing = async (dir) => {
    if (!names.has(dir.split("/")[0])) return [];
    try { return await gh(`/repos/${full}/contents/${dir}`); } catch (err) { if (err.status === 404) return []; throw err; }
  };
  const have = Object.fromEntries([...(await listing("tools")), ...(await listing(".github/workflows"))].map((f) => [f.path, f.sha]));
  const stale = Object.fromEntries(Object.entries(files).filter(([path]) => have[path] !== shas[path]));
  if (!Object.keys(stale).length) return false;
  await commitFiles(full, stale, `Update Bridge's tools (${Object.keys(stale).map((f) => f.split("/").pop()).join(", ")})`);
  return true;
}

function templateReadme(full, config) {
  const name = full.split("/")[1];
  return `# ${name}

The website [${host(config.framerUrl)}](${config.framerUrl}): every page, image,
font and script, served on ${config.host === "vercel" ? "Vercel" : "GitHub Pages"}.

\`site/\` holds the full site, one commit per publish. Every 15 minutes
\`.github/workflows/${WORKFLOW_FILE}\` checks whether the site was republished
and, if so, exports it with \`tools/export.mjs\`, commits it to \`site/\` and
deploys it. To update right away, open the **Actions** tab, pick **Sync site**
and click **Run workflow**.

\`site/\` is overwritten on every sync, so make design changes at the source.
Forms, site search and analytics that depend on the original host won't work in
this copy.
`;
}

/**
 * Connect a published site to a repository: create or check the repo, turn on its
 * hosting and commit the sync workflow, which starts the first sync.
 * { framerUrl, builder, full, isNew, private, domain, vercel } → { full, config }
 * builder: what the site was made with ("framer" when not said).
 */
export async function connectSite({ framerUrl, builder, full, isNew, private: priv, domain, vercel }, step = silent) {
  let s, created = false;
  try {
    s = step("Loading the exporter");
    const t = await siteTemplates();
    s.done();
    // The sync workflow runs on, and publishes from, the branch called main.
    if (isNew) {
      s = step(`Creating ${full}`);
      const repo = await gh("/user/repos", { method: "POST", body: { name: full.split("/")[1], private: !!priv, auto_init: true, description: host(framerUrl) } });
      created = true;
      // An account can be set to start new repositories on another branch.
      if (repo?.default_branch && repo.default_branch !== "main") await gh(`/repos/${full}/branches/${encodeURIComponent(repo.default_branch)}/rename`, { method: "POST", body: { new_name: "main" } });
      s.done();
    } else {
      s = step(`Checking ${full}`);
      const repo = await gh(`/repos/${full}`);
      if (!repo.permissions?.push) throw new Error("You don't have write access to that repository.");
      // Said before anything is switched on, so nothing is left half set up.
      if (repo.default_branch && repo.default_branch !== "main") throw new Error(`${full}'s main branch is called "${repo.default_branch}". Bridge publishes from "main": rename the branch on GitHub (Settings, then Branches), or pick another repository.`);
      s.done();
    }
    if (!vercel) {
      s = step("Turning on GitHub Pages");
      await enablePages(full, domain);
      s.done(domain ? `Custom domain ${domain} set` : "");
    }
    s = step("Installing the sync workflow");
    const config = { framerUrl, builder: builder && builder !== "framer" ? builder : undefined, domain: (!vercel && domain) || undefined, host: vercel ? "vercel" : undefined, connectedAt: new Date().toISOString(), version: 2 };
    // Reconnecting a repo set up with the old names replaces those files.
    const files = installFiles(t, config, !isNew && (await readConfig(full).catch(() => null))?.legacy);
    const hasReadme = await gh(`/repos/${full}/contents/README.md`).then((f) => f.size > 60, () => false);
    if (!hasReadme) files["README.md"] = templateReadme(full, config);
    await commitFiles(full, files, `Set up automatic updates from ${host(framerUrl)}`);
    s.done("The first sync has started");
    return { full, config };
  } catch (err) {
    s?.fail(friendly(err));
    // The new repository is there: trying again must use it, not make it again.
    if (created) err.created = true;
    throw err;
  }
}

/** Start the sync workflow. force: false only re-exports if the site changed (a "check"). */
export async function dispatch(p, force = true) {
  const url = `/repos/${p.full}/actions/workflows/${workflowOf(p)}/dispatches`;
  if (force) return gh(url, { method: "POST", body: { ref: "main" } });
  try {
    await gh(url, { method: "POST", body: { ref: "main", inputs: { force: "false" } } });
  } catch (err) {
    // Repos installed before the input existed reject it; those get a full sync.
    if (err.status !== 422) throw err;
    await gh(url, { method: "POST", body: { ref: "main" } });
  }
}

export async function setPaused(p, paused) {
  await gh(`/repos/${p.full}/actions/workflows/${workflowOf(p)}/${paused ? "disable" : "enable"}`, { method: "PUT" });
}

/**
 * Change a connection's settings. changes: { framerUrl?, host?: "pages"|"vercel",
 * vercelUrl?, maxPages?, project?, apiKey?, secrets?: Set of secret names already stored }.
 * Returns the new config and a sentence saying what happens next.
 */
export async function saveSettings(p, changes) {
  const host = changes.host || (onVercel(p) ? "vercel" : "pages");
  const moved = host !== (onVercel(p) ? "vercel" : "pages");
  const { project = "", apiKey = "", secrets = new Set() } = changes;
  if (project && !/^https:\/\/[^/]+\/projects\/[^/?#]+/.test(project)) throw new Error("The project link should look like https://framer.com/projects/…");
  if ((project || apiKey) && !(project || secrets.has(SECRET.project))) throw new Error("Add the project link too.");
  if ((project || apiKey) && !(apiKey || secrets.has(SECRET.key))) throw new Error("Add the API key too.");
  let vercelUrl = (changes.vercelUrl ?? p.config.liveUrl ?? "").trim();
  if (vercelUrl && !/^https?:\/\//.test(vercelUrl)) vercelUrl = "https://" + vercelUrl;
  if (vercelUrl) vercelUrl = new URL(vercelUrl).origin + "/";
  const config = { ...p.config, framerUrl: changes.framerUrl || p.config.framerUrl, host: host === "vercel" ? "vercel" : undefined };
  // GitHub Pages keeps one custom domain in the config; Vercel keeps a list. A move
  // takes the site's domains along (Pages can only take the first).
  if (moved && host === "vercel" && config.domain) config.domains = [...new Set([config.domain, ...(config.domains || [])])];
  if (moved && host === "pages" && config.domains?.length) config.domain = config.domains[0];
  if (host === "vercel") delete config.domain; else delete config.domains;
  if (host === "vercel" && vercelUrl) config.liveUrl = vercelUrl; else delete config.liveUrl;
  // The most pages one export takes (the exporter stops a publish that would leave pages out).
  if (changes.maxPages !== undefined) {
    const max = String(changes.maxPages).trim();
    if (max && !/^\d{1,6}$/.test(max)) throw new Error("The page limit is a number, such as 2000.");
    if (max && Number(max) > 0) config.maxPages = Number(max); else delete config.maxPages;
  }
  if (host === "pages" && moved) await enablePages(p.full, config.domain);
  // Secrets first, so the sync this commit starts already has them.
  if (project) await putSecret(p.full, SECRET.project, project);
  if (apiKey) await putSecret(p.full, SECRET.key, apiKey);
  if (project || apiKey || config.legacy || moved) {
    // A new host needs the latest workflow, which knows how to deploy there.
    await commitFiles(p.full, installFiles(await siteTemplates(), config, config.legacy), "Update site settings");
    config.legacy = false;
  } else {
    await commitFiles(p.full, { [CONFIG_PATH]: configFile(config) }, "Update site settings");
  }
  // The commit above is a push to main, which starts a full sync by itself.
  const next = moved && host === "vercel" ? "Saved. Now link the repository to Vercel."
    : moved ? "Saved. Deploying to GitHub Pages now."
    : project || apiKey ? "Saved. Syncing the site and design project now." : "Saved. Exporting again now.";
  return { config, next };
}

// ------------------------------------------------------------------ repo links

// Folders a link can't copy into: the repo's own setup.
const KEPT_DIRS = [".git", ".github", "tools", LINKS_PATH, ".site.json"];
// Rewritten on every site sync, so a link into them would be overwritten.
const SITE_DIRS = ["site", "app", "project"];

/** Check a link before anything is written. Throws with a plain sentence. */
export function checkLink({ src, dest, from, into, destIsSite, existing }) {
  from = cleanDir(from);
  into = cleanDir(into);
  if (!into) throw new Error("Choose a folder to copy into.");
  if (KEPT_DIRS.includes(into.split("/")[0])) throw new Error(`${into.split("/")[0]} is kept for the repository's own setup. Pick another folder.`);
  if (dest === src) throw new Error("A repository can't copy from itself.");
  if (destIsSite && SITE_DIRS.includes(into.split("/")[0])) throw new Error(`${into.split("/")[0]}/ is rewritten on every site sync. Pick another folder.`);
  const taken = existing?.pull.find((l) => l.into === into);
  if (taken) throw new Error(`${taken.repo} already copies into ${into}/. Pick another folder.`);
  return { from, into };
}

/**
 * Copy a folder of src into dest on every push. { src, dest, isNew, private, branch, from, into, propose }
 * propose: after the first copy, changes arrive in dest as a pull request instead of a commit.
 * Returns { dest, destRepo, links, srcLinks }.
 */
export async function createLink({ src, dest, isNew, private: priv, branch, from, into, propose }, step = silent) {
  let s, created = false;
  try {
    s = step("Loading the sync tools");
    const t = await templates(["pull.yml", "notify.yml", "links.mjs"]);
    s.done();
    let destRepo;
    if (isNew) {
      s = step(`Creating ${dest}`);
      destRepo = await gh("/user/repos", { method: "POST", body: { name: dest.split("/")[1], private: priv !== false, auto_init: true } });
      created = true;
      s.done();
    } else {
      s = step(`Checking ${dest}`);
      destRepo = await gh(`/repos/${dest}`);
      if (!destRepo.permissions?.push) throw new Error("You don't have write access to that repository.");
      s.done();
    }
    s = step(`Checking ${src}`);
    const srcRepo = await gh(`/repos/${src}`);
    // Anyone who can push to a repository can read its secrets through a workflow, and in
    // someone else's repository they decide who that is. So your GitHub access is stored
    // only in repositories you administer; elsewhere the link runs on its 15-minute timer.
    const destMine = isNew || !!destRepo.permissions?.admin;
    const canAnnounce = !!srcRepo.permissions?.push && !!srcRepo.permissions?.admin;
    if (srcRepo.private && !destMine && !(await secretNames(dest).catch(() => new Set())).has(SYNC_SECRET)) {
      throw new Error(`${src} is private, so ${dest} would need your GitHub access stored in it to read it. Bridge only stores that in repositories you administer. Ask an admin of ${dest} to make this link.`);
    }
    s.done();
    // The token lets the destination read a private source and lets the source tell
    // the destination about a push the moment it happens.
    if (destMine || canAnnounce) {
      s = step("Storing your GitHub access as a secret");
      try {
        if (destMine) await putSecret(dest, SYNC_SECRET, getToken());
        if (canAnnounce) await putSecret(src, SYNC_SECRET, getToken());
        s.done();
      } catch (err) {
        if (srcRepo.private) throw err;
        s.done("Skipped. It will check for changes every 15 minutes.");
      }
    }
    if (!destMine) step(`Your GitHub access isn't stored in ${dest.split("/")[1]}: you don't administer it`).done();
    s = step(`Setting up ${dest.split("/")[1]} to copy`);
    const links = (await readLinks(dest, destRepo.default_branch)) || { pull: [], push: [] };
    links.pull = links.pull.filter((l) => l.into !== into).concat({ repo: src, branch, path: from, into, ...(propose ? { propose: true } : {}) });
    await commitFiles(dest, {
      [`.github/workflows/${PULL_WORKFLOW}`]: t["pull.yml"],
      [LINKS_TOOL_PATH]: t["links.mjs"],
      [LINKS_PATH]: linksFile(links),
    }, `Copy ${from ? from + "/" : "everything"} from ${src} into ${into}/`, destRepo.default_branch);
    s.done("The first copy has started");
    let srcLinks = null;
    if (canAnnounce) {
      s = step(`Setting up ${src.split("/")[1]} to announce changes`);
      srcLinks = (await readLinks(src, branch)) || { pull: [], push: [] };
      if (!srcLinks.push.some((x) => x.repo === dest && x.branch === branch)) srcLinks.push.push({ repo: dest, branch });
      await commitFiles(src, {
        [`.github/workflows/${NOTIFY_WORKFLOW}`]: t["notify.yml"],
        [LINKS_TOOL_PATH]: t["links.mjs"],
        [LINKS_PATH]: linksFile(srcLinks),
      }, `Tell ${dest} when this changes`, branch);
      s.done();
    } else {
      step(`${src} isn't yours to ${srcRepo.permissions?.push ? "administer" : "change"}, so ${dest.split("/")[1]} checks it every 15 minutes`).done();
    }
    return { dest, destRepo, links, srcLinks: srcLinks && srcRepo.default_branch === branch ? srcLinks : null };
  } catch (err) {
    s?.fail(friendly(err));
    if (created) err.created = true;
    throw err;
  }
}

/**
 * Whether a link asks before updating: its changes then arrive as a pull request, so the
 * destination's own checks run before anyone merges them. Returns the destination's links.
 */
export async function setLinkMode(l, propose) {
  const t = await templates(["pull.yml", "links.mjs"]);
  const destRepo = await gh(`/repos/${l.dest}`);
  const links = (await readLinks(l.dest, destRepo.default_branch)) || { pull: [], push: [] };
  links.pull = links.pull.map((x) => {
    if (x.repo !== l.repo || x.into !== l.into) return x;
    const { propose: _was, ...rest } = x;
    return propose ? { ...rest, propose: true } : rest;
  });
  // The copy tool goes in with the setting: one installed before links could ask would ignore it.
  await commitFiles(l.dest, {
    [`.github/workflows/${PULL_WORKFLOW}`]: t["pull.yml"],
    [LINKS_TOOL_PATH]: t["links.mjs"],
    [LINKS_PATH]: linksFile(links),
  }, propose ? `Ask before updating ${l.into}/ from ${l.repo}` : `Update ${l.into}/ from ${l.repo} automatically`, destRepo.default_branch);
  return links;
}

export async function dispatchPull(full) {
  const repo = await gh(`/repos/${full}`);
  await gh(`/repos/${full}/actions/workflows/${PULL_WORKFLOW}/dispatches`, { method: "POST", body: { ref: repo.default_branch } });
}

/** Stop copying a folder. The folder stays where it is. Returns { links, srcLinks }. */
export async function unlink(l) {
  const destRepo = await gh(`/repos/${l.dest}`);
  const links = (await readLinks(l.dest, destRepo.default_branch)) || { pull: [], push: [] };
  links.pull = links.pull.filter((x) => !(x.repo === l.repo && x.into === l.into));
  const empty = !links.pull.length && !links.push.length;
  const files = { [LINKS_PATH]: empty ? null : linksFile(links) };
  if (!links.pull.length) files[`.github/workflows/${PULL_WORKFLOW}`] = null;
  if (empty) files[LINKS_TOOL_PATH] = null;
  await commitFiles(l.dest, files, `Stop copying from ${l.repo}`, destRepo.default_branch);
  if (empty) await gh(`/repos/${l.dest}/actions/secrets/${SYNC_SECRET}`, { method: "DELETE" }).catch(() => {});
  // The source no longer needs to announce changes to this repo, unless another of its
  // folders is still copied here.
  if (links.pull.some((x) => x.repo === l.repo)) return { links, srcLinks: null };
  let srcLinks = null;
  try {
    const branch = l.branch || (await gh(`/repos/${l.repo}`)).default_branch;
    const src = await readLinks(l.repo, branch);
    if (src?.push.some((x) => x.repo === l.dest)) {
      src.push = src.push.filter((x) => x.repo !== l.dest);
      const none = !src.pull.length && !src.push.length;
      const sfiles = { [LINKS_PATH]: none ? null : linksFile(src) };
      if (!src.push.length) sfiles[`.github/workflows/${NOTIFY_WORKFLOW}`] = null;
      if (none) sfiles[LINKS_TOOL_PATH] = null;
      await commitFiles(l.repo, sfiles, `Stop telling ${l.dest} about changes`, branch);
      if (none) await gh(`/repos/${l.repo}/actions/secrets/${SYNC_SECRET}`, { method: "DELETE" }).catch(() => {});
      srcLinks = src;
    }
  } catch (err) {
    console.warn(`Left ${l.repo} as it was`, err); // not ours to change, or already tidied
  }
  return { links, srcLinks };
}
