// The site builders Bridge can take a published site from. Each is its own kind of
// block on the canvas; all three feed a repository the same way (the sync workflow and
// tools/export.mjs, which has a matching profile for each).

export const BUILDERS = {
  framer: {
    name: "Framer", kind: "Framer site", placeholder: "yoursite.framer.website",
    // Addresses the builder itself serves sites on: a site there is certainly its own.
    own: /\.framer\.(website|app|ai)$/i,
    // The editor, pasted by mistake instead of the published address.
    editor: (u) => /(^|\.)framer\.com$/i.test(u.hostname) && "That looks like the Framer editor link. Use the published site address instead.",
    hint: "The address visitors see, not the editor link.",
    what: "A published site. Bridge exports it into a repository whenever you publish.",
    last: "Last publish", since: "since the last publish", stamped: "Published in Framer",
  },
  webflow: {
    name: "Webflow", kind: "Webflow site", placeholder: "yoursite.webflow.io",
    own: /\.webflow\.io$/i,
    editor: (u) => (/(^|\.)design\.webflow\.com$|^preview\.webflow\.com$/i.test(u.hostname) || /^(www\.)?webflow\.com$/i.test(u.hostname)) && "That looks like a Webflow Designer or dashboard link. Use the published site address instead.",
    hint: "The address visitors see: yoursite.webflow.io or your own domain, not the Designer link.",
    what: "A site published from Webflow. Bridge exports it into a repository whenever you publish.",
    last: "Last publish", since: "since the last publish", stamped: "Published in Webflow",
  },
  wordpress: {
    name: "WordPress", kind: "WordPress site", placeholder: "www.yoursite.com",
    own: /\.wordpress\.com$/i,
    editor: (u) => /^(www\.)?wordpress\.com$/i.test(u.hostname) && "That looks like the WordPress.com dashboard link. Use the site's own address instead.",
    hint: "The site's address, not its admin link. Bridge keeps a static copy of it up to date.",
    what: "A WordPress site. Bridge exports a static copy into a repository whenever a post or page changes.",
    last: "Last edit", since: "since the last edit", stamped: "Edited in WordPress",
  },
};
export const SITE_TYPES = Object.keys(BUILDERS);
export const isSite = (type) => type in BUILDERS;

/** The builder whose own hosting this address is on, when it is on one. */
export const guessBuilder = (url) => {
  let h = "";
  try { h = new URL(url).hostname; } catch { return null; }
  return SITE_TYPES.find((k) => BUILDERS[k].own.test(h)) || null;
};

// What the person said each site not yet connected was made with: url -> builder (bridge.js keeps it).
let said = {};
export const setSaid = (o) => { said = o || {}; };

/**
 * Which builder a site was made with: its address when that settles it, then what its
 * repository says (.site.json), what the last export found, and what was said when it
 * was added. Sites from before there was a choice are Framer's.
 */
export function builderOf(url, config, report) {
  const found = report?.builder !== "site" && report?.builder;
  return [guessBuilder(url), config?.builder, found, said[url]].find((k) => k && BUILDERS[k]) || "framer";
}
export const builderOfProject = (p) => builderOf(p?.config?.framerUrl, p?.config, p?.report);
/** "Framer", "Webflow" or "WordPress", for a connected site. */
export const sourceName = (p) => BUILDERS[builderOfProject(p)].name;
