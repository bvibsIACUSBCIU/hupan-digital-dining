#!/usr/bin/env bash
# Start the local HU PAN Worker (D1 + R2 + assets) at http://127.0.0.1:8788.
# Local secrets come from the repo-root .env (never committed).
# Override: HUPAN_PORT, HUPAN_ENV_FILE, HUPAN_INSPECTOR_PORT, HUPAN_CONFIG.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
PORT="${HUPAN_PORT:-8788}"
ENV_FILE="${HUPAN_ENV_FILE:-$ROOT/.env}"
CONFIG="${HUPAN_CONFIG:-.wrangler/wrangler.local.json}"
if [ ! -f "$ENV_FILE" ]; then
  echo "Missing env file: $ENV_FILE (copy .env.example to .env and fill it)" >&2
  exit 1
fi
if [ ! -f "$CONFIG" ]; then
  echo "Missing local config: $CONFIG (copy tools/wrangler.local.example.json to .wrangler/wrangler.local.json and fill it in)" >&2
  exit 1
fi
exec tools/wrangler dev \
  -c "$CONFIG" \
  --local \
  --ip 127.0.0.1 \
  --port "$PORT" \
  --inspector-port "${HUPAN_INSPECTOR_PORT:-9230}" \
  --persist-to .wrangler/state \
  --env-file "$ENV_FILE" \
  --show-interactive-dev-session=false \
  --log-level info 2>&1 | tee -a ".wrangler/dev-${PORT}.log"
