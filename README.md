# Bridge

Bridge connects your sites, code and hosting, and keeps them in sync. It
connects a published Framer, Webflow or WordPress site to a GitHub repository
and keeps a copy of it there, hosted on GitHub Pages or Vercel, and it copies
folders between repositories.

**Open the app:** https://framer-bridge-khaki.vercel.app/ (also still at https://geremyrobinson.github.io/framer-bridge/)

## How it works

1. Sign in with GitHub (through Supabase, see `src/lib/account.js`), or paste a GitHub
   token with the `repo` and `workflow` scopes. Either way the GitHub token
   stays in your browser; the app has no server and talks to GitHub directly.
   Signed in with GitHub, your sites are saved per user in Supabase
   (`supabase/schema.sql`, one row per user behind row-level security), so
   they follow you to every device.
2. Connect a site: add a Framer, Webflow or WordPress site block (the + in the bar), then drag its
   port to a repository block, or drop it on empty space and pick a repository
   or a new one. The app turns on
   GitHub Pages and commits these to the repo:
   - `.github/workflows/sync.yml`, the sync workflow
   - `tools/export.mjs`, the exporter
   - `tools/project.mjs`, which saves the design project when a key is set
     (Framer sites only)
   - `tools/react.mjs`, which rebuilds the site as a React app (Framer sites only)
   - `.site.json`, the project's settings

   Each sync also commits the full exported site to `site/` and, for a Framer
   site, a React + Vite version of it to `app/` (served as a preview at
   `<site>/react/`), which runs none of the builder's code. When the design project is saved,
   the site's own code components (from `project/code/`) run live in it.
   Hand-written replacements for parts that only exist at run time go in
   `app/src/custom/` (listed in its `islands.json`) and survive every sync. Nothing Bridge
   itself writes to the repo names a builder: file names, commit messages and
   the README only carry the site's own name. In a Framer site's export the
   builder's name is replaced too, in the downloaded files' names, in markup
   and in code (`--keep-names` turns that off), and its "Made in" badge is
   removed (`--keep-badge` keeps it; the sync's export check warns if one is
   still in a page). A Webflow or WordPress export keeps its names, because
   those sites' own scripts and plug-ins rely on them: see
   [Webflow and WordPress](#webflow-and-wordpress).

   Bridge keeps the workflow and tools current on every connected site: each time
   it opens, it compares each site's workflow and tools with its own and
   commits any that differ in one "Update Bridge's tools" commit. That push
   starts a sync, so the site is re-exported with the new tools straight away.
   Repos connected before this used `framer-bridge.yml`, `framer-export.mjs`
   and `.framer-bridge.json`; Bridge still reads those, and reconnecting a
   repo swaps them for the new names.
3. From then on, publishing in Framer or Webflow, or editing in WordPress, is
   all you do. Every 15 minutes the workflow checks whether the site changed,
   and if it did, exports it and deploys it to Pages. **Sync now** does it
   immediately.

   A sync that would publish a damaged copy fails instead, and the last good
   version stays up: when the homepage or a page in the sitemap can't be
   fetched, or when the site has more pages than the limit (500). Raise the
   limit in the repository's Settings (**Page limit**, kept as `maxPages` in
   `.site.json`). A page that is only linked to and answers 404 is left out
   and counted, without failing the sync.

## Webflow and WordPress

A Webflow site and a WordPress site are blocks of their own, added and
connected the same way as a Framer site. What the site was made with is kept
as `"builder"` in `.site.json` (left out for Framer); the exporter also works
it out from the homepage, so a repository that doesn't say still gets the
right treatment. `tools/export.mjs` has a profile for each
(`--builder webflow|wordpress|site` says it outright):

| | Webflow | WordPress |
| --- | --- | --- |
| Address | `yoursite.webflow.io` or the site's own domain | the site's own address, or `yoursite.wordpress.com` |
| A change is noticed by | the "Last Published" stamp Webflow writes into every page | the newest post's and page's edit time, from the site's public REST API (the sitemap's dates when that is closed) |
| Media | downloaded from Webflow's file hosts, with the script chunks its loader names | `wp-content` and `wp-includes` files, including those only named in scripts and lazy-load attributes |
| Left out | the generator tag | admin, sign-in, feeds, the API, trackbacks and comment pages; the feed, API and editor links in each page's head |

What can't work in a static copy is found during the export, written to
`export-report.json` (`notes`), printed in the sync's log and listed in the
site block's Publish section under **Won't work in the copy**:

- **Webflow**: forms still send to Webflow, which may not accept them from
  another address (send a test one); site search and the shop need Webflow's
  hosting. The Webflow badge, where a site has one, is left as it is.
- **WordPress**: comment forms send to the original site; the search box
  opens its results there; contact forms handled by a plug-in may not send;
  a shop needs WordPress itself. The copy is a snapshot: anything WordPress
  works out per visitor (sign-in, carts, members' pages) isn't in it.

The design-project save and the React version are Framer-only, so those
repositories go without `tools/project.mjs` and `tools/react.mjs`, and their
Settings have no Design project.

## Private repositories: Vercel

GitHub Pages on a private repository needs a paid GitHub plan, so Bridge hosts a
site connected to a private repository on Vercel instead (`"host": "vercel"` in
`.site.json`). No token is involved. After the first sync, the site's Vercel
block shows **Link to Vercel**: it opens Vercel's import page for the repository,
where you set Root Directory to `site` (Vercel may suggest `app`, the React
rebuild) and click Deploy (the first time, Vercel asks to install its GitHub app).
From then on Vercel's GitHub app deploys `site/` every time the sync commits a new
export, and the sync's Deploy step waits for the "Vercel" status Vercel puts on that
commit. On Vercel the export is committed under the
repository owner's name, since Vercel's free plan only deploys a private
repository's commits written by its owner.

Bridge finds the site at `<repository>.vercel.app`; if Vercel gave it another name,
or it has a custom domain (added in the project's settings on Vercel), enter that
address in the repository block's Settings. Any connection can move between GitHub
Pages and Vercel in its Settings.

## Domains

Each custom domain is a block after the site's GitHub Pages or Vercel block: drag from the hosting block's port (or use Add a domain in its panel) to add one. Bridge checks each domain live over DNS-over-HTTPS. For a domain that does not point here yet, it says where the domain's DNS is managed (Squarespace Domains, Cloudflare, Vercel and so on) and shows the exact records to change, with Copy buttons. It suggests the domain the Framer site is published on, read from the exported homepage.

Bridge never changes DNS records itself. Only the web records it shows need to change; email records (MX, SPF, DKIM, DMARC) stay as they are. Once every domain is green, remove the domain from the site in Framer.

On GitHub Pages the domain is saved to `.site.json` and set as the Pages custom domain. On Vercel the domains are saved to `.site.json`; to attach them to the Vercel project from Bridge, connect Vercel in Connections with a Vercel token (it is kept in this browser only). Without one, add them in the Vercel project's Domains settings.

## Linking repositories

A GitHub repository can be a source too: a CMS content repo, a ledger's data,
anything kept in Git. Add it as a block (the + in the bar, then GitHub
repository), then drag its port to another repository and pick a branch, a folder to copy (or the
whole repository) and the folder to copy it into. From then on every push to
that branch copies the folder over, replacing what's in the destination folder.

Bridge commits these, and nothing else:

- In the destination: `.github/workflows/pull.yml`, `tools/links.mjs` and
  `.links.json` (the `pull` list). The workflow copies each linked folder and
  commits it when it changed, when told to and every 15 minutes as a fallback.
- In the source, if you administer it: `.github/workflows/notify.yml`,
  `tools/links.mjs` and `.links.json` (the `push` list). On every push it tells
  the destinations to pull right away.
- A `SYNC_TOKEN` secret, holding your GitHub access, in each of the two that
  you administer, so a destination can read a private source and a source can
  start the destination's workflow. Public sources work without it, on the
  15-minute timer.

Anyone who can push to a repository can read its secrets through a workflow.
That is why Bridge never stores your access in a repository someone else
administers: there the link runs on the timer, and a private source can't be
copied into it unless an admin of that repository makes the link.

A link can **ask before updating** (the default, except into a site's
repository). Its first copy goes straight in; after that a change arrives in the
destination as a pull request from the branch `bridge/update-<folder>`, so the
destination's own checks run before you merge it. Later changes update the same
pull request, closing it skips that version, and the repository's Links section
lists the updates waiting. One shared repository can feed several projects this
way without a bad change reaching all of them at once. Each link's row switches
between asking first and copying automatically. In a destination you don't
administer, GitHub opens the pull request only if that repository allows Actions
to create pull requests (Settings, Actions, General); otherwise the update waits
on its branch.

A destination can pull from several sources and a source can feed several
destinations; when a pull changes a repo that is itself a source, it passes the
news on. Unlinking removes those files (the copied folder stays), and removes
the secret once a repo has no links left.

## The canvas and the bar

The canvas is a map of your projects: every block is a system, every cable a
connection. Blocks joined by cables form a project, named by a small tag above its
first block ("issei-en · 4 systems"). Anything can connect to anything. Where Bridge knows what a connection means
it acts on it; any other cable is kept as you drew it.

| Block | Kind | What its cable does |
| --- | --- | --- |
| Framer site, Webflow site, WordPress site | Design (teal) | into a repository: Bridge exports the site there on every publish (WordPress: whenever a post or page changes) |
| GitHub repository | Code (violet) | into another repository: copies a folder over on every push |
| GitHub Pages, Vercel | Hosting (blue) | out to the site's domains |
| Supabase | Data (pink) | into the hosting of the app that reads it |
| Domain | Address (grey) | |

The colour says what kind of system a block is, and a cable is the colour of what
flows through it (its source). Green, amber and red only ever mean health, which is
why Supabase is pink here rather than its own green. A cable that only shows a
connection Bridge doesn't act on is solid, with no light running along it. A cable that
is idle, waiting or stopped is dashed; how the last run went shows on the source's out
port (green, red, amber while it runs), in its Last run and on the project's tag. A
healthy block shows no light at all.

Each block is a card with the same anatomy: a header (its kind's icon, its title, a status
only when there is one, and a ••• menu), an optional figure, label-and-value rows, a Last
run group on things that run (Last with its outcome, Next, Duration) and an optional chart.
Small is the header and its rows, medium adds the last run or the figure, large adds a
chart; pick a size in the block's On the canvas section. An address is compact: a tile,
its name and its kind. Numbers switch like a ledger when they change: only the changed
characters flick, on a soft highlight in the colour of what the change means. The design
language (tokens and masters) is in `src/styles.css` and `src/ui/masters.jsx`.

Bridge reads any repository on the canvas, not only the ones it syncs: its version,
its last push, and its production deploys, which Vercel and GitHub Pages both record
on GitHub, so hosting needs no extra login. A repository that uses Supabase offers to
add its Supabase project. Supabase blocks show what the project is used for (the
database and how full it is, sign-in, live updates, scheduled jobs, functions,
storage) and are checked every minute. When one stops answering, its port turns red,
the app it feeds and that app's address are marked partly up, and the block says what
stops, in a line you write. Supabase needs an access token from
supabase.com/dashboard/account/tokens, kept in the browser. Its account API only
answers its own website, so Bridge asks through its one server function,
`api/supabase.js` on Vercel, which passes the token along for a fixed set of
read-only calls and keeps nothing: projects, health, usage, and for its panel's
sections tables, jobs, functions (database and edge) and storage buckets. Every query
is fixed in the function; nothing from the request reaches SQL.

Drag from a block's out port to another block to connect them. Drop on empty space (or
double-click it) for a new block, then choose what it is; the bar's + puts one in the
middle of what's on screen. Drag a block to move it (or focus it and use the arrow keys);
positions are kept in your browser. ⌘Z and ⇧⌘Z (or the toolbar's arrows) undo and redo
moves, cables you draw or disconnect, and blocks you add or remove. Drag across two or more cables on an empty part of the canvas
to tie them into a bundle, drag a tie to slide it, double-click it to cut it. Ties
are springy and kept in your browser; the cables are drawn by `src/lib/cables.js`.
It moves like a design tool. With a mouse or trackpad: scroll to move around, pinch
or ⌘/ctrl-scroll to zoom, hold space (or the middle button) and drag to move, ⌘+ and
⌘− to zoom, ⌘0 for 100%, F to fit. The floating toolbar at the foot has the same: select
and hand (drag anywhere to move), undo and redo, zoom out, the zoom, zoom in, fit. On a touch screen: drag empty space to move (a
fling keeps gliding), pinch to zoom, and hold a finger still to start tying cables.
Tablets get the same canvas; only phones (600px wide or less) stack each project's
blocks, one under another.

Clicking a block opens its **side panel** on the right (a bottom sheet on a phone): its
name and kind on a tile in its colour, a pair of figures, anything wrong, a doorway per
section summing up what's inside ("2 PRs · 1 issue", "30m ago · No change"), and its
actions at the foot (Sync now, with a running timer while it runs and Try again when the
export failed; View site; Check now). A doorway opens its section in the panel, with Back;
Escape goes back, then closes. A section's buttons sit at the panel's foot.

- A site's repository: Sync (Check, Export, Deploy, Live with times and durations; Sync
  now, Check now, Pause), History (each run, its log, Re-run for a failed one), Pages
  (every exported page, linked on the live site; CMS collections; files), Code (open pull
  requests and issues, recent commits), Links (copies in and out, Unlink, Copy a folder
  to…), Domains (DNS, records with Copy, add and remove), Settings (the site, the design
  project), People, On the canvas (size, what it's joined to, Disconnect for a cable you
  drew).
- Any other repository: Code, Actions (every workflow's recent runs, Re-run), Hosting,
  Data (its Supabase, or connect one), Links, People, On the canvas (and Remove block).
- People: who can push, who's invited (Cancel), and Invite a GitHub username with push
  access; they get an email from GitHub to accept. Only an admin can do this; Bridge
  says so plainly.
- GitHub Pages and Vercel: Deploys (with a Vercel token, Vercel's own, with Redeploy for
  the latest production deploy), Domains, Settings (with a Vercel token: environment
  variable names and where they apply, never their values), Data, On the canvas.
- A domain: Records, Checks (DNS, HTTPS, where DNS is managed, when it was checked), On
  the canvas.
- Supabase: Health (each service), Tables (rows, size), Sign-in (people, new people per
  day), Jobs (each pg_cron job, its schedule in words, its last run, failures in a day),
  Functions (database and edge), Storage (buckets, public or private), If it stops, On
  the canvas.
- A Framer, Webflow or WordPress site: Publish (with what won't work in the copy), Pages,
  On the canvas.
- Activity (a live feed across every project: syncs, deploys, Supabase changing state)
  and Connections (GitHub, Vercel and Supabase, connected or not, appearance, sign out)
  open in the panel too.

A site's **timeline** opens in a dock over the bottom of the canvas (Timeline in its
panel or its ••• menu; while a sync runs, its amber button, or the timer in the pill).
A lane per system (the site's builder, GitHub, GitHub Pages or Vercel, the address), drawn from the
times GitHub reports for each job and step:

- **Sync**: one run. Each step is a pill as long as it took; a lane waiting its turn is
  dashed; the deploy's join counts in the check and the export (2/2). While a run is
  going, a now line moves across and the clock reads elapsed against a typical sync (the
  median of the runs that shipped, "0:43 / 1:00"). Step back through earlier runs; a
  finished one can be replayed. Its foot: time per system.
- **Activity**: the last six hours as moments: new publishes, syncs with how long they
  took, quiet checks as small dots, deploys, failures in red, and what each system did,
  counted. Older than the runs GitHub gave back is shaded.

The bar at the top, the island, is for status, search and adding:

- **The pill** (40px) sums up every project: how many, "all up", and a dot per project
  in its health colour (tap one and the canvas flies there). Now and then recent news
  passes through ("othello deployed 2 min ago"). Then search, + and your account.
- **Problems come first.** A failed export, a failed deploy or a Supabase project that
  stopped answering takes the pill with its fix (Try again, Look), ahead of any routine
  sync. Two or more step through with "1 of 2".
- **Home** (tap the pill, or ⌘K): one list: problems with their fix, your projects, then
  Add a block, Check every site now, Add Vercel, Add Supabase, Activity, Account and
  connections, appearance and Sign out. Type to narrow it to every block and action;
  arrow keys move, Enter goes.
- **A new block starts on the canvas**: + puts a dashed block in the nearest clear spot to
  the middle of the screen, and the island asks what it is: Framer site, Webflow
  site, WordPress site, GitHub repository, Vercel, Supabase or Claude. Then it only asks what it must (which repository,
  which Supabase project, which address).
- **Vercel**: with a Vercel token saved (Connections), it lists your Vercel projects;
  picking one adds its GitHub repository, and its Vercel block comes with it from the
  deploys GitHub records. Without a token, pick the repository instead; Bridge says
  plainly when it finds no Vercel deploys for it. A project already on the canvas opens
  its block.

A site's repository's Sync section shows four steps:

| Light | Meaning |
| --- | --- |
| Check | Can the published site be reached |
| Export | Was a new version found and exported |
| Deploy | Was the export deployed to GitHub Pages or Vercel |
| Live | Is the site being served |

Green is done, pulsing amber is working, grey is nothing to do, red needs attention.
A failed export never replaces the live site: the last good version stays up.

## Claude accounts

A **Claude** block (clay) is one Claude account, such as one on Ultra and one on Pro. Each
answers its own phrase (`@claude`, `@claude-pro`) in the issues and pull requests of the
repositories it's joined to, through Claude Code's GitHub Action
(`anthropics/claude-code-action@v1`). Add one with **+ → Claude**, then drag its port to a
repository (or use Repositories in its panel):

- Bridge commits `.github/workflows/claude-<account>.yml` to the repository, with the
  account's own phrase and its own secret, `CLAUDE_CODE_OAUTH_TOKEN_<ACCOUNT>`.
- The key is the one `claude setup-token` prints, run while signed in to that account.
  Bridge seals it in the browser with the repository's public key and stores it as that
  secret. Bridge never keeps it, and it's never written into the repository.
- The Claude GitHub app, installed once per repository, posts the answers. It's the same
  app for every account, which is how two accounts work in one repository.
- GitHub's workflow conditions can't match whole words, so when one phrase starts with
  another (`@claude`, `@claude-pro`), the shorter one's workflow skips comments that
  mention the longer one.

Its panel: Repositories (each one, whether its key is there, Remove; add or update with a
new key), Runs (each issue or pull request it worked on, how long it took, Re-run for a
failed one), Settings (its name and phrase, which are rewritten into every repository;
answers in a comment; anyone who can push can ask; the key is an encrypted secret),
Timeline, Re-run last, and Pause, which turns its workflow off in every repository.
Its timeline has a lane per account with a pill per run, and This week: runs per day,
runs and time. GitHub doesn't get token counts or how much of a plan is left, so Bridge
doesn't show them.

## Limits

- Anything that runs on the builder's servers doesn't work in the copy: forms,
  checkout, CMS search, comments, analytics. For Webflow and WordPress the
  export says which of these a site uses.
- The exporter reads the builder's published output, so a change on the
  builder's side can break it until the exporter is updated. Update
  `template/export.mjs` here; Bridge then commits it to every connected site
  the next time it opens.
- The Webflow and WordPress profiles are tested against stand-in sites built
  from those builders' real markup (`tests/export-builders.test.mjs`), not yet
  against a wide range of live sites: themes and plug-ins vary, so look over
  the first export of a new site.
- A site with more than 500 pages needs its Page limit raised (Settings).
- GitHub pauses scheduled workflows in a repository after 60 days without any
  commits. Pressing **Sync now** or pushing anything wakes it up.
- Pages on a private repository needs a paid GitHub plan.

## Developing

The app is React, built with Vite. `src/lib/` holds everything that talks to
GitHub and Supabase (no React in it; `systems.js` reads repositories, deploys and
Supabase); `src/ui/` holds the masters (`masters.jsx` and the widget masters in
`Widgets.jsx`: chip, switching figure, bars, spark, meter, use row, and the island's
`Tile` (and its doorway variant) and paged `Grid` in `tiles.jsx`; `Panel`, `Lines` and
`Figs`, a widget opened up, in `Widgets.jsx`; `SectionView` in `masters.jsx`), the bar
(`Island.jsx`, `bar.jsx` for the pill, `controls.jsx` for Home and each block's overview,
`sections.jsx` for what each kind of block's doorways open, `views.jsx` for signing in and
new blocks, `systemViews.jsx`) and the canvas (`Canvas.jsx`). `lib/cache.js` keeps what
sections fetch for a while, so a doorway can sum it up.
Type comes in three sizes, set in `src/styles.css`. The bar has one geometry, also
tokens there: 6px padding and gap, 40px controls and rows, a 26px corner at every
size, so everything inside it is concentric; every row starts with a 40px lead slot,
so text always starts at the same place. Every opened view is a `View` (a `Head` that
stays put, a body that scrolls) built from tiles on a `Grid`, panels, rows and
`Actions`.
`api/supabase.js` is the one server function, run by Vercel.

```sh
npm install
npx playwright install chromium        # once: the browser the tests drive
npm run dev            # http://localhost:5173
sh scripts/build-site.sh && npm test   # builds _site, then tests it in Chromium
```

`npm test` drives the built app against an in-memory GitHub
(`tests/mock-github.mjs`, which also answers Vercel's API) through every feature:
signing in, the island's overviews, every section (opening, Back, Escape, the
morph), Code, History, Actions, People (inviting and cancelling), Supabase's tables,
jobs, functions and storage, Vercel's deploys, redeploy and variable names, Home's
activity and connections, pages, adding Vercel, syncing, pausing,
settings, connecting a site, linking and unlinking repositories, domains, a project
on Vercel with Supabase (and Supabase going down), drawn cables, widget sizes, the
tablet and phone layouts (390 and 320 wide) and signing out. `scripts/build-site.sh` is what Vercel and GitHub Pages run;
it also copies `template/` (the files Bridge installs in a repository) into the site.

The other test files each cover one part and run on their own with `node`:

| File | What it covers |
| --- | --- |
| `tests/export.test.mjs` | the exporter against a stand-in Framer site |
| `tests/export-builders.test.mjs` | the exporter's Webflow and WordPress profiles, and a site made with neither |
| `tests/links.test.mjs` | copying folders between repositories |
| `tests/template-sync.test.mjs` | the sync workflow's own scripts: the fingerprint, the export check, what it passes on |
| `tests/template-project.test.mjs`, `tests/template-react.test.mjs` | the design-project and React tools |
| `tests/fixes.test.mjs` | situations Bridge once got wrong (GitHub down, a paused Supabase, a failed connect, keyboard use), one scene each |
| `tests/builders.test.mjs` | Webflow and WordPress in the app: adding, connecting, wording, settings |
| `tests/tour.test.mjs` | the tour on every screen width: no scene changes size by itself, and the block taken apart keeps its labels |

The browser tests share `tests/harness.mjs`; `ONLY="part of a scene's name"` runs
just the matching scenes, and a folder given as an argument collects screenshots.
The exporter's other options (`--live-url`, `--max-pages`, `--extra-host`,
`--static`, …) are listed by `node template/export.mjs --help`.

## Font

The interface is set in [Inter](https://rsms.me/inter/) by Rasmus Andersson, version
4.1, used under the [SIL Open Font License](https://github.com/rsms/inter/blob/v4.1/LICENSE.txt).
The font ships with the app (`src/assets/InterVariable.woff2`).
