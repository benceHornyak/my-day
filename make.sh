#!/bin/sh
# Regenerates every image in pr-assets/ (see make.mjs). Needs Node >= 22.13, git and Google Chrome
# (PW_CHANNEL= uses Playwright's Chromium). Uses ports 4760-4763 (MAKE_PORT_BASE=… to move them; checked free first) and a temp
# MY_DAY_HOME; never touches ~/.my-day.
set -e
cd "$(dirname "$0")/.."
[ -d node_modules/@playwright/test ] || npm ci >/dev/null
exec node pr-assets/make.mjs
