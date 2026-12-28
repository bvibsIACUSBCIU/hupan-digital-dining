#!/usr/bin/env bash
# Training data is loaded only into an isolated local Wrangler D1.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .wrangler
scratch="$(mktemp -d "$PWD/.wrangler/shift.XXXXXXXX")"
server=""
cleanup() {
  if [[ -n "$server" ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  if [[ "$scratch" == "$PWD"/.wrangler/shift.???????? ]]; then rm -rf -- "$scratch"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
node --input-type=module <<'JS'
import net from 'node:net';
const local=new Date(Date.now()+4*3600000);
const closing=[0,5,6].includes(local.getUTCDay())?23:22;
if(local.getUTCHours()<12||local.getUTCHours()*60+local.getUTCMinutes()>=closing*60+44)
  throw Error('Run during Dubai dining hours.');
net.createServer().listen(8799,'127.0.0.1',function(){this.close()});
JS
sed 's/8788/8799/g;s/<database id>/11111111-2222-4333-8444-555555555555/g;s|../dist/|../../dist/|g;s|../drizzle|../../drizzle|g' tools/wrangler.local.example.json > "$scratch/worker.json"
touch "$scratch/empty"
common=(--local --persist-to "$scratch/state" -c "$scratch/worker.json" --env-file "$scratch/empty")
node tools/shift-check.mjs --fixture > "$scratch/fixture.sql"
tools/wrangler d1 migrations apply hupan "${common[@]}" >"$scratch/migrate.log" </dev/null
tools/wrangler d1 execute hupan "${common[@]}" --file "$scratch/fixture.sql" >"$scratch/load.log"
tools/wrangler dev "${common[@]}" --ip 127.0.0.1 --port 8799 --inspector-port 9259 --show-interactive-dev-session=false >"$scratch/dev.log" 2>&1 &
server=$!
for ((i=0;i<30;i++)); do
  kill -0 "$server" || exit 1
  if curl --silent --fail http://127.0.0.1:8799/api/commerce/catalog >/dev/null; then break; fi
  sleep 1
done
node tools/shift-check.mjs "${1:---run}"
