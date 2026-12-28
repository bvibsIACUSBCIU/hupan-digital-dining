#!/usr/bin/env bash
# Apply all D1 migrations in drizzle/ to the local development database only.
# Staging and production databases are migrated with an explicit wrangler command, never by this script.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
exec tools/wrangler d1 migrations apply "${HUPAN_DB:-hupan}" --local --force \
  -c "${HUPAN_CONFIG:-.wrangler/wrangler.local.json}" \
  --persist-to .wrangler/state
