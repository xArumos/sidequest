#!/usr/bin/env bash
# Cloudflare Tunnel to the SideQuest demo (#94). No router ports are opened: cloudflared makes an
# outgoing connection to Cloudflare, which forwards visitors to the demo API on 127.0.0.1:$DEMO_PORT.
#   bash scripts/tunnel.sh named   # your hostname (sidequest.arumos.dev) from scripts/cloudflared/config.yml
#   bash scripts/tunnel.sh quick   # a random https://<words>.trycloudflare.com URL, new on every restart
# Usually started for you by scripts/demo_up.sh. This script never touches Cloudflare credentials.
#
# Refuses to start when cloudflared is missing, the named config is missing, or nothing listens on
# 127.0.0.1:$DEMO_PORT (start the demo first: bash scripts/demo_up.sh --no-tunnel).
#
# Settings: DEMO_PORT (default 5050), TUNNEL_CONFIG (default scripts/cloudflared/config.yml),
# TUNNEL_WAIT_SECONDS (wait for the demo to listen, default 0).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-named}"
PORT="${DEMO_PORT:-5050}"
CONFIG="${TUNNEL_CONFIG:-$ROOT/scripts/cloudflared/config.yml}"
WAIT="${TUNNEL_WAIT_SECONDS:-0}"

die() { echo "tunnel.sh: $*" >&2; exit 1; }

case "$MODE" in
  quick|named) ;;
  *) die "usage: bash scripts/tunnel.sh [named|quick]  (got '$MODE')" ;;
esac

command -v cloudflared >/dev/null 2>&1 || die "cloudflared is not on PATH. Install it as described in docs/deploy.md."

if [ "$MODE" = named ]; then
  [ -f "$CONFIG" ] || die "named mode needs $CONFIG. Copy scripts/cloudflared/config.yml.example there and fill it in (docs/deploy.md)."
  grep -q "127.0.0.1:${PORT}" "$CONFIG" \
    || die "$CONFIG has no ingress rule for http://127.0.0.1:${PORT}. Compare it with config.yml.example."
fi

listening() { curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:${PORT}/api/health"; }
waited=0
until listening; do
  [ "$waited" -lt "$WAIT" ] || die "nothing answers on http://127.0.0.1:${PORT}/api/health. Start the demo first: bash scripts/demo_up.sh"
  sleep 1
  waited=$((waited + 1))
done

if [ "$MODE" = quick ]; then
  echo "tunnel.sh: quick tunnel to http://127.0.0.1:${PORT}. Look for the https://...trycloudflare.com line below." >&2
  echo "tunnel.sh: the demo's FRONTEND_ORIGIN must equal that URL, or sign-in and writes fail (docs/deploy.md)." >&2
  exec cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:${PORT}"
fi
echo "tunnel.sh: named tunnel from ${CONFIG} -> http://127.0.0.1:${PORT}. Ctrl+C stops it." >&2
exec cloudflared tunnel --no-autoupdate --config "$CONFIG" run
