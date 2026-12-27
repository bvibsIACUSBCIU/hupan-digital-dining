# HU PAN 数据 / 部署 / 测试 / 仓库维护性交接审计

> 本次 AI 维护已验证当前生产 Worker 的真实 AI 调用成功。API 根地址统一来自 QING_AI_BASE_URL，运行时无供应商域名硬编码。临时探针密钥已删除。下文其余审计结论保留历史检查范围。

- 审计对象：`/Users/mark/VSCode/hupan-digital-dining`（仅 `dist/`、`drizzle/`、`tests/`、文档；无 `src`、无 `package.json`）。
- 审计日期：2026-12-26。审计人：data-ops-auditor（task-3）。
- 范围：全部 11 个迁移、6 个测试、`wrangler.json`、`.env.example`、`README/LAUNCH/TELEGRAM`、git 历史与远程、服务端常量/硬编码、素材与许可证线索；运行测试；本地 D1/Worker 验证；密钥扫描。
- 证据标记：✅ 本次实际执行验证；🔶 由代码/官方文档推断；⬜ 未验证（需生产凭证、原团队或真实 Telegram/AI 账号）。未使用任何生产凭证，未连接生产 D1/R2/Telegram/AI，未修改源码；未写入仓库内其他文件。

## 0. 结论摘要与阻塞项

数据层整体是“少量强约束表 + 大量应用层校验 + SQLite 触发器防关键竞态”，设计文档与实现大体自洽，但**不能按现状直接独立部署/长期维护**：

1. ✅ **部署配置硬阻塞**：`dist/server/wrangler.json` 无必填 `name`；D1 `database_id` 为全零占位；无 `migrations_dir`，`drizzle/` 不会被 `wrangler d1 migrations apply` 自动发现。已用 Wrangler 4.177.0 实测：`deploy --dry-run` 报 `You need to provide the name of your worker`；`migrations list` 报 `No migrations present at …/dist/server/migrations`。
2. ✅ **SITE 硬编码在编译产物**：[index.js:9](../../dist/server/index.js#L9) 写死 `https://hupan-dining-vic.eth87666.chatgpt.site`，所有浏览器 POST 做 `Origin === SITE` 校验（如 [operations.js:36](../../dist/server/operations.js#L36)、[launch.js:17](../../dist/server/launch.js#L17)）。本地 `wrangler dev` 实测：以 `http://127.0.0.1:8792` 为 Origin 的 POST 返回 `403 origin`；换回生产 Origin 才进入鉴权（`401`）。换域名必须改 dist 或加 `SITE` 环境变量；无源码/无构建，无法正常重建。
3. ✅ **迁移不可重放**：重跑在 `0008_launch.sql` 报 `duplicate column name: mode`（Node SQLite 与本地 D1 均复现）。没有 down、没有 `drizzle/meta`、没有生产基线；生产接管必须走“快照 → 校验 → 基线/新迁移”，不能直接重跑。
4. 🔶 **无源码/无构建/无 CI/无 lockfile/无 LICENSE**：298 个文件在一次 release commit 中发布；测试直接 import `dist/server`；`dist` 实际就是唯一可维护源码，但没有 source map、构建脚本、依赖锁和 CI。修复/升级风险高。
5. ✅ **测试 6/6 通过，但覆盖不能证明生产正确性**：全部用 `node:sqlite` 内存库 + 手写 D1 mock；R2 用 `Map`、Telegram 用假 `tg`、AI 用注入假 `fetch`、认证用假 `session/staffSession`。**没有任何测试 import Worker 入口 `dist/server/index.js`**，initData 验签、会话 HMAC、webhook、`/api/telegram/setup`、路由均未测。
6. ✅ **未发现真实密钥**：当前树与 2 个 commit 的可见历史中没有 `.env`/token/私钥；只有测试占位（`test-only-secret`、`example`）。但发布前历史不可追溯，且仓库公开暴露生产域名、bot username、channel handle。
7. ✅ **数据/合规缺口**：无独立 guest 用户表，PII 分散在 orders/reservations/preferences；仅 4 个外键；产品/设置/直播切换/优惠券/忠诚度/营销缺少审计；无保留期/删除/导出机制；无备份配置；D1 仅依赖 Time Travel（Free 7 天 / Paid 30 天，恢复是破坏性覆盖）。
8. ✅ **本地可跑，但需补 3 处配置**：Wrangler 4.177.0 + Node 24 可在临时副本中成功跑通 0000–0010 本地 D1 迁移、`wrangler dev` 静态页与 D1 读取；前提是补 `name`、`migrations_dir`、`.dev.vars`，且浏览器 POST 仍受 SITE 硬编码限制（见 §2.4）。
9. ⬜ 未验证：真实 D1 并发/事务语义、真实 R2 权限、真实 Telegram 验签与 webhook、AI 供应商可用性、生产库 schema/数据（线上代码/配置曾抽样核对，见 §4.1）、许可证/素材权利、Wrangler 远程部署与回滚。

## 1. 数据模型

### 1.1 表清单（26 张；无生成列）

由迁移在 SQLite 中重建后枚举：26 张业务表、15 个显式索引（含 3 个部分唯一索引）、12 个触发器、4 个外键。`sqlite_master` 另有 Wrangler 的 `d1_migrations`（本地 D1 验证时为第 27 张）。

| 表（证据） | 关键列 / 默认值 | 约束、索引、备注 |
|---|---|---|
| `guest_orders` [0002:1-29](../../drizzle/0002_operations.sql#L1-L29)、[0008:5](../../drizzle/0008_launch.sql#L5)、[0009:21-23](../../drizzle/0009_inventory_knowledge.sql#L21-L23)、[0010:13-17](../../drizzle/0010_loyalty.sql#L13-L17) | 订单主体：`user_id`、`client_key`、`telegram_name/username`、`contact_name`、`phone`、`fulfil`、`address`、`preferred_time`、`notes`、`items_json`、`subtotal_fils`、`fee_fils`、`total_fils`、`payment_method/status`、`status`、`source`、`campaign`、`session_id`、`mode`、`reservation_id`、`discount_fils`、`coupon_code`。默认：`payment_status='not_collected'`、`status='submitted'`、`staff_note=''`、`mode='trial'`、`discount_fils=0` | PK `id`；UNIQUE(`user_id`,`client_key`)；**无 CHECK**；`reservation_id`/`campaign`/`session_id` 无 FK。索引：`guest_orders_user_created`、`order_reservation`、`order_coupon` |
| `guest_reservations` [0002:31-55](../../drizzle/0002_operations.sql#L31-L55)、[0008:7-11](../../drizzle/0008_launch.sql#L7-L11)、[0009:19](../../drizzle/0009_inventory_knowledge.sql#L19) | `user_id`、`client_key`、联系人/电话、`date`、`time`、`guests`、`occasion`、`budget_fils`（可空）、`notes`、`status`、`mode`、`table_id`、`preorder_json`。默认 `status='submitted'`、`mode='trial'`、`preorder_json='[]'` | PK `id`；UNIQUE(`user_id`,`client_key`)；部分唯一索引 `confirmed_table_slot(date,time,table_id)`（仅 `mode='live'`、`status IN ('reviewed','completed')`、`table_id IS NOT NULL`）[0008:11](../../drizzle/0008_launch.sql#L11)；`table_id` 指向 JSON 设置中的桌位，**无 FK** |
| `operation_events` [0002:57-67](../../drizzle/0002_operations.sql#L57-L67) | `entity_type`、`entity_id`、`state`、`actor`、`note`、`created_at` | PK `id`；索引(`entity_type`,`entity_id`,`created_at`)；无 FK、无 CHECK；仅订单/预约状态事件 |
| `funnel_sessions` [0002:69-76](../../drizzle/0002_operations.sql#L69-L76) | `session_id`、`event`、`source`、`campaign`、`created_at` | 复合 PK(`session_id`,`event`)；无 FK；无 `created_at/source` 索引 |
| `operation_staff` [0002:78-82](../../drizzle/0002_operations.sql#L78-L82) | `user_id`、`subscribed`、`created_at` | PK `user_id`；无 FK；`subscribed` 无 CHECK(0/1) |
| `staff_members` [0003:1-11](../../drizzle/0003_staff_access.sql#L1-L11) | `user_id`、`role`、`enabled`、`label`、`telegram_name/username`、`added_by`、`created_at/updated_at`。默认 `enabled=1`、`label/telegram_name/telegram_username=''` | PK `user_id`；无 FK；无 CHECK(role)；**没有“仅一个 owner”的数据库约束**（仅应用层 [staff.js:40-50](../../dist/server/staff.js#L40-L50)） |
| `staff_challenges` [0003:13-21](../../drizzle/0003_staff_access.sql#L13-L21) | `browser_hash`、`code`、`state`（默认 `pending`）、`user_id`（可空）、`expires_at`、`created_at` | PK `id`；无 FK；无 `expires_at` 索引；仅创建新挑战时顺带清理过期 [staff.js:66](../../dist/server/staff.js#L66) |
| `staff_sessions` [0003:23-30](../../drizzle/0003_staff_access.sql#L23-L30) | `token_hash`、`user_id`、`expires_at`、`created_at` | PK `token_hash`；索引 `staff_sessions_user`；无 FK（禁用成员时应用层删除 [staff.js:106](../../dist/server/staff.js#L106)） |
| `staff_access_log` [0003:32-38](../../drizzle/0003_staff_access.sql#L32-L38) | `actor`、`action`、`target`、`created_at` | PK `id`；无索引；无 FK；只记录员工管理/登录动作 |
| `staff_notification_log` [0004:1-13](../../drizzle/0004_staff_notifications.sql#L1-L13) | `recipient_id`、`entity_type`、`entity_id`、`event_state`、`delivery_state`（默认 `pending`）、`telegram_message_id`、`created_at/updated_at` | 复合 PK(`recipient_id`,`entity_type`,`entity_id`,`event_state`)；索引(`recipient_id`,`created_at`)；无 FK；投递状态无 CHECK |
| `actual_receipts` [0008:13](../../drizzle/0008_launch.sql#L13)、[0008:19-21](../../drizzle/0008_launch.sql#L19-L21)、[0009:15](../../drizzle/0009_inventory_knowledge.sql#L15) | `order_id`、`amount_fils`、`method`、`reference`、`actor`、`created_at` | PK `id`；`order_id` UNIQUE 且 FK→`guest_orders`；CHECK `amount_fils>0`、`method IN ('cash','card')`；索引 `created_at`；触发器限定仅 live、待收款、金额等于订单总额；插入后自动标记订单 `collected` |
| `actual_refunds` [0008:15](../../drizzle/0008_launch.sql#L15)、[0008:23-25](../../drizzle/0008_launch.sql#L23-L25)、[0009:17](../../drizzle/0009_inventory_knowledge.sql#L17) | `receipt_id`、`amount_fils`、`reference`、`actor`、`created_at` | PK `id`；`receipt_id` UNIQUE 且 FK→`actual_receipts`；CHECK `amount_fils>0`；索引 `created_at`；触发器要求与原 receipt 金额相等且订单已 `collected` → **只支持全额、单次退款**；插入后标记 `refunded` |
| `guest_preferences` [0008:17](../../drizzle/0008_launch.sql#L17)、[0010:3-5](../../drizzle/0010_loyalty.sql#L3-L5) | `user_id`、`marketing_consent`（默认 0）、`notes`（默认 ''）、`member`（默认 0）、`birthday_month`、`updated_at` | PK `user_id`；无 FK；无 CHECK（0/1、1–12）；仅保存最新同意状态，无历史 |
| `loyalty_settings` [0010:1](../../drizzle/0010_loyalty.sql#L1) | `id`、`body`(JSON)、`updated_at` | PK `id` + CHECK(`id=1`)；单行配置；默认规则在 [loyalty.js:3](../../dist/server/loyalty.js#L3)（`enabled:false`） |
| `loyalty_points` [0010:7](../../drizzle/0010_loyalty.sql#L7) | `order_id`、`user_id`、`points`、`created_at`、`reversed_at` | PK `order_id`；CHECK `points>=0`；无 FK；**无 `user_id` 索引**（[loyalty.js:11](../../dist/server/loyalty.js#L11) 按用户 SUM 会全表扫） |
| `guest_reviews` [0010:9](../../drizzle/0010_loyalty.sql#L9) | `order_id`、`user_id`、`rating`、`comment`、`created_at` | PK `order_id`（一单一评）；CHECK `rating BETWEEN 1 AND 5`；无 FK；无 `user_id` 索引 |
| `restaurant_coupons` [0010:11](../../drizzle/0010_loyalty.sql#L11) | `code`、`discount_fils`、`minimum_fils`、`max_uses`、`expires_at`、`enabled`（默认 1）、`created_at`、`created_by` | PK `code`；CHECK 金额/次数>0；`created_by` 无 FK；无“每用户一次”表，靠订单查询+触发器 |
| `campaigns` [0000:1-12](../../drizzle/0000_campaigns.sql#L1-L12) | `title`、`body`、`image`（默认 ''）、`target`（默认 `home`）、`status`（默认 `draft`）、`created_at`、`published_at`、`message_id`、`visits`（默认 0） | PK `id`；无 CHECK/索引/FK；**无创建人、发布人字段** |
| `channel_navigation` [0001:2-6](../../drizzle/0001_channel_navigation.sql#L2-L6) | `channel`、`state`、`message_id`、`updated_at` | PK `channel`；无 CHECK/FK；无操作者字段 |
| `restaurant_settings` [0008:1](../../drizzle/0008_launch.sql#L1) | `id`、`body`(JSON)、`updated_at` | PK `id` + CHECK(`id=1`)；单行；无版本号/乐观锁，后写覆盖（[launch.js:33](../../dist/server/launch.js#L33)） |
| `restaurant_products` [0008:3](../../drizzle/0008_launch.sql#L3) | `id`、`body`(JSON，含价格/库存/营业渠道/审核位)、`updated_at` | PK `id`；无 CHECK；更新用 `updated_at` 做乐观锁 [launch.js:34](../../dist/server/launch.js#L34)；无 `created_at` |
| `qing_knowledge` [0007:1-14](../../drizzle/0007_qing_knowledge.sql#L1-L14) | `title`、`category`、`body`、`file_key`、`file_name`、`file_size`、`revision`（默认 1）、`published_revision`、`published_at`、`updated_by` | PK `id`；无 FK/索引；R2 原件键在这里 |
| `qing_knowledge_chunks` [0007:16-24](../../drizzle/0007_qing_knowledge.sql#L16-L24) | `doc_id`、`seq`、`title`、`category`、`body` | 复合 PK(`doc_id`,`seq`)；FK→`qing_knowledge`；**无全文索引**，检索 `instr()` 全表扫（[qing-knowledge.js:21-24](../../dist/server/qing-knowledge.js#L21-L24)） |
| `qing_knowledge_revisions` [0009:1](../../drizzle/0009_inventory_knowledge.sql#L1) | `doc_id`、`revision`、`title`、`category`、`body`、`updated_at`、`updated_by` | 复合 PK(`doc_id`,`revision`)；无 FK；由触发器写入；无保留策略 |
| `qing_usage` [0006:1-15](../../drizzle/0006_qing_usage.sql#L1-L15)、[0009:13](../../drizzle/0009_inventory_knowledge.sql#L13) | `id`、`user_id`、`source`、`created_at`、`day`、`status`（默认 `pending`）、`input/output/total_tokens`、`model`、`error_code` | PK `id`；无 FK；索引 `qing_usage_day(day,user_id)`、`qing_usage_user_time(user_id,created_at)`；无 CHECK |
| `sandbox_payments` [0005:1-20](../../drizzle/0005_sandbox_payments.sql#L1-L20) | `order_id`、`user_id`、`amount_aed_fils`、`amount_usdt_cents`、`quote_basis`、`state`（默认 `pending`）、`receipt`、`created_at`、`expires_at`、`confirmed_at` | PK `id`；FK `order_id`→`guest_orders`；部分唯一索引：每单最多一个 `pending`、一个 `simulated_confirmed`；索引 `sandbox_payment_user(user_id,created_at)`；无 CHECK |

**生成列**：全部迁移均无 `GENERATED ALWAYS AS` / `AS (...)` 生成列；无 FTS 虚表。

### 1.2 域关系（对应任务列出的 12 个域）

- **guest**：无独立 guest/customer 表。身份在请求时由 Telegram 会话得到（[index.js:20-30](../../dist/server/index.js#L20-L30)），`guest_preferences` 以 Telegram `user_id` 为 PK；姓名/电话/地址/用户名写在每笔订单/预约中。CRM 只能从 `guest_orders` 派生（[launch.js:32](../../dist/server/launch.js#L32)），未下单的会员只在 `guest_preferences` 中。
- **order / reservation**：`guest_orders` 与 `guest_reservations` 是主体；状态机在应用层 [operations.js:25-28](../../dist/server/operations.js#L25-L28)；预约经 `table_id` 分配桌位并用部分唯一索引防同桌前一时段冲突；`guest_orders.reservation_id` 关联预约，但无 FK，仅应用层校验（[operations.js:53](../../dist/server/operations.js#L53)）。
- **staff**：`staff_members` + `staff_challenges`/`staff_sessions`/`staff_access_log`；角色权限表 [staff.js:16-22](../../dist/server/staff.js#L16-L22)；首个 owner 由 `staff_members` 为空 + Telegram 频道 creator 校验一次性写入（[staff.js:37-53](../../dist/server/staff.js#L37-L53)）；后续 owner 授权员工并禁用旧会话。
- **loyalty**：`loyalty_settings`（单行规则，默认关闭）+ `guest_preferences.member/birthday_month` + `loyalty_points`（订单级，PK `order_id`）；积分由 `loyalty_award` 触发器在订单变为 `completed` 且已收款时发放，退款由 `loyalty_refund_reverse` 反向标记（[0010:21-23](../../drizzle/0010_loyalty.sql#L21-L23)）；等级由 `actual_receipts` 累计净额实时计算（[loyalty.js:11](../../dist/server/loyalty.js#L11)）。
- **coupon**：`restaurant_coupons` + `guest_orders.discount_fils/coupon_code`；先由应用校验再插入，`live_coupon_guard` 触发器在写入时复核启用/过期/门槛/折扣计算/全局次数/每人一次（[0010:19](../../drizzle/0010_loyalty.sql#L19)）；无独立核销表。
- **review**：`guest_reviews`，一单一评（PK `order_id`），只有已完成的已收款 live 订单可写（[loyalty.js:13](../../dist/server/loyalty.js#L13)）；无按用户索引；退款后已有评价保留。
- **knowledge**：`qing_knowledge` → `qing_knowledge_chunks`（发布时重建）与 `qing_knowledge_revisions`（触发器归档）；原件在 R2 的 `knowledge/` 前缀；只有 owner 可读写，检索只查 published chunks（[qing-knowledge.js:28-31](../../dist/server/qing-knowledge.js#L28-L31)、[77-89](../../dist/server/qing-knowledge.js#L77-L89)）。
- **sandbox**：`sandbox_payments` 只针对 trial + delivery + USDT 订单，模拟确认不改 `guest_orders.payment_status` 与真实账本（[sandbox-payments.js:25-58](../../dist/server/sandbox-payments.js#L25-L58)）；每单最多一个 pending / 一个 confirmed。
- **marketing**：`campaigns`（草稿/发送中/已发布/待复核）+ `channel_navigation`（频道置顶导航单例）+ `funnel_sessions`（session×event 去重）及 `guest_orders.campaign` 归因（[marketing.js:49-98](../../dist/server/marketing.js#L49-L98)、[operations.js:37-39](../../dist/server/operations.js#L37-L39)）；`visits` 为聚合点击，不保证唯一。
- **notifications**：`operation_staff`（订阅开关）+ `staff_notification_log`（按 recipient×entity×event 幂等）；`recipientRows` 只选启用的 owner/manager/cashier（[notifications.js:8-14](../../dist/server/notifications.js#L8-L14)）；消息正文明确排除姓名/电话/地址（[notifications.js:16-28](../../dist/server/notifications.js#L16-L28)）。
- **audit**：`operation_events` 记录订单/预约状态流转；`staff_access_log` 记录员工登录与成员管理；`actual_receipts/actual_refunds` 有 `actor`；`qing_knowledge` 有 `updated_by` + revisions。其余配置变更无审计（见 §1.3）。
- **AI usage**：`qing_usage` 记录每次尝试、配额（用户 20/日、全局 150/日）与用量；不保存对话内容；AI 上下文来自菜单/已发布知识/最近 4 条用户消息（[qing-ai.js:5-31](../../dist/server/qing-ai.js#L5-L31)）。

### 1.3 约束、索引、审计、软删除、时区、金额等缺口

**已实测的数据库行为（Node SQLite；另在本地 D1 复现 0008 失败与库存触发器）**

- ✅ 全量迁移可通过（0000–0010）；26 表、15 显式索引、12 触发器、4 FK。
- ✅ 重放失败：`0008_launch.sql → duplicate column name: mode`；0009/0010 同样含 `ALTER TABLE ADD COLUMN`，也不可重放。
- ✅ 库存“准备后取消”不回补：live 订单插入后库存 2→1；`submitted`→`preparing`→`cancelled` 后仍为 1（只有 `OLD.status IN ('submitted','reviewed')` 才触发释放，[0009:11](../../drizzle/0009_inventory_knowledge.sql#L11)）。文档只说“准备前取消/拒绝才恢复”（[LAUNCH.md:6](../../LAUNCH.md#L6)），所以这是**已文档化的限制**，但测试只覆盖 `submitted` 取消；业务需确认并增加手工补偿/看板。
- ✅ 全额退款后，该订单因 `payment_status='refunded'` 不再计入 `spent`（[loyalty.js:11](../../dist/server/loyalty.js#L11)、[launch.js:32](../../dist/server/launch.js#L32)），等级随之下降、积分被反向标记；测试只验证了积分归零，未验证等级/CRM。
- ✅ 部分退款不可表达：触发器要求退款额=receipt 全额且 `receipt_id` 唯一（[0008:15-23](../../drizzle/0008_launch.sql#L15-L23)）；`launch.js` 也按原 receipt 全额退（[launch.js:27](../../dist/server/launch.js#L27)）。

**缺口与风险（按影响排序）**

| # | 问题 | 证据 | 建议 |
|---|---|---|---|
| D1 | **无用户主表/无删除或导出接口**：guest 无独立实体；PII 散落 5+ 表；`overview` 一次最多 50 条，无按用户删除、无同意历史、无保留期。 | 表定义见 §1.1；[operations.js:80-82](../../dist/server/operations.js#L80-L82)；[launch.js:21](../../dist/server/launch.js#L21) 只保存最新 consent | 增加 `guest` 主表/DSR 导出删除流程/保留策略；至少记录 consent 变更历史 |
| D2 | **只有 4 个 FK**：`guest_orders.reservation_id`、`staff_sessions/challenges.user_id`、`staff_notification_log`、`operation_events`、`campaign`、`table_id` 均靠应用层；删除无级联策略。 | ✅ FK 列表；[operations.js:53](../../dist/server/operations.js#L53) | 为稳定的关系补 FK；D1 开 FK 时需先清理孤儿数据并测试 |
| D3 | **大部分枚举/金额没有 CHECK**：`mode/status/payment_status/fulfil/role/source/delivery_state`、`marketing_consent/member/subscribed`、`birthday_month`、订单 `total=subtotal+fee-discount`、`discount_fils` 边界、`fee>=0` 等均未约束；触发器/状态机依赖精确字符串。 | §1.1；[0002:14-26](../../drizzle/0002_operations.sql#L14-L26) | 为高频关键列加 CHECK（需重建表）或增加校验触发器；迁移前先审计历史值 |
| D4 | **owner 唯一性仅应用层**；direct SQL 可造多 owner。 | [staff.js:40-50](../../dist/server/staff.js#L40-L50) | 增加 `CREATE UNIQUE INDEX … ON staff_members(role) WHERE role='owner'`；并保留代码检查 |
| D5 | **审计缺口**：live 开关、价格/商品、桌位/营业规则、忠诚度规则、优惠券创建/停用、营销发布、频道导航均无 `operation_events`/审计操作者。`campaigns`/`channel_navigation` 无创建/发布人列；`staff_access_log` 只覆盖员工动作。operation_events 无不可变/防删机制。 | [launch.js:33-34](../../dist/server/launch.js#L33-L34)、[loyalty.js:17-19](../../dist/server/loyalty.js#L17-L19)、[marketing.js:63-91](../../dist/server/marketing.js#L63-L91)、[staff.js:29-30](../../dist/server/staff.js#L29-L30) | 配置/直播切换/价格/优惠券/规则/营销发布写入审计（actor、before/after、原因）；审计表只允许 append |
| D6 | **无软删除/保留期**：只有 `restaurant_coupons.enabled`、`staff_members.enabled` 两个开关；订单/预约/评价/知识/使用记录永不清理；过期 `staff_challenges` 仅在下次创建 challenge 时清理；`staff_sessions`、`funnel_sessions` 永不清理。 | [staff.js:66](../../dist/server/staff.js#L66)；迁移无 `deleted_at` | 定义保留期与清理任务（cron/Workflow）；增加 `deleted_at` 或匿名化；先确认法务 |
| D7 | **时区硬编码 UTC+4**：订单/预约日期与时段按迪拜本地墙钟存字符串；`operations.js` 用 `+4*3600000`、`launch.js` 的时段/财务周期、`qing-ai.js` 用 `Asia/Dubai`。迪拜无夏令时，当前正确；餐厅迁址/多时区会错。 | [operations.js:15-16](../../dist/server/operations.js#L15-L16)、[launch.js:19](../../dist/server/launch.js#L19)、[launch.js:29](../../dist/server/launch.js#L29)、[qing-ai.js:6](../../dist/server/qing-ai.js#L6) | 抽成单一常量/配置并写测试；订单/预约存 UTC 或显式时区 |
| D8 | **金额精度总体好**（fils/cents 整数、USDT 四舍五入、预算 `Math.round`），但币种隐式 AED、无 currency/tax 字段；`total` 算术无 DB 约束（仅优惠券触发器覆盖有 coupon 的订单）；USDT 固定 3.6725 仅用于 trial。 | [0002:14-17](../../drizzle/0002_operations.sql#L14-L17)、[0010:19](../../drizzle/0010_loyalty.sql#L19)、[sandbox-payments.js:4,37](../../dist/server/sandbox-payments.js#L4) | 加币种/金额 CHECK；明确增值税/服务费/舍入规则；汇率来源与舍入规则留档 |
| D9 | **索引不足**：缺 `loyalty_points(user_id)`、`guest_orders(status,created_at)`/`(mode,status)`、`guest_reservations(mode,status,date)`、`funnel_sessions(event,source,campaign,created_at)`、`campaigns(status,created_at)`、`staff_challenges(expires_at)`、`staff_access_log(created_at)`、`guest_reviews(user_id,created_at)`、`staff_sessions(expires_at)`；`qing_knowledge_chunks` 用 `instr()` 全表扫。 | 查询见 [operations.js:94-105](../../dist/server/operations.js#L94-L105)、[loyalty.js:11](../../dist/server/loyalty.js#L11)、[staff.js:91](../../dist/server/staff.js#L91)、[qing-knowledge.js:21-24](../../dist/server/qing-knowledge.js#L21-L24) | 按真实数据量压测；至少先补 loyalty/orders/audit 热路径；知识检索规模上来后改 FTS5 |
| D10 | **JSON 配置无 schema**：`restaurant_settings`/`restaurant_products`/`items_json`/`preorder_json` 由应用 JSON 拼装，库存/价格/审核触发器依赖 `json_extract`；`restaurant_settings` 无乐观锁。 | [launch.js:12,14,16](../../dist/server/launch.js#L12)、[0009:7-11](../../drizzle/0009_inventory_knowledge.sql#L7-L11) | 关键字段逐步拆列；对 JSON 做 schema 校验/版本化；设置更新加 `updated_at` 前置条件 |
| D11 | **PII 可见范围**：`overview` 对 owner/manager/**cashier** 都返回完整姓名/电话/地址/用户名/备注（cashier 有 `operations` 权限）；kitchen 分支做了字段裁剪。 | [staff.js:16-22](../../dist/server/staff.js#L16-L22)、[operations.js:92-108](../../dist/server/operations.js#L92-L108) | 按角色做字段级最小化；记录 PII 访问审计；确认店主对 cashier 可见范围的同意 |
| D12 | **公共指标可被刷**：`/api/commerce/event` 与 `/api/marketing/visit` 只校验 Origin 和一个 UUID，无需登录；可伪造 funnel/visit 归因。 | [operations.js:37-39](../../dist/server/operations.js#L37-L39)、[marketing.js:51-53](../../dist/server/marketing.js#L51-L53) | 限流/签名/去重；文档中已声明不是唯一访客，注意不要用于结算/KPI 考核 |

### 1.4 迁移顺序与兼容性

顺序（文件名排序，部署按同一顺序）：[0000_campaigns.sql](../../drizzle/0000_campaigns.sql) → [0001_channel_navigation.sql](../../drizzle/0001_channel_navigation.sql) → [0002_operations.sql](../../drizzle/0002_operations.sql) → [0003_staff_access.sql](../../drizzle/0003_staff_access.sql) → [0004_staff_notifications.sql](../../drizzle/0004_staff_notifications.sql) → [0005_sandbox_payments.sql](../../drizzle/0005_sandbox_payments.sql) → [0006_qing_usage.sql](../../drizzle/0006_qing_usage.sql) → [0007_qing_knowledge.sql](../../drizzle/0007_qing_knowledge.sql) → [0008_launch.sql](../../drizzle/0008_launch.sql) → [0009_inventory_knowledge.sql](../../drizzle/0009_inventory_knowledge.sql) → [0010_loyalty.sql](../../drizzle/0010_loyalty.sql)。

- ✅ 全新库顺序应用成功（Node 与本地 D1）。0008 新增列均带 `DEFAULT`（`mode='trial'`、`preorder_json='[]'`、`discount_fils=0` 等），对已有行兼容；0008 的部分唯一索引只覆盖 `mode='live'` 的 reviewed/completed 行，历史 trial 数据不会冲突。
- ✅ 重放失败（见 §1.3）；`CREATE TRIGGER IF NOT EXISTS` 意味着**已存在触发器不会因重跑而更新定义**，改触发器必须新写 drop+create 迁移。没有 down 迁移、没有 `drizzle/meta`、没有 schema 源文件。
- 🔶 只能前进：回滚依赖 D1 Time Travel/备份或写补偿迁移。部署顺序应为“先迁移、后部署新 Worker”（新代码依赖新列）；若新 Worker 先上线会直接报缺列。
- ⬜ D1 与外键/触发器的交互、D1 对 `json_each`/`json_extract` 和部分唯一索引的生产行为、并发下触发器是否等价于测试，尚未在生产验证（本地 D1 已验证迁移与库存触发器可执行）。
- 测试通过 `readdirSync('drizzle').sort()` 建库，不校验“生产已应用到哪一版”；测试通过不代表生产 schema 与迁移一致。

## 2. 测试审计

### 2.1 运行结果（✅ 已验证）

环境：macOS，Node `v24.13.0`（`node:sqlite` 仍打印 ExperimentalWarning），仓库根目录执行 README 的命令（[README.md:15](../../README.md#L15)）。6/6 PASS，全部在内存库中完成，无云端/网络调用（测试中无真实 `fetch`；Telegram 均为 mock）：

| 测试 | 结果 | 主要断言 |
|---|---|---|
| [launch-test.mjs:60](../../tests/launch-test.mjs#L60) | PASS | live 门槛/权限、价格库存、支付限制、trial/live 隔离、真实收款/退款、重复单、完成前必须收款、CRM/consent、桌位冲突、库存原子增减、陈旧商品、日财务、积分、退款反向、一单一评、优惠券与次数上限 |
| [operations-test.mjs:34](../../tests/operations-test.mjs#L34) | PASS | 订单/预约持久化、服务端计价、员工权限与 kitchen 字段裁剪、支付偏好与支付状态分离、幂等、访客隔离、状态机、历史、取消、funnel |
| [qing-ai-test.mjs:22](../../tests/qing-ai-test.mjs#L22) | PASS | 20 次/用户、150 次/日、去重、供应商失败、token 用量、员工指标权限 |
| [qing-knowledge-test.mjs:28](../../tests/qing-knowledge-test.mjs#L28) | PASS | owner-only 上传/下载、草稿/发布隔离、旧 revision 409、发布检索注入、下架 |
| [sandbox-payments-test.mjs:33](../../tests/sandbox-payments-test.mjs#L33) | PASS | 报价 15 分钟过期、复用、访客隔离、员工权限、模拟回执/告警/审计、真实资金不变 |
| [staff-test.mjs:32](../../tests/staff-test.mjs#L32) | PASS | 仅频道 creator 可 bootstrap、浏览器绑定审批、禁止提权、角色/成员管理、kitchen 不能进 marketing/admin、禁用即撤销会话、登出 |

### 2.2 模拟方式与“证明了什么/不能证明什么”

- D1：每个测试用 `node:sqlite` `DatabaseSync(':memory:')` + 自写 `prepare/bind/first/all/run` 包装（如 [launch-test.mjs:8-10](../../tests/launch-test.mjs#L8-L10)、[operations-test.mjs:5-7](../../tests/operations-test.mjs#L5-L7)）；只有 [qing-knowledge-test.mjs:8](../../tests/qing-knowledge-test.mjs#L8) 额外模拟 `batch()`（用 `BEGIN/COMMIT`）。D1 的真实 `batch` 事务/限制未验证。
- R2：`Map` 模拟 `put/get/delete`（[qing-knowledge-test.mjs:9](../../tests/qing-knowledge-test.mjs#L9)）；未验证真实 R2 权限、大小、元数据、删除与私有访问。
- Telegram：注入 `ctx.tg` 假实现，`sendMessage` 捕获消息、`getChatMember` 返回预设状态（[operations-test.mjs:13](../../tests/operations-test.mjs#L13)、[staff-test.mjs:10](../../tests/staff-test.mjs#L10)）；未验证真实 Bot API、频道权限、webhook 回调签名。
- AI：`qingAsk(..., call=mockFetch)` 注入；测试通过 `QING_AI_BASE_URL` 指定 OpenAI 兼容 API 地址，运行时要求 HTTPS，不再将供应商域名写死在代码中。
- 身份：除 staff 挑战流程外，测试通过 `x-id` / `X-Test-Identity` 直接注入 `ctx.session`/`ctx.staffSession`（[launch-test.mjs:11](../../tests/launch-test.mjs#L11)、[operations-test.mjs:13](../../tests/operations-test.mjs#L13)）→ **绕过真实 Telegram initData 验签、HttpOnly cookie、24h/12h 过期、CSRF Origin 校验**。`verifyInit` 虽然在 [index.js:101](../../dist/server/index.js#L101) 导出，但没有测试 import 它；`grep` 确认 `tests/` 无任何 `dist/server/index` 引用。
- 站点常量：测试硬编码生产域名、`HUPANDDUBAI`、`hupan976bot`（[launch-test.mjs:11](../../tests/launch-test.mjs#L11)、[operations-test.mjs:10](../../tests/operations-test.mjs#L10)、[staff-test.mjs:8-9](../../tests/staff-test.mjs#L8-L9)），本身不做网络请求；换域名需同步改测试。

**能证明**：迁移顺序可执行；数据触发器在 SQLite 语义下满足库存/优惠券/收款/退款/积分等关键不变量；应用层角色权限、状态机、幂等、数据隔离、AI 配额、知识发布与检索在给定模块内按设计运行。
**不能证明**：Worker 路由与 HTTP 中间件（Origin、登录、webhook、setup）；真实 Telegram initData 签名与 freshness；真实 D1 事务/并发和查询限制；真实 R2/Telegram/AI 网络；静态资产/HTML 路由；`wrangler` 配置与部署；生产数据；浏览器端交互与 XSS；任何性能/容量。

### 2.3 建议补的关键测试（按优先级）

1. **Worker 入口/鉴权**：`verifyInit` 的合法/篡改/过期/重复 key 测试；`/api/telegram/login` 发 cookie、`/api/telegram/session` 读取、24h 过期；webhook 缺/错 secret、`allowed_updates`；`/api/telegram/setup` 的 Bearer 与 `getMe` 校验；路由到 `ASSETS`。当前完全空白。
2. **真实 D1 集成**：CI 中用 Wrangler 本地 D1 执行 0000–0010，并重复 §1.3 的触发器/约束断言（测试发现与本地 D1 一致）；补充并发（同时下两单抢最后库存、同桌前一时段、优惠券并发次数）与 `batch` 失败回滚。
3. **取消/退款业务规则**：`preparing/ready` 取消的库存处理；`submitted`→`reviewed`→`cancelled` 的库存；部分退款是否支持；退款后等级/CRM spent/评价/积分的一致性；live 订单取消与退款顺序。
4. **R2/知识**：超过 8MB、非法后缀、上传失败回滚、替换后旧文件删除、owner 以外访问、chunk 发布失败、revision 竞争、200 篇上限、检索上限与长文本。
5. **营销/通知**：频道权限缺失、发送失败→`review` 不自动重试、重复点击幂等、`marketing` 角色、通知 opt-out/禁用跳过、`unconfirmed` 状态、PII 不进入消息；这些目前仅有零散断言。
6. **本地/CI 基础**：迁移基线测试（见 §5.3）、`wrangler deploy --dry-run`、密钥扫描、客户端 Playwright 冒烟（至少 `/`、`/operations`、`/launch`、`/staff-login` 加载与登录重定向）。
7. **辅助约束**：多 owner 写入应失败（若加唯一索引）；直接 SQL 注入非法状态应失败（若加 CHECK）；知识 history 上限；staff 会话过期/挑战重放；公开 funnel 限流。

### 2.4 本地可复现方案（云服务缺失时）——含本次实际验证到哪一步

**已验证（✅）**：在 `/tmp` 的仓库副本中，使用 `wrangler@4.177.0`（`npm_config_cache=/tmp/hupan-npm-cache` 安装，规避本机 npm 缓存权限问题）完成：补 `name` + `migrations_dir`；本地 D1 一次应用 0000–0010；`wrangler dev` 静态页 `/`、`/operations` 200；`/api/commerce/catalog` 读到刚写入的 live 设置/商品；`.dev.vars` 被读取（`/api/telegram/config` → `configured:true`）；以 `http://127.0.0.1:8793` 为 Origin 的 POST 因 SITE 硬编码返回 `403 origin`；以生产 Origin 请求则进入鉴权返回 `401 telegram_login_required`。**未验证**：从干净目录运行（本次先跑了迁移）、真实 Telegram 登录、真实 R2、浏览器端流程。

最小步骤（保持现有仓库结构；以下新增文件由接手者决定是否落入仓库）：

1. 准备 Node 24（`node --version` 应为 v24；`node:sqlite` 需要）和 Wrangler 固定版本（本次 4.177.0）。建议在仓库根新增 `package.json`：
   ```json
   {
     "name": "hupan-digital-dining",
     "private": true,
     "type": "module",
     "scripts": {
       "test": "for f in tests/*.mjs; do node \"$f\" || exit 1; done",
       "db:migrate:local": "wrangler d1 migrations apply hupan --local --config dist/server/wrangler.json",
       "dev": "wrangler dev --local --config dist/server/wrangler.json",
       "deploy:dry": "wrangler deploy --dry-run --config dist/server/wrangler.json"
     },
     "devDependencies": { "wrangler": "4.177.0" }
   }
   ```
   安装：`npm_config_cache=/tmp/hupan-npm-cache npm install`（若默认缓存报权限错，保持该环境变量）。本次未修改仓库去添加此文件；实际验证是把 Wrangler 4.177.0 装在 `/tmp/hupan-local`、用等效命令完成的，package.json 脚本未逐条执行。
2. 在 [wrangler.json](../../dist/server/wrangler.json) 中补两项（本地有效值）：顶层 `"name": "hupan-local"`；在 `d1_databases[0]` 中加 `"migrations_dir": "../../drizzle"`（相对配置文件目录）。`main`/`assets.directory` 保持相对配置目录不变。本次用 Wrangler 4.177.0 验证：不补 `name` 时 `deploy --dry-run` 直接失败；补 `name` 后 dry-run 成功、读 269 个资产、绑定 DB/KB_FILES/ASSETS；不补 `migrations_dir` 时 `migrations list` 报找不到 `dist/server/migrations`。
3. 在 `dist/server/.dev.vars` 配置本地变量（此位置经实测会被 `--config dist/server/wrangler.json` 从仓库根运行时读取；`.gitignore` 已忽略 `.dev.vars`）。从 [.env.example](../../.env.example) 复制 8 个 key，再按需加 `QING_AI_PROBE`，全部填本地假值；本地测试不需要真实 Bot/AI。不要提交 `.dev.vars`。
4. 本地建库并一次跑完 0000–0010：
   ```bash
   npm_config_cache=/tmp/hupan-npm-cache npx wrangler d1 migrations apply hupan --local --config dist/server/wrangler.json
   ```
   本次在 `dist/server` 目录执行同一命令，11 个迁移全部 ✅，Wrangler 自动建 `d1_migrations`；本地不需要显式 `d1 create`。从仓库根用 `--config dist/server/wrangler.json` 的 `migrations list` 与 `deploy --dry-run` 也已验证可定位同一配置/状态目录；`apply` 本身只在 `dist/server` 目录实测过。本地状态在 `dist/server/.wrangler/state/v3/`（gitignored）。随后用 `wrangler d1 execute hupan --local --command "SELECT count(*) FROM sqlite_master WHERE type='trigger';"` 可查得 12；`tables`（含 `d1_migrations`）27、显式索引 15。**不要在本地重跑 0008–0010**：本地 D1 实测也报 `duplicate column name: mode`。
5. 启动：`npm run dev`（即 `wrangler dev --local --config dist/server/wrangler.json`）。本次验证 `http://127.0.0.1:8793/` 200（标题 HU PAN）、`/operations` 200、`/api/commerce/catalog` 正常读 D1、`.dev.vars` 生效。
6. 本地跑测试：`npm test` 或 README 的循环命令；均无需云服务。
7. **浏览器端限制**：当前 SITE 写死在编译产物，`localhost` 的浏览器 POST 会被 `403 origin` 拒绝（本次已实测），因此“点一遍前端下单”不可行。临时验证应复制仓库到临时目录，把临时副本的 [index.js:9](../../dist/server/index.js#L9) 改成 `http://127.0.0.1:<port>`（不要提交）；或将 `SITE` 改为环境变量（推荐，需源码/构建或决定性补丁）。真实 Telegram 登录仍需测试 Bot；纯 API 回归可继续用 curl 带生产 Origin + 自造 cookie，但会绕过真实登录。
8. 提醒：`wrangler dev` 在本审计沙箱中因写 `~/Library/Preferences/.wrangler` 报 EPERM，改用 `HOME=/tmp/...` 后成功；这是本机/沙箱权限问题，不是项目问题。勿把 `.wrangler/`、`.dev.vars` 提交。

## 3. 部署与运行时

### 3.1 `dist/server/wrangler.json` 现状

| 配置（证据） | 现状 | 评估 |
|---|---|---|
| `main` [wrangler.json:2](../../dist/server/wrangler.json#L2) | `"index.js"`，相对配置目录 | ✅ 相对路径正确；`import` 模块方式在 Wrangler 4.177.0 dry-run 可打包 |
| `name` | **缺失** | ✅ 实测 `deploy --dry-run` 报错“You need to provide the name of your worker”；官方文档也将 `name/main/compatibility_date` 列为最低必需（[Wrangler 配置](https://developers.cloudflare.com/workers/wrangler/configuration/)）。必须补 |
| `compatibility_date` [wrangler.json:3](../../dist/server/wrangler.json#L3) | `2026-12-01` | 🔶 审计日 2026-12-26 已过，可用；但需固定较新的 Wrangler；低版本可能不认识该日期。建议提交时更新到部署当日并锁 Wrangler |
| `assets` [wrangler.json:4-8](../../dist/server/wrangler.json#L4-L8) | `directory: ../client`、`binding: ASSETS`、`run_worker_first: true` | ✅ dry-run 读取 269 个文件；`/operations` 在本次 `wrangler dev` 实测 200（Static Assets 默认自动补 `.html`，`/staff-login`/`/launch` 按同一行为推断）；所有请求先过 Worker，再落 `ASSETS.fetch` [index.js:97-98](../../dist/server/index.js#L97-L98) |
| D1 [wrangler.json:9-15](../../dist/server/wrangler.json#L9-L15) | binding `DB`、库名 `hupan`、`database_id: 000…0` | ✅ 占位 UUID 可本地运行，**不能用于生产**；README 要求替换 [README.md:16](../../README.md#L16)；缺 `migrations_dir`（本次实测发现） |
| R2 [wrangler.json:16-21](../../dist/server/wrangler.json#L16-L21) | binding `KB_FILES`、bucket `hupan-knowledge` | 需真实创建且**不公开**；同 prefix 存放知识库原件与产品图（`knowledge/`、`product/`）；无预览/多环境 bucket；无版本控制/生命周期配置 |
| 环境/路由/可观测 | 无 `env.dev/staging/prod`、无 `routes`/自定义域、无 `workers_dev`、无 `account_id`、无 `vars`、无 `observability`/日志告警、无 `compatibility_flags` | 无法将 dev/staging/prod 分离；未声明 SITE（硬编码）；上线无监控/告警；无自定义域名配置。均需补（见 §3.4） |

### 3.2 硬编码与可配置性

| 项 | 证据 | 影响 |
|---|---|---|
| **SITE** | [index.js:9](../../dist/server/index.js#L9)（`SITE`）并被注入所有 handler | 换域名必须改编译产物；本地/预发/生产只能共享同一站点，否则浏览器 POST 全部 `403 origin`；Telegram 菜单、webhook、消息按钮、`/staff-login` 链接都指向旧域名。**最高优先级部署阻塞** |
| 频道 | 生产由环境 `TELEGRAM_CHANNEL`，格式 `@username` 校验（[staff.js:1](../../dist/server/staff.js#L1)、[marketing.js:2-3](../../dist/server/marketing.js#L2-L3)）；测试写死 `@HUPANDDUBAI` | 频道是 owner bootstrap 与营销的前置；换频道需同步 Bot 权限与 `TELEGRAM_CHANNEL` |
| Bot 用户名 | 环境 `TELEGRAM_BOT_USERNAME`；测试写死 `hupan976bot` | 公开信息；换 bot 需重配 webhook/menu、并改测试 |
| AI 提供商 | 从 `QING_AI_BASE_URL` 读取，要求 HTTPS，另需配置模型名和密钥 | OpenAI 兼容 API 服务商由运行环境配置 |
| 数据库/R2 命名 | `hupan` / `hupan-knowledge` 写在配置；绑定名 `DB`/`KB_FILES` 写在代码 | 更换资源要改配置；多环境需独立资源 |
| 营销素材白名单 | `IMAGES` 固定 6 个文件名（[marketing.js:4](../../dist/server/marketing.js#L4)）；消息图片 URL = `SITE+/assets/`（[marketing.js:83](../../dist/server/marketing.js#L83)） | 新增素材需改代码；素材/域名耦合 |
| 商品图片 | `safeProduct` 只接受 UUID 文件名 jpg/png/webp（[launch.js:14](../../dist/server/launch.js#L14)）；R2 `product/` 下公开读取 [launch.js:20](../../dist/server/launch.js#L20) | 依赖 R2；上传/删除接口只有 `/launch` owner；无 CDN 缓存失效策略 |
| 直播/支付限制 | live 时 delivery 禁用（[operations.js:49](../../dist/server/operations.js#L49)）；USDT 仅 trial（[sandbox-payments.js:25](../../dist/server/sandbox-payments.js#L25)）；live 收款仅 cash/card（[launch.js:26](../../dist/server/launch.js#L26)、[0008:13](../../drizzle/0008_launch.sql#L13)） | 与 README/LAUNCH 声明一致；上真实配送/链上支付需新功能 |
| 公开参考 URL | README 的 live 地址 [README.md:18](../../README.md#L18)；客户端引用 dubairen/visitbeijing/metmuseum/央行链接（[app.js:117-137](../../dist/client/app.js#L117-L137)） | 新的部署需决定是否保留旧 live 引用；外部内容引用需核对版权/准确性 |

### 3.3 Secrets 与 `.env.example`

代码实际读取的环境/binding（`grep` 核对）：`DB`、`KB_FILES`、`ASSETS`（绑定）；`TELEGRAM_BOT_TOKEN`、`TELEGRAM_BOT_USERNAME`、`TELEGRAM_WEBHOOK_SECRET`、`TELEGRAM_SETUP_SECRET`、`TELEGRAM_CHANNEL`；`QING_AI_BASE_URL`、`QING_AI_MODEL`、`QING_AI_KEY`；`QING_AI_PROBE`。

- [.env.example:1-9](../../.env.example#L1-L9) 覆盖 8 个；**缺 `QING_AI_PROBE`**（代码在 [qing-ai.js:36-44](../../dist/server/qing-ai.js#L36-L44) 使用，TELEGRAM 文档 [TELEGRAM.md:28](../../TELEGRAM.md#L28) 提到但示例未列）。
- 没有 `SITE` 环境变量；没有 `.dev.vars.example`；`.env.example` 未区分 secret 与普通变量；未说明本地应放 `.dev.vars`。
- 必需性：`configured()` 需 Bot token/username/webhook secret 三者 [index.js:18](../../dist/server/index.js#L18)；AI 需 key/model/严格 base URL [qing-ai.js:8](../../dist/server/qing-ai.js#L8)；**owner bootstrap 依赖 `TELEGRAM_CHANNEL`**（无频道 → `mayOpenStaff` 对新用户为 false [staff.js:42-44](../../dist/server/staff.js#L42-L44)），没有频道时必须手工 seed owner 或先配频道。
- `.gitignore` 已忽略 `.env`、`.env.*`、`.dev.vars`、`.dev.vars.*`（[.gitignore:1-12](../../.gitignore#L1-L12)）；仓库无 `.env`/`.dev.vars`（已核实）。
- 轮换注意：`TELEGRAM_BOT_TOKEN` 同时是访客会话 HMAC 密钥（[index.js:28-30](../../dist/server/index.js#L28-L30)），轮换会使全部访客会话失效；webhook secret 在 `/api/telegram/setup` 时提交给 Telegram，轮换后必须重跑 setup，否则 webhook 全部被拒；`QING_AI_PROBE` 是一次性短效秘密，部署后应按文档移除；`TELEGRAM_SETUP_SECRET` 轮换只需更新 Worker。
- 生产密钥用 `wrangler secret put` 或托管平台 secret store，切勿进 Git。README [README.md:16](../../README.md#L16) 与 TELEGRAM [TELEGRAM.md:2-3](../../TELEGRAM.md#L3) 已说明，但配置项清单需补全。

### 3.4 从零搭建 dev / staging / prod

**先决条件**：Cloudflare 账号（建议 Workers Paid，以获得 30 天 Time Travel）、D1、私有 R2、自定义域（自定义域 + 证书）、向 Cloudflare 注册的域名/zone、GitHub 仓库及 CI、Telegram Bot/频道、AI 供应商账号。**不要在运行 `wrangler d1 migrations apply --remote` 前没有备份/快照**。

环境拆分要点：每个环境独立 Worker 名、D1 库、R2 bucket、**独立 Telegram Bot**（一个 Bot 只能有一个 webhook，staging 用生产 Bot 会劫持生产流量）与独立频道/测试频道、独立 AI key、独立 SITE/域名。当前 SITE 硬编码导致“同一产物多环境”不成立，必须先做 `SITE` 环境变量化（或每个环境分别打补丁），否则 staging/dev 的浏览器 POST 和 Telegram 链接无法工作。**这是修复第一优先级**（源码缺失时可对 dist 做受控补丁，但应争取源码）。

逐环境步骤：

1. 建 D1（如 `hupan-prod`、`hupan-staging`）、R2（`hupan-prod-knowledge`、`hupan-staging-knowledge`，保持私有），记录 `database_id`；建 Bot（BotFather），取得 token；建/指定频道并授予 Bot 管理员（发消息、编辑消息/置顶、`can_post_messages`）；在 BotFather 开启 Main Mini App。
2. 固定 Wrangler 版本（本次验证 4.177.0；建议 package.json + lockfile + CI 同版本），补 `wrangler.json`：`name`、真实 `database_id`、`migrations_dir`、R2 bucket、`vars`（至少 SITE；可选 TELEGRAM_BOT_USERNAME/CHANNEL/QING_AI_BASE_URL/MODEL）、`env` 分环境、`routes`/自定义域、`observability`、`workers_dev` 策略；建议加 `account_id`。
3. 设置 secrets：`TELEGRAM_BOT_TOKEN`、`TELEGRAM_WEBHOOK_SECRET`、`TELEGRAM_SETUP_SECRET`；`QING_AI_KEY`；`QING_AI_PROBE` 仅在需要时临时设置；若把 channel/AI base 放 vars，也需在对应环境配置。
4. 先 staging：备份/建库 → `wrangler d1 migrations apply <db> --remote`（首次空库；确认目标库名，注意不要用错 binding）→ 校验 26 表/15 索引/12 触发器 → 部署 → 按 §3.5 手动步骤验证 Telegram/订单/退款/知识/AI probe → 通过后才上 prod。
5. 生产：同样顺序，先备份/快照，迁移前确认 `d1_migrations` 状态；首次全新库可全量应用；已有库按 §5.3 做基线；`wrangler deploy --dry-run` 后 `wrangler deploy`；验证自定义域与 SITE 一致、旧域名重定向/关停计划。
6. 部署后检查：`/api/telegram/config`（configured username/channel）、`/api/commerce/catalog`、私有 R2 是否可匿名访问、D1 读写、`getWebhookInfo`、Bot 菜单、owner 登录、通知测试、财务收款/退款、知识上传/发布、AI 用量页。
7. 本地：用 §2.4；staging 账号/令牌与生产隔离；`.dev.vars` 不入库。

### 3.5 部署后 Manual Steps（清单）

- [ ] **D1 迁移**：确认目标库，按顺序应用/基线（§5.3）；验证表/索引/触发器数量与 `d1_migrations`；严禁重跑 0008–0010。迁移与部署顺序：先迁移后部署。
- [ ] **初始业务数据**：迁移不包含任何 seed。`restaurant_settings`/`restaurant_products`/`loyalty_settings`/`restaurant_coupons` 初始为空；trial 菜单来自 [catalog.js](../../dist/server/catalog.js) 的 10 个示例商品，**live 菜单必须 owner 在 `/launch` 逐项创建并通过审核**（[launch.js:12](../../dist/server/launch.js#L12)、[launch.js:33](../../dist/server/launch.js#L33)）；上传商品图到 R2；配置营业时间/桌位/政策（`live` 门槛要求 approved、桌位、双语政策、至少一个 active+approved 商品）。
- [ ] **Telegram Bot**：设置 secrets → 部署 → 以 `Authorization: Bearer <TELEGRAM_SETUP_SECRET>` POST `/api/telegram/setup`（验证 `getMe`、`setWebhook`、`allowed_updates` 含 `callback_query`、菜单按钮、命令、`getWebhookInfo`；[index.js:58-68](../../dist/server/index.js#L58-L68)）；确认 webhook 指向本环境 SITE；频道加 Bot 管理员；频道 `getChatMember` 可读。
- [ ] **Owner bootstrap**：首任 owner 必须满足“尚无 owner + 频道 creator”或手工 seed；在 `/staff-login` 发起挑战、在 Bot 私聊 `/start staff_<id>` 后点“批准”；之后用 `/api/staff/members` 加员工（owner/manager/cashier/kitchen/marketing）；在 Telegram 中 `/whoami` 取员工 ID；员工需先启动 Bot 才能收提醒。
- [ ] **提醒**：owner 默认订阅；manager/cashier 需 opt-in；发送测试通知；确认消息只含单号/摘要/未收款，不含姓名/电话/地址（[operations.js:131-136](../../dist/server/operations.js#L131-L136)、[notifications.js:16-28](../../dist/server/notifications.js#L16-L28)）。
- [ ] **渠道导航/营销**：`/admin` → 营销；需 Bot 具备频道发帖/编辑权限、Bot 开启 Main Mini App、频道授权；首次发布导航/活动会真实发消息，先用测试频道；发送不确定时状态为 `review`，**不要自动重试**（[marketing.js:85-89](../../dist/server/marketing.js#L85-L89)）。
- [ ] **Qingci AI**：配置 base/model/key；跑一次性 `QING_AI_PROBE`（设置短效 token|expiry → POST `/api/qingci/probe` → 检查 usage → 移除探针）；确认 20/日/用户、150/日全局、700 tokens；核对供应商数据处理条款。
- [ ] **知识中心**：owner 在 `/operations` 上传/发布；确认 R2 私有；发布前检查是否含 PII/密钥/机密；确认检索只取已发布版。
- [ ] **Live 切换**：owner 在 `/launch` 勾选 `live+approved`，确认桌位、时间、双语政策、商品审核/图片；先做内部 live 测试单（自取/堂食 cash/card），完成收款→完成→退款全链路；确认 delivery/USDT 在 live 下按设计拒绝。上线后保留回切 `live=false` 的操作手册。
- [ ] **域名/静态**：自定义域与 SITE 一致；旧 `chatgpt.site` 域名是否停用/重定向；`/operations`、`/launch`、`/staff-login` 可达；`/assets` 资源正确；视频 `hu-pan.mp4` 缺失需补授权素材（见 §4.3）。
- [ ] **备份/监控/安全**：录 Time Travel bookmark、配置定期 `d1 export` 到站外、R2 versioning/备份；开启可观测与错误告警；确认 Cloudflare 账号 2FA、最小权限 token、人员离场撤销；记录并轮换共享过的密钥（[LAUNCH.md:9](../../LAUNCH.md#L9)）。

## 4. 仓库 / 交接维护性

### 4.1 Git 历史、远程与可追溯性（✅ 已核实）

- 仅 2 个 commit：`f5ff5fd`（Initial commit，只有 README，2 行）与 `0a98760`（Release HU PAN V22 public source，一次性加入 298 个文件；加入日期与仓库创建同日）。无 tag、无其他分支；所有 refs 指向 `0a98760`。`git rev-list --count HEAD`=2；`git ls-tree` 列出 298 个文件。两次 commit 作者/提交者均为 `web3688 <eth***@gmail.com>`（个人邮箱；提交元数据含 PII）。
- 远程：`upstream=https://github.com/vic-web3/hupan-digital-dining.git`，`origin=https://github.com/bvibsIACUSBCIU/hupan-digital-dining.git`。审计时 `git ls-remote` 两者 `main` 均为 `0a98760`。GitHub API 显示两者均 **public、非 fork、无 license**；upstream 创建于 2026-12-26T07:12Z，origin 创建于 2026-12-26T10:32Z（相差约 3 小时，内容相同）。本地 reflog：18:22 从 upstream clone，18:33 向 origin push；当前 `main` 跟踪 `origin/main`。
- 结论/含义：这只有“公开 release 快照”，**不是开发历史**；release 前的设计、评审、测试、供应商/素材来源、密钥轮换记录、生产配置全部不可追溯。**Lead 补充只读核对（2026-12-26）**：线上 `/app.js?v=22` 与仓库 `dist/client/app.js` 字节一致；`/api/telegram/config` 返回 `configured:true`、bot `hupan976bot`、channel `@HUPANDDUBAI`；`/api/commerce/catalog` 返回 `live:false`、10 个商品；线上 `/assets/hu-pan.mp4` 返回 HTTP 200，而本仓库没有该文件（网络抖动，仅一次成功核验；生产 D1 数据仍未验证）。`origin` 更像是发布后的副本，需原团队确认 canonical；二者都是公开仓库，接手时不应默认 origin 为上游。建议保留 upstream 为 canonical、归档另一个、禁止在两者间双向推送；或正式 fork 并明确 PR 流程。
- 没有源码在公开可见的其他仓库中（检查了 `vic-web3` 与 `bvibsIACUSBCIU` 的公开仓库列表，仅此一个 HU PAN 项目）。原始 `src`/构建脚本/完整依赖**未随交接提供**，是否存在于私有仓库/供应商处需确认。无 tag/release 制品校验和；无法验证线上部署是否由该 commit 构建。

### 4.2 无 package.json / 无构建 / 无 CI / 无 lockfile 的维护影响

- 仓库根只有 `.env.example`、`.gitignore`、`LAUNCH.md`、`README.md`、`TELEGRAM.md`、`dist/`、`drizzle/`、`tests/`；`package.json`、`package-lock/pnpm-lock/yarn.lock`、`LICENSE`、`.github/` 均不存在（已用 `ls` 核对）。Node 版本要求只写在 [README.md:10](../../README.md#L10)。
- `dist/` 是唯一可执行的“源码”：无 `src/`、无 `.ts`、无 source map、无构建脚本/配置；[README.md:7-9](../../README.md#L7-L9) 将 `dist/server`、`dist/client` 列为产物。代码可读但无生成来源；任何修复都要直接改 dist，测试也只验证 dist。**不可重建、不能确认编译输入与产出一致**。
- 无依赖清单/锁文件：运行时 JS 无 npm 依赖（PDF.js 以 vendor 文件直接提交 [pdf.min.mjs](../../dist/client/vendor/pdfjs/pdf.min.mjs)，版本 `5.6.205`；前端还从 telegram.org 加载 WebApp 脚本 [index.html](../../dist/client/index.html)）；但 Wrangler 版本未锁定，部署工具链不可复现，PDF.js 等第三方更新/漏洞修复没有依赖管理流程。
- 无 CI/测试执行记录：本次审计前是否在发布前跑过测试无法证明（可从本次结果推测在 Node 24 下可通过，🔶）；没有 lint/类型检查/迁移校验/部署 dry-run/密钥扫描门禁。`tests/*.mjs` 不在任何自动化里。
- 无 schema 源文件（仅生成的 SQL，且无 `drizzle/meta`）：不能使用 `drizzle-kit generate` 继续演进；新迁移必须手写并维护顺序/兼容性。迁移与 schema 的权威性仅靠这些 SQL 文件。
- 无 CHANGELOG/版本标签（README 写 V22、LAUNCH 写 V21+V22、TELEGRAM 分 V16–V18）：版本对应关系需人工推断；无回滚制品库。建议建立 `CHANGELOG`、tag、release 制品校验和。
- 建议最低维护基线（接手后首要）：恢复/取得源码与构建；`package.json` + lockfile + 固定 Node/Wrangler；`npm test`/迁移本地验证/deploy dry-run/密钥扫描 CI；`.nvmrc`/`.node-version`；`LICENSE` 与第三方声明；把 dist 生成纳入构建并在 CI 验证可重建。

### 4.3 许可证、第三方素材、真实数据与 PII

- **许可**：GitHub API `license: null`；无顶层 `LICENSE`；README 明确“公开可见不等于开源许可，第三方依赖保留其许可”（[README.md:20](../../README.md#L20)）。因此默认保留所有权利；未经书面授权不得再分发/商用/衍生。需要店主/原团队提供书面授权范围（代码、素材、品牌名“HU PAN 湖畔”、文案、字体、AI 生成视频等）。
- **第三方**：PDF.js `5.6.205` 附 Apache-2.0 [LICENSE](../../dist/client/vendor/pdfjs/LICENSE)，CMap/字体另附 [LICENSE](../../dist/client/vendor/pdfjs/cmaps/LICENSE)、[LICENSE_FOXIT](../../dist/client/vendor/pdfjs/standard_fonts/LICENSE_FOXIT)、[LICENSE_LIBERATION](../../dist/client/vendor/pdfjs/standard_fonts/LICENSE_LIBERATION)；Telegram WebApp 脚本从 telegram.org 动态加载；客户端 [app.js:117-137](../../dist/client/app.js#L117-L137) 引用 dubairen、visitbeijing、metmuseum、UAE 央行等外部内容/链接，未见对这些内容的授权或转载许可说明，需法务核对引用方式（摘要/事实/图片）。
- **素材**：`dist/client/assets/README.md` 说明这是中性占位图，要求取得授权后替换生产照片/视频（[README.md:3](../../dist/client/assets/README.md#L3)）。实测 assets 目录 54 个条目（含 README.md）仅 3 个不同 SHA-256；抽查 `real-dining-room.jpg`、`real-chefs.jpg`、`tea-concept.jpg` 为同一张 640×400 米色空白占位图；全部视频缺失（`find -name '*.mp4'` 为 0），但 [app.js:199](../../dist/client/app.js#L199) 引用 `assets/hu-pan.mp4`（assets README 列了 `hu-pan.mp4`、`hupan-dusk.mp4`）→ 上线前必须替换为有授权素材并补视频，否则首屏视频为空。素材权利不明是做“生产上线”的阻塞项。
- **真实数据/PII**：仓库内无数据库文件（`.sqlite/.db/.csv/.xlsx/.docx` 均无），无真实客户资料；测试 PII 是占位（`TEST`、`0500000000`）。真实 PII 只可能在生产 D1/R2（未授权无法审计）：订单/预约含姓名、电话、地址、Telegram 用户名；`guest_preferences.notes` 可自由填写；`guest_reviews.comment` 可含 PII；知识库可能含机密文档。公开仓库还含生产 URL、Bot username、频道 handle、员工角色模型、API 结构（非密钥，但增加攻击面）及 commit 作者个人邮箱（PII）。
- **合规建议**：UAE PDPL/隐私政策需专业意见；当前只有 live 结算/预约处的“Restaurant terms & privacy”展示（政策文本来自 `/launch` 配置，[app.js:196](../../dist/client/app.js#L196) 附近），**没有独立隐私政策/保留期/数据主体请求流程**；营销同意只保存最新布尔值、无撤回历史；AI 对话会发送到外部供应商；数据驻留与跨境、数据删除、员工访问最小化需确认。live 正式上线前建议补隐私政策、DSR（导出/删除）、保留期、同意记录、供应商 DPA。

### 4.4 密钥泄露扫描（✅ 已做；不发布任何密钥内容）

- 扫描范围：当前树（排除 `dist/client/vendor`）+ 全部 2 个 commit 历史 + `.env*` 文件名；模式含 `sk-*`、`ghp_*`、`AKIA*`、`bot<id>:<token>`、私钥头、`Bearer <长串>`、`TELEGRAM_BOT_TOKEN=…`/`QING_AI_KEY=…` 等。**结果：未发现真实密钥/私钥/`.env` 文件**。仅见到测试占位：`Bearer test-only-secret`（[qing-ai-test.mjs:9](../../tests/qing-ai-test.mjs#L9)）、`QING_AI_KEY:'example'`（[qing-knowledge-test.mjs:9](../../tests/qing-knowledge-test.mjs#L9)）。`.env.example` 全为空值（[.env.example:1-9](../../.env.example#L1-L9)）。仓库无 `.env`/`.dev.vars`（find 结果仅 `.env.example`）。
- 限制（不可据此断言“历史永远安全”）：公开历史只有 2026-12-26 之后的 2 个 commit，发布前的开发/CI/PR 历史不在其中；无法检查 GitHub 删除的分支/PR、Cloudflare 仪表盘 secret、旧 live 站点、Telegram Bot/云账号；LAUNCH 明确提醒轮换曾共享过的密钥（[LAUNCH.md:9](../../LAUNCH.md#L9)）。**建议**：接手前由店主轮换全部生产密钥（Bot token、webhook/setup secret、AI key、Cloudflare API token），清理不再使用的、开启 2FA/最小权限，并在 CI 加 gitleaks 类扫描；发布历史若可取得，需重新审计。

## 5. 接手路线图

### 5.1 阻塞项与第一周动作

| 优先级 | 阻塞项 | 处理 | 责任方 |
|---|---|---|---|
| P0 | 没有 `name`/`migrations_dir`/真实 D1 id；无法部署、无法迁移 | 补 wrangler 配置；固定 Wrangler；按 §3.4 建环境；先 staging | 接手技术负责人 + 店主账号 |
| P0 | SITE 写死在编译产物，无源码/无构建 | 恢复原站源码或受控修改 dist 把 SITE 改为 `env.SITE`；同步测试/文档；建立构建与校验 | 原团队 + 接手方 |
| P0 | 生产库基线/数据归属不明 | 先做 §5.3 快照与基线；不重跑旧迁移；确认数据迁移/旧站数据 | 原团队 + 店主 |
| P0 | 授权/许可证/托管账号/域名/TG Bot/频道归属不明 | 取得书面授权与账号交接、轮换密钥；明确 canonical 仓库；确认 live 站点与域名走向 | 店主/原团队 |
| P1 | 审计/隐私/备份缺口 | 备份演练；审计配置变更；DSR/保留期/隐私政策；PII 可见范围 | 店主/法务/技术 |
| P1 | 测试与 CI 不足 | 补 §2.3 的 Worker 入口、真实 D1、并发、R2/Telegram 测试；CI 门禁 | 接手技术团队 |
| P2 | 素材缺失/占位、视频缺失、外部引用授权 | 换授权素材、补视频、法务审核 | 店主/设计 |
| P2 | 索引/约束/检索性能 | 按真实数据量与查询压测后补索引/CHECK/FTS | 接手技术团队 |

### 5.2 分阶段路线

- **阶段 0（接手 0–3 天，只读）**：确认 owner/账号/授权；取得生产快照与备份；列出所有密钥与 Webhook/频道/Bot/域名现状；冻结发布；确定 canonical 仓库与联系人；完成本报告未验证项清单。
- **阶段 1（1–2 周，staging）**：恢复源码/构建或受控 dist 补丁；`SITE` 环境化；补 `package.json`/lockfile/wrangler 固定/CI；补 `name`/`migrations_dir`/环境拆分/secrets 清单；建 staging D1/R2/Bot/频道；准备 §5.3 基线；补关键测试；部署 staging 并跑 §3.5 全清单。
- **阶段 2（上线前 1–2 周）**：数据迁移方案与演练（若需要）；隐私政策/DSR/保留期/审计；备份恢复演练；限流与监控告警；性能测试；owner/staff 培训与操作手册；经店主签字的 live checklist（商品/价格/时间/桌位/政策/频道/支付/配送状态）。
- **阶段 3（live 后）**：观察订单/收款/退款/库存/通知/失败率；每周备份抽检；每月 Wrangler/PDF.js/依赖安全更新；每季度恢复演练；变更走审计与回滚；持续记录未决业务规则。
- **发布流程建议**：PR + CI（Node 24 测试、本地 D1 迁移/触发器、deploy dry-run、gitleaks）→ staging 部署与迁移 → 迁移前备份（记录 bookmark/导出）→ 生产迁移（先迁移后 Worker）→ smoke（config/catalog/静态/登录/测试单）→ 若异常回滚 Worker 版本或用 Time Travel 恢复（见 §5.4）→ 记录变更审计。
- **备份/回滚建议**：见 §5.4；另需给 Telegram 设置保留手册（改 bot token 需重设 webhook；换 bot 会改菜单/会话）、给知识库/R2 配置版本化，给旧域名留重定向/关闭计划。

### 5.3 生产库接管：schema 快照、迁移确认与 baseline（未连生产，以下为执行方案）

**原则**：先只读、再备份、再决定“baseline 还是新迁移”；任何写操作先在恢复副本/staging 演练；`wrangler d1 migrations apply --remote` 不可在未确认 `d1_migrations` 前运行。

1. **只读盘点与快照**（先拿到 Cloudflare 只读/受限 token，记录操作人与时间）：
   - `wrangler d1 info <db-name>`（确认库、存储版本/Time Travel 支持）；`wrangler d1 time-travel info <db-name>` 记录当前 bookmark。
   - 创建站外安全备份：`wrangler d1 export <db-name> --remote --output=/secure/hupan-<UTC日期>.sql`（含 schema+data；另可 `--no-data` 得 schema 快照）。校验文件大小/hash，复制到与 Cloudflare 账号隔离的加密存储。
   - schema 快照（只读 SQL）：`wrangler d1 execute <db-name> --remote --json --command "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name;"`；逐表 `PRAGMA table_info(...)`、`PRAGMA foreign_key_list(...)`、`PRAGMA index_list(...)`。与 §1.1 的 26 表/15 显式索引/12 触发器/4 FK 及列清单逐项比对，保存 diff。
   - 数据概览：各表行数、最早/最晚 `created_at`、`d1_migrations` 内容、是否存在手工添加的列/触发器、`operation_events`/`actual_receipts` 等是否已有生产数据。不要导出/外传 PII 到测试环境；演练用脱敏副本。
2. **确认已应用到哪一版**：
   - `wrangler d1 migrations list <db-name> --remote`（看 pending）；`SELECT name, applied_at FROM d1_migrations ORDER BY id;`。
   - 本地验证的 `d1_migrations` 结构（Wrangler 4.177.0）：
     ```sql
     CREATE TABLE "d1_migrations"(
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       name TEXT UNIQUE,
       applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
     )
     ```
     本次记录的 name 是 `0000_campaigns.sql`…`0010_loyalty.sql`（相对 `migrations_dir`；若你改过 dir，生产记录的名字可能不同，需以生产实际为准）。
   - 判定矩阵：
     - **A. 11 行齐全 + schema 与 drizzle 一致** → 已完成；以后正常按 `d1_migrations` 增量；不要重跑。
     - **B. 无 `d1_migrations`/行缺失，但 schema 与 drizzle 完全一致** → 走 baseline（见第 4 步），不要执行 DDL。
     - **C. 有缺失/漂移（缺列、缺触发器、额外列、类型不同）** → 不做简单 baseline；按第 5 步写新迁移或重建。
3. **为什么不能直接重跑 0008**：0008 的 `ALTER TABLE guest_orders ADD COLUMN mode` 在已有该列时立即报 `duplicate column name: mode`（✅ Node 与本地 D1 均复现）；0009 的 `preorder_json`/`reservation_id`、0010 的 `member`/`birthday_month` 同样不可重放；`CREATE TRIGGER IF NOT EXISTS` 不会更新已有定义。`migrations apply --remote` 只会跳过 `d1_migrations` 中已有的文件；若 bookkeeping 缺失，它会把 0000 起全部当未应用，最终在 0008 失败。即使 0000–0007 多数是 `IF NOT EXISTS`，**不要依赖失败时的部分执行/回滚行为**（本次未测失败事务性；D1 的迁移文件可能部分生效，需视为可能留下半成品/错误 bookkeeping）。此外 0008 在失败前还会执行 `CREATE TABLE IF NOT EXISTS`。因此：**先校验，再 baseline/新迁移**。
4. **推荐 baseline（B 场景）**：
   - 先在恢复副本上做同样检查；确认每个表/列/索引/触发器都匹配当前 11 个迁移。
   - 写审计记录：快照 hash、比对结果、执行人、时间；然后只插入缺失的迁移记录（按生产已有名字；若之前没有 `d1_migrations`，按 Wrangler 的 DDL 建表）。例如：
     ```sql
     INSERT OR IGNORE INTO d1_migrations (name) VALUES
       ('0000_campaigns.sql'),('0001_channel_navigation.sql'),('0002_operations.sql'),
       ('0003_staff_access.sql'),('0004_staff_notifications.sql'),('0005_sandbox_payments.sql'),
       ('0006_qing_usage.sql'),('0007_qing_knowledge.sql'),('0008_launch.sql'),
       ('0009_inventory_knowledge.sql'),('0010_loyalty.sql');
     ```
     只插入与“已确认存在的 schema”对应的文件；不要插入无法验证的。之后 `migrations list --remote` 应为“无待应用”，并再次校验 schema 未变。
   - 注意：不要在未确认列/触发器存在时 baseline；后续迁移 0011+ 必须在新库与生产都验证。
5. **漂移/C 场景**：不要修旧文件。选择：(a) 写新的前向迁移（如 `0011_*`），逐条显式加缺失列/触发器/索引，或按 SQLite 做法重建表；先在 `wrangler d1 export` 恢复副本上测试，再 staging，再生产；或 (b) 更稳妥的“新库重建”：新建 D1，空库应用 0000–0010，再用 `d1 export --no-schema`/分表导入数据（按 FK 顺序：guest_orders→…→actual_receipts→actual_refunds；保留 `d1_migrations` 不动），核对每表行数与关键聚合后切换 Worker binding。D1 目前不支持直接 clone/fork（Time Travel 文档），需导出/导入。
6. **`migrations apply --remote` 的风险**：作用对象是远程真实库；绑定名/库名用错会迁移错库（用数据库名而非仅 binding，并核对 account/project）；会执行所有 pending 文件；失败可能留下部分 schema/错误记录；没有自动迁移前备份；迁移后旧 Worker 可能不兼容新 schema（应先备份、再迁移、立即部署匹配 Worker）；TTL/锁与并发写入需要窗口；恢复依赖 Time Travel（Free 7 天/Paid 30 天，且恢复会**原地覆盖**全部数据，[D1 Time Travel 文档](https://developers.cloudflare.com/d1/reference/time-travel/)）。因此：staging 全流程演练 → 生产先记录 bookmark + 导出 → 在变更窗口执行 → 立即验证 → 出问题按 bookmark 恢复或前向修复。

（以上生产库步骤 ⬜ 未在真实生产执行；本地 D1 已验证迁移/重放失败、触发器可执行。）

### 5.4 备份 / 回滚

- **D1**：Time Travel 自动开启，Workers Free 7 天、Paid 30 天；恢复为原地覆盖且会取消在途查询，属于破坏性操作（官方文档）。每次迁移前记录 bookmark 并导出；导出文件放站外加密存储；定期（日/周）导出；每季度做恢复演练并记录 RPO/RTO。注意：恢复不会代替删除/合规保留策略。
- **R2**：目前无 bucket 版本化/生命周期/跨域复制配置。至少开启对象版本控制或定期同步知识库原件/产品图到站外；产品图可重传，知识库原件不可丢。
- **Worker**：保留每个版本的可回滚制品（当前只有 dist 与 git tag 计划）；用 Wrangler/Cloudflare 的部署版本回滚；回滚 Worker 时注意与 D1 schema 的兼容性（schema 无 down，故不能把“恢复旧 Worker”当作数据库回滚）。
- **迁移回滚**：无 down SQL；改错后要么前向补偿迁移，要么用 Time Travel/备份恢复整库。恢复前记录当前 bookmark 以支持“撤销恢复”。
- **Live 功能回滚**：owner 把 `/launch` 的 `live` 置回 false 可停止新 live 单，但不会自动处理已存在的 live 单/已收款；需要配套人工流程（继续履约/退款/记录）。trial 与 live 记录并存，不要删除历史。Telegram 侧回滚需考虑 webhook、Bot token 与频道消息（已发消息不能撤回至无痕）。
- **本次审计未验证**：真实 Time Travel 恢复、R2 版本化、Worker 版本回滚；请上线前演练。

### 5.5 需要向原团队 / 店主确认的问题

**账号与授权**
1. 原始源码、构建脚本、依赖锁、CI 配置在哪里？是否可交付完整私有仓库与构建产物校验和？是否有可用于 V22 的部署流水线？
2. 哪个仓库是 canonical（vic-web3 还是 bvibsIACUSBCIU）？谁有 GitHub/Cloudflare/域名/Telegram Bot/频道/AI 账号的 owner 权限？如何正式移交并轮换密钥？
3. 代码、文案、品牌“HU PAN 湖畔”、照片/视频、字体、第三方引用（dubairen/visitbeijing/metmuseum/央行等）的再分发/商用许可范围与合同；是否允许本项目以现名继续运营。
4. 旧 live 站点（`hupan-dining-vic.eth87666.chatgpt.site`）与 Cloudflare 新部署的关系：是停止、重定向还是数据迁移？旧站 D1/R2 数据如何导出/归属？
5. 生产 D1/R2 的账号、套餐、Time Travel 保留窗口、备份策略、是否已有数据及数据量；生产库是否严格等于这 11 个迁移（有无手工改表/手工触发器）？
6. 是否有曾泄露/共享过的密钥（LAUNCH 提到的“previously shared keys”），轮换是否已完成？

**业务与数据**
7. 店主的 Telegram ID / 频道（`TELEGRAM_CHANNEL`）、Bot（`hupan976bot`？）、Main Mini App 是否已配置；谁负责频道管理员权限与营销授权？测试 Bot/测试频道可用性？
8. 真实营业：营业时间、桌位、时段、可预订日期、政策双语文本、商品/价格/库存/图片、税费/服务费、币种、配送与自取规则、堂食桌位分配规则。
9. 忠诚度/优惠券/退款/评价规则：积分是否按含服务费/折扣后的总额；等级阈值与退款后等级；是否允许部分退款、多笔退款；退款后评价/积分处理；优惠券叠加/每人一次/取消后释放；准备后取消是否回补库存；这是当前实现的业务口径，需要店主签字。
10. 配送/USDT/支付：live 下明确禁用 delivery/USDT 是否可接受；未来真实支付/配送时间表；现金/刷卡对账、日结、税务/VAT、收据编号规则；fixed 3.6725 汇率仅用于 trial 的告知。
11. 隐私/合规：隐私政策、条款、数据保留期、DSR（查询/删除/导出）、营销同意记录、AI 对话数据出境/供应商 DPA、知识库中是否含客户 PII/机密；谁做数据保护负责人。
12. 现有生产数据中是否有真实客户订单/预约/评价；上线是否需保留/迁移；旧站是否在继续收单；切换窗口与通知客户方案。
13. 员工/权限：owner 初始账号、员工名单与角色、通知订阅人；是否允许 cashier 看到完整姓名/电话/地址；离职撤销流程；是否启用营销/知识中心。
14. 预算与 SLA：Cloudflare 账号费用、Workers Paid（30 天备份）、AI token 预算、监控/值班责任人、交接期支持与响应时限。

## 附录：本次审计的证据命令（摘要）

```text
node --version                                   → v24.13.0
for f in tests/*.mjs; do node "$f"; done         → 6/6 PASS（Node:sqlite ExperimentalWarning）
# 迁移/表数量（Node:sqlite 应用 0000–0010）
sqlite_master                                    → 26 tables, 15 explicit indexes, 12 triggers, 4 FKs
# 本地 D1（Wrangler 4.177.0，临时副本；原配置）
wrangler deploy --dry-run                        → ERROR: You need to provide the name of your worker
wrangler d1 migrations list hupan --local         → ERROR: No migrations present at dist/server/migrations
# 临时副本补 name + migrations_dir 后
wrangler deploy --dry-run                         → 读 269 个资产，绑定 DB/KB_FILES/ASSETS，成功
wrangler d1 migrations apply hupan --local        → 0000–0010 全部 ✅；d1_migrations 11 行
wrangler d1 execute ...                           → 27 tables（含 d1_migrations）, 12 triggers, 15 explicit indexes
wrangler d1 execute --file ../../drizzle/0008_launch.sql → duplicate column name: mode
wrangler dev --local --config ...                 → / 200、/operations 200、catalog 读 D1、.dev.vars 生效
curl POST origin=http://127.0.0.1:8793            → 403 {"error":"origin"}
curl POST origin=https://hupan-dining-vic...      → 401 {"error":"telegram_login_required"}
# Git / 远程
git rev-list --count HEAD → 2；release commit numstat → 298 files
git ls-remote origin/upstream                     → 0a98760（两者）
GitHub API repos                                  → public, fork=false, license=null；创建时间 07:12Z / 10:32Z
# 密钥扫描
grep 高信号模式（HEAD + 2 commits）               → 未发现真实密钥；.env.example 为空；仅测试占位
# 素材
assets 54 个文件、3 个不同 SHA-256；mp4 数量 0
```

外部参考（均于 2026-12-26 查阅）：[Cloudflare D1 迁移](https://developers.cloudflare.com/d1/reference/migrations/)（默认 `migrations/`、`migrations_dir`、`d1_migrations`）、[Wrangler 配置](https://developers.cloudflare.com/workers/wrangler/configuration/)（`name` 必填、`wrangler.json` 需 v3.91+）、[D1 Time Travel 与备份](https://developers.cloudflare.com/d1/reference/time-travel/)（Free 7 天/Paid 30 天、破坏性恢复）、[Static Assets HTML 处理](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/)（默认自动补 `.html`）。

**未验证清单（交接时必须补）**：生产 D1 实际 schema/数据/`d1_migrations`；真实 R2 访问控制；真实 Telegram initData/webhook/channel 权限；AI 供应商可用性与数据条款；旧 live 站内容与本仓库一致性；许可证/素材权利；真实 Worker 部署、自定义域、Time Travel/版本回滚；失败迁移的事务性（本地只验证了 0008 重放报错）。
