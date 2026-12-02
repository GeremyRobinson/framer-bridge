// Answers fetched for the island's sections (a repository's commits, its people, a
// Supabase project's tables), kept for a while so a section opens straight away and an
// overview's doorways can say what's inside without asking again. Each answer bumps
// Bridge's version when it lands, so whatever shows it renders again.

import { changed } from "./bridge.js";

/** key -> { value, err, at, p } */
const answers = new Map();

/** What's known for key: { value, err, at, loading }. */
export function peek(key) {
  const e = answers.get(key);
  return e ? { value: e.value, err: e.err, at: e.at, loading: !!e.p } : { loading: false };
}

/**
 * Ask for key with fn, unless an answer younger than ttl is there or one is on its way.
 * The last answer stays readable while a new one loads.
 */
export function want(key, fn, ttl = 60000) {
  const e = answers.get(key);
  if (e && (e.p || (e.at && Date.now() - e.at < ttl))) return e.p || Promise.resolve(e.value);
  const n = e || {};
  answers.set(key, n);
  n.p = Promise.resolve().then(fn).then(
    (v) => { n.value = v; n.err = null; },
    (err) => { n.err = err; },
  ).finally(() => { n.p = null; n.at = Date.now(); changed(); });
  return n.p;
}

/** Forget key, so the next want asks again. */
export function drop(key) {
  answers.delete(key);
}

/** Ask again now. */
export const again = (key, fn) => { const e = answers.get(key); if (e) e.at = 0; return want(key, fn); };
