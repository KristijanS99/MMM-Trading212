#!/usr/bin/env bash
# Installs MagicMirror² for the browser test, server only, with this module
# and test-e2e/config.js. Meant for CI runners only.
#
#   test-e2e/setup-magicmirror.sh <tag> <directory> [<commit>]
#
# With <commit>, the tag must point to that commit (tags can move).
set -euo pipefail

usage="usage: setup-magicmirror.sh <tag> <directory> [<commit>]"
ref="${1:?$usage}"
dir="${2:?$usage}"
sha="${3:-}"
repo="$(cd "$(dirname "$0")/.." && pwd)"

git clone --quiet --depth 1 --branch "$ref" https://github.com/MagicMirrorOrg/MagicMirror.git "$dir"
if [ -n "$sha" ]; then
	test "$(git -C "$dir" rev-parse HEAD)" = "$sha" || { echo "MagicMirror² $ref is not $sha" >&2; exit 1; }
fi
# Server only: no development tools, no Electron (an optional dependency).
(cd "$dir" && npm ci --omit=dev --omit=optional --no-audit --no-fund --no-update-notifier)

# The module as a user gets it: the tracked files, then its own install. No
# snapshots come along: data/ is ignored by git.
mkdir -p "$dir/modules/MMM-Trading212"
git -C "$repo" archive HEAD | tar -x -C "$dir/modules/MMM-Trading212"
(cd "$dir/modules/MMM-Trading212" && npm ci --omit=dev --no-audit --no-fund --no-update-notifier)

cp "$repo/test-e2e/config.js" "$dir/config/config.js"
# MagicMirror² logs an error in the browser when custom.css is missing.
touch "$dir/config/custom.css"
