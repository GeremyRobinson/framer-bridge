// Line icons, 1.4px strokes in the current colour.

const svg = (d, view = "0 0 20 20") => <svg viewBox={view} aria-hidden="true">{d}</svg>;

export const I = {
  mark: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 15.5c4.5 0 4.5-7 9-7s4.5 7 9 7" />
      <circle cx="3" cy="15.5" r="1.7" fill="var(--ok)" stroke="none" />
      <circle cx="21" cy="15.5" r="1.7" fill="var(--ink)" stroke="none" />
    </svg>
  ),
  x: svg(<path d="M1 1l10 10M11 1 1 11" />, "0 0 12 12"),
  plus: svg(<path d="M10 4v12M4 10h12" />),
  search: svg(<><circle cx="7" cy="7" r="4.8" /><path d="M10.6 10.6 14.5 14.5" /></>, "0 0 16 16"),
  clock: svg(<><circle cx="10" cy="10" r="7.5" /><path d="M10 6v4l2.5 2" /></>),
  globe: svg(<><circle cx="10" cy="10" r="7.5" /><path d="M2.5 10h15M10 2.5c2.5 3 2.5 12 0 15M10 2.5c-2.5 3-2.5 12 0 15" /></>),
  pages: svg(<><rect x="4" y="3" width="11" height="14" rx="2.5" /><path d="M7.5 7h4M7.5 10h4" /></>),
  framer: svg(<><path d="M5 2.5h10v5H10L5 2.5Z" /><path d="M5 7.5h5l5 5H5v-5Z" /><path d="M5 12.5h5v5l-5-5Z" /></>),
  repo: svg(<><path d="M5 3.5h9.5v13H5.5A1.5 1.5 0 0 1 4 15V4.5a1 1 0 0 1 1-1Z" /><path d="M4 14.5h10.5" /></>),
  vercel: svg(<path d="M10 3.5 17 16H3L10 3.5Z" />),
  data: svg(<><ellipse cx="10" cy="5" rx="6" ry="2.5" /><path d="M4 5v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V5" /><path d="M4 10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5" /></>),
  domain: svg(<><path d="M8 12l4-4" /><path d="M9.5 5.5l1-1a3.2 3.2 0 0 1 4.5 4.5l-1 1M10.5 14.5l-1 1A3.2 3.2 0 0 1 5 11l1-1" /></>),
  github: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
    </svg>
  ),
};

/** The icon for a kind of block. */
export const kindIcon = (type) => ({ framer: I.framer, repo: I.repo, pages: I.globe, vercel: I.vercel, domain: I.domain, supabase: I.data })[type];
/** The same icon at 18px for lists. */
export const small = (icon) => <span style={{ width: 18, height: 18, display: "grid" }} className="sm-icon">{icon}</span>;
