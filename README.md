# HU PAN 湖畔 · Dubai
AI-powered digital dining and restaurant operations platform · Phase 1 release candidate.

Chinese/English Telegram Mini App, customer menu and reservations, owner/employee operations dashboard, Qingci AI concierge and published knowledge center, marketing, membership and loyalty, trial USDT invoice flow. The production domain is live. Submit simulated orders only to an isolated local or staging database. **USDT is an isolated cart demo. It never creates an order or records a payment.** In-person checkout records staff-confirmed receipts, not card or blockchain collection.

Sign-in is Telegram-only. Guests sign in automatically inside the Mini App and with a private bot code (/login) in a browser. Staff request a separate /stafflogin code from their authorized Telegram account. Signed-out visitors can browse, but cannot order, reserve or use Qingci.

## 首批营业流程

- 先看 [门店操作卡](docs/湖畔_首批门店操作卡.md) 和 [发布验收单](docs/湖畔_首批发布验收.md)。当前代码需要数据库迁移 0013–0020。生产域名已开启正式接单，勿在正式站跑演练脚本。
- 员工从 `/staff-login` 进入。桌台与打印在 `/tables`，核单与登记 POS 在 `/operations`，小票与日结在 `/settlement`，预约与节假日在 `/reservations`，菜单及接单开关在 `/launch`。
- 新桌需先在后台创建并开台，扫码链接由后台生成。顾客仅能查看自己当前餐次的批次。餐桌码不可代替员工核单。
- 自提与外卖可独立申请。顾客拒绝配送费可撤单。真实资金、厨房出单由原 POS 负责。正式外卖须另行核准。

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
Provision a Cloudflare-compatible Workers runtime with D1 and private R2, replace placeholder resource identifiers in `dist/server/wrangler.json`, apply numbered SQL migrations to the new database, and configure secrets according to `.env.example` and `TELEGRAM.md`. Review deployment-specific origin, webhook and channel settings before deploying independently. Keep secrets in the hosting provider's secret store, not Git. The new menu and venue media are indexed in `dist/client/assets/manifest.json`. Build from the repository root so Wrangler can include `docs/menu/menu-2026.json`. This repo does not contain live customer data, runtime credentials or hosting metadata.

> **Cloudflare deployment:** the Wrangler configuration targets `https://hupan.getlantis.ai` and references the provisioned `hupan` D1 database and `hupan-knowledge` R2 bucket. Apply migrations with Wrangler before deploying changes. Runtime secrets belong in Cloudflare Worker secrets and are not stored in Git. The repository is a public release snapshot without the original `src/`, build pipeline or CI. The initial deployment remains in trial mode. See [HANDOVER.md](HANDOVER.md) for migration and production-readiness risks.

## Qingci AI configuration
Both Mini App chat and private Telegram messages use `QING_AI_BASE_URL`, `QING_AI_MODEL` and `QING_AI_KEY` from Worker secrets. Set `QING_AI_BASE_URL` to the HTTPS API root, currently `https://modelflare.dev/v1`. The server appends `/chat/completions` and has no hardcoded provider hostname. Changes to the API root require updating the Worker secret, with no code change.

Signed-in Mini App guests, signed-in browser guests and private bot conversations can use the model. Signed-out visitors can still browse the menu; Qingci does not answer until they sign in. Requests have a 25-second timeout and never follow redirects. A successful production deployment probe returned a real reply and provider-reported usage of 4,109 tokens. The temporary probe secret was removed afterwards. This verifies the deployed AI backend, while a real Telegram client conversation still needs a separate end-to-end check.

Production target [hupan.getlantis.ai](https://hupan.getlantis.ai). A local checkout may be ahead of the deployed version.

Public visibility does not grant a separate open-source license. Third-party dependencies retain their accompanying licenses.
