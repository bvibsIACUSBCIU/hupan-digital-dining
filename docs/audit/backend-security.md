# HU PAN 湖畔 · 后端/安全交接审计

> 本次 AI 维护已完成生产部署与真实调用验证，返回有效回复和供应商用量。旧 Worker 兼容日期不支持的 redirect error 模式已改为 manual，继续禁止自动跳转。临时探针密钥已删除。下文其余审计结论保留历史检查范围。

- **范围**：`dist/server`（11 个 JS 模块 + `wrangler.json`）、`drizzle/*.sql`、`tests/*.mjs`、README/LAUNCH/TELEGRAM 中的相关声明。
- **基线**：commit `0a98760`（V22）；审计日期 2026-12-26。
- **方法**：逐行阅读全部服务端代码；运行 `tests/*.mjs`（Node v24.13.0，6/6 PASS）；另用未落盘的临时脚本对 `verifyInit`、登录/会话 cookie、Telegram setup/navigation/webhook secret、Origin 校验做了合成探测。**未做**真实 Telegram、真实浏览器、真实 D1/R2、并发压测或生产配置验证。
- **仓库约束**：没有 `src/`、`package.json`、`tsconfig`、source map；`dist/server/*.js` 就是实际运行源码，测试直接 import dist。本次只写了本文件，未改动源码。
- **标记**：`[代码]` 代码可直接证明；`[测试]` 现有测试断言；`[手工]` 本次临时探测；`[推断]` 逻辑推导但未实测；`[未验证]` 缺少环境/数据，需接手后验证。

## 0. 结论摘要

- **P0：在本次可读代码和测试范围内未发现**无需认证即可读取/篡改订单、支付、知识库或员工权限的路径；未发现直接 SQL 注入或跨用户 IDOR。
- **P1-1（账号接管，需社会工程）**：员工/老板登录的 6 位校验码只用于“显示比对”，服务端从未校验；任何持有挑战的浏览器都可凭授权员工在 Telegram 里的一次点击获得其员工会话，首次 owner 认领走同一路径。见 §3。
- **P1-2（交接/部署级 P1，非直接漏洞）**：站点域名 `SITE`、D1 资源 ID、R2、机器人链接全部耦合在编译产物中且无源码；独立部署、换域名、复用旧机器人会直接触达旧站点/旧 webhook。见 §3。
- **主要 P2**：无频率限制（含优惠码枚举、公开埋点、员工挑战/通知刷量）；财务写入与“cashier 只读”文档冲突且 cashier 可见全部客户 PII；频道管理员承诺与实现不一致（`channelAccess` 为死代码）；访客会话不可撤销、owner 无转移/恢复；试运营配送仍收集真实地址；订单/状态审计事件与写入非原子；设置无版本且 `launch/settings` 的 Origin 校验只覆盖 POST；Telegram 调用无超时、外部发送状态无恢复入口；多种管理操作无审计。
- **架构上做得好的部分**：[测试] 核心金额/库存/优惠/预约/真实收款/沙盒隔离/积分/知识库草稿隔离/AI 配额/角色拒绝；[代码] 所有状态变更 POST 基本都有 `Origin` 或 bearer/webhook secret，访客会话与员工会话完全分离，通知与 kitchen 视图避免 PII，SQL 全参数化，表格名用白名单。
- **尚未验证**：真实 Telegram `initData` 验签与 Bot API、真实浏览器 Origin/SameSite/WebView、真实 D1 事务与并发、真实 R2 私有性、真实 AI provider、安全头/防点击劫持、生产密钥轮换与旧环境下线。见 §3.2。

---

## 1. 模块 / API 清单与路由分派

### 1.1 模块职责

| 模块 | 职责 | 关键出口 |
|---|---|---|
| `index.js` | Worker 入口；常量/JSON 响应、`verifyInit`、访客会话签发与验证、Telegram API 封装；**全局路由分派**；Telegram config/session/login/logout/setup/navigation/webhook；静态资源兜底 | `handler`、`verifyInit`（`index.js:101`） |
| `operations.js` | 顾客订单/预约/我的/取消/事件；员工运营总览、历史、状态机、通知 | `operations`、`quoteItems` |
| `launch.js` | 公开菜单/可订时段/商品图/顾客偏好；正式模式设置、商品与图片、真实收款与退款台账、CRM | `launchApi`、`menuCatalog`、`settings`、`inHours`、`safeProduct` |
| `staff.js` | 员工 challenge→批准→会话；owner 首次认领；员工增删改/禁用；矩阵 `rolePermissions`；Telegram 员工登录机器人回调 | `staffApi`、`staffSession`、`mayOpenStaff`、`permitted`、`staffBotStart`、`staffBotCallback` |
| `loyalty.js` | 访客会员/积分/优惠码校验/评价；owner/manager 查看与规则/券管理 | `loyaltyApi`、`checkCoupon` |
| `marketing.js` | 公开访问计数；owner/marketing 的频道状态、活动草稿/发布/删除、导航发布；频道权限/状态检查 | `marketing`、`publishNavigation`（`channelAccess` 未被调用） |
| `qing-ai.js` | 青瓷 AI：配额、知识检索、模型调用、使用量；部署探针；访客聊天；员工用量报表 | `qingApi`、`qingAsk` |
| `qing-knowledge.js` | owner 知识库：文档、文件、修订、草稿/发布/取消发布、检索 | `knowledgeApi`、`retrieveKnowledge` |
| `sandbox-payments.js` | 访客 USDT 沙盒发票/确认；员工沙盒台账 | `sandboxPayments` |
| `notifications.js` | 订单/预约事件到员工 Telegram 的幂等通知 | `queueAlert`、`alertEnabled` |
| `catalog.js` | 10 个内置示例菜品；无 DB 时的展示基线、AI 系统提示词基线 | `catalog` |
| `dist/server/wrangler.json` | Worker 入口、静态资源（`ASSETS`，`run_worker_first:true`）、D1 `DB`、R2 `KB_FILES` | 部署配置 |

依赖方向：`index` 引入全部 API；`operations`/`loyalty`/`launch`/`marketing`/`qing-ai`/`qing-knowledge`/`sandbox` 依赖 `staff.permitted` 或 `staffSession`；`operations`/`sandbox` 依赖 `notifications`；`qing-ai` 依赖 `launch.menuCatalog` 与 `qing-knowledge.retrieveKnowledge`。

### 1.2 路由分派顺序与兜底（`index.js:35-98`）

`index.js` 按下列顺序判断；先命中先处理：

1. `loyaltyApi`：`/api/operations/loyalty*`、`/api/commerce/loyalty|coupon|review`（`:35`）
2. `launchApi`：`/api/operations/launch/*`、`/api/commerce/catalog|availability|product-image|profile`（`:36`）
3. `qingApi`：`/api/qingci/*`、`/api/operations/qing-usage`（`:37`）
4. `knowledgeApi`：`/api/operations/knowledge` 或 `/api/operations/knowledge/*`（`:38`）
5. `staffApi`：`/api/staff/*`（`:39`）
6. `sandboxPayments`：`/api/commerce/sandbox-*`、`/api/operations/sandbox-payments`（`:40`）
7. `operations`：**兜底** `/api/commerce/*` 与 `/api/operations/*`（`:41`）——包含所有前面未匹配的 `/api/commerce/*`、`/api/operations/*`，因此这些未知路径会先要求访客/员工登录，再返回 404。
8. `marketing`：`/api/marketing/*`（`:42`）
9. `/api/telegram/config|session|logout|login|navigation|setup|webhook`（`:43-95`）
10. 其他 `/api/telegram/*` → 404（`:96`）
11. 非 API 或未匹配路径 → `ASSETS.fetch(r)`（`:97-98`）

关键点：

- 更具体的模块必须排在 `operations` 前；目前订单、发布、知识库、沙盒均为“先具体后兜底”，未发现路由前缀导致的越权绕过。`[代码]`
- `loyalty` 用 `startsWith('/api/operations/loyalty')`，会接住 `/api/operations/loyaltyXYZ`，再由 `loyaltyApi` 返回 404；不会落入 operations。`[代码]`
- `/api/operations/sandbox-payments` 是精确匹配，必须在 `operations` 前；当前顺序正确。`[代码]`
- 未知 `/api/*`（非 telegram）没有统一 API 404，而是进入静态资源；`/api/telegram/*` 例外。`[代码]`
- `index.js:100` 的全局 try/catch 将所有未处理异常变成 500 `request_failed`，不返回堆栈；模块内未捕获的 DB 错误不会泄露细节。`[代码]`
- `wrangler.json:6-7` 的 `run_worker_first:true` 保证 Worker 先拿到 API 再走静态资源；否则资产路由可能遮住 API。`[代码]`
- **现有测试没有任何用例 import `index.js`**，所以分派顺序、兜底与 Telegram 路由只有代码审计和本次手工探测，无自动化保护。`[测试][手工]`

### 1.3 路由清单

**A. 无会话 / 引导类 / 公开**

| 方法 & 路径 | 入口 | 鉴权/说明 | 职责 |
|---|---|---|---|
| `GET /api/commerce/catalog` | `launch.js:18` | 公开 | 试运营/正式菜单、价格、时段、配送参数 |
| `GET /api/commerce/availability` | `launch.js:19` | 公开 | 按时段/人数查询可订桌位（正式模式） |
| `GET /api/commerce/product-image?key=` | `launch.js:20` | 公开 | 从 `KB_FILES` 的 `product/` 前缀读商品图 |
| `POST /api/commerce/event` | `operations.js:37-40` | 公开 + Origin | 写漏斗事件（sid/event 白名单） |
| `POST /api/marketing/visit` | `marketing.js:51-54` | 公开 + Origin + DB | 已发布活动访问计数 +1 |
| `POST /api/staff/challenge` | `staff.js:63-69` | 公开 + Origin | 创建员工登录挑战，返回 code/URL，种 `hp_staff_challenge` cookie |
| `POST /api/staff/poll` | `staff.js:70-80` | 挑战 cookie + Origin | 查询批准状态；批准后消费挑战并签发员工会话 |
| `POST /api/staff/logout` | `staff.js:81-84` | Origin；不要求已登录 | 删除当前员工会话 token 并清 cookie |
| `GET /api/telegram/config` | `index.js:43` | 公开 | 返回 Telegram 是否已配置、bot 用户名、频道 |
| `GET /api/telegram/session` | `index.js:44` | 可选 cookie | 返回当前访客用户或 null |
| `POST /api/telegram/login` | `index.js:46-50` | Origin + Telegram initData | 验签并签发 24h `hp_tg` cookie |
| `POST /api/telegram/logout` | `index.js:45` | Origin | 清 `hp_tg` cookie（无服务端撤销） |
| `POST /api/telegram/setup` | `index.js:58-68` | `Authorization: Bearer TELEGRAM_SETUP_SECRET` | 验证 getMe，设置 webhook/menu/commands，返回状态 |
| `POST /api/telegram/navigation` | `index.js:51-57` | 同上 + `confirm:true` | 向频道发布带按钮的导航消息并置顶 |
| `POST /api/telegram/webhook` | `index.js:69-95` | `X-Telegram-Bot-Api-Secret-Token` | 处理 Telegram update（消息/回调查询） |
| `POST /api/qingci/probe` | `qing-ai.js:36-44` | `Authorization: Bearer QING_AI_PROBE`（短时、一次性） | 部署时 AI 连通性探针 |
| 其他路径 | `index.js:96-98` | 无 | 静态资源；`/api/telegram/*` 未知路径先 404 |

**B. 需要 Telegram 访客会话（`hp_tg`）**

| 方法 & 路径 | 入口 | 职责 / 关键约束 |
|---|---|---|
| `POST /api/commerce/orders` | `operations.js:44-63` | 下单；Telegram 会话、client_key 幂等、服务端定价、库存/优惠触发器 |
| `POST /api/commerce/reservations` | `operations.js:64-79` | 预约；同上；正式模式校验时段/桌型/未来时间 |
| `GET /api/commerce/my` | `operations.js:80-83` | 当前用户最近 100 条订单/预约；只返回脱敏后的顾客字段 |
| `POST /api/commerce/cancel` | `operations.js:84-88` | 仅能取消自己 `submitted` 的请求 |
| `GET/POST /api/commerce/profile` | `launch.js:21` | 营销同意/备注；GET 读、POST 写 |
| `GET/POST /api/commerce/loyalty` | `loyalty.js:8-11` | 会员资料/积分/等级；POST 仅在启用时 |
| `POST /api/commerce/coupon` | `loyalty.js:12` | 校验优惠码并返回折扣（不消费） |
| `POST /api/commerce/review` | `loyalty.js:13` | 已收款完成的正式订单评价一次 |
| `POST /api/qingci/chat` | `qing-ai.js:54-59` | AI 对话；Origin；body ≤6500；共享日配额 |
| `GET/POST /api/commerce/sandbox-payment` | `sandbox-payments.js:23-41` | 查询/创建模拟 USDT 发票；仅用户自己的 trial+delivery+usdt 订单 |
| `POST /api/commerce/sandbox-confirm` | `sandbox-payments.js:42-59` | 幂等模拟确认；不改变订单 `payment_status` |

**C. 需要员工会话（`hp_staff_session`）**（`operations.js` 对 `/api/operations/*` 的兜底要求员工登录；角色/权限见 §2）

| 方法 & 路径 | 入口 | 权限门槛 | 职责 |
|---|---|---|---|
| `GET /api/operations/overview` | `operations.js:92-108` | `operations` 或 `kitchen` | 全量顾客信息（kitchen 走裁剪分支） |
| `GET /api/operations/history` | `operations.js:109` | `operations` 或 `kitchen` | 订单/预约审计事件 |
| `POST /api/operations/status` | `operations.js:110-125` | 订单/预约管理权限；kitchen 仅限 `preparing`/`ready` | 状态机；收款/退款门槛；桌位占用 |
| `GET /api/operations/notifications` | `operations.js:126-130` | `alerts` | 自己的通知投递记录 |
| `POST /api/operations/notify` | `operations.js:131-137` | `alerts` | 订阅/测试员工通知 |
| `GET/POST /api/operations/launch/finance` | `launch.js:23-30` | `financial_view` | 真实收款/退款台账（POST 写入） |
| `GET /api/operations/launch/crm` | `launch.js:32` | owner/manager | 客户汇总、消费、同意/备注 |
| `GET/POST /api/operations/launch/settings` | `launch.js:33` | GET owner/manager；POST owner | 正式模式、时段、桌位、条款；商品列表 |
| `POST /api/operations/launch/product` | `launch.js:34` | owner/manager | 商品增改，乐观版本检查 |
| `POST /api/operations/launch/image` | `launch.js:35` | owner/manager | 商品图上传到 R2 `product/`，限 4 MB + 魔数校验 |
| `GET/POST /api/operations/loyalty` | `loyalty.js:16-18` | GET owner/manager；POST owner | 会员规则、优惠券/评价列表 |
| `POST /api/operations/loyalty/coupon` | `loyalty.js:19` | owner | 创建/禁用优惠券 |
| `GET /api/operations/qing-usage` | `qing-ai.js:46-53` | `financial_view` | AI 用量、成本空值、归因指标 |
| `GET /api/operations/sandbox-payments` | `sandbox-payments.js:12-21` | `financial_view` | 模拟支付台账 |
| `GET /api/operations/knowledge*` | `qing-knowledge.js:32-51` | owner | 文档列表/详情/历史/原件下载 |
| `POST /api/operations/knowledge/save|publish|unpublish` | `qing-knowledge.js:52-90` | owner | 草稿保存、发布、取消发布 |
| `GET /api/staff/me` | `staff.js:85-87` | 任意已登录员工 | 自己与权限列表 |
| `GET/POST /api/staff/members` | `staff.js:89-101` | owner（`staff` 权限） | 查看/新增/改角色；保护 owner |
| `POST /api/staff/disable` | `staff.js:102-108` | owner | 禁用非 owner 并删除其会话 |
| `GET /api/marketing/status` | `marketing.js:61` | `marketing` | 频道/bot 权限状态 |
| `GET/POST /api/marketing/campaigns` | `marketing.js:62-70` | `marketing` | 活动列表/创建（标题/正文/图片/目标白名单） |
| `POST /api/marketing/publish` | `marketing.js:71-92` | `marketing` | 发布草稿；`draft→sending→published`，不确定则 `review` |
| `POST /api/marketing/delete` | `marketing.js:93-97` | `marketing` | 仅删除草稿 |
| `POST /api/marketing/navigation` | `marketing.js:60` | `marketing` | 发布频道导航 |
| 其他 `/api/operations/*`、`/api/commerce/*` | `operations.js` 等 | 先登录再 404 | 无统一 404 顺序 |

> 注：`/api/marketing/*` 除 `visit` 外，先要求 `TELEGRAM_CHANNEL` 合法（`marketing.js:55`），再要求员工 `marketing` 权限（`:57-58`）；非 GET 还校验 Origin（`:59`）。`/api/operations/qing-usage` 只接受 GET（`qing-ai.js:46`）；其他方法最终 404。

**D. 非 HTTP 触发与 Telegram 机器人命令面**

- `notifications.js` 由下单、预约、状态变更、沙盒确认调用；`catalog.js` 仅作为静态基线。
- Telegram 机器人仅处理私聊消息（`index.js:74`）；群组消息直接返回 `{ok:true}` 不处理。命令面（全部经 `/api/telegram/webhook`）：
  - `/start`、`/menu`、`/reserve`、`/qingci`、`/help`：欢迎文案 + Mini App 按钮（`index.js:88-94`）；`/start staff_<id>` 进入员工登录挑战（`:77` → `staff.js:111-118`）。
  - `/whoami`：只返回调用者自己的 Telegram ID（`index.js:78`）。
  - `/admin`：`mayOpenStaff` 通过才发送员工登录链接，否则回复无权限（`index.js:79-82`）。
  - 其他非斜杠文本：`qingAsk` 生成青瓷回复（`index.js:84-87`）；`requestId='tg-'+update_id` 用于配额去重；无私人联系方式进入提示。
  - `callback_query`：`hp_allow|hp_deny:<challengeId>` 进入 `staffBotCallback`；只有私聊且 `chat.id===from.id` 的回调才处理（`index.js:73`；`staff.js:119-134`）；非 `hp_` 回调被忽略但仍返回 200。
- 数据库触发器承担库存、优惠码、真实收款/退款、积分、知识修订等不变量（见 §2.5、§3）。

---

## 2. 鉴权与授权模型

### 2.1 访客：Telegram initData → `hp_tg` 会话

- **验签**（`index.js:20-27`）：`initData` 字符串 ≤12000 字符；必须有 `hash`；`auth_date` 必须为安全整数，允许未来 60 秒、拒绝超过 300 秒；拒绝重复参数名；除 `hash` 外按 key 排序拼成 canonical string，计算 `HMAC-SHA256(key=HMAC-SHA256(key="WebAppData", data=botToken), data=canonical)` 与 `hash` 做常量时间比较；解析 `user` 并要求正安全整数 `id`。`[代码]`
- **会话**（`index.js:28-30`）：payload 为 base64url JSON `{id,name,username,exp}`；MAC 密钥为 `HMAC-SHA256(botToken, "hu-pan/session/v1")`；验签用 `same()`；有效期 24h；`configured(e)` 必须为真（需要 token+username+webhook secret，`:18`）。Cookie：`hp_tg=...; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`（`:19,49`）。`[代码]`
- **登录/登出**：`POST /api/telegram/login` 要求 `Origin===SITE`，验签失败 401；成功写 cookie（`:46-50`）。`POST /api/telegram/logout` 要求 Origin，仅清 cookie（`:45`）。`GET /api/telegram/session` 读取并返回用户（`:44`）。
- **已做的手工验证**：用独立构造的 bot token 生成 Telegram 规范签名，`verifyInit` 接受合法数据；错误 token、过期 301s、未来 61s、篡改 `user`、重复参数、非字符串均返回 null；经 `handler` 的合法登录返回 200 并设置 cookie，篡改 cookie 后 session 返回 null，错误 Origin 的登录 403，错误 Origin 的登出 403。`[手工]`
- **残余风险**：initData 在 5 分钟窗口内可重放（没有 nonce / 服务端使用记录）；这是 Telegram Mini App 的常见取舍，但代码里没有缓解。`[代码][推断]`
- 访客会话是**无状态签名 cookie**，服务端不保存撤销表；登出只清 cookie，被盗 cookie 在 24h 内仍有效。见 P2-4。

### 2.2 员工：challenge → Telegram 批准 → `hp_staff_session`

- **创建挑战**（`staff.js:63-69`）：无登录要求；生成 UUID 挑战、256 位浏览器 secret `v`、6 位 `code`，DB 只存 `hash(v)`；5 分钟过期；清掉超过 1 小时的旧挑战；返回 `code` 与 `https://t.me/<bot>?start=staff_<id>`，种 `hp_staff_challenge` cookie（`browserCookie`，5 分钟，`Secure; HttpOnly; SameSite=Lax`，`staff.js:13-15`）。`[代码]`
- **机器人在私聊中批准**：`staffBotStart` 只在 `/start staff_<id>` 进入，检查挑战存在且 `pending`、未过期，并检查 `mayOpenStaff(m.from.id)`；随后发送包含 **同一 `code`** 和 `hp_allow:<id>` / `hp_deny:<id>` 按钮的消息（`staff.js:111-118`）。`staffBotCallback` 要求 callback data 以 `hp_` 开头、action 合法、`message.chat.type==='private'` 且 `chat.id===from.id`；再查 pending 挑战、`mayOpenStaff(q.from.id)`；批准时设置 `state='approved', user_id=member.user_id`（`staff.js:119-134`）。**它从不读取或校验 `c.code`。** `[代码][测试]`
- **浏览器取会话**：`POST /api/staff/poll` 必须带回 `hp_staff_challenge` cookie；`getChallenge` 用 `id` + `hash(v)` 查未过期行（`staff.js:54-58`）；批准后原子执行 `UPDATE staff_challenges SET state='consumed' WHERE id=? AND state='approved' AND expires_at>?`，再插入 256 位随机 token（DB 存 SHA-256）、12h 过期，种 `hp_staff_session` cookie（12h）；`staff.js:70-80`。`[代码]`
- **会话验证**：`staffSession` 要求 cookie 为 64 位 hex，查 `staff_sessions JOIN staff_members` 中 `token_hash` 匹配、未过期且 `enabled=1`，并只接受 `owner/manager/cashier/kitchen/marketing`（`staff.js:24-28`）。角色从 DB **实时读取**，所以改角色立即生效；禁用会删掉该用户全部会话（`:106`）。`[代码][测试]`
- **权限函数**：`permitted(staff, permission)` 读取 `rolePermissions`，未知角色/权限返回 false（`staff.js:16-23`）。
- **首次 owner 认领**：`mayOpenStaff` 先查 `staff_members`（`enabled=1` 且角色合法），再要求系统中**没有 owner**，然后向 Telegram `getChatMember` 查询并只接受 `status==='creator'`（`staff.js:37-45`）；`bootstrapOwner` 用 `INSERT OR IGNORE ... WHERE NOT EXISTS (SELECT 1 FROM staff_members WHERE role='owner')` 原子写入（`:46-53`）。`[代码][测试]` 测试明确验证：频道 `creator` 可成为 owner；`administrator`（即使 `can_post_messages`）不能（`tests/staff-test.mjs:25`）；访客点批准不能通过（`:18-19`）。
- **保护**：owner 不能被禁用（`:105` 的 `role!='owner'`）、不能被 `members` 改角色（`:97-99`）；owner 也不能通过 API 转让/增加。`staff` 权限仅 owner，故员工管理只属于 owner。`[代码]`

### 2.3 角色权限矩阵（`staff.js:16-22` 为源）

| 角色 | 权限（代码） | 主要可访问 | 主要不可访问/限制 |
|---|---|---|---|
| `owner` | `operations, manage_orders, manage_reservations, financial_view, alerts, staff, marketing` | 运营全量、财务读写、CRM、设置写、商品/图片、员工管理、知识库、会员规则/券、营销、AI 用量、沙盒台账、通知 | 无 `kitchen` 权限（不影响运营全量） |
| `manager` | `operations, manage_orders, manage_reservations, financial_view, alerts` | 运营、订单/预约管理、财务读写、CRM、设置读/商品/图片、会员读、AI 用量、沙盒、通知 | 不能员工管理、知识库、设置写、会员规则/券写、营销 |
| `cashier` | `operations, financial_view, alerts` | 运营总览（**全量 PII**）、财务读取与收款/退款 POST、AI 用量、沙盒台账、通知 | 不能改订单/预约、不能 CRM/设置/商品/员工/知识库/营销/会员规则；注意 `financial_view` 同时是财务 POST 门槛 |
| `kitchen` | `kitchen` | 仅裁剪后的运营总览、受限历史、`preparing`/`ready` 订单操作 | 不能看联系方式/金额/地址/客户名（总览裁剪）；不能通知、财务、商品、知识库、员工、营销；不能 `reviewed`/`completed`/取消 |
| `marketing` | `marketing` | 频道状态、活动草稿/发布/删除、频道导航 | 不能运营、财务、CRM、员工、知识库、AI 用量、通知 |
| 未登录/非员工 | — | 仅公开/访客接口 | 所有员工接口 401/403 |

- `cashier` 的“只读”承诺与财务 POST 的冲突见 P2-2；`cashier` 可看全量客户 PII 的推导见同条。
- `kitchen` 的裁剪：`operations.js:92-96` 只查部分列，去掉 `phone/address/total/payment`，items 只保留 `id/name/nameZh/qty/note`；`history` 只返回状态和时间（`:109`）；`note` 置空（`:118`）。测试断言了 phone/total/price 不返回（`tests/operations-test.mjs`）。`[测试]`
- `operations` 的入口权限：`permitted(user,'operations')||permitted(user,'kitchen')`（`operations.js:90`）。`marketing` 在此被拒；测试覆盖（`tests/operations-test.mjs`）。

### 2.4 敏感功能边界

- **营销接口**：`/api/marketing/visit` 是唯一公开写入口（`marketing.js:51-54`；仅已发布活动、Origin、UUID 形式 id）；其余全部要求 `TELEGRAM_CHANNEL` 合法 + 员工 `marketing` 权限 + 非 GET 的 Origin 校验（`:55-59`）。内容白名单：标题 ≤100、正文 ≤850、图片只能是 `IMAGES`、目标只能是 `TARGETS`（`:65-66`）；发布前用 `draft→sending` 条件更新加锁（`:76-77`），发送失败/结果不确定标 `review` 不自动重试（`:85-88`）；成功记录 `message_id`（`:90`）。`[代码]` 现有测试只覆盖“kitchen 调 marketing/status 403”（`tests/staff-test.mjs:29`），**没有** marketing 角色成功、发布、导航、visit 的测试。
- **知识库 R2 下载**：所有 `/api/operations/knowledge*` 与 `/knowledge/file` 都要求 owner 会话（`qing-knowledge.js:28`）；POST 要求 Origin（`:31`）；文件下载以 `attachment` + `nosniff` + `no-store` 返回（`:46-51`），R2 key 来自 DB（`knowledge/<docId>/<uuid>`），不由客户端指定；原文件只通过该 owner 路由读取。公开的 `product-image` 只读取 `product/` 前缀（`launch.js:20`），与 `knowledge/` 隔离。`[代码][测试]` 现有知识测试使用内存 Map 模拟 R2，只验证角色/流程，不验证真实 R2 权限。`[测试][未验证]`
- **沙盒支付**：`/api/operations/sandbox-payments` 要求 `financial_view`（`sandbox-payments.js:12-15`）；其余沙盒路由要求访客会话，并用 `user_id` + `payment_method='usdt' AND mode='trial' AND fulfil='delivery'` 限定（`:23-31,44`）；创建/确认均用条件 SQL 和部分唯一索引保证幂等（`:38,51`；`drizzle/0005_sandbox_payments.sql` 中的两个 partial unique index）；确认**不写** `guest_orders.payment_status`，台账返回 `actual_collected_fils:0,test_only:true`（`:5,50-51`）。现有测试覆盖了归属、过期、重复创建、重复确认、模拟回执、员工权限、未改变实际收款。`[测试]`
- **Telegram setup / navigation / webhook / probe 的 secret**：setup 与 navigation 使用 `same(r.headers.get('authorization'),'Bearer '+TELEGRAM_SETUP_SECRET)`，缺 secret/错误均 401（`index.js:52-53,59-60`）；webhook 使用常量时间比较 `X-Telegram-Bot-Api-Secret-Token`（`:69-71`）；probe 使用 `QING_AI_PROBE` 的 `token|expiry`，过期/长度或内容不匹配一律 404，并做常量时间风格比较（`qing-ai.js:36-39`）。本次手工验证了 setup/navigation/webhook 的错误 bearer/secret 均 401。`[手工]` 未测试真实 Telegram 下发与重复部署。
- **Owner 首次认领**：仅限“无 owner”时的频道 creator（`mayOpenStaff`），且用条件插入防并发；测试验证 posting admin 不能 bootstrap（`tests/staff-test.mjs:18-25`）。注意 `mayOpenStaff` 只调用 `getChatMember`，**没有**像 `channelStatus` 那样检查 `chat.type==='channel'`（`marketing.js:11-17`）——若 `TELEGRAM_CHANNEL` 误指超级群组，群主可能满足 creator。见 P2-4。
- **通知内容**：`notifications.js:16-28` 的试运营/正式消息只包含订单/预约 ID、菜品名、时间、金额、支付偏好、支付状态，不含姓名/电话/地址；测试断言无电话/地址（`tests/operations-test.mjs`）。`queueAlert` 先写 `staff_notification_log`，`deliver` 用 `delivery_state='pending→sending'` 条件更新保证同一事件只发一次；失败/不确定标 `unconfirmed`，不自动重试（`:29-38,39-49`）。`[代码][测试]`
- **AI**：`qingAsk` 只把当前菜单字段（不含顾客联系方式）和已发布知识片段拼进系统提示；不保存问题/回答正文，只保存 `qing_usage` 的 token 元数据；对客户端历史只保留 4 条、只接受 `user/assistant`、清洗到 600 字符；配额用单条 `INSERT OR IGNORE ... WHERE 子查询计数` 原子预占。provider base URL 从 `QING_AI_BASE_URL` 读取并要求 HTTPS、禁止 URL 凭据/查询/片段，使用 `redirect:'manual'` 阻止自动跳转，将非成功响应按失败处理，并设置 25s 超时。`[代码][测试]` 测试覆盖单用户 20 次、重复 id、provider 失败、token 记录；**未测**全局 150、日期滚动、真实 provider、probe、内容安全。
- **访客数据边界**：`customerOrder`/`customerReservation` 不带 `user_id/telegram_*` 与联系方式，且 `my`/`cancel`/沙盒都按 `user_id` 限当前主体（`operations.js:22-23,80-88`；`sandbox-payments.js:25,31,44`）。测试覆盖了 `my` 与 `cancel` 的跨用户拒绝、沙盒跨用户 404。`[测试]`

### 2.5 CSRF、会话、重放、枚举、越权、信息泄露、幂等与事务（评估）

| 议题 | 结论 | 证据 / 边界 |
|---|---|---|
| **CSRF** | 总体上强：所有 POST 业务路由都有 `Origin===SITE`；setup/navigation 用 setup bearer；webhook 用 webhook secret；probe 用 probe bearer；没有状态变更 GET。Cookie 为 `SameSite=Lax`、`Secure`、`HttpOnly`，且未设置 CORS 头。 | `index.js:17,45,48`；`operations.js:36`；`launch.js:17`；`loyalty.js:7`；`marketing.js:52,59`；`qing-ai.js:55`；`qing-knowledge.js:31`；`staff.js:62`；`sandbox-payments.js:11`。**例外**：`launch/settings` 对任意非 GET 写入，但 Origin 只在 POST 检查（`launch.js:17,33`）→ 见 P2-6。Origin 可由非浏览器客户端伪造，因此它只防浏览器 CSRF，不是认证/反滥用；现有测试没有负向 Origin 用例；本次手工仅验证了错误 Origin 的 login/logout 403。 |
| **会话固定/过期** | 登录与员工批准每次都发新随机 token，员工 token 入库且只存哈希；访客 cookie 是签名 payload，不可伪造；挑战 5 分钟、员工 12h、访客 24h。未发现固定/复用旧 token 的路径。 | `index.js:29,30`；`staff.js:9,25-26,64-80`。访客登出仅清 cookie、无服务端撤销；员工登出只删当前 token，禁用才删全部；过期 `staff_sessions` 无清理任务（`staff.js:81-84,102-107`）。见 P2-4。 |
| **重放** | 订单用 `(user_id, client_key)` 唯一 + `INSERT OR IGNORE`；优惠码、库存、真实收款/退款、积分由 SQL 触发器/唯一约束二次兜底；Telegram AI 用 `update_id` 做 `qing_usage.id` 去重；员工挑战批准/消费与回调状态机一次性；沙盒发票有 partial unique + 条件确认；发布/导航用 `draft/sending` 或 `sending/published` 锁。 | `operations.js:45-47,58-62,74-78`；`drizzle/0009_inventory_knowledge.sql:7-11`；`drizzle/0010_loyalty.sql:19`；`drizzle/0008_launch.sql:11,19-20`；`qing-ai.js:15-17`；`staff.js:75-77,124-133`；`sandbox-payments.js:38,51`；`marketing.js:76-77`；`marketing.js:32-33`。**initData 5 分钟窗口内可重放**；`/api/commerce/event` 与 `/api/marketing/visit` 本来就是可重复计数；`/api/staff/challenge` 可无限创建（见 P2-1）。 |
| **枚举** | 未发现跨用户订单/预约/沙盒/知识库的 IDOR；`/api/commerce/coupon` 会对任意已登录访客返回有效码的折扣（优惠码枚举 oracle，且无限速）；`/api/telegram/config` 公开 bot 用户名/频道（本就是公开信息）；未知 `/api/commerce/*` 先 401 再 404 可被用来探测路径，但无数据。 | `loyalty.js:5-6,12`；`index.js:43`；`operations.js:41-43`。测试覆盖了 guest/other 的 my/cancel/sandbox 隔离，但未覆盖全部 guest 路径。 |
| **越权** | 员工/访客 cookie 完全分离；所有 `/api/operations/*`/`/api/commerce/*` 均按路径选择 `staffSession` 或 `session`；角色矩阵在 handler 内强制。未发现通过路由顺序/编码路径绕过到另一权限体系。 | `operations.js:41-43,89-91`；`staff.js:24-28`；`loyalty.js:8-16`；`launch.js:21-31`；`qing-knowledge.js:28`；`marketing.js:57-58`。风险点主要是策略/文档而非已证实的提权（cashier 财务写、频道管理员承诺、owner 无恢复），见 P2-2/P2-3/P2-4。 |
| **信息泄露** | 通知与 kitchen 视图已做最小化；`customerOrder/Reservation` 不返回联系方式；错误响应为稳定 code，不返回堆栈/异常；AI 不把联系方式放进提示。 | `notifications.js:16-28`；`operations.js:22-23,92-96`；`index.js:100`；`qing-ai.js:24`。但 `cashier` 可看全量 PII（P2-2）；试运营采集并保存配送地址（P2-5）；已发布知识文本会进入访客 AI（P2-5）；`/api/operations/launch/crm` 含备注/同意；这些是权限内可见或需业务确认。 |
| **幂等/竞态** | 单语句条件更新 + 唯一/部分唯一索引 + 触发器覆盖核心不变量；状态变更用 `WHERE id=? AND status=?` 乐观检查；预约确认逐桌尝试并靠唯一索引防重复占桌；知识发布用 `db.batch` 并在事务内做 revision 校验；通知有 recipient+event 主键。 | `operations.js:53,86,115-121`；预约确认 `operations.js:119` + 唯一索引 `drizzle/0008_launch.sql:11`；`qing-knowledge.js:83-89`；`notifications.js:44-48`。**限制**：现有测试都是顺序调用，不是并发；`settings` 无版本；订单/状态的审计与漏斗不在同一事务；见 P2-1/P2-6 和 §4。 |
| **D1 事务边界** | 核心资金/库存/优惠/预约/沙盒/积分通过触发器、唯一索引或单条条件 SQL 原子完成；只有知识发布显式使用 `db.batch`。 | 触发器：`drizzle/0008_launch.sql:19-20`（收款/退款），`drizzle/0009_inventory_knowledge.sql:7-11`（库存 guard/reserve/release），`drizzle/0010_loyalty.sql:19`（优惠码）。非原子副作用：订单/预约插入后分别 `addEvent`、`putFunnel`、`queueAlert`（`operations.js:58-62,74-78`；复用路径 `:47,67` 不做修复）；状态更新后 `addEvent`（`:120-121`）。见 P2-6。 |

### 2.6 验证结论分层

**已由测试证明（在现有 mock/顺序条件下）**：

- 金额由服务端计算、客户端价格被忽略；真实收款只限正式、到店/自取、已审核/备餐/备妥且未收款的订单；实收金额必须等于订单金额；重复收款/退款被拒；完成后才允许完成；trial 收款被拒（`tests/launch-test.mjs`）。
- 正式库存原子扣减/取消恢复、商品最新版本保护、有活动预约时禁止改时段/桌位、拼桌唯一性、优惠码一次性/上限、积分发放与退款冲销、知识库草稿/发布隔离与过期 revision 拒绝（`tests/launch-test.mjs`、`tests/qing-knowledge-test.mjs`）。
- 订单/预约持久化、幂等、服务端定价、顾客隔离、角色拒绝、kitchen 字段裁剪、审计历史、漏斗（`tests/operations-test.mjs`）。
- 沙盒金额/过期/重用/归属/员工权限/模拟回执/不改变实际收款（`tests/sandbox-payments-test.mjs`）。
- AI 配额（单用户 20）、共享配额、重复 id、provider 失败、token 记录、用量报表权限（`tests/qing-ai-test.mjs`）。
- 知识库 owner-only、原件下载、发布隔离、revision 冲突、检索注入、取消发布（`tests/qing-knowledge-test.mjs`）。
- owner 只能由频道 creator 首次认领；posting admin 不能被自动授权；员工批准、角色、禁用即撤销会话、登出（`tests/staff-test.mjs`，真实 `staffApi`/`staffSession`/SQL，而非 stub）。
- 除 `staff-test` 外，其余 5 个测试的访客/员工认证层都是 **stub**（用 header 注入身份；字段因文件而异），所以这些测试证明的是“给定身份后的授权”，不是 cookie/initData 的真实签发。`[测试]`

**代码审计成立但非测试证明**：

- SQL 参数化，动态表名/排序仅来自白名单；无拼接用户输入到 SQL；知识检索的动态子句仅生成占位符。`[代码]`
- 所有状态变更 POST 均有 Origin 或专用 bearer/secret；无状态变更 GET；cookie 标志正确；访客与员工会话独立；`same()` 常量时间比较；`verifyInit` 拒绝重复参数；错误响应通用。`[代码]`
- owner 保护、员工权限矩阵、kitchen 裁剪、通知去敏、AI 提示不包含联系方式、银行/支付触发器等逻辑。`[代码]`

**未验证 / 仅推断**（详见 §3.2 和 §4）：

- 真实 Telegram `initData`（本次仅用自造数据验证算法）、真实 Bot API `getMe/setWebhook/setChatMenuButton/getChatMember/pinChatMessage/sendMessage`、真实频道类型/权限；真实浏览器 WebView 的 Origin/Cookie 行为；真实 D1 并发、`INSERT OR IGNORE` 与触发器在 D1 上的行为、batch 事务、R2 私有性；真实 AI provider 与 probe；生产密钥是否轮换、旧站点/旧 webhook 是否停用。

---

## 3. 主要安全/数据完整性风险

### P0

**未发现**。在可读代码与现有测试范围内，没有无需认证即可读写业务数据、伪造员工会话、越权访问知识库/R2 或改变真实收款的路径。没有发现直接 SQL 注入或跨访客 IDOR。此项是“审计范围内未发现”，不是对所有未验证环境的保证。

### P1-1 员工/owner 登录批准没有服务器校验码绑定（账号接管，需社会工程）

- **证据**
  - `staff.js:64,68`：服务端生成 6 位 `code` 并返回给发起挑战的浏览器；`staff.js:117`：机器人消息也显示该 `code`，批准按钮的 `callback_data` 只有 `hp_allow:<challengeId>`。
  - `staff.js:119-134`：批准时只检查挑战 `pending`/未过期与批准人 `mayOpenStaff(q.from.id)`，然后写 `state='approved',user_id`；**没有读取/比对 `c.code`**。`staff.js:70-80` 的轮询只依赖浏览器 cookie，不看 code。
  - 浏览器 `dist/client/staff-login.js:7-8` 只显示 `code` 并轮询，**不提交 code**；`tests/staff-test.mjs:20-21` 用 `hp_allow:<id>` 纯回调完成 owner 登录，`tests/staff-test.mjs:18-19` 只证明“访客点批准无效”。
  - 首次 owner bootstrap 走同一 `staffBotCallback`（`staff.js:130`），没有额外要素。
- **攻击/失败场景**：攻击者调用公开的 `/api/staff/challenge`，得到 challenge id 与 `t.me/<bot>?start=staff_<id>` 链接；把链接发给 owner/manager（伪装成“请确认本次登录”）。对方在官方 bot 私聊看到验证码与 Approve 按钮并点击后，批准写入；攻击者自己的浏览器用 challenge cookie 轮询，获得该员工（owner 则全权限）会话。校验码对攻击者可见（挑战响应返回），对受害者没有提供任何服务端强制检查；受害者如果未意识到“并非自己发起”，就不会有阻力。
- **前提**：需要授权员工在 Telegram 中点击批准；不是无交互远程利用。正因如此列为 P1 而非 P0。
- **最小修复（修正后）**：根因不是“服务端少了 code 比对”，而是“把批准者的身份签发给另一个浏览器”。攻击者发起的挑战里，攻击者本来就知道 code；即使改成让批准者在 bot 里回填同一个 code，攻击者仍可把 code 告诉受害者，无法证明浏览器与批准者是同一人。因此不建议只补“回填 code”或继续依赖文案提醒。建议二选一：
  - **首选**：员工/老板直接在 Telegram 内打开员工后台并用 WebApp `initData` 认证（桌面场景可用 Telegram Login Widget 或等价的 Telegram 签名登录），服务端只把会话签发给该签名用户；移除“批准即把身份交给另一浏览器”的链路。
  - **备选（保留链接流程）**：把挑战创建绑定到本人在 Telegram 私聊里发起的动作，且挑战只记录/签发给该发起者本人，机器人批准只确认“同一 Telegram 用户”，绝不允许批准者身份改变会话归属；陌生挑战/批准失败限次并审计；owner 首认领再加一次性 setup 约束。
  - 无论选哪种，都补“转发链接后非发起者批准无效/只有发起者能拿到会话”的自动化测试；已发出的员工会话可按需全部撤销。
- **验证状态**：攻击链依赖代码事实与测试中的“无 code 批准”；未在真实 Telegram 做钓鱼复现。`[代码][测试]`；修复后应新增“缺 code/错 code 不能批准”的自动化测试。

### P1-2 站点域名、资源标识与自动化链接硬编码；无源码、部署安全边界未固化（交接级 P1）

- **证据**
  - `index.js:9` `const SITE='https://hupan-dining-vic.eth87666.chatgpt.site'`；它同时用于所有 `Origin` 校验（如 `index.js:45,48`，以及各模块 `ctx.SITE`）、Telegram webhook/菜单 URL（`index.js:63-64,81`）、机器人菜单（`:32`），并传给 marketing/notifications。
  - `index.js:53,60,71` 的 setup/navigation/webhook secret 是本项目唯一配置来源；`QING_AI_PROBE` 只出现在文档（`TELEGRAM.md:28`），不在 `.env.example:1-9`。
  - `wrangler.json:13` 的 D1 `database_id` 是占位符；`wrangler.json:16-20` 的 R2 只有绑定信息，私有性取决于托管侧配置。
  - 仓库无 `src/`、无 `package.json`/`tsconfig`、无 source map；`README.md:16` 要求独立部署时替换资源 ID 并复核 origin。`dist/server` 即源码，测试直接 import dist。
- **失败场景**：新接手者在自己的域名部署但不改 `index.js:9` → 所有 POST（含登录/下单/员工批准）因 Origin 不匹配失败；更糟的是 setup 仍把 webhook/menu/staff-login 链接指向旧站点。若新环境复用旧 bot token 且旧站点仍在线，Telegram 只允许一个 webhook URL，可能出现旧/新环境“抢 webhook”、员工被引导到旧站点、旧数据与新数据分裂。没有源码时修改编译产物难以评审、难以确认是否还有同类硬编码，且测试硬编码了同一 SITE（`tests/*.mjs`），改域名需同时改测试。
- **最小修复（接手前完成）**：优先恢复原始源码/构建链；若无法恢复，至少把 `SITE` 外置为部署变量（改 `index.js` 并全量跑测试/审查 diff），替换 D1/R2；用**新的** bot 或轮换 bot token、webhook/setup secrets、AI key；确认旧环境 webhook、旧站点、旧 D1/R2 已删除或下线；重新执行受保护的 `/api/telegram/setup` 并核对 `getWebhookInfo` 指向新域名；R2 保持私有。把上述写成 go-live checklist（§5.2）。
- **验证状态**：代码事实成立；生产配置、旧站点状态、密钥轮换情况不可见。`[代码][未验证]`

### P2-1 缺少频率限制与反滥用

- **证据**：只有 AI 有配额（`qing-ai.js:5,16`；测试只验证单用户 20 次，未验证全局 150/日期滚动）。无速率限制的入口包括：`POST /api/telegram/login`（`index.js:46-50`）、`POST /api/staff/challenge`（`staff.js:63-69`，挑战行只在下次创建时清理过期 >1h，`:66`）、`POST /api/commerce/event`（`operations.js:37-40`）、`POST /api/marketing/visit`（`marketing.js:51-54`）、下单/预约（`operations.js:44-79`）、**优惠码校验**（`loyalty.js:5-6,12`；任意已登录用户可响应有效码的折扣，构成优惠码枚举 oracle）。`[代码]`
- **影响**：D1/R2 写入成本、漏斗/访问数被脚本污染；有 Telegram 账号的恶意访客可大量下单/预约导致员工通知刷屏（有限库存会在正式模式拦截，但试运营可无限提交）；可枚举短优惠码；员工挑战表可被灌入（每个新挑战会触发一次清理，但攻击者仍可造成写放大）；login/staff login 无暴力破解/资源耗尽保护。Origin 校验不是反滥用，非浏览器客户端可自由设置 `Origin`。
- **最小修复**：在入口/边缘加 IP + Telegram user + 路由维度限流（WAF、Turnstile 或 Workers KV/D1 计数器）；每账号限制订单/预约/优惠码尝试/挑战创建；对公开 event/visit 做会话级去重/限流；清理过期挑战/会话；补测试与 429/Retry-After 语义。
- **验证状态**：代码事实；未做滥用/压测。`[代码][未验证]`

### P2-2 财务写入与 PII 权限边界和文档不一致（cashier）

- **证据**
  - `rolePermissions.cashier=['operations','financial_view','alerts']`（`staff.js:16-22`）；`/api/operations/launch/finance` 的 **POST 收款/退款只用 `financial_view` 做门槛**（`launch.js:23-30`），因此 cashier 可以登记真实收款并可发起退款；`tests/launch-test.mjs:39-52` 明确让 cashier 完成 collect/refund 并断言 200。
  - `TELEGRAM.md:19` 写“cashier (read-only payment preferences during trial)”；`dist/client/launch-ui.js:20` 又把 cashier 直接引导到 finance 面板。文档、命名（view）与测试/UI 行为互相矛盾。
  - cashier 的 `operations` 权限使其能走完整 `/api/operations/overview`（`operations.js:90-108`），返回客户姓名、电话、地址、备注等；只有 `kitchen` 有裁剪分支。测试明确断言 admin 看得到 phone/address，但没有 cashier 的 PII 断言。
  - 退款没有 owner/manager 二次确认或理由审计字段（`launch.js:27` 只记录 `reference` + actor）；`actual_receipts`/`actual_refunds` 有 actor（`drizzle/0008_launch.sql:13-15`）。
- **影响**：若业务意图是 cashier 只读，则这是财务越权与客户 PII 过度暴露；若业务意图是 cashier 收银（从 UI/测试看更像后者），则文档与权限命名/退款控制需要修正。两者都必须先由老板确认，否则测试会继续固化错误策略。
- **最小修复**：明确政策后：拆分 `finance_view` 与 `finance_write`/`finance_refund`，退款至少要求 manager 或记录审批；对 cashier 的 overview/CRM 字段做投影（去掉地址/备注等）或明确授权；同步更新 `TELEGRAM.md`、权限名和测试。不要仅改文档而保留不可解释的 `financial_view` 写门槛。
- **验证状态**：财务写入行为有测试；cashier 全量 PII 是代码推导；文档冲突明确。`[代码][测试]`

### P2-3 频道管理员/运营入口的承诺与实现不一致（`channelAccess` 死代码）

- **证据**：`marketing.js:6-10` 定义了 `channelAccess`（creator 或带 `can_post_messages` 的 administrator 可访问），但全仓库没有调用；`index.js:8` 只是 import，从未使用。实际 `mayOpenStaff`（`staff.js:37-45`）只允许：已是员工，或“系统中无 owner 时”的频道 creator；posting admin 既不能 bootstrap（测试 `tests/staff-test.mjs:25`），也不能在 owner 存在后访问员工/运营通道。`/admin` 也只对 `mayOpenStaff` 为真者发 staff-login 链接（`index.js:79-82`）。
- 对照文档：`TELEGRAM.md:11` 称 owner 或频道发帖管理员可 `/admin`、登录后保存/发布 activity；`:15` 称“Staff with posting permissions ... may open Operations via /admin”。均与实现不符。
- **影响**：实现比文档更严格，**不是**已证实的提权（反而是更安全的行为）；但会造成交接/验收预期错误：按文档配置的频道管理员会被拒绝，且没有代码路径能开通（除非 owner 手动把其 Telegram ID 加为 marketing 员工）。未使用代码容易让后续维护者误以为它已生效。
- **最小修复**：二选一并写入文档/测试：a) 删除 `channelAccess` 及相关文档承诺，明确“只允许 owner 授权员工”；b) 若确需频道管理员自动访问，定义清晰角色（建议仅营销/运营只读，不授予 owner/staff/财务），把 `channelAccess` 接入并在每个敏感 handler 里重新校验，而不是只在入口调用一次。
- **验证状态**：`[代码][测试]`（测试证明 posting admin 未获授权；文档声明未测试）。

### P2-4 账号/会话生命周期：访客不可撤销、员工会话清理、owner 单点

- **证据与场景**
  - **访客**：`hp_tg` 是无状态签名 cookie，24h 有效；`/api/telegram/logout` 只清 cookie（`index.js:45`），服务端没有撤销表。Cookie 一旦被窃取/日志泄露，注销也无法失效。`[代码]`
  - **员工**：登出仅删当前 token（`staff.js:81-84`），禁用才删全部（`:106`）；过期 `staff_sessions` 无自动清理；没有“登出所有设备”的接口。员工会话固定 12h、无空闲超时。`[代码]`
  - **owner**：owner 只能由频道 creator 在首认领时产生，不能被禁用（`staff.js:105`）、不能被 `members` 改角色（`:97-99`），也没有转让/恢复接口；一旦 owner 的 Telegram 账号丢失或不可用，无人能管理员工/知识库/规则。`[代码]`
  - **频道类型**：`mayOpenStaff` 只查 `getChatMember` 是否为 creator，不校验 `chat.type==='channel'`；`channelStatus` 则明确拒绝非 channel（`marketing.js:13-16`）。若 `TELEGRAM_CHANNEL` 误配为某超级群组，其 creator 可能满足首次 owner 条件。`[代码][推断]`
  - **验证状态**：访客/员工登出、禁用测试存在（`tests/staff-test.mjs:30`）；owner 恢复、过期清理、频道类型无测试。
- **最小修复**：为访客引入服务端会话/版本或更短 TTL 并支持撤销；员工增加会话清理/全部撤销（可选）；为 owner 增加可审计的转让/应急恢复流程（例如一次性恢复码或 owner 转移需旧 owner 确认，并记录日志）；`mayOpenStaff` 在 bootstrap 路径调用 `getChat` 并校验 `type==='channel'`。
- **验证状态**：`[代码]`；部分有 `[测试]`；并发/恢复未验证。

### P2-5 数据最小化、留存与已发布知识暴露

- **证据与场景**
  - **试运营配送地址**：`operations.js:48,52,58,70,74` 要求配送订单填 `address` 并存入 `guest_orders.address`；`dist/client/app.js:144,152` 也会收集。`LAUNCH.md:4` 却写 “No real address, wallet, quote or payment.”。通知不含地址（`notifications.js:23`），但 owner/manager/cashier 的 overview 会返回（`operations.js:100`）。若“No real address”指不收集真实配送地址，则文档错误，且试运营没有真实履约需要却保存了地址；若指没有真实钱包地址，应改写文档消除歧义。`[代码]`
  - **留存/删除**：未发现顾客删除/导出数据的接口；`/api/commerce/my` 只读，`cancel` 只改状态（`operations.js:80-88`）；`guest_preferences.notes`、订单的姓名/电话/地址/备注会长期保存，没有保留期或清理任务。`[代码]`
  - **已发布知识进入访客 AI**：`publish` 会把正文切成 chunks（`qing-knowledge.js:77-90`），`retrieveKnowledge` 返回最多 4×850 字符，`qingAsk` 将其拼入系统提示（`qing-ai.js:22-25`）。`TELEGRAM.md:30` 仅以文字警告“不要发布客户 PII/凭据/机密”，代码没有 PII/秘密扫描或二次确认。原件（R2）仍仅 owner 可下，但**发布后的文本会被访客 AI 读取/可能复述**。`[代码]`
  - **R2 私有性**：`wrangler.json:16-20` 仅声明绑定；若托管侧误开 public bucket / r2.dev，`knowledge/` 对象可能与 `product/` 一样被外部公开。仓库无法证明。`[未验证]`
- **最小修复**：试运营下用占位/非敏感字段或去掉配送地址（若业务无真实配送），或更正文档并取得明确同意；定义 PII 保留期与删除/导出流程；发布前增加 PII/密钥扫描、明确“此文本会用于访客 AI”的提醒/确认；确认 R2 桶无公共访问；对知识下载/发布/CRM 访问做审计。
- **验证状态**：代码事实；R2/托管配置未验证。

### P2-6 非原子副作用、版本与 HTTP 方法边界

- **证据与场景**
  - **订单/状态审计非原子**：下单先 `INSERT`（含库存/优惠触发器，原子），再 `addEvent`、`putFunnel`、`queueAlert`（`operations.js:58-62`）；预约同理（`:74-78`）。状态变更先 `UPDATE` 再 `addEvent`（`:120-121`）。若后续审计/漏斗写入失败，订单/状态已生效，客户端重试时：订单走复用路径（`:46-47`）只重发提醒、不会补事件/漏斗；状态变更重试会得到 invalid_transition，审计永久缺失。`[代码]`
  - **设置无乐观版本**：`launch/settings` 直接 upsert 整个 JSON（`launch.js:33`），没有 `expectedUpdatedAt`；owner 的多个并行请求会互相覆盖（当前仅 owner 可写，manager 只有 GET；与商品 `:34` 的版本检查形成对比）。`[代码]`
  - **商品版本是毫秒时间戳**：`safeProduct` 用 `Date.now()` 写 `updatedAt`（`launch.js:14`），更新用 `WHERE updated_at=prior.updated_at`（`:34`）；同一毫秒内两次更新可能都通过（库存触发会更新 `updated_at`，降低但未消除该窗口）。`[代码][推断]`
  - **方法/Origin 边界**：`launch.js:17` 只对 POST 校验 Origin，但 `settings` 对**任何非 GET** 都会解析并写入（`:33`）。浏览器跨站 `PUT/PATCH` 受 CORS 预检和 SameSite 限制，当前不是直接可利用 CSRF；但这是与其余路由不一致的防御缺口，也不符合“只允许 POST 写入”的最小攻击面原则。其它部分路由（如 `finance`）对非 GET 返回读取结果而不是 405，属一致性小问题。`[代码]`
  - **未测试**：现有测试没有 DB 故障注入、并发 settings 写入、同毫秒更新、PUT/settings 或错误 Origin。
- **最小修复**：对订单/状态使用 D1 `db.batch` 或事务性 outbox 把核心变更与审计/漏斗写入绑定；复用路径补幂等审计；设置加版本字段/`expectedUpdatedAt`；商品改用单调版本或 `updatedAt` 冲突显式重试；`launch/settings` 只允许 GET/POST，并对所有写方法统一 Origin（更彻底的做法是集中为一个 `requireWriteOrigin` 助手）。
- **验证状态**：`[代码]`；核心资金/库存触发器（已测试）不在此问题范围内。

### P2-7 外部 Telegram 调用无超时、发送状态可能永久卡住

- **证据**：`tg()` 的 `fetch` 没有 `AbortSignal/timeout`（`index.js:31`）；它被用于 setup、guestNotice（`operations.js:32,123`）、通知测试（`:133`）、营销发布/导航、频道状态等。订单状态变更、`notify` 测试、setup 等会直接 await，Telegram 慢/挂起时可拖住请求。`[代码]` AI 调用有 25s 超时（`qing-ai.js:25`），Telegram 没有。
- 发布状态：`marketing/publish` 先置 `sending`（`marketing.js:76`），发送失败/不确定转 `review`（`:85-88`）；`channel_navigation` 置 `sending`，发送后更新 `published/pinned`（`marketing.js:32-47`）。若 worker 在“Telegram 已发送但 DB 尚未更新”或“进程崩溃”时退出，行会卡在 `sending`；现有接口没有把 `sending/review` 重置为可重试状态的入口（`delete` 仅 draft；navigation 无重置），只能手工改 D1。文档明确要求不确定时不自动重试，但未提供恢复工具。`[代码]`
- **影响**：请求延迟/超时、活动/导航发布需要人工介入；不是直接数据泄露。
- **最小修复**：给 Telegram fetch 加超时（短于请求预算）并捕获；提供受权限保护的“确认频道结果后重置/标记失败”接口并审计；为发送状态加定时/人工恢复流程。补 Telegram 错误/超时测试。
- **验证状态**：`[代码]`；未做真实 Telegram 延迟/崩溃测试。

### P2-8 审计与可观测性缺口

- **证据**：`staff_access_log` 只记录成功登录、owner bootstrap、staff add/update/disable（`staff.js:29-31,51,78,100,107`）；批准被拒、未授权 `/admin`、错误 secret、登录失败、频道管理员尝试等不记录。运营变更（settings、product/image、campaign 创建/发布/删除、navigation）没有操作者审计字段/事件；知识库文件下载、CRM 查看、优惠券读取也不记录。订单/状态有 `operation_events`，真实收退款有 actor（`launch.js:26-27`；`drizzle/0008_launch.sql:13-15`），知识发布有 `updated_by`/修订，但整体是部分覆盖。`[代码]`
- **影响**：发生配置误改、频道误发、数据查看或账号滥用时难以追溯；与 P2-2/P2-3 的权限争议结合会更难裁定。
- **最小修复**：对管理写操作和敏感读取增加统一审计（actor、动作、目标、结果、来源 IP/UA 可选），对认证失败做聚合记录（注意不要记录 token/initData 明文）；定义日志保留期与访问控制。
- **验证状态**：`[代码]`；无测试。

### 3.2 未验证 / 推断清单

- 真实 Telegram `initData` 签名（本次仅自造 token 数据验证了算法）；真实 Bot API 的 webhook 下发、`getChatMember` 对频道/群组/创建者的返回、`can_post_messages`、消息/置顶行为；Telegram 重试/重复 update。
- 真实浏览器/Telegram WebView 中 `Origin`、`SameSite`、cookie 的发送行为，以及静态页面的 `CSP/frame-ancestors/X-Frame-Options`（仓库中没有 `_headers`/CSP 配置，Worker 的 JSON 响应也未设置这些头；`ASSETS` 托管层是否补头未知）。若员工/运营页可被第三方 iframe 嵌入，同源 `fetch` 的 Origin 仍是站点自身，Origin 校验无法阻止点击劫持——需在托管层或 `_headers` 增加 `frame-ancestors 'none'`/XFO 并做点击劫持测试。`[未验证]`
- 真实 D1：触发器与 `INSERT OR IGNORE/RAISE(ABORT)` 在该运行时的一致性、`db.batch` 事务、并发下库存/优惠/预约/沙盒/AI 配额（现有测试是 Node `node:sqlite` 顺序执行；D1 batch 仅知识测试用本地事务模拟）。
- 真实 R2：桶是否私有、对象是否可被 public/r2.dev 访问、`get/put/delete` 一致性、8MB 上传限制；`product-image` 公共读取属设计行为。
- 真实 AI provider、`QING_AI_PROBE` 探针、AI 内容安全/提示注入（模型无写入工具、不接收联系方式，逻辑上不能直接改业务，但可输出不当内容或复述已发布知识）。
- 生产密钥是否已经轮换/旧站点与旧 webhook 是否停用；旧 D1 中客户 PII 如何迁移/删除；D1/R2 备份与保留期。
- 所有并发与故障注入；完整角色×路由矩阵（尤其 marketing 成功路径、cashier 的 PII、manager 的退款、kitchen 全部入口）；管理操作的审计覆盖。
- 源码是否存在（本次未见）、是否有未入库的构建脚本/测试；`dist` 是否与某个已知版本一致。

---

## 4. 测试覆盖与缺口

**运行结果**：`node tests/*.mjs` 共 6 个文件、代码 209 行；Node v24.13.0 下全部 PASS（`launch-test`、`operations-test`、`qing-ai-test`、`qing-knowledge-test`、`sandbox-payments-test`、`staff-test`）。测试直接用 `node:sqlite` 加载全部 `drizzle/*.sql`，用自写 `DB` 适配器模拟 D1；每个测试都有独立的 stub `session/staffSession`（除 `staff-test`）。`[测试]`

**已覆盖（按文件）**：

| 测试 | 覆盖要点 |
|---|---|
| `tests/launch-test.mjs` | 设置/商品权限；正式模式门槛；服务端定价与试运营/正式隔离；收款必须已审核且金额一致；重复收款/退款；完成前必须收款；CRM/同意；桌位与预约冲突；库存原子扣减/取消恢复；最新商品版本；积分/退款冲销；评价；优惠码上限 |
| `tests/operations-test.mjs` | 订单/预约持久化、服务端定价、幂等、顾客隔离、员工/kitchen 权限、kitchen 数据裁剪、状态机、历史、取消、漏斗、通知记录 |
| `tests/qing-ai-test.mjs` | AI 配额（单用户 20）、重复请求、provider 失败、token 记录、用量报表权限 |
| `tests/qing-knowledge-test.mjs` | owner-only 保存/下载/权限；草稿不进入检索；过期 revision 拒绝；发布后进入 AI 提示；取消发布 |
| `tests/sandbox-payments-test.mjs` | 模拟报价/过期/重用/归属；员工权限；回执；不改变实际收款；一次模拟通知/事件 |
| `tests/staff-test.mjs` | 真实 challenge→Bot approve→poll→会话；creator 才能 bootstrap；posting admin 被拒；访客不能 elevate；角色；禁用即撤销；登出；kitchen 不能访问营销/员工 |

**关键缺口（按用户要求逐项）**：

- **Telegram initData 真实验签**：无任何测试；`verifyInit` 未被测试 import。本次只在临时脚本中按 Telegram 规范自造数据验证了算法/时间窗/重复参数/篡改，**没有真实 Telegram 签名的 fixture**，也没有 `headers`/cookies 解析测试。
- **员工认证与批准**：`staff-test` 覆盖了挑战/批准/轮询/owner bootstrap，但没有“批准必须提交并校验 code”的测试；没有批准过期/重放/并发消费/恶意挑战刷量测试；没有 `/api/telegram/setup|navigation|webhook` 测试；没有 `staffSession` 过期、角色变更即时生效、过期会话清理测试。
- **营销权限**：只有 `kitchen→marketing/status` 403 一项。没有 marketing 角色成功、owner 成功、发布/删除/导航、`visit`、`channelStatus`、`channelAccess`、`SITE` 链接、状态卡死恢复的测试。
- **payments 并发/重试**：沙盒只测顺序重复创建/确认与过期；真实收款/退款只测顺序重复；没有并发收款、并发退款、并发订单/优惠码/预约、唯一索引冲突路径、Telegram 重试、worker 崩溃恢复的测试。
- **R2**：知识库用内存 `Map` 模拟；没有真实 R2 私有性/上传大小/文件名/附件下载越权测试；`product-image` 和 `/api/operations/launch/image` 完全未测。
- **D1 事务**：只有知识发布用了测试内的 `batch` 模拟；其余测试是同步 SQLite 顺序执行，不能证明 D1 上的事务/并发/触发器行为；没有故障注入（审计写入失败、部分提交）。
- **rate limit**：只验证了 AI 单用户 20 次；未验证全局 150、日期切换、probe、订单/预约/优惠码/登录/员工挑战/公开埋点限流（代码也没有这些限流）。
- **输入约束**：金额/数量/日期/状态/商品/配置等有大量负向测试；缺少超大 body、Content-Length 缺失、方法/PUT、`launch/settings` 非 GET、文件大小/类型、超长字段、重复字段、空/非法 Unicode、PII/地址收集、请求频率等测试。
- **账户接管**：测试覆盖了“访客不能批准”“posting admin 不能 bootstrap”，但**没有**覆盖“无 code 批准即可登录”的风险（当前测试反而把无 code 批准当作成功条件）；没有 CSRF/Origin 负向用例；没有 owner 丢失/恢复/频道类型用例。
- **其他**：`POST /api/operations/notify`、`GET /api/staff/members`、`/api/commerce/profile` 的更多权限/错误、`/api/operations/launch/finance` 的 manager/owner 写、`/api/operations/launch/image`、`/api/operations/qing-usage` 的非 GET、未知路由兜底、全局异常 500、错误响应不泄露、Cookie 标志、`same()` 常量时间比较均无测试。

**测试本身的局限**：

- 除 `staff-test` 外，其余测试都 stub `session`/`staffSession`（用 header 注入身份；`x-id`/`x-role`/`X-Test-Identity` 因文件而异），因此它们不证明 cookie 签发、`verifyInit`、Origin、session 过期；`staff-test` 虽用真实 `staffApi`，但 `tg` 是 stub，频道/Telegram 行为未测。
- 测试的 SITE 硬编码与生产一致（`https://hupan-dining-vic.eth87666.chatgpt.site`）；换域名必须同步改测试。
- 结论“原子库存/防重复”目前最多证明**顺序**不变量；没有任何并发语义测试。
- 测试没有覆盖 `index.js`，而这是所有路由/认证/兜底的唯一编排层。

---

## 5. 接手者优先修复/重构顺序与约束

### 5.1 建议顺序（前 5 项）

1. **先固化“部署身份 + 密钥 + 源码”**（P1-2）。恢复原始源码/构建链或明确把 `dist` 当源码并加回归测试；外置/确认 `SITE` 与所有 Origin；替换 D1/R2 ID；轮换 bot token、webhook/setup secret、AI key；停用旧 webhook/旧站点；确认 R2 私有；把旧环境 PII 迁移/销毁写成清单。没有这一步，后续安全修复可能部署到错误域名/错误 bot。
2. **修员工/owner 登录模型**（P1-1）：让会话归属绑定到经 Telegram 签名认证的本人（`initData`/Login Widget），或至少把挑战绑定到 Telegram 内发起者并禁止把批准者身份签发给另一浏览器；仅增加“回填 code”不能阻止链接转发；限制挑战/批准频率；对批准失败、未知回调做审计；给 owner bootstrap 增加额外保护；补“转发/他人批准无效”的测试。同步确认 `mayOpenStaff` 的 `chat.type`。
3. **冻结并落地权限政策**（P2-2/P2-3）：老板确认 cashier 是否能收/退款、是否能看客户地址/电话；拆 `finance_view`/`finance_write`、必要时退款需 manager；明确只给 owner 授权员工还是实现频道管理员；同步文档、权限名、UI、测试。
4. **补关键数据完整性/审计/生命周期**（P2-4/5/6/7/8）：订单/状态审计与漏斗原子化或修复重试；设置/商品版本；`launch/settings` 方法/Origin；Telegram 超时与发布状态恢复；访客会话撤销、员工会话清理、owner 恢复；PII 最小化/留存/知识发布扫描；管理操作审计。
5. **补测试与部署验证**（§4 + §5.2）：先补 `index.js` 集成测试（verifyInit 真实 fixture、登录/会话 cookie、Origin、setup/navigation/webhook secret）、marketing、R2、并发/重试、rate limit、输入约束；在 staging 做真实 Telegram/浏览器/D1/R2 验证后再上线。

### 5.2 编译产物 / 无源码约束与上线前检查

- **不要把 `dist` 当普通构建产物直接大改**：没有源文件/映射/构建脚本，任何修改都是直接改生产 JS；建议先打基线 tag，最小化 patch，保留 diff，每改一处都跑全部测试；尽量从原开发者处取得源码，否则长期维护和安全审查成本很高。
- 测试直接 import `dist/server`，所以改 dist 后测试才会反映；但测试对认证层大量 stub，**不能**把“绿色”当作认证安全证明。
- 新增数据库约束/审计/限流表必须新增编号 SQL migration（不要改已应用的 `0000`–`0010`），并考虑 D1 旧数据回填；本报告不替代 data-ops 的 schema/部署审计。
- `SITE` 是全局常量而不是配置；若换域名，必须同时处理：生产 `Origin`、Telegram `setWebhook`、菜单/员工登录链接、marketing 链接、`TELEGRAM.md`、测试。仅改域名而不重新 setup 会留下旧 webhook。
- 环境变量以 `.env.example:1-9` 为基线，`QING_AI_PROBE` 仅文档提及；`TELEGRAM_CHANNEL` 只接受 `@...` 形式的公开名，必须确认是**频道**（非群组）且 bot 为具备发帖/编辑权限的管理员；`TELEGRAM_SETUP_SECRET` 缺失时 setup/navigation 503。
- 上线前必须做而未在仓库中证明的检查：
  1. 真实 Telegram `initData` 登录 + 6 员工角色验收；真实 `/start staff_...`、回调批准、`getChatMember` creator/admin 行为。
  2. 真实浏览器/Telegram WebView 的 Origin/Cookie 行为；给 `/operations`、`/launch`、`/marketing`、`/staff-login` 加 `frame-ancestors 'none'`/XFO（仓库目前没有 `_headers` 或 CSP 配置）；审查静态托管层的默认响应头。
  3. R2 桶不是 public/r2.dev；`knowledge/` 只能经 owner 路由读取；`product/` 公共读取符合预期。
  4. D1：应用全部迁移、确认备份、并发下跑库存/优惠/收款/预约/沙盒测试；review `batch` 与触发器在 D1 的实际行为。
  5. 密钥轮换与旧环境下线：旧 bot webhook、旧站点、旧 D1/R2、旧 AI key、旧 setup/webhook secret；检查 `getWebhookInfo`、菜单按钮、频道导航消息是否指新域名。
  6. 限流/监控/告警：登录、员工挑战、公开埋点、下单/预约、AI 配额、R2/Telegram 失败率。
- 若短期无法完成 P1-1 的服务端 code 校验：至少在运营流程上与员工明确“绝不批准非自己发起的登录”，并限制 owner 批准场景；但这只是流程缓解，不应作为长期控制。同样，P1-2 未完成前不要上线新域名的公开入口或让员工在新域名登录，避免会话/链接落到旧站点。
