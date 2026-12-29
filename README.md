# HU PAN 湖畔 · Dubai
AI-powered digital dining and restaurant operations platform · Phase 1 in production. Phase 2A covers Qingci and the knowledge center.

Chinese/English Telegram Mini App, customer menu and reservations, owner/employee operations dashboard, Qingci AI concierge and published knowledge center, marketing, membership and loyalty, trial USDT invoice flow. The production domain is live. Submit simulated orders only to an isolated local or staging database. **USDT is an isolated cart demo. It never creates an order or records a payment.** In-person checkout records staff-confirmed receipts, not card or blockchain collection.

Sign-in is Telegram-only. Guests sign in automatically inside the Mini App and with a private bot code (/login) in a browser. Staff request a separate /stafflogin code from their authorized Telegram account. Signed-out visitors can browse, but cannot order, reserve or use Qingci.
Guest orders start in dine-in mode. Guests can choose dishes before scanning a table QR code. Submitting a dine-in order requires a valid open table and a signed-in guest.

## 首批营业流程

- 先看 [门店操作卡](docs/湖畔_首批门店操作卡.md) 和 [发布验收单](docs/湖畔_首批发布验收.md)。当前代码需要数据库迁移 0013–0020。生产域名已开启正式接单，勿在正式站跑演练脚本。
- 员工从 `/staff-login` 进入，登录即工作台（v52）：老板驾驶舱、店长指挥台（与老板功能全等，仅不可动老板/同级店长账号）、收银台、服务员桌台地图、收银兼服务员双模式（默认落在待办更忙的一边）、厨房 KDS 出餐屏、营销工作台；导航按角色收敛并带待办徽标。收银/服务员/收银兼服务员可编辑核单、桌台、预约、收款、菜单售罄/上下架与 CRM/会员，改价提交待审；取消审批、员工管理、营业正式开关、退款、营销与知识发布仅老板/店长（营销可发营销与知识草稿、发券），服务端强制。桌台与打印在 `/tables`，核单与登记 POS 在 `/operations`（v53 收银一步化：POS 开单号按日期-桌号/渠道-序号自动生成、改号留痕，收款金额/小票号预填+现金/刷卡/其他大按钮，「核单并收款」一步、同桌多单合并结账、搜索扫码回车定位、数字键选支付方式；「其他」方式需迁移 0022），小票与日结在 `/settlement`（差异标红定位到单），预约与节假日在 `/reservations`，菜单及接单开关在 `/launch`。操作日志在 `/audit`（v54，仅老板/店长）：全角色编辑行为统一记录在 `operation_events`（谁/角色、迪拜时间、模块/对象、字段级旧值→新值、来源后台/小程序/Bot、结果），覆盖订单流转、取消审批、收款登记/更正/退款、桌台开清换并、菜单改价/上下架/售罄、营业设置、员工增删停用、营销发布下线、知识发布删除、优惠券发放核销、登录退出；可按人/角色/模块/对象/时间筛选、关键词搜索、导出 CSV，敏感操作（退款/改价/取消审批/收款更正）红标置顶筛选；日志只增不删，员工不可见。schema 见迁移 0023（运行时可幂等补齐并回填桌台/员工/菜单历史日志）。Bot 通知按角色分发（v55）：只推责任角色（老板日结/取消审批/差额退款/暂停变更，店长取消/预约/新单/超时，收银待核待收款，服务员待上桌/清台，厨房备餐/停做，营销发布结果/券核销日汇总；责任角色无人时兜底店长→老板），统一图标模板（标题行+分隔线+正文≤5行+按钮≤3直达处理页），取消申请带同意/拒绝回调按钮（仅老板/店长），同一订单多阶段合并编辑原消息防刷屏，个人分类/语言偏好可在后台通知区或私聊机器人 `/alerts` 调整，取消审批对老板/店长必达；顾客端状态通知同步新排版。偏好列见迁移 0024（运行时幂等补列）。
- 新桌需先在后台创建并开台，扫码链接由后台生成。顾客仅能查看自己当前餐次的批次。餐桌码不可代替员工核单。
- 自提与外卖可独立申请。菜单进入一页结算，自提及外卖访客可先选菜再登录。提交后显示该笔订单的进度及完整编号。顾客可在订单卡确认运费总额或拒绝并撤单。真实资金、厨房出单由原 POS 负责。正式外卖已核准，配送费须经顾客确认。

## 阶段二首批开发 · 青瓷与知识库

青瓷已接入顾客菜单、营业日历与订位余位。登录后可问“北京烤鸭多少钱？”或“明天 2 位，19:00 有位吗？”。直接查询不调用模型。点选时段后，订位页再次查位，顾客自行提交，员工确认后生效。查询不会下单、占桌或收款。

老板发布知识时需填写顾客可见的标题，系统检查标题及检索文字里的常见个人信息。复杂问题会向模型提供当前菜单与匹配的已发布资料。参考列表说明系统提供了哪些资料，仍需人工核对回答。

使用 Node.js 24 在仓库根目录执行 `node tests/qing-facts-test.mjs`、`node tests/qing-knowledge-test.mjs` 和 `node tests/qing-ai-test.mjs`。三组测试使用内存数据库和模拟外部接口。更多验收步骤见 [营业准备](LAUNCH.md#阶段二首批本地验收)。

## Project layout
- `dist/client/` — browser UI and PDF extraction dependencies.
- `dist/server/` — Worker API, database-backed operations, Telegram and AI integration.
- `drizzle/` — ordered D1 SQL migrations.
- `tests/` — local tests (Node.js 24).
- `HANDOVER.md` — maintenance handover: current status, feature map, risks and the path to a safe first development cycle. **Read this first when taking over.**
- `docs/audit/` — detailed backend/security, frontend/product and data/deployment audit notes.
- `LAUNCH.md` — readiness and V22 features.
- `TELEGRAM.md` — Telegram setup and version history.


## Role-based admin pages (v52–v56) and legacy compatibility
Staff land on role homepages (owner cockpit / manager command / cashier desk / waiter table map / kitchen KDS / marketing) with a role-scoped navigation bar (bottom bar on narrow screens). Legacy URLs are intentionally kept for one more cycle because bot buttons and bookmarks deep-link to them: `/operations` (orders + Qingci knowledge `#knowledge`), `/launch` (menu/settings/finance/CRM/loyalty panels), `/tables`, `/settlement`, `/reservations`, `/marketing`, `/staff`, `/audit`. No page is orphaned; each is now a role module reached from the role nav, and server-side permissions still gate every API. Revisit redirecting `/launch` panels into role pages only after bot deep links are migrated.

## Development/deployment
Run tests: `for f in tests/*.mjs; do node "$f" || exit 1; done`.
Local development: `tools/migrate.sh` applies migrations to the local database only, then `tools/dev.sh` serves the Worker at `http://127.0.0.1:8788`.
Provision a Cloudflare-compatible Workers runtime with D1 and private R2, replace placeholder resource identifiers in `dist/server/wrangler.json`, apply numbered SQL migrations to the new database, and configure secrets according to `.env.example` and `TELEGRAM.md`. Review deployment-specific origin, webhook and channel settings before deploying independently. Keep secrets in the hosting provider's secret store, not Git. The new menu and venue media are indexed in `dist/client/assets/manifest.json`. Build from the repository root so Wrangler can include `docs/menu/menu-2026.json`. This repo does not contain live customer data, runtime credentials or hosting metadata.

### Production deployments

Pushing to GitHub `main` triggers Cloudflare Workers Builds for `hupan-digital-dining`. Check the build result and active version in the Cloudflare Deployments tab.

| Cloudflare production build setting | Value |
| --- | --- |
| Production branch | `main` |
| Root directory | `/` |
| Build command | Empty |
| Deploy command | `npx wrangler deploy --config dist/server/wrangler.json --keep-vars` |

The deployment targets `https://hupan.getlantis.ai` and uses the existing `hupan` D1 database and `hupan-knowledge` R2 bucket. Keep runtime secrets in Cloudflare Worker secrets. Database migrations are a separate, explicitly authorized operation. When a release needs a schema change, coordinate the migration before pushing code that depends on it. Production accepts real orders. See [HANDOVER.md](HANDOVER.md) for migration and production-readiness risks.

## Qingci AI configuration
Both Mini App chat and private Telegram messages use `QING_AI_BASE_URL`, `QING_AI_MODEL` and `QING_AI_KEY` from Worker secrets. Set `QING_AI_BASE_URL` to the HTTPS API root, currently `https://modelflare.dev/v1`. The server appends `/chat/completions` and has no hardcoded provider hostname. Changes to the API root require updating the Worker secret, with no code change.

Signed-in Mini App guests, signed-in browser guests and private bot conversations can use the model. Signed-out visitors can still browse the menu; Qingci does not answer until they sign in. Requests have a 25-second timeout and never follow redirects. A successful production deployment probe returned a real reply and provider-reported usage of 4,109 tokens. The temporary probe secret was removed afterwards. This verifies the deployed AI backend, while a real Telegram client conversation still needs a separate end-to-end check.

Production target [hupan.getlantis.ai](https://hupan.getlantis.ai). A local checkout may be ahead of the deployed version.

Public visibility does not grant a separate open-source license. Third-party dependencies retain their accompanying licenses.
