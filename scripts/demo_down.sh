#!/usr/bin/env bash
# Stops what scripts/demo_up.sh started: the tunnel and the demo API. MongoDB keeps running
# (the dev server uses it too); pass --stop-db to stop it as well. Safe to run twice.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE="$ROOT/.demo"
for name in tunnel api; do
  file="$STATE/$name.pid"
  if [ -f "$file" ] && kill -0 "$(cat "$file")" 2>/dev/null; then
    kill "$(cat "$file")" && echo "demo_down.sh: stopped the $name" >&2
  fi
  rm -f "$file"
done
if [ "${1:-}" = --stop-db ]; then
  (cd "$ROOT" && docker compose stop >/dev/null) && echo "demo_down.sh: stopped MongoDB" >&2
fi
