# HU PAN 湖畔 · Dubai
AI-powered digital dining and restaurant operations platform — V22.

Chinese/English Telegram Mini App, customer menu and reservations, owner/employee operations dashboard, Qingci AI concierge and published knowledge center, marketing, membership and loyalty, trial USDT invoice flow. The current release is trial-first; live activation requires owner-confirmed menu, operating rules and configuration. **Online USDT payment is simulated in trial and disabled in live mode.** In-person checkout records staff-confirmed receipts, not card or blockchain collection.

Sign-in is Telegram-only. Guests sign in automatically inside the Mini App and through the Telegram Login widget in a browser; staff sign in with their own Telegram account. Signed-out visitors can browse, but cannot order, reserve or use Qingci.

## Project layout
- `dist/client/` — browser UI and PDF extraction dependencies.
- `dist/server/` — Worker API, database-backed operations, Telegram and AI integration.
- `drizzle/` — ordered D1 SQL migrations.
- `tests/` — local tests (Node.js 24).
- `HANDOVER.md` — maintenance handover: current status, feature map, risks and the path to a safe first development cycle. **Read this first when taking over.**
- `docs/audit/` — detailed backend/security, frontend/product and data/deployment audit notes.
- `LAUNCH.md` — readiness and V22 features.
- `TELEGRAM.md` — Telegram setup and version history.

## Development/deployment
Run tests: `for f in tests/*.mjs; do node "$f" || exit 1; done`.
Local development: `tools/migrate.sh` applies migrations to the local database only, then `tools/dev.sh` serves the Worker at `http://127.0.0.1:8788`. Staging and production are migrated and deployed only with an explicit Wrangler command.
Provision a Cloudflare-compatible Workers runtime with D1 and private R2, replace placeholder resource identifiers in `dist/server/wrangler.json`, apply numbered SQL migrations to the new database, and configure secrets according to `.env.example` and `TELEGRAM.md`. Review deployment-specific origin, webhook and channel settings before deploying independently. Keep secrets in the hosting provider's secret store, not Git. Replace the neutral media placeholders and missing videos with authorized assets (see `dist/client/assets/README.md`). This repo does not contain live customer data, runtime credentials or hosting metadata.

> **Cloudflare deployment:** the Wrangler configuration targets `https://hupan.getlantis.ai` and references the provisioned `hupan` D1 database and `hupan-knowledge` R2 bucket. Apply migrations with Wrangler before deploying changes. Runtime secrets belong in Cloudflare Worker secrets and are not stored in Git. The repository is a public release snapshot without the original `src/`, build pipeline or CI. The initial deployment remains in trial mode. See [HANDOVER.md](HANDOVER.md) for migration and production-readiness risks.

## Qingci AI configuration
Both Mini App chat and private Telegram messages use `QING_AI_BASE_URL`, `QING_AI_MODEL` and `QING_AI_KEY` from Worker secrets. Set `QING_AI_BASE_URL` to the HTTPS API root, currently `https://modelflare.dev/v1`. The server appends `/chat/completions` and has no hardcoded provider hostname. Changes to the API root require updating the Worker secret, with no code change.

Signed-in Mini App guests, signed-in browser guests and private bot conversations can use the model. Signed-out visitors can still browse the menu; Qingci does not answer until they sign in. Requests have a 25-second timeout and never follow redirects. A successful production deployment probe returned a real reply and provider-reported usage of 4,109 tokens. The temporary probe secret was removed afterwards. This verifies the deployed AI backend, while a real Telegram client conversation still needs a separate end-to-end check.

Live reference: https://hupan-dining-vic.eth87666.chatgpt.site/

Public visibility does not grant a separate open-source license. Third-party dependencies retain their accompanying licenses.
