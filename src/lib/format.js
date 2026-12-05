// Times and addresses, in plain words.

export function ago(iso) {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function dur(s) {
  if (s == null) return "–";
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

export const secs = (a, b) => (a && b ? Math.max(0, Math.round((new Date(b) - new Date(a)) / 1000)) : null);
export const clock = (s) => `${String(Math.floor(Math.max(0, s) / 60)).padStart(2, "0")}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;
export const timeFmt = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const dayFmt = (iso) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? timeFmt(iso) : d.toLocaleDateString([], { month: "short", day: "numeric" }) + ", " + timeFmt(iso);
};
export const host = (url) => String(url || "").replace(/^https?:\/\//, "").replace(/\/$/, "");

/** The schedule runs at :04, :19, :34 and :49; GitHub is often late and sometimes skips one. */
export function nextCheck() {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(Math.floor((d.getMinutes() + 11) / 15) * 15 + 4);
  return d;
}

export function normalizeFramerUrl(v) {
  v = String(v || "").trim();
  if (!v) throw new Error("Enter the published site's address.");
  if (!/^https?:\/\//i.test(v)) v = "https://" + v;
  let u;
  try { u = new URL(v); } catch { throw new Error("That isn't a web address."); }
  if (/(^|\.)framer\.com$/i.test(u.hostname)) throw new Error("That looks like the Framer editor link. Use the published site address instead.");
  return u.origin;
}

export const normalizeDomain = (v) => String(v || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();

/** A folder inside a repo: no leading or trailing slash, no "." or "..". */
export function cleanDir(v) {
  const d = String(v ?? "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (d.split("/").some((part) => part === ".." || part === ".")) throw new Error(`"${v}" can't contain . or ..`);
  return d;
}

/** A name for a new repository, from a site's address. */
/** The branch a link that asks first proposes its updates on (template/links.mjs names it the same way). */
export const proposalBranch = (into) => `bridge/update-${String(into).replace(/[^\w.-]+/g, "-")}`;
export const suggestName = (url) => host(url).replace(/^www\./, "").replace(/\.framer\.(website|app|ai)$/, "").replace(/\.[a-z]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "-");

/** How long ago, as a widget figure: "now", "15m", "2h", "3d". */
export function short(iso) {
  if (!iso) return "–";
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
