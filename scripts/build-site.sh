#!/bin/sh
# Builds the Bridge app into _site, for Vercel (vercel.json) and GitHub Pages.
set -e
rm -rf _site
[ -d node_modules ] || npm ci --no-audit --no-fund
npx vite build --outDir _site
# The files Bridge installs in a repository, fetched by the app at run time.
cp -r template _site/
# Design mock-ups, when the branch has any, are served at /mockups/.
if [ -d mockups ]; then cp -r mockups _site/; fi
