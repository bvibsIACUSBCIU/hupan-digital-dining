# HU PAN 湖畔 · 前端 / 产品交接审计

- 审计人：frontend-auditor
- 日期：2026-12-26
- 对象：`/Users/mark/VSCode/hupan-digital-dining`（`dist/client/` 全部 HTML/JS/CSS/资源；对照 `README.md`、`LAUNCH.md`、`TELEGRAM.md`）
- 边界：只读查看 `dist/server/` 与 `drizzle/`，用于确认前端调用的接口契约、价格/权限信任边界和声明一致性；**未修改任何源码、配置或其他文件**，交付物仅本文件。
- 结论：**前端可演示、后端约束总体扎实，但还不具备“对外正式上线”的条件**。主要阻断项是占位媒体被当作实拍展示、硬编码站点域名、缺失前端源码/构建/测试，以及几处交易与权限 UI 与声明不一致。

---

## 0. 审计方法、证据等级

**已实际验证**

1. 静态阅读全部页面：6 个 HTML、9 个业务 JS（含 `app.js`/`gallery.js`/`qing.js`/各后台 UI）、6 个 CSS、`knowledge-extract.js`，并清点 `assets/` 与 `vendor/`。
2. 逐一打开占位图片确认内容（`real-duck.jpg`、`dream.jpg`、`duck-hero.webp` 等均为空白米色图）；确认 `assets/` 下 **0 个 `.mp4`**，`hu-pan.mp4` 引用落空。
3. 在本地静态服务器 + **合成 API 桩**下，用无头 Chromium（390×844 与 1280×900）实际走查：首页→菜单→详情→购物车→结算→提交订单→订单页、AI 对话（本地＋模拟回复）、预约、会员、USDT 沙盒页、运营总览、知识库、Launch、Marketing、Staff，并切换语言、以 `cashier` 角色查看 Launch。
4. 运行仓库自带测试（`node tests/*.mjs`）：6 个测试全部 **PASS**（launch、operations、qing-ai、qing-knowledge、sandbox-payments、staff）；它们验证的是服务端逻辑，**没有客户端/DOM 测试**。

**未验证 / 不能据此下结论**

- 真实 Cloudflare Worker + D1 + R2 运行时（仓库无 `package.json`/wrangler 依赖，本地无法运行真实 Worker）；全部 API 数据为合成桩。
- 真实 Telegram 客户端：`initData` 登录、Bot `/admin`、登录审批、BackButton、WebView 的 `prompt`/`confirm` 行为、通知与频道发布真实送达。
- Live 模式完整流程（仅阅读代码；本地目录无真实餐厅配置，桩始终为 trial）。
- 真实手机/iOS Safari/Android WebView、屏幕阅读器、PDF/Office 浏览器端抽取、AI 供应商、R2 文件下载。
- 除本地 Chromium 外，未做 Lighthouse/axe/真机测试。

> 下文“文件:行号”均相对仓库根目录；`app.js:144` 这类超长行按文件实际行号引用。

---

## 1. 页面 / 入口清单、路由与实际用户旅程

### 1.1 页面入口

| 入口 | 文件 | 加载脚本 / 样式 | 鉴权与角色 | 路由 / 深链 |
|---|---|---|---|---|
| 顾客小程序（单页 SPA） | `dist/client/index.html` | `telegram-web-app.js`（外链）、`app.js`、`qing.js`、`gallery.js`；`style.css`、`gallery.css`、`qing.css` | 游客可浏览；下单/预约/会员/AI/收藏需 Telegram 会话。登录后 24h HttpOnly Cookie | `/`；`?view=home|menu|reserve|ai|member|tea`、`?campaign=<uuid>`、`?from=tg|whatsapp`；Telegram startapp `c_<uuid>_<target>` |
| 运营中心 | `dist/client/operations.html` | `telegram-web-app.js`、`knowledge-extract.js`、`operations-ui.js`、`knowledge-ui.js`；`marketing.css`、`operations.css` | `staffSession`；owner / manager / cashier / kitchen；marketing 角色被重定向；知识库 owner-only | `/operations`；`#knowledge`（owner 知识中心）；API 401 自动跳 `/staff-login?next=operations` |
| 经营配置 / 上线中心 | `dist/client/launch.html` | `launch-ui.js`；`marketing.css`、`operations.css`、`launch.css` | owner / manager / cashier；cashier 仅 Finance，manager 无 Settings | `/launch`；`#products`、`#settings`、`#finance`、`#crm`、`#loyalty`（仅加载时读取一次） |
| 营销中心 | `dist/client/marketing.html` | `telegram-web-app.js`、`marketing-ui.js`；`marketing.css` | 需 owner（automatically）或 staff 角色 `marketing`；需 `TELEGRAM_CHANNEL` 与机器人发帖权限 | `/marketing`；401 跳 `/staff-login?next=marketing` |
| 员工与权限 | `dist/client/staff.html` | `staff-ui.js`；`marketing.css` | **仅 owner**；其他角色被拒绝 | `/staff` |
| 员工独立登录 | `dist/client/staff-login.html` | `staff-login.js`；`marketing.css` + 页内样式 | 无（发起 challenge）；首任老板需频道创建者身份 | `/staff-login?next=operations|marketing|staff`；轮询 2s；5 分钟 challenge |
| 静态资源 | `dist/client/assets/` | 27 个 `.jpg` + 26 个 `.webp` | 公开 | 全为占位素材说明见 `dist/client/assets/README.md:3` |
| PDF 依赖 | `dist/client/vendor/pdfjs/` | `pdf.min.mjs`、`pdf.worker.min.mjs`、`LICENSE` | 公开 | 资源完整：另有 169 个 `cmaps` 与 16 个 `standard_fonts` 文件（Lead 复核：`knowledge-extract.js` 引用的路径均存在） |

**共享前端结构**

- 顾客端：`index.html:1` 仅有 `<div id="app"></div>` 与 `#live` 状态区，全部内容由 JS 生成；默认 `lang="en"` 由 `render()` 改写。
- 后台：无 SPA 框架，各页独立 HTML + IIFE 脚本；操作按钮大量用 `innerHTML` 重绘 + 事件委托。
- 加载顺序：顾客端 `app.js → qing.js → gallery.js`，`gallery.js:112` 末尾调用首次 `render()`；`DOMContentLoaded` 时 `app.js:221` 执行 `initTelegram()`。
- 静态资源带 `?v=22`，但后台脚本多为 `?v=14`，`launch.html` 还有无版本参数 CSS；缓存失效靠手工维护。

### 1.2 顾客旅程（已走查主路径）

1. **入口与身份**：`/api/telegram/config` + `/api/telegram/session` + `/api/commerce/catalog` 并发加载（`app.js:96-97`）。在 Telegram 内且有 `initData` 时自动登录（`app.js:107`）；在普通浏览器中无 `initData`，登录页会跳 `https://t.me/<bot>`（`app.js:71`），桩设置 `configured=true` 时按钮文案为 “Continue with Telegram”。
2. **发现**：首页（英雄视频/故事/精选/下午茶/私人宴请/青瓷入口/频道入口）→ 菜单（搜索、分类筛选、购物车吸底条）→ 详情（图库 7 图、备注、数量、加购）→ 购物车 → 结算。
3. **下单**：结算需要登录；`pickup / delivery / dinein`（live 模式仅 pickup/dinein）；姓名、电话、期望时间、配送地址（delivery 时必填）；live 模式显示优惠码、条款与 `acceptLive`；trial 显示试运营确认与 `acceptTrial`。提交 `POST /api/commerce/orders`，服务端重算价格/库存/优惠并做 idempotency（`app.js:147-153`，`dist/server/operations.js:44-59`）。trial delivery 且支付方式为 USDT 时自动进入 USDT 沙盒；否则进入“我的订单”。
4. **订单 / 预约**：`/api/commerce/my` 拉取订单与预约；可刷新、撤销待审核申请、再次购买、用已审核预约的预选菜下单、打开 USDT 测试支付；live 已完成已收款订单显示“评价”按钮（`app.js:184-190`）。
5. **预约**：场景、日期、时段、人数、姓名/电话（商务场景预算）、特殊需求、预选菜品；`checkAvailability` 只在 live 模式调用（`app.js:61`），live 时按日期与人数禁用不可用时段；审核通过后可关联下单。
6. **会员 / 偏好**：会员页展示登录态、会员卡、积分与等级（仅 owner 启用会员后显示）、生日月份、加入/退出会员、用餐偏好、营销同意、WhatsApp 分享（`app.js:193`）。
7. **青瓷 AI**：游客走本地规则引擎并标注 “Guest preview · sign in to chat with AI”；登录后 `POST /api/qingci/chat`，显示模型回复、配额/不可用降级、结构化套餐、整桌加购与模拟订位；输入中文会自动切换 UI 语言（`qing.js:59-68`）。
8. **USDT 沙盒**：trial delivery 下单后自动生成 15 分钟模拟发票；订单页保留“Open USDT test payment”入口；沙盒页显示固定 1 USDT=3.6725 AED、模拟到账状态与“未收款”说明（`app.js:163-180`）。
9. **照片/故事**：首页故事卡打开文化页；图库支持缩略图、放大 dialog、左右键与滑动；标注图片来源（`gallery.js:42` 的问题见 §3）。

**浏览器预览限制（符合文档，但要注意）**：浏览器无法真正登录/下单（除非已有 Telegram Cookie）；AI 只给本地指南；真正可交易与 AI 必须从 Telegram 打开。

### 1.3 员工 / 运营旅程

1. 文档入口 `/admin`：Bot 发 `/admin` → 服务器检查 `mayOpenStaff`，非员工提示受限；员工收到 `/staff-login` 链接（`dist/server/index.js:79-82`）。
2. `/staff-login`：点击发起 → 5 分钟 challenge → 机器人内比对 6 位码并批准 → 轮询 `poll` 拿 12h staff session → 按角色/`next` 跳转（`staff-login.js:5-9`）。首任 owner 只能由频道 creator 一次性 bootstrap。
3. `/operations`：
   - 概览 KPI、转化漏斗、来源/活动归因；
   - 订单 / 预约列表，分页 50，当前页搜索与状态/支付方式筛选；详情含客户、支付偏好、商品行、优惠、关联预约、地址、备注、历史；状态推进需确认，客户可见 staff note；
   - 通知开关、Telegram 测试按钮、发送记录；
   - USDT 测试流水（分页）；
   - 青瓷用量/关联订单指标；
   - owner 专属知识中心（`#knowledge`）；
   - kitchen 角色仅看备餐队列（reviewed/preparing/ready），不显示联系方式与金额；marketing 被重定向；非 owner 隐藏 owner 菜单。
   - 每 15 秒静默刷新；展开详情/正在输入/加载中不刷新（`operations-ui.js:31`）。
4. `/launch`：角色裁剪后的菜单/设置/财务/CRM/会员优惠；保存产品、上传菜品图、设桌位与时段、开启正式模式、登记实际收款/退款、导出 CSV；查看 CRM、会员规则/优惠券/评价。cashier 仅显示 Finance；其财务写权限与“只读”文档的冲突见 F08。
5. `/marketing`：频道状态、置顶导航发布、模板/标题/正文/图片/落点、预览、保存草稿、发布/删除、访问计数。
6. `/staff`：owner 授权/修改/停用员工，查看权限边界与授权/登录日志。
7. 退出：各后台 `fetch('/api/staff/logout')` 后 `location.replace('/staff-login')`。

---

## 2. 功能矩阵与“声明 vs 实现”

### 2.1 功能矩阵

标注：**已有**＝主要路径可使用；**部分**＝主流程有但能力/覆盖明显不全；**仅 UI**＝界面存在但不接真实能力；**缺失**＝没有实现。

| 能力 | 文档声明 | 顾客端 UI | 员工/运营端 UI | 判定 | 证据与差距 |
|---|---|---|---|---|---|
| 菜单 / 搜索 / 分类 / 图库 / 购物车 | README:4 菜单与点餐 | 完整；占位图被标为实拍；备注、数量、吸底购物车；图库 dialog | Launch 产品编辑、库存、核验、上下架 | **已有（素材不合格）** | `app.js:126-132`；`gallery.js:42`；`launch.html:2`；素材见 §3.5 |
| 下单（trial / live） | README:4、LAUNCH:2 | trial/live 表单、同意项、优惠码（仅 live）、幂等提交 | 订单列表/详情/状态推进/撤销/拒绝/通知 | **部分** | 支付方式选择残缺（§3.1-F04）；catalog 失败降级风险（F06）；地址与声明冲突（F17） |
| 支付方式选择 | TELEGRAM:14“selected payment method is a preference only”；LAUNCH:4 | **只能**：pickup/dinein → 到店支付；delivery → USDT 模拟。**无法选银行卡** | 筛选器仍提供 Card/Cash/USDT；详情显示偏好 | **部分 / 声明不一致** | `app.js:134-139,144,146`；`operations-ui.js:6`；服务端仅接受 delivery+USDT 或非 delivery+cash（`operations.js:49-50`）；`choosePay` 死代码，`.pay-option` 样式未使用（`style.css:16`） |
| 预约 / 桌位 / 时段 | README:4；LAUNCH:6、14 | 场景/日期/时段/人数/预选菜/偏好；live 才查可用桌；无桌面选择、无休业日、无订金 | 设置营业时间、时长、桌位；确认时自动分配桌位；查看已分配桌 | **部分** | `app.js:158-161,196`；`launch.html:3`；`operations-ui.js:46`。预约输入在重绘时丢失（F05） |
| 会员 / 积分 | README:4；LAUNCH:7、13 | 会员页展示等级、积分、权益文本、生日月、加入/退出；**无积分明细、无兑换、无等级进度** | owner 设置积分率、银/金门槛、双语权益、启用开关 | **部分** | `app.js:58-59,193`；`launch.html:6`；`launch-ui.js:23-24`；积分由 DB trigger 发放（`drizzle/0010_loyalty.sql:21`），无 redemption API；等级值 `classic/silver/gold` 未本地化 |
| 优惠券 | LAUNCH:13 | live 结算输入优惠码并显示折扣；无“我的优惠券”、无券详情/门槛提示；trial 不可用 | owner 创建/停用、查看使用次数；manager 只读 | **部分** | `app.js:55-57,144`；`launch.html:6`；`launch-ui.js:23,25`；服务端校验通过测试。无效原因统一 `coupon_unavailable` |
| 评论 | LAUNCH:13 | 仅 live `completed`+`collected` 订单显示“评价”；由两个 `window.prompt` 收集，无星级控件、无已评价状态 | owner 查看评分/均分/评论列表 | **部分** | `app.js:60,185`；`launch.html:6`；`launch-ui.js:23`。提交一次与资格由后端/测试保证 |
| 库存 | LAUNCH:6 | `add()` 检查库存并阻断；售罄/下架直接隐藏；不展示剩余份数 | 产品表单填库存；产品列表仅显示“上架/售罄”；无低库存看板 | **部分** | `app.js:53,66`；`launch.html:2`；`launch-ui.js:11`；原子扣减/回补由服务端与测试覆盖；UI 无数量展示 |
| USDT 沙盒 | README:4；TELEGRAM:25；LAUNCH:4 | 仅 trial delivery 下单自动生成；订单页手动打开；展示固定汇率、15 分钟、模拟到账；无钱包/二维码 | 运营流水、汇总、模拟确认记录、通知；无人工确认按钮 | **部分（路径受限）** | `app.js:75,163-180`；`sandbox-payments.js:29-58`；须 `payment_method='usdt' AND fulfil='delivery'`（`sandbox-payments.js:31`），与“可选择的支付偏好”不一致 |
| AI 青瓷 | TELEGRAM:28；README:4 | 登录用户走模型；游客走本地规则并明确提示；套餐/加购/模拟订位；配额与不可用降级；自动切语言 | 用量/成功率/tokens/关联订单与实收；trial/live 未区分在 UI 中仅看关联指标 | **已有（访客非真 AI）** | `qing.js:59-101`；`operations-ui.js:96`；`README:4`、`TELEGRAM:28-29`。回答无来源引用（文档未承诺） |
| 知识库 | TELEGRAM:30 | 不直接面向顾客；内容经 AI 检索 | owner-only：列表、上传/原件下载、PDF/DOCX/XLSX/TXT 抽取、草稿/发布/撤下、版本历史 | **已有（真实抽取未验证）** | `operations.html:7-21,28`；`knowledge-ui.js`；`knowledge-extract.js:22`；PDF.js 及 cmaps/字体资源均在仓库内 |
| 通知 | TELEGRAM:22 | 无顾客通知偏好 UI（后端会向 live 顾客发状态消息） | owner/manager/cashier 开关、Telegram 测试、发送记录；kitchen 无 | **已有（真实送达未验证）** | `operations-ui.js:83-88`；`operations.html:27`；后端 `notifications.js`。日志标签把 live 事件显示成“测试…”（F09） |
| CRM | README:4；LAUNCH:5（仅提及同意/偏好） | 顾客偏好与营销同意开关 | 只读客户列表（姓名/Telegram/消费/单数/同意/备注）；无搜索、导出、分群、撤回操作 | **部分** | `launch.html:5`；`launch-ui.js:19`；`launch.js:32`。同意可在顾客端撤销，但 CRM 只读展示 |
| Finance | README:4；LAUNCH:2 | 不适用 | 实收/退款登记、周期汇总、渠道汇总、记录列表、CSV 导出（防公式注入）；当前服务端允许 owner/manager/cashier 写入 | **部分（权限策略待确认）** | `launch.html:4`；`launch-ui.js:16-18`；`launch.js:23-30`；`TELEGRAM.md:19` 称 cashier 只读，但测试 `tests/launch-test.mjs:45,51` 明确 cashier 可收款/退款（F08） |
| Marketing | README:4；TELEGRAM:9-11 | 频道入口、WhatsApp 分享归因 | 频道状态、置顶导航、模板、预览、草稿/发布/删除、访问统计；无排期/AI/私信（符合文档） | **部分** | `marketing.html`；`marketing-ui.js`；图片选择全是占位素材；模板选项未翻译 |
| 员工与权限 | TELEGRAM:18-22 | 不适用 | 独立登录、challenge、owner 授权/停用、角色边界、日志；marketing 被路由到营销页 | **已有（UI 与文案不一致）** | `staff-login.html`；`staff-login.js`；`staff.html`；`staff-ui.js`；`operations-ui.js:25-28`；`launch-ui.js:20` |
| 渠道 / 外部状态 | LAUNCH:4 | 不适用 | Launch“外部渠道状态”固定显示 Telegram 已接入、USDT 待配置、WhatsApp 待配置 | **仅 UI** | `launch.html:3` 硬编码，不读取实际 env；Marketing 的频道状态才来自 API |
| 中文 / 英文 | README:4 | 大部分完整；live 状态/场景/等级仍裸露英文 | 不完整：营销/员工/运营均存在未翻译或切换后残留（F13） | **部分** | `operations-ui.js:91`；`marketing-ui.js:17`；`staff-ui.js:8`；`app.js:185,186,193` |
| 加载 / 空态 / 错误 | — | 购物车/搜索/订单有空态；下单按钮有禁用；但 catalog/availability/loyalty 失败静默（F06/F15） | 后台有空态；请求错误用 toast；原生 prompt/confirm 较多 | **部分** | `app.js:58,61,66,92,108`；`operations-ui.js:33`；`marketing-ui.js:20` |
| 报表 / 漏斗 / 归因 | TELEGRAM:14、LAUNCH:15 | 不适用 | KPI、漏斗、来源/活动归因、AI 关联指标（带“非因果”说明） | **已有** | `operations.html:26`；`operations-ui.js:34-39,96` |

### 2.2 声明与实现的关键差距

1. **支付偏好**：`TELEGRAM.md:14` 称 “selected payment method is a preference only”，README/LAUNCH 的 USDT 体验也写成一种选择；实际 UI 只有到店支付/配送 USDT 两种绑定结果，**银行卡偏好在 UI 完全不可选**（`app.js:134-146`）。后台却保留 Card 筛选和 Card 偏好文案（`operations-ui.js:6`、`operations.html:27`）。需产品确认是“回到 3 选 1”还是修订文档/后台。
2. **收银员财务写权限与文档冲突**：`TELEGRAM.md:19` 明确 cashier 在试运营期间是 read-only payment preferences，但实现让 cashier 拥有 `financial_view`，而 `/api/operations/launch/finance` 的收款/退款 POST 门槛正是 `financial_view`（`launch.js:23-30`）；`tests/launch-test.mjs:45,51` 断言 cashier 收款/退款返回 200，`/launch` 也向 cashier 展示并允许填写财务表单（`launch.html:4`、`launch-ui.js:20`）。因此这不是前端越权，而是**服务端权限模型、UI 与文档三方不一致**，需要老板先决定 cashier 能否收款/退款；若按文档只读，则改权限、UI、文档与测试；若按实现可写，则更新文档并评估退款控制。
3. **“No real address”**：`LAUNCH.md:4` 称 “No real address, wallet, quote or payment”；但 trial 的 delivery 结算强制采集真实“配送地址”（`app.js:144`），服务端保存并在后台展示配送地址（`operations.js:58`、`operations-ui.js:45`）。若 trial 配送只是模拟，真实地址收集缺少必要性说明；需确认是否删除或修改声明/文案。
4. **会员奖励**：`LAUNCH.md:7` 仍写 “Membership rewards are pending business rules”，V22（`LAUNCH.md:13`）已上线 owner 配置积分/等级发放。实际为**只积分累计与等级展示**，无兑换、无积分流水、无权益核销；这与“会员权益”菜单的完整承诺仍有差距。
5. **渠道管理员与独立员工**：`TELEGRAM.md:11` 描述“频道管理员可发 /admin 管理营销”，但 V19（`TELEGRAM.md:19`）后营销入口由 `staffSession + marketing 权限` 控制（`marketing.js`）；营销页锁定文案仍写“频道管理员入口”（`marketing.html:4`），运营/营销页状态文案仍写“正在验证 Telegram 管理员身份”（`operations.html:3`、`marketing.html:3`），与实际独立员工登录不一致。
6. **双语承诺**：README 的 “Chinese/English Telegram Mini App” 对顾客端基本成立，但员工端（运营、Launch、Marketing、Staff）存在明显未翻译/切换后残留（F13）；如果“双语”包含内部后台，应视为未完成。
7. **“所有者可审核照片”** 功能存在（`launch.html:2`、`launch-ui.js:14`），但当前素材本身是占位图且 UI 将其标注为实拍；审核前至少应明确标记“占位”。
8. **渠道状态**：`launch.html:3` 的外部渠道标签是静态文案，不等同于“真实联通状态”；Marketing 页才有真实 `status`。不要据此判断 USDT/WhatsApp 是否配置。
9. **AI 访客说明**：与 `TELEGRAM.md:28` 一致（游客只见本地指南、明确提示）；不是缺陷，但演示时不要把游客本地规则回答当作模型输出。
10. **文档中的测试覆盖**：README 测试命令只覆盖后端；没有 UI 回归/视觉测试。当前功能回归（例如支付选择被移除但留下死代码/样式）无法被自动发现。

---

## 3. 缺陷、UX / 无障碍 / 安全风险（附证据）

### 3.1 高优先（演示/上线前应修）

| 编号 | 问题 | 证据（文件:行） | 验证 / 影响 |
|---|---|---|---|
| F01 | **占位媒体被当作实拍展示**：26 个 webp 每个 522B、27 个 jpg 每个 4627B，全部为空白占位图；0 个 mp4。UI 对 `real-*.jpg` 标注 “Hu Pan · press photo”，首页状态条写 “published venue photos”，英雄区写 “AI film & venue photo”，而视频文件不存在 | `dist/client/assets/README.md:3`；`README.md:16`；`gallery.js:42`；`app.js:196,199`；`assets/` 文件大小 | 已打开图片/本地渲染确认英雄区灰块。对外演示会呈现空白图，并把占位图误称为实拍/报道图；Marketing 模板同样引用占位图，发布后会向频道发送空白图。**上线阻断** |
| F02 | **硬编码站点域名**：`SITE='https://hupan-dining-vic.eth87666.chatgpt.site'` 写死在 worker；所有 POST 做 `origin===SITE` 校验；Telegram 菜单、员工登录链接、通知按钮、营销链接、访问上报都指向该域名；无 env 覆盖 | `dist/server/index.js:9,32,44-45,48,63-64,81`；`README.md:16` | 独立部署到任何其他域名时，登录、下单、优惠、员工操作、访问统计全部 403/不可用；本地用桩绕过。部署前必须参数化并同步 Telegram/渠道配置 |
| F03 | **没有前端源码、构建与前端测试**：仓库仅 `dist/`；`app.js` 64KB 单文件，CSS 单行；版本参数不统一（`?v=22`、`?v=14`、部分无版本）；6 个测试只测服务端 | 仓库结构；`README.md:6-10,15`；`index.html:1`；`operations.html:28`；`launch.html:1` | 任何前端修复都改产物；无编译/压缩/类型/i18n/lint/视觉回归。支付选择等功能回退（死 `choosePay`、未用 `.pay-option`）无人发现。交接需先恢复源码与构建/测试流水线，否则后续成本与回归风险高 |
| F04 | **支付方式选择 UI 不完整/不一致**：到店支付或配送 USDT 二选一绑定；银行卡永远选不到；`choosePay()` 无调用且无 `#payment-info` 容器；`payNames.card` 与 `.pay-option` 为残留 | `app.js:134-139,144,146`；`style.css:16`；`operations-ui.js:6`；`operations.js:49-50` | 本地实测结算页 DOM：pickup 只有 “Pay at restaurant”，delivery 只有 “USDT · sandbox”，无任何支付方式按钮。与文档“支付偏好”不一致，也让 USDT 体验被隐藏在“配送”路径 |
| F05 | **预约表单输入在重绘时丢失**：姓名/电话/预算/特殊需求没有写入 `S`，点时段、改人数、切换场景均会 `render()` 清空 | `app.js:158`（`render()` 调用点）与 `reservePage` 字段 | 本地实测：填入 “Test Guest”/“Window seat” 后点 19:00，两值均变空。顾客填写一半后切换人数/时段会丢数据；登录跳转后同样丢。**高优 UX** |
| F06 | **live 目录加载失败时静默退回 trial 假设**：`launchCfg` 默认 `live:false`，`refreshCatalog()` 的 `catch` 为空。若 `/api/commerce/catalog` 失败/慢，前端按 trial 显示并无 `acceptLive`，但服务端处于 live 时拒绝；首屏也无加载/错误提示 | `app.js:62-66,96-97,107,144,152`；服务端 live 要求 `acceptLive` 与总价（`operations.js:52,56`） | 本地直接以文件/静态预览时已见到 catalog 静默失败、仍显示 trial 文案。live 情况下用户会得到误导性错误（“Check contact number…”）或无法下单。应对 catalog 显式等待/错误重试并阻断提交 |
| F07 | **无浏览器/Telegram 返回栈**：`go()` 只改 `S.page`，无 `history.pushState`/`popstate`/`hashchange`；没有使用 Telegram `BackButton`；刷新回到首页（除非初始 param）；`history.length` 未随内部导航增加 | `app.js:44,195-196`；全文件无 history/BackButton 相关代码 | 本地实测在菜单→详情→购物车→结算→订单切换后 history 长度未增加。Android/Telegram 返回键可能直接退出 WebApp；多步下单易丢失上下文。建议接入路由与 BackButton |
| F08 | **cashier 财务写权限与“只读”文档冲突**：角色只隐藏别的面板，未隐藏财务表单；而服务端以 `financial_view` 作为财务 POST 门槛，测试明确允许 cashier 收款/退款 | `launch.html:4`；`launch-ui.js:20`；`launch.js:23-30`；`tests/launch-test.mjs:45,51`；`TELEGRAM.md:19` | 本地以 cashier 角色验证：Finance 面板可见、表单可操作。Lead 复核：服务端**会接受** cashier 的收款/退款（测试断言 200），并非提交后才被拒绝。这是产品/权限模型与文档冲突，不是单纯的 UI 缺陷；需老板决定口径后统一代码、UI、测试与文档 |
| F09 | **live 状态用“测试”标签/裸英文**：顾客端 live 订单/预约直接拼接 `o.status`/`r.status` 与 `r.occasion`、支付状态、会员等级原始值；运营端 `labels` 把 reviewed/preparing/completed 等统一标为“测试…”，用于筛选、状态推进下拉、通知日志、历史，live 时也如此 | 顾客：`app.js:185,186,193`；运营：`operations-ui.js:4-5,42-43,84,89` | 中文界面会显示 “reviewed · 正式”“business”“silver”；live 日志会显示“测试已审核/测试已完成”，与 trial/live 严格分离的声明冲突。属于准确性/双语气质问题 |
| F10 | **评价交互过于原始**：`window.prompt` 两次采集评分与文字，无表单、无星级、无“已评价”状态；重复提交依赖服务端返回 | `app.js:60,185` | 代码级确认。Telegram WebView 可能拦截/难用原生 prompt；无障碍与移动端体验差。服务端资格/去重逻辑已测试通过 |
| F12 | **Marketing / Staff 移动端头部溢出**：390px 下页面布局宽度 555px / 614px，头部链接被裁切，产生横向滚动；Operations 有 `header{flex-wrap:wrap}`，这两个页面没有 | `marketing.html:2`；`staff.html:1`；`marketing.css:1`；对照 `operations.css:1` | 本地 390×844 实测 `scrollWidth` 分别为 555/614，截图头部右侧被截断。内部员工也可能用手机处理；建议统一换行/折叠导航 |

### 3.2 其他 UX / 可访问性 / i18n

**双语（F13）**

- 运营语言切换只替换 `[data-zh]` 并重绘当前数据（`operations-ui.js:91`）；`#status` 不更新；筛选/分页/搜索 placeholder 等多处无 `data-zh`；知识库历史条目不会按新语言重绘。本地切换英文后验证：历史条目仍显示“2025年12月26日 … 湖畔品牌介绍”，编辑器部分标签仍中文，`版本历史 / Revision history` 为静态双语。
- Marketing 切换语言会 `init()` 重载，但模板 `<option>`、预览按钮 “Explore Hu Pan · 探索湖畔”、频道名/落点选项等仍为中英混排；`marketing-ui.js:17`。
- Staff 英文模式：`#status` “老板已授权”、角色边界说明整段仍中文；`staff.html:1`、`staff-ui.js:8`。
- Launch 无语言开关，页面中英文混排，财务/CRM/会员多数为中文；`launch.html`。
- 顾客端：预约场景 `occasion` 原值（如 business/tea）、live 状态、支付状态、会员等级未翻译（`app.js:185-186,193`）；若干 aria-label 固定英文（`app.js:132,196`）。
- 结论：**顾客端基本可双语；员工端仅部分**，与“Chinese/English”承诺存在范围差。

**无障碍（F14）**

- 有良好基础：`focus-visible` 样式（`style.css:2`、`marketing.css:1`）、按钮/链接语义、图片 alt、`aria-live`（`index.html:1`、`app.js:52`、`qing.js:101`）、图库 aria-pressed（`gallery.js:55`）、native dialog、`prefers-reduced-motion` 对英雄视频（`app.js:218`）。
- 不足：
  - 颜色对比：`--gold` 文字（eyebrow 11-12px）在米色底约 **3.2–3.8:1**；`.status-note` #73756e/cream 约 **4.25:1**；marketing muted 约 **4.49:1**，均低于普通小字 AA 4.5:1（`style.css:1,2,10`；`marketing.css:1`）。
  - 预约人数 “− / +” 无 aria-label（`app.js:158`）；菜单筛选、场景 chip、时段、履约方式按钮无 `aria-pressed`/分组标签（`app.js:131,144,158`）；优惠码输入缺关联 label；支付方式非 radio 语义。
  - 图库 `dialog` 无可访问名称，默认焦点管理/焦点返回未处理（`gallery.js:69-72`）。
  - SPA 切页不管理焦点、不更新 document.title、无 skip link；`render()` 整块替换 `innerHTML` 后键盘/读屏焦点丢失（`app.js:196`）。
  - 部分触控目标 <44px：`.textbtn` 38、`.back` 36、`.add` 36、`.qty button` 36/38（`style.css:2` 等）。
  - 外部 Telegram SDK 脚本失败或 JS 被禁用时无 `<noscript>`，`#app` 为空（`index.html:1`）。
  - 原生 `prompt`/`confirm` 用于评价、取消、启停用、发布等（`app.js:60,173,190`；`marketing-ui.js:21,23`；`launch-ui.js:15,17,23,24`），对键盘/读屏不友好；可移到页内 dialog/表单。

**状态与错误（F15）**

- 空态较完整：购物车空（`app.js:132`）、搜索无结果（`app.js:128`）、订单空/加载中（`app.js:184`）、知识库空（`knowledge-ui.js:12`）、运营记录空、营销空、沙盒空。
- 但目录、可用桌位、会员、偏好、初始登录等失败多被静默吞掉（`app.js:58,61,66,92,108`）；可用桌位失败时所有时段仍可点、不提示，提交后才由服务端拒绝（`app.js:61`）。
- 错误码映射不全：顾客 `commerceError` 缺 `order_closed`、`invalid_request` 等会落到通用文案（`app.js:78,152,169`）；Launch 的 `message()` 缺 `invalid_image`、`invalid_coupon`、`invalid_rules` 等，可能直接显示原始码（`launch-ui.js:6,14,24,25`）。原生 toast 会短暂遮住标题（本地观察到），影响较小但建议调整位置。
- 新订单提交后没有成功页/订单号展示，直接跳“我的订单”依赖重新请求；若 `/my` 失败，成功订单可能看不到。建议提交响应直接合并到列表或展示确认页。

**信息架构/产品完整度（建议确认）**

- 没有门店地址/电话/营业时间/地图/停车等“到店信息”页面；首页直接给“The Grand, Dubai Creek Harbour”和图片，但无联系方式。
- 顾客端没有“我的优惠券”列表、没有积分流水/兑换、没有评价记录；会员页只读积分/等级。
- 首页/菜单上的图片版权与授权信息未面向顾客说明；`credit()` 的分类不可靠（F01）。
- 没有 Arabic/RTL（文档未要求）；对迪拜市场是潜在产品缺口。
- 全部“分享/WhatsApp”只做归因链接，没有 Business API（与文档一致，非缺陷）。

### 3.3 安全与信任边界

**已核对、表现良好**

- **价格/库存/优惠不由客户端决定**：前端可传 `expected_total_fils`，但 live 下单服务端按目录重算并核对（`operations.js:44-56`）；库存、起送价、营业时间、优惠券在服务端校验（测试覆盖）。客户端示例价/trial 金额不构成授权。
- **权限以服务端为准**：员工角色/权限表在 `staff.js:16-22`；运营、Launch、营销、知识库、通知等接口各自检查 staff 权限；顾客会话与员工会话分离。UI 的隐藏只是呈现层（因此 F08 是 UX 而非越权提权）。
- **来源校验**：所有关键 POST 校验 `Origin===SITE`（如 `launch.js:17`、`loyalty.js:7`、`operations.js:36`、`staff.js:62`、`sandbox-payments.js:11`、`marketing.js:52,59`）。风险是 F02 的硬编码，而不是缺失。
- **登录**：WebApp 的 `initData` 由服务端验证签名与 5 分钟新鲜度，前端不参与信任判断（`index.js:20-26,46-49`）；顾客 Cookie 为 HttpOnly/Secure/SameSite=Lax；员工会话独立 12h 且哈希存库（`staff.js`）。
- **XSS**：审查了主要动态 HTML 注入面。服务端字段（菜名/描述、订单备注、顾客名、员工备注、活动标题、知识库标题、评价文本、AI 回复、收件人/编号）基本都经过 `E`/`esc`/`escapeHTML`；AI 回复也是 `E(l.aiReply)`（`qing.js:101`）。**未发现可直接利用的 XSS**。剩余风险是：`head()/btn()/sec()` 等辅助函数不做转义（`app.js:42,112,115`），依赖调用方；内联 `onclick` 与 DOM 拼接模式脆弱；若未来把服务端字段直接传入这些 helper 就会出问题。
- **客户端无密钥**：扫描 HTML/JS 未发现 token/secret/sk-/Telegram 凭据；仅有公开的 bot username/chat 链接、API 路径和外部资料链接。`localStorage` 只存语言、购物车、偏好、同意、会员标志等非凭据数据；认证 Cookie 不由 JS 读取。
- **图片代理**：`product-image` key 由服务端校验 UUID 格式与类型（`launch.js:20`），客户端也做 `E` 转义。
- **CSV 导出**：对公式注入做了防御性前缀（`launch-ui.js:18`）。

**残留安全/集成风险**

1. **F02 域名硬编码**：任何环境迁移/预览域名都会让前端 API 全部失败；这是部署层面的“自锁”。建议改为环境变量并同时在部署文档/测试中固定。
2. **安全响应头/CSP 缺失**：页面未设置 CSP、X-Frame-Options、X-Content-Type-Options、Referrer-Policy；`index.html:1` 加载 `https://telegram.org/js/telegram-web-app.js` 无 SRI/完整性校验。内联事件处理器会阻止严格 CSP，先重构再上 CSP。
3. **Telegram SDK 依赖**：Marketing/Operations 也加载了 Telegram SDK，但页面并不使用它（`marketing.html:11`、`operations.html:28`），增加阻塞与外部依赖面。可以在后台页去掉。
4. **trust boundary 与弹窗**：`prompt` 输入仅用于评价，被服务端截断/转义；无注入问题，但无长度提示。
5. **本地存储被篡改**：购物车/语言/`member` 本地标志可被篡改，但会员/权限/价格均由服务端重算；仅可能造成客户端显示错乱。
6. **直接 URL 访问**：后台页面本身不返回 401 HTML，只靠 JS 调 `/api/staff/me`；页面骨架/JS 可被任意人下载（不含数据）。这不是数据泄露，但与“隐藏后台”无关，安全边界在 API。

### 3.4 硬编码 / 演示数据 / 声明类问题

- 静态 10 道菜与英文/中文文案内嵌在 `app.js:10-21`；`/api/commerce/catalog` 失败时会作为兜底显示（结合 F06 有 live 模式风险）。
- USDT 固定汇率 3.6725 与金额换算内嵌（`app.js:136`），仅用于 trial；UI 已明确说明。 
- 首页位置、品牌文案、引用链接（Met Museum、Visit Beijing、DubaiRen）为静态内容（`app.js:117-123`、`gallery.js`）；这些是编辑内容，需品牌/法务确认。
- “外部渠道状态”三枚标签为硬编码（`launch.html:3`）；不要拿它当连接状态。
- `SITE`、Telegram 菜单按钮同样硬编码在 `index.js:9,32`。
- 测试 fixture 与 `README` 的 live reference 域名不要与当前部署混淆。

---

## 4. 后续建议

### 4.1 上线/对外演示前必须先做（建议按顺序）

1. **素材与文案（F01）**：替换全部 53 个占位图片（26 webp + 27 jpg）并补齐授权；上传 `hu-pan.mp4` 或移除视频/使用真实 poster；在替换前，把 `credit()` 的 “Hu Pan · press photo” 与首页“published venue photos”改为“占位/示意”，并暂停 Marketing 中带图发布。同步更新 `assets/README.md`。
2. **部署域名参数化（F02）**：把 `SITE` 改为环境变量（Worker var/secret），确保 Telegram webhook/menu、员工登录、通知、营销、归因、Origin 校验全部使用同一配置；在部署清单中列出修改点。
3. **支付方式产品决策（F04）**：要么恢复 3 选 1 radio UI 并让服务端/文档一致（到店支付、银行卡偏好、USDT 模拟），要么修改 README/TELEGRAM 与后台筛选器，明确“USDT 仅通过模拟配送体验”。同时移除死代码与未用样式。
4. **修复预约状态丢失（F05）** 与 **catalog 失败状态（F06）**；在真实 live 配置下走一遍下单。
5. **明确并落地 cashier 财务权限（F08）**、**live/trial 状态标签（F09）**。
6. **补齐前端源码/构建/测试（F03）**：至少恢复可维护的源文件与构建（或确定 `dist/client` 就是源码并冻结格式），建立 Playwright/E2E 冒烟（登录桩、下单、预约、AI、后台角色）、axe 可访问性与视觉回归；将 `?v=` 缓存参数交给构建生成。
7. **真实 Telegram 验证**：在测试 Bot/测试频道中验证 `/admin` 登录、initData、BackButton、通知发送、频道发布；确认 `app.js:71` 的 t.me 跳转在 Telegram 内外的行为。

### 4.2 可直接作为 MVP 演示（有条件）

以下在本地（合成 API）已走通，部署在正确域名 + 真实凭据后可演示：

- **trial 顾客流程**：菜单/搜索/购物车/预约/会员偏好、pickup/dinein 下单、delivery 下单 + USDT 沙盒页、AI 游客本地指南。
- **trial 员工流程**：Bot 登录审批 → 运营接单/备餐（kitchen）/订单状态 → 通知测试/记录 → 知识库（需先验证 PDF/Office 抽取）→ Launch 菜单/设置/财务/CRM/会员优惠 → Marketing 草稿/发布（真实频道就绪后）→ Staff 授权。
- **说明**：以上均为 trial / 模拟收付款；live 模式及真实收款、真实配送、真实 USDT 均不在当前演示范围。演示时需明确说明占位素材（F01）。

### 4.3 需要产品/老板确认的事项

- 会员：积分是否可兑换？等级名称/权益如何本地化？是否需要积分流水与等级进度？是否要生日权益自动化？
- 优惠券：顾客是否需要“我的优惠券/可用券列表”？是否需要定向发券？券不可用时的具体原因是否展示？
- 评价：是否要页内星级+文字表单？是否展示给其他顾客？是否需要审核/回复/删除？
- 支付：银行卡偏好是否保留？USDT 是否只绑定“配送”？trial delivery 是否真的需要真实地址（与 `LAUNCH.md:4` 冲突）？
- 配送：trial delivery 是否只是演示“USDT 模拟”？配送费/起送价/配送范围目前只有设置值和提示，无真实履约能力。
- CRM：只读足够，还是需要筛选、导出、分群、授权撤回/营销触达？ 
- 双语范围：Markdown 中“Chinese/English”是否涵盖员工后台？若包含，需补全 Marketing/Staff/Launch/运营切换与全部动态标签。
- 门店信息：是否需要在顾客端展示地址、电话、营业时间、停车/地图/官方社媒？
- 外部渠道状态：是否要做成实时状态而不是静态标签？
- 数据/合规：会员、营销同意、地址、顾客消息保留期限；Dubai/VAT、退款/优惠券会计口径。

### 4.4 建议的工程后续（优先级递减）

- 完成 F05–F10 + 预约输入、错误文案映射、审批弹窗改页内表单。
- 路由方案：在顾客 SPA 增加 hash/history 路由（home/menu/item/cart/reserve/orders/member/ai）与 Telegram BackButton；刷新保留当前页。
- 统一 i18n：集中 key/字典；后台也接入切换；订单/预约状态按 mode 使用不同标签；等级/occasion 翻译。
- 无障碍：颜色对比（尤其金色小字）、给数量/筛选/场景/时段补 `aria-label`/`aria-pressed`、优惠码 label、图库 dialog 名称与焦点管理、标题随页面变化、减少原生 prompt/confirm、保留 reduced-motion 支持。
- 安全加固：CSP/安全响应头、SDK SRI/仅顾客页加载、事件委托替代内联 handler（为 CSP 铺路）、对错误码与日志做展示层映射。
- 性能：真实图片/视频替换后评估体积、加 `width/height` 与响应式图；外部脚本 defer；剔除后台页无用 SDK。
- 测试：把本次手工发现的用例固化为 E2E（预约字段保持、支付方式 DOM、cashier 财务、移动端头部溢出、live 状态文案、KB 语言切换）。

### 4.5 交付前验证清单（建议 Lead 汇总时沿用）

- [ ] 53 个占位图/视频已替换或明确标注，Marketing 不向外部频道发送占位图。
- [ ] 独立部署域名下：Telegram 登录、下单、员工审批、营销发布、访问统计全部通过。
- [ ] 真实 Telegram 内验证：自动登录、/admin、BackButton、prompt/confirm、通知/推送。
- [ ] live 模式完整走查：catalog 加载成功/失败、菜单核定、时段/桌位、实收/退款、积分/优惠券/评价资格。
- [ ] 移动端 390/360 宽度：顾客端、运营、Launch、Marketing、Staff 均无横向滚动。
- [ ] 中文/英文切换后：状态、历史、通知、错误文案、aria-label 一致。
- [ ] cashier 财务权限符合老板确认口径（当前实现允许收款/退款，文档称只读）；kitchen 无联系方式/金额；marketing 无订单数据。
- [ ] 关键无障碍项通过 axe/人工读屏。

### 4.6 未验证项（状态透明）

- 真实 Telegram 客户端与 initData 登录、Bot 审批/通知/频道发布、BackButton、WebView 弹窗行为。
- 真实 Worker/D1/R2 的 API 返回细节、live 模式 UI、R2 文件上传/下载、PDF/Office 浏览器端抽取。
- AI 供应商可用性、真实用量/配额与费用；PDF 中文提取。
- 真机 iOS/Android、屏幕阅读器、弱网/离线；真实图片/视频替换后的性能。
- 真实营销归因/访问统计、通知送达状态（Telegram “accepted” 非已读）。

---

**附：本地验证速记（供复现）**

- 代码静态检查与文件清点见 §0。
- 页面渲染/交互：本地静态服务 + 合成 API；无头 Chromium 390×844、1280×900；覆盖路径见 §1.2/§1.3；console 除 Telegram SDK 自身日志外无异常。
- 已复现的关键现象：预约输入清空；pickup/delivery 支付区仅一条；cashier Launch 财务表单可操作；Marketing/Staff 在 390px 布局宽度 555/614；KB 历史在英文模式保持中文；占位图渲染为空白；缺 mp4 时英雄区仅灰底/海报。
- 未验证项见 §4.6；不要将本报告中的“合成 API 验证”表述为真实后端/Telegram 验证。
