# HU PAN launch readiness — V21 upgrade
- Default trial mode, existing records preserved. Owner can review each product, photo, opening hours, table list, guest terms and explicit live-mode switch at /launch.
- Live mode: pickup/dine-in and booking requests, in-person payment only. Exact paid amount recorded against a live order by authorized staff; full-refund record, duplicate and trial settlement protection. No transfers are initiated by the application.
- Delivery: USDT simulation only in trial; disabled in live mode pending authorized channel and confirmed provider callback. No real address, wallet, quote or payment.
- WhatsApp sharing attribution only; Business API, verified sender and message templates pending.
- Table assignment occurs at staff confirmation; slots use configured duration. Current menu quantity is remaining available stock, decremented atomically for live orders and restored when cancelled or rejected before preparation.
- Customer consent and preferences persist; completed collected live orders inform customer spend. Membership rewards are pending business rules.
- Qingci reads its HTTPS API root from `QING_AI_BASE_URL` for both Mini App and private bot chat. Model name and key use `QING_AI_MODEL` and `QING_AI_KEY` Worker secrets. A production probe confirmed a real reply with reported token usage. Real Telegram client delivery remains a separate end-to-end check.
- Qingci uses current menu plus approved knowledge; actual provider usage is reported when supplied. OCR, autonomous transaction tools, advanced marketing automation, schedules, accounting integrations and formal staff training remain follow-up work.
- Before owner activates live: verify menu and imagery rights, hours, slots, policies, staff IDs, real credentials, end-to-end bot receipt and recovery/backup procedure. Keep payment credentials out of source code; rotate previously shared keys.
- Local tests: node tests/launch-test.mjs and other tests/*.mjs. Local test fixtures do not enter production data.

## Identity upgrade (phase 1B)
- Guest sign-in is Telegram-only: automatic inside the Mini App, Telegram Login widget in a browser. The site domain must be linked to the bot in BotFather (`/setdomain`) before browser sign-in works.
- Guest sessions are server-side, last 7 days and are revoked on sign-out. Signed-out visitors can browse only: no ordering, reservation, pickup or Qingci replies. Guests without Telegram see WhatsApp and phone contact entries.
- Staff sign in at /staff-login with their own Telegram account; the previous link-approval flow is removed. Roles: owner, manager, cashier_waiter, waiter, cashier, kitchen, marketing. Refunds can be recorded only by a manager or owner. Multiple owners are allowed. Changing a role or disabling a member revokes all of that member's sessions.

## V22 additions
- Owner-controlled loyalty program: disabled by default; review bilingual terms and points/tier rules before enabling. Points awarded only once for completed paid enrolled-member orders; full refunds reverse points. Owner-generated coupons use fixed AED discounts, minimum spend, expiry, global usage caps and one active redemption per guest. Guest reviews accepted once for paid completed live orders. No automatic promotional message is sent.
- Live availability by time and party size, preselected dishes attached to booking, optional linkage from confirmed reservation to order.
- Actual ledger period summaries, knowledge textual revisions and AI-associated order metrics. These metrics indicate prior successful chat within 24 hours, not causal attribution.
