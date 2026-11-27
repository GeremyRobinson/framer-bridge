# Bridge

Design in Framer, host on GitHub. Framer Bridge connects a published Framer
site to a GitHub repository and keeps a GitHub Pages copy of it in sync.

**Open the app:** https://framer-bridge-khaki.vercel.app/ (also still at https://geremyrobinson.github.io/framer-bridge/)

## How it works

1. Sign in with GitHub (through Supabase, see `account.js`), or paste a GitHub
   token with the `repo` and `workflow` scopes. Either way the GitHub token
   stays in your browser; the app has no server and talks to GitHub directly.
   Signed in with GitHub, your sites are saved per user in Supabase
   (`supabase/schema.sql`, one row per user behind row-level security), so
   they follow you to every device.
2. Connect a project: paste the published Framer address, choose a new or
   existing repository, and optionally a custom domain. The app turns on
   GitHub Pages and commits these to the repo:
   - `.github/workflows/sync.yml`, the sync workflow
   - `tools/export.mjs`, the exporter
   - `tools/project.mjs`, which saves the design project when a key is set
   - `tools/react.mjs`, which rebuilds the site as a React app
   - `.site.json`, the project's settings

   Each sync also commits the full exported site to `site/` and a React +
   Vite version of it to `app/` (served as a preview at `<site>/react/`),
   which runs none of the builder's code. When the design project is saved,
   the site's own code components (from `project/code/`) run live in it.
   Hand-written replacements for parts that only exist at run time go in
   `app/src/custom/` (listed in its `islands.json`) and survive every sync. Nothing Bridge
   writes to the repo names Framer: file names, commit messages, the README
   and the exported site itself only carry the site's own name (the exporter
   replaces the builder's name in the output; `--keep-names` turns that off).
   Repos connected before this used `framer-bridge.yml`, `framer-export.mjs`
   and `.framer-bridge.json`; Bridge still reads those, and reconnecting a
   repo swaps them for the new names.
3. From then on, publishing in Framer is all you do. Every 15 minutes the
   workflow checks whether the Framer site changed, and if it did, exports it
   and deploys it to Pages. **Sync now** does it immediately.

## Private repositories: Vercel

GitHub Pages on a private repository needs a paid GitHub plan, so Bridge hosts a
site connected to a private repository on Vercel instead (`"host": "vercel"` in
`.site.json`). No token is involved. After the first sync, the project's Live site
step shows **Link to Vercel**: it opens Vercel's import page for the repository,
where you set Root Directory to `site` (Vercel may suggest `app`, the React
rebuild) and click Deploy (the first time, Vercel asks to install its GitHub app).
From then on Vercel's GitHub app deploys `site/` every time the sync commits a new
export, and the sync's Deploy step waits for the "Vercel" status Vercel puts on that
commit. On Vercel the export is committed under the
repository owner's name, since Vercel's free plan only deploys a private
repository's commits written by its owner.

Bridge finds the site at `<repository>.vercel.app`; if Vercel gave it another name,
or it has a custom domain (added in the project's settings on Vercel), enter that
address in the connection's Settings. Any connection can move between GitHub Pages
and Vercel in its Settings.

## Domains

Domains in the side menu (or the Domains row on the Live card) lists the site's custom domains and checks each one live over DNS-over-HTTPS. For a domain that does not point here yet, it says where the domain's DNS is managed (Squarespace Domains, Cloudflare, Vercel and so on) and shows the exact records to change, with Copy buttons. It suggests the domain the Framer site is published on, read from the exported homepage.

Bridge never changes DNS records itself. Only the web records it shows need to change; email records (MX, SPF, DKIM, DMARC) stay as they are. Once every domain is green, remove the domain from the site in Framer.

On GitHub Pages the domain is saved to `.site.json` and set as the Pages custom domain. On Vercel the domains are saved to `.site.json`; to attach them to the Vercel project from Bridge, paste a Vercel token in the dialog (it is kept in this browser only). Without one, add them in the Vercel project's Domains settings.

## Linking repositories

A GitHub repository can be a source too: a CMS content repo, a ledger's data,
anything kept in Git. Add it on the map ("Add a source" → GitHub repo), then
drag its dot to another repository and pick a branch, a folder to copy (or the
whole repository) and the folder to copy it into. From then on every push to
that branch copies the folder over, replacing what's in the destination folder.

Bridge commits these, and nothing else:

- In the destination: `.github/workflows/pull.yml`, `tools/links.mjs` and
  `.links.json` (the `pull` list). The workflow copies each linked folder and
  commits it when it changed, when told to and every 15 minutes as a fallback.
- In the source, if you can write to it: `.github/workflows/notify.yml`,
  `tools/links.mjs` and `.links.json` (the `push` list). On every push it tells
  the destinations to pull right away.
- A `SYNC_TOKEN` secret in both, holding your GitHub access, so a destination
  can read a private source and a source can start the destination's workflow.
  Public sources work without it, on the 15-minute timer.

A destination can pull from several sources and a source can feed several
destinations; when a pull changes a repo that is itself a source, it passes the
news on. Unlinking removes those files (the copied folder stays), and removes
the secret once a repo has no links left.

## The map

Every connection on the map is a cable: Framer sites in teal, linked repositories in
violet, grey and dashed while there's nothing to do, red when it's failing. Drag across
two or more cables on an empty part of the map to tie them into a bundle, drag a tie to
slide it along the bundle, and double-click it to cut it. Ties are springy: when the
layout shifts they swing after their cables and settle. They're kept in your browser.
The cables are drawn by `cables.js`.

On a desktop, the map and each project's flow fill the window as a canvas on a dot
grid, with the controls floating over it. Scroll or swipe to move around, pinch or
⌘/ctrl-scroll to zoom, hold space and drag to move, and press F (or Fit) to see
everything. Zoomed out, the map's cards fold to their headings. "+ Add source" opens
the form for a new source, and the information panel can be hidden. Narrower windows
and phones keep the stacked layout.

Each project card shows four status lights:

| Light | Meaning |
| --- | --- |
| Framer | Can the published Framer site be reached |
| Update | Was a new version found and exported ("Transferring" while it runs) |
| Deploy | Was the export deployed to GitHub Pages |
| Live | Is GitHub Pages serving the site |

Green is done, pulsing amber is working, grey is nothing to do, red needs attention.
A failed export never replaces the live site: the last good version stays up.

## Limits

- Anything that runs on Framer's servers doesn't work in the copy: forms,
  checkout, CMS search, analytics.
- The exporter reads Framer's published output, so a change on Framer's side
  can break it until the exporter is updated. Update `template/export.mjs`
  here, then re-connect a project (or copy the file into its `tools/` folder).
- GitHub pauses scheduled workflows in a repository after 60 days without any
  commits. Pressing **Sync now** or pushing anything wakes it up.
- Pages on a private repository needs a paid GitHub plan.

## Font

The interface is designed for ABC Areal (Dinamo), using its MONO axis for
technical values. The font is licensed and its licence forbids storing it on a
public server, so it is not in this repository. Browsers that have it installed
use it; everyone else gets Helvetica and the system monospace. With a Dinamo web
licence, put the file at `fonts/ABCArealSuperfamilyVariable.ttf` and remove
`fonts/` from `.gitignore`.
