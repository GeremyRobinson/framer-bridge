#!/bin/sh
# Builds the Bridge app into _site, for Vercel (vercel.json) and GitHub Pages.
set -e
rm -rf _site
# Install when nothing is installed, or when what is installed is older than the lock file
# (a dependency changed since): a kept node_modules must not build with stale packages.
if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund
fi
npx vite build --outDir _site
# The files Bridge installs in a repository, fetched by the app at run time.
cp -r template _site/
# Design mock-ups, when the branch has any, are served at /mockups/.
if [ -d mockups ]; then cp -r mockups _site/; fi
