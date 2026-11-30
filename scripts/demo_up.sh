#!/usr/bin/env bash
# Starts the hosted SideQuest demo (#94): MongoDB, a production build of the frontend, the API serving
# that build on 127.0.0.1:$DEMO_PORT, and the Cloudflare Tunnel. Stop it with scripts/demo_down.sh.
#   bash scripts/demo_up.sh               # everything, at https://sidequest.arumos.dev
#   bash scripts/demo_up.sh --no-tunnel   # local only, for a dry run at http://127.0.0.1:5050
#   bash scripts/demo_up.sh --no-build    # reuse the existing frontend/dist
# It runs beside the dev servers (API :5000, Vite :5173) without touching them. Logs and PIDs go to
# .demo/ (git-ignored). It never prints .env values.
#
# Settings: DEMO_PORT (default 5050), DEMO_ORIGIN (default https://sidequest.arumos.dev),
# DEMO_DB_NAME (default sidequest_demo; seed it with `npm run seed:demo --prefix server`).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${DEMO_PORT:-5050}"
ORIGIN="${DEMO_ORIGIN:-https://sidequest.arumos.dev}"
DB="${DEMO_DB_NAME:-sidequest_demo}"
STATE="$ROOT/.demo"
TUNNEL=1; BUILD=1
for arg in "$@"; do
  case "$arg" in
    --no-tunnel) TUNNEL=0 ;;
    --no-build) BUILD=0 ;;
    *) echo "usage: bash scripts/demo_up.sh [--no-tunnel] [--no-build]" >&2; exit 1 ;;
  esac
done
[ "$TUNNEL" = 1 ] || ORIGIN="${DEMO_ORIGIN:-http://127.0.0.1:${PORT}}"

die() { echo "demo_up.sh: $*" >&2; exit 1; }
alive() { [ -f "$STATE/$1.pid" ] && kill -0 "$(cat "$STATE/$1.pid")" 2>/dev/null; }

command -v node >/dev/null 2>&1 || die "node is not on PATH."
[ -f "$ROOT/.env" ] || die "no .env. Copy .env.example to .env and fill it in (README.md)."
grep -Eq '^SESSION_SECRET=.{32,}' "$ROOT/.env" || die "SESSION_SECRET in .env must be at least 32 characters; sign-in needs it."
if [ "$TUNNEL" = 1 ]; then
  command -v cloudflared >/dev/null 2>&1 || die "cloudflared is not installed (docs/deploy.md). Use --no-tunnel for a local run."
  [ -f "$ROOT/scripts/cloudflared/config.yml" ] || die "scripts/cloudflared/config.yml is missing (docs/deploy.md)."
fi
alive api && die "the demo API is already running (bash scripts/demo_down.sh first)."
if curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:${PORT}/api/health" 2>/dev/null; then
  die "something already listens on 127.0.0.1:${PORT}. Set DEMO_PORT or stop it."
fi
mkdir -p "$STATE"

if (exec 3<>/dev/tcp/127.0.0.1/27017) 2>/dev/null; then
  echo "demo_up.sh: MongoDB is already running" >&2
else
  echo "demo_up.sh: starting MongoDB" >&2
  (cd "$ROOT" && docker compose up -d >/dev/null) || die "docker compose up failed. Is Docker running?"
fi

if [ "$BUILD" = 1 ]; then
  echo "demo_up.sh: building the frontend" >&2
  [ -d "$ROOT/frontend/node_modules" ] || npm ci --prefix "$ROOT/frontend" >/dev/null
  # Same origin as the API, so the build must not point at another API host.
  (cd "$ROOT/frontend" && VITE_API_BASE_URL= npm run build >"$STATE/build.log" 2>&1) || die "frontend build failed; see .demo/build.log."
fi
[ -f "$ROOT/frontend/dist/index.html" ] || die "frontend/dist is missing. Run without --no-build."
# The server loads ../database as a linked package, which needs its own installs (#145).
[ -d "$ROOT/database/node_modules" ] || npm ci --prefix "$ROOT/database" >/dev/null
[ -d "$ROOT/server/node_modules" ] || npm ci --prefix "$ROOT/server" >/dev/null

echo "demo_up.sh: starting the API on 127.0.0.1:${PORT} (database ${DB}, origin ${ORIGIN})" >&2
secure=production; [ "$TUNNEL" = 1 ] || secure=development
# A shell variable wins over .env (node --env-file never overrides), so these replace the dev settings.
(cd "$ROOT/server" || exit 1
  NODE_ENV="$secure" PORT="$PORT" HOST=127.0.0.1 MONGODB_DB_NAME="$DB" FRONTEND_ORIGIN="$ORIGIN" \
    SERVE_FRONTEND_DIR=../frontend/dist TRUST_PROXY=loopback \
    nohup node --env-file-if-exists=../.env src/index.js >"$STATE/api.log" 2>&1 &
  echo $! >"$STATE/api.pid")
for _ in $(seq 1 30); do
  curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:${PORT}/api/ready" 2>/dev/null && break
  alive api || { tail -n 20 "$STATE/api.log" >&2; die "the API exited on startup."; }
  sleep 1
done
curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:${PORT}/api/ready" || die "the API did not become ready; see .demo/api.log."

if [ "$TUNNEL" = 1 ]; then
  echo "demo_up.sh: starting the tunnel" >&2
  DEMO_PORT="$PORT" nohup bash "$ROOT/scripts/tunnel.sh" named >"$STATE/tunnel.log" 2>&1 & echo $! >"$STATE/tunnel.pid"
  sleep 3
  alive tunnel || { tail -n 20 "$STATE/tunnel.log" >&2; die "the tunnel exited."; }
fi
echo "demo_up.sh: SideQuest demo is up at ${ORIGIN}" >&2
