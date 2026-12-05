import { Mark } from "./brand.jsx";

// Line icons, 20 × 20, 1.4px strokes in the current colour (styles.css .ic).

const svg = (d) => <svg viewBox="0 0 20 20" aria-hidden="true">{d}</svg>;

export const I = {
  mark: <Mark />,
  x: svg(<path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />),
  back: svg(<path d="M12 4.5 6.5 10l5.5 5.5" />),
  next: svg(<path d="M8 4.5 13.5 10 8 15.5" />),
  updown: svg(<path d="M7 8l3-3 3 3M7 12l3 3 3-3" />),
  plus: svg(<path d="M10 4.5v11M4.5 10h11" />),
  minus: svg(<path d="M5.5 10h9" />),
  search: svg(<><circle cx="9" cy="9" r="5.5" /><path d="M13 13l3.5 3.5" /></>),
  clock: svg(<><circle cx="10" cy="10" r="7" /><path d="M10 6.5V10l2.2 1.8" /></>),
  globe: svg(<><circle cx="10" cy="10" r="7.5" /><path d="M2.5 10h15M10 2.5c2.5 3 2.5 12 0 15M10 2.5c-2.5 3-2.5 12 0 15" /></>),
  pages: svg(<><rect x="4" y="3" width="11" height="14" rx="2.5" /><path d="M7.5 7h4M7.5 10h4" /></>),
  framer: svg(<><path d="M5 2.5h10v5H10L5 2.5Z" /><path d="M5 7.5h5l5 5H5v-5Z" /><path d="M5 12.5h5v5l-5-5Z" /></>),
  webflow: svg(<path d="M2.5 6.5 5.6 14 9 7.8l2.3 6.2 6.2-7.5" />),
  wordpress: svg(<><circle cx="10" cy="10" r="7.5" /><path d="M5.4 7.6 7.9 14l2.1-5 2.1 5 2.5-6.4" /></>),
  repo: svg(<><path d="M5 3.5h9.5v13H5.5A1.5 1.5 0 0 1 4 15V4.5a1 1 0 0 1 1-1Z" /><path d="M4 14.5h10.5" /></>),
  vercel: svg(<path d="M10 3.5 17 16H3L10 3.5Z" />),
  data: svg(<><ellipse cx="10" cy="5" rx="6" ry="2.5" /><path d="M4 5v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V5" /><path d="M4 10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5" /></>),
  domain: svg(<><path d="M8 12l4-4" /><path d="M9.5 5.5l1-1a3.2 3.2 0 0 1 4.5 4.5l-1 1M10.5 14.5l-1 1A3.2 3.2 0 0 1 5 11l1-1" /></>),
  sync: svg(<><path d="M16 9.5A6 6 0 0 0 5 6.5L3.5 8M4 10.5a6 6 0 0 0 11 3l1.5-1.5" /><path d="M3.5 4v4h4M16.5 16v-4h-4" /></>),
  out: svg(<><path d="M8 4.5H4.5v11h11V12" /><path d="M11 4h5v5M16 4l-7 7" /></>),
  more: svg(<><circle cx="5" cy="10" r=".9" /><circle cx="10" cy="10" r=".9" /><circle cx="15" cy="10" r=".9" /></>),
  log: svg(<><path d="M5 3.5h10v13H5z" /><path d="M7.5 7h5M7.5 10h5M7.5 13h3" /></>),
  user: svg(<><circle cx="10" cy="7" r="3.2" /><path d="M3.8 16.5c1-3 3.4-4.5 6.2-4.5s5.2 1.5 6.2 4.5" /></>),
  moon: svg(<path d="M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8Z" />),
  sun: svg(<><circle cx="10" cy="10" r="3.2" /><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" /></>),
  heart: svg(<path d="M10 16s-6-3.6-6-8a3.4 3.4 0 0 1 6-2.2A3.4 3.4 0 0 1 16 8c0 4.4-6 8-6 8Z" />),
  jobs: svg(<><circle cx="10" cy="10" r="7.5" /><path d="M6.8 10.2l2.2 2.2 4.2-4.6" /></>),
  key: svg(<><circle cx="7" cy="13" r="3.5" /><path d="M9.5 10.5 16 4M13.5 6.5l2 2" /></>),
  copy: svg(<><rect x="7" y="7" width="9.5" height="9.5" rx="2" /><path d="M13 7V5a1.5 1.5 0 0 0-1.5-1.5h-6A1.5 1.5 0 0 0 4 5v6A1.5 1.5 0 0 0 5.5 12.5H7" /></>),
  lock: svg(<><rect x="4.5" y="9" width="11" height="8" rx="2" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" /></>),
  bolt: svg(<path d="M11 2.5 4.5 11H10l-1 6.5L15.5 9H10l1-6.5Z" />),
  panel: svg(<><rect x="3.5" y="3.5" width="13" height="13" rx="2.5" /><path d="M11.5 3.5v13" /></>),
  pointer: svg(<path d="M5 3.5 15.5 9l-4.6 1.3L9 15.2 5 3.5Z" />),
  hand: svg(<path d="M7 10.5V5.2a1.2 1.2 0 0 1 2.4 0V9.5M9.4 9V4.2a1.2 1.2 0 0 1 2.4 0V9.5M11.8 9.5V5.4a1.2 1.2 0 0 1 2.4 0V12a5 5 0 0 1-5 5h-.4a4.6 4.6 0 0 1-3.7-1.9l-2-2.8a1.3 1.3 0 0 1 2-1.6L7 12" />),
  undo: svg(<><path d="M7.5 5.5 4 9l3.5 3.5" /><path d="M4 9h8a4 4 0 0 1 0 8h-2" /></>),
  redo: svg(<><path d="M12.5 5.5 16 9l-3.5 3.5" /><path d="M16 9H8a4 4 0 0 0 0 8h2" /></>),
  claude: svg(<path d="M10 3v14M3 10h14M5.1 5.1l9.8 9.8M14.9 5.1l-9.8 9.8" />),
  joined: svg(<><rect x="2.5" y="3.5" width="6" height="5" rx="1.5" /><rect x="11.5" y="11.5" width="6" height="5" rx="1.5" /><path d="M8.5 6c4 0 1 8 3 8" /></>),
  play: svg(<path d="M6.5 4.5v11l9-5.5-9-5.5Z" />),
  pause: svg(<path d="M7.5 5v10M12.5 5v10" />),
  timeline: svg(<path d="M3.5 5.5h7M6.5 10h9M3.5 14.5h5" />),
  fit: svg(<path d="M3.5 7.5v-4h4M12.5 3.5h4v4M16.5 12.5v4h-4M7.5 16.5h-4v-4" />),
  github: (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
    </svg>
  ),
};

/** The icon for a kind of block. */
export const kindIcon = (type) => ({ framer: I.framer, webflow: I.webflow, wordpress: I.wordpress, repo: I.repo, pages: I.globe, vercel: I.vercel, domain: I.domain, supabase: I.data, claude: I.claude })[type];
