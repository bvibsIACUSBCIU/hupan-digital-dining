# HU PAN 湖畔 · Dubai
AI-powered digital dining and restaurant operations platform — V22.

Chinese/English Telegram Mini App, customer menu and reservations, owner/employee operations dashboard, Qingci AI concierge and published knowledge center, marketing, membership and loyalty, trial USDT invoice flow. The current release is trial-first; live activation requires owner-confirmed menu, operating rules and configuration. **Online USDT payment is simulated in trial and disabled in live mode.** In-person checkout records staff-confirmed receipts, not card or blockchain collection.

## Project layout
- `dist/client/` — browser UI and PDF extraction dependencies.
- `dist/server/` — Worker API, database-backed operations, Telegram and AI integration.
- `drizzle/` — ordered D1 SQL migrations.
- `tests/` — local tests (Node.js 24).
- `LAUNCH.md` — readiness and V22 features.
- `TELEGRAM.md` — Telegram setup and version history.

## Development/deployment
Run tests: `for f in tests/*.mjs; do node "$f" || exit 1; done`.
Provision a Cloudflare-compatible Workers runtime with D1 and private R2, replace placeholder resource identifiers in `dist/server/wrangler.json`, apply numbered SQL migrations to the new database, and configure secrets according to `.env.example` and `TELEGRAM.md`. Review deployment-specific origin, webhook and channel settings before deploying independently. Keep secrets in the hosting provider's secret store, not Git. Replace the neutral media placeholders and missing videos with authorized assets (see `dist/client/assets/README.md`). This repo does not contain live customer data, runtime credentials or hosting metadata.

Live reference: https://hupan-dining-vic.eth87666.chatgpt.site/

Public visibility does not grant a separate open-source license. Third-party dependencies retain their accompanying licenses.
