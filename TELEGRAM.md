# Hu Pan Telegram deployment
Configure the four environment variables via Sites runtime secrets, not source code.
Bot username can be public. Token and webhook/setup secrets must remain server-side.
After deployment, privately POST /api/telegram/setup with Authorization: Bearer <TELEGRAM_SETUP_SECRET>.
It verifies getMe, sets webhook, menu button and command list, checks getWebhookInfo.
The WebApp validates Telegram initData signatures and a 5-minute freshness window, then issues a 7-day server-side session (only its hash is stored) that sign-out revokes.
Browser guests use /login and staff use /stafflogin in a private chat with the configured bot. Open the public bot link, tap Start and paste only the 12-character Hu Pan code into the matching portal. Codes expire in three minutes, are stored as digests, and are consumed once. The browser flow does not require the legacy widget domain binding. Never provide a Telegram account password or Telegram account verification code.
Signed-out visitors can browse only; ordering, reservations and Qingci require sign-in.
No real payments, restaurant fulfilment, or backend membership records are enabled by Telegram authentication alone.

## Marketing studio
Set TELEGRAM_CHANNEL to the explicitly authorized public channel @username after its owner adds the bot as channel admin with permission to post messages. No channel messages are sent during deployment or setup.
Only authorized staff can enter the staff portal via /admin. Channel posting rights alone do not grant restaurant operations access.

## 首批营业入口

顾客可通过 /menu、/reserve、/orders、/qingci、/help 打开菜单、预约、个人订单、青瓷或人工帮助。小程序与网页共用登录账号和服务端价格。正式频道发布、修改 webhook 或更新 Bot 命令菜单均须另行核准。
桌码链接由 /tables 生成，默认进入对应桌的堂食菜单。员工使用 /admin 或 /staff-login。顾客私聊状态通知失败时，以后台为准并人工跟进。

## 阶段二青瓷私聊

在机器人私聊中发送 `/qingci` 可查看指引，也可以直接发送“明天营业时间”“北京烤鸭多少钱？”或“Table for 2 tomorrow at 19:00”。普通文字查询与网页、小程序共用同一套菜单和订位规则。群聊或频道消息不参与问答。

私聊以文字列出可申请的时间和参考来源。请顾客打开小程序自行申请订位。网页和小程序中的时段按钮会带入订位页并复查。资料不足时给出餐厅联系方式。查询不会自动代订或向员工转发内容。

在本地运行 `node tests/entry-test.mjs` 可模拟机器人回调和重复更新。验收无需改动线上 webhook 或发送真实消息。

## Independent staff access
Browser login at /staff-login checks a one-use staff code, looks the account up in the staff table and issues a separate opaque 12-hour staff session (hashed at rest). The earlier browser-challenge and bot-approval flow is removed; callback queries are ignored. The first owner can claim once only when Telegram confirms their official channel creator status; posting admins are not automatically staff. Afterwards only an owner can authorize employee IDs, change roles or disable members. Employee /whoami shows only their own Telegram ID. Roles: owner, manager, cashier_waiter, waiter, cashier, kitchen and marketing. Refunds can be recorded only by a manager or owner; a cashier or cashier_waiter may record an actual receipt but not a refund. Waiters can verify order amounts but have no access to receipt entry or financial reports. Kitchen has read-only access to preparing and ready batches recorded in the POS without contact or monetary fields; marketing sees campaigns only. Several owners may exist, and the last active owner cannot be disabled. Changing a role or disabling a member revokes all of that member's sessions. Staff API authorization is independent from guest Telegram sessions and channel administration. Production orders and reservations are live.

## Private staff alerts (v55 role-based)

Alerts go only to the responsible role: owner (daily settlement, cancellation approvals, payment differences/refunds, pause changes), manager (cancellations, reservations, new orders, overdue), cashier (review/collection), waiter (serve/clear table), kitchen (preparing/stop cooking, no amounts), marketing (publish results, coupon daily summary). If no responsible member can receive, it falls back to manager then owner. Each alert uses an icon template (title line, divider, ≤5 body lines, ≤3 buttons deep-linking to the handling page); cancellation requests carry Approve/Decline callback buttons for owner/manager. Later stages of the same order edit the original message instead of spamming; urgent events (cancellation, overdue, stop cooking) send a fresh message quoting the original. Preferences (master switch, categories, 中文/English) are per staff member in Operations or via `/alerts` in the bot; cancellation approvals always reach owner/manager. The five-minute scheduled check escalates live requests pending at least ten minutes to the manager and sends yesterday's settlement/coupon summaries after Dubai midnight. Alerts exclude guest names, phone numbers and addresses. Delivery failures do not undo a saved request.

## USDT simulation

The independent 15-minute demonstration uses the delivery basket subtotal at a fixed illustrative rate. It does not create an order, change a payment, notify staff or affect revenue. Legacy sandbox order creation is retired.

### Qingci live AI (V17)
Configure QING_AI_BASE_URL, QING_AI_MODEL and QING_AI_KEY in hosted environment secrets. Set `QING_AI_BASE_URL` to the HTTPS API root, currently `https://modelflare.dev/v1`. Mini App and private bot chat share this configuration. The server appends `/chat/completions`, normalizes trailing slashes and rejects URLs with credentials, queries or fragments. It uses `redirect: "manual"` and treats redirect responses as provider failures, without forwarding credentials. This works with the existing Worker compatibility date, which does not support `redirect: "error"`. Signed-in Mini App users and direct private Telegram messages share limits (20 attempts per guest per Dubai calendar day, 150 overall, 700 max output tokens per attempt). The model receives menu context and bounded recent user-provided conversation; no order contact data or credentials are included. The model cannot silently submit orders or reservations. Signed-out web visitors are shown a sign-in prompt instead of an answer. Staff operations show actual provider-reported token usage; pricing is not guessed. A short-lived one-use deployment probe can be enabled through QING_AI_PROBE; never commit its value.

### Owner knowledge center (V18)
Operations center owner-only knowledge management. D1 stores draft text and published searchable chunks; KB_FILES R2 stores original attachments, privately downloaded through owner authorization. Supported originals: PDF, DOCX, XLSX, TXT/MD/CSV/JSON, PNG/JPEG/WebP up to 8 MB. Browser text extraction supports readable PDF and Office Open XML; scanned files/images require manually entered text. Source length up to 18,000 characters; split longer documents. Saving a draft does not change the published snapshot. Owner explicitly publishes/unpublishes; Qingci uses only relevant published snippets from a bounded keyword retrieval (not a vector embedding service). Do not publish customer PII, credentials, or confidential material. No automatic OCR or full revision archive.
