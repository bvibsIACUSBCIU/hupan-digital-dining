# Hu Pan Telegram deployment
Configure the four environment variables via Sites runtime secrets, not source code.
Bot username can be public. Token and webhook/setup secrets must remain server-side.
After deployment, privately POST /api/telegram/setup with Authorization: Bearer <TELEGRAM_SETUP_SECRET>.
It verifies getMe, sets webhook, menu button and command list, checks getWebhookInfo.
The WebApp validates Telegram initData signatures and a 5-minute freshness window, then issues a 24-hour HttpOnly session.
No real payments, restaurant fulfilment, or backend membership records are enabled by Telegram authentication alone.

## Marketing studio
Set TELEGRAM_CHANNEL to the explicitly authorized public channel @username after its owner adds the bot as channel admin with permission to post messages. No channel messages are sent during deployment or setup.
The owner or a channel administrator with posting permissions can send /admin to the bot, authenticate with Telegram, save campaign drafts and publish them with express confirmation. Campaign data and aggregate (not unique or purchase) link visits persist in D1. Publishing uncertainty is marked for review rather than automatically retried. No automatic scheduling, AI API, marketing direct messages, stored-value, payments or partner settlement is enabled.

## Trial commerce operations
Customers submit through a verified Telegram identity. The server validates the catalog and calculates illustrative AED totals. Orders and reservations are stored in D1 with an idempotency key and explicit trial consent; selected payment method is a preference only. No card data, wallet destination or real payment is collected, and all staff states are rehearsal states.
Staff with posting permissions in the configured Hu Pan channel may open Operations via /admin. The dashboard paginates all orders and reservations, shows customer details with access controls, audit history, trial workflow, and browser-session attribution. Optional Telegram alerts are private and contain only request IDs; the admin must opt in and have initiated the bot conversation.
Do not use trial prices, lead/visit counts or test workflow as actual revenue, commission or fulfilment records. Real merchant catalog, licensed payment provider, payment confirmation/reconciliation, actual fulfilment, inventory and refunds require separate verified configuration.

## Independent staff access
Browser login at /staff-login uses a five-minute browser-bound challenge, confirmation by the authorized staff member in the bot private chat, and a separate opaque 12-hour staff session (hashed at rest). The first owner can claim once only when Telegram confirms their official channel creator status; posting admins are not automatically staff. Afterwards only the owner can authorize employee IDs or revoke them. Employee /whoami shows only their own Telegram ID. Roles: owner, manager, cashier (read-only payment preferences during trial), kitchen (reviewed/preparing/ready orders without contact or monetary fields), and marketing (campaigns only). A disabled member's sessions are revoked. Staff API authorization is independent from guest Telegram sessions and channel administration. Update the Bot webhook allowed_updates to include callback_query using the protected /api/telegram/setup when deploying this revision. All commerce remains trial.

## Private staff alerts
The verified owner receives trial order/reservation alerts by default unless they explicitly disable them. Managers and cashiers opt in. Submitted orders, completed order rehearsals, submitted reservations, reviewed and completed reservation rehearsals create idempotent recipient-specific notification records. Telegram sends only request ID, non-sensitive line item/booking summary, selected payment preference and explicit trial/uncollected status; no guest names, phone numbers or addresses. Each recipient can test private delivery and see Telegram API acceptance/unconfirmed delivery status; acceptance does not guarantee the recipient read the message. No automatic retry of possibly delivered messages.

### USDT sandbox (V16)
USDT selection creates a 15-minute simulated invoice with a fixed illustrative AED/USDT rate. The guest can simulate confirmation; owner/manager/cashier can inspect a separate ledger and eligible subscribed staff receive a simulated confirmation notification. No wallet, blockchain transfer, payment provider, actual collection, or revenue accounting is enabled. The existing real-payment status remains not_collected.

### Qingci live AI (V17)
Configure QING_AI_BASE_URL, QING_AI_MODEL and QING_AI_KEY in hosted environment secrets. Signed-in Mini App users and direct private Telegram messages share limits (20 attempts per guest per Dubai calendar day, 150 overall, 700 max output tokens per attempt). The model receives menu context and bounded recent user-provided conversation; no order contact data or credentials are included. The model cannot silently submit orders or reservations. Guest web previews still use clearly marked local menu guidance. Staff operations show actual provider-reported token usage; pricing is not guessed. A short-lived one-use deployment probe can be enabled through QING_AI_PROBE; never commit its value.

### Owner knowledge center (V18)
Operations center owner-only knowledge management. D1 stores draft text and published searchable chunks; KB_FILES R2 stores original attachments, privately downloaded through owner authorization. Supported originals: PDF, DOCX, XLSX, TXT/MD/CSV/JSON, PNG/JPEG/WebP up to 8 MB. Browser text extraction supports readable PDF and Office Open XML; scanned files/images require manually entered text. Source length up to 18,000 characters; split longer documents. Saving a draft does not change the published snapshot. Owner explicitly publishes/unpublishes; Qingci uses only relevant published snippets from a bounded keyword retrieval (not a vector embedding service). Do not publish customer PII, credentials, or confidential material. No automatic OCR or full revision archive.
