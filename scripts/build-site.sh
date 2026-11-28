#!/bin/sh
# Collects the Bridge app into _site, for Vercel (vercel.json) and GitHub Pages.
set -e
rm -rf _site && mkdir _site
cp -r index.html app.js account.js cables.js style.css template vendor _site/
# Design mock-ups, when the branch has any, are served at /mockups/.
if [ -d mockups ]; then cp -r mockups _site/; fi
# Version the script and stylesheet so browsers never mix an old copy of one
# with a new copy of the page.
v=$(echo "${VERCEL_GIT_COMMIT_SHA:-${GITHUB_SHA:-dev}}" | cut -c1-7)
sed -i "s/app\.js\"/app.js?v=$v\"/; s/style\.css\"/style.css?v=$v\"/" _site/index.html
grep -o '[a-z]*\.[a-z]*?v=[0-9a-z]*' _site/index.html
