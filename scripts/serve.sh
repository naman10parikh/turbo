#!/usr/bin/env bash
# Launch the turbo cockpit (CP123 Cluster G). Local-first, read-mostly; the chairman's eyes (D3/Q5).
# Node stdlib HTTP server (zero npm deps, no build) — turbo is a Node repo, so the "stdlib server"
# is Node's own node:http, not Python like the sentinel/talent-intel reference.
#
# Usage:  bash scripts/serve.sh            ->  http://localhost:7799
#         TURBO_WEB_PORT=8080 bash scripts/serve.sh
set -euo pipefail
cd "$(dirname "$0")/.."

# The cockpit's brain-browser/ask-the-employee shell out to the built CLI; ensure dist/ exists.
if [ ! -f dist/cli/index.js ]; then
  echo "dist/cli/index.js missing — building (pnpm build)…" >&2
  pnpm build
fi

# The Eval view reads a cached result (turbo eval takes ~22s — too slow per-request). Refresh
# the cache once in the background if it's missing or older than the latest source change.
# Read-only: this runs `turbo eval` (the eval pyramid), never a build/scaffold/audit-of-a-tree.
# -s, not -f: a warm-up that died leaves an empty file, which must be rebuilt.
# "Older" is measured on what the eval really reads: the built CLI, the brain and the fixtures.
if [ ! -s eval/eval-result.json ] ||
  [ -n "$(find dist brain eval/fixtures -type f ! -name 'eval-result.*' -newer eval/eval-result.json -print -quit 2>/dev/null)" ]; then
  echo "warming eval cache in the background (eval/eval-result.json)…" >&2
  # Write to a per-start file, then move it: two warm-ups at once must not mix their output.
  tmp="dist/eval-result.$$.json"
  ( node dist/cli/index.js eval --json > "$tmp" 2>/dev/null || true
    # A top-level "error" means the setup failed and no task ran: that is not a result to keep.
    if [ -s "$tmp" ] && ! grep -q '^  "error": ' "$tmp"; then mv -f "$tmp" eval/eval-result.json; else rm -f "$tmp"; fi ) &
fi

exec node web/server.mjs
