# HU PAN · 首批营业准备

正式站已接单。请按 [操作卡](docs/湖畔_首批门店操作卡.md) 处理真实业务。旧演练指南不能用于正式站，禁止在正式账本录入虚构小票。正式站的演练账本只读。

- 正式菜单仅显示已审核上架项。库存由 D1 在正式下单时扣除。备餐前取消或拒绝归还库存，已录收银机后的取消不自动回补。
- 堂食先开台再扫码，Telegram 登录后点菜和加菜。服务员手工录入原 POS，厨房只读。预约占桌 90 分钟，员工确认才生效。自提必须核验订单号。
- 外卖地址用于配送，演练只填虚构地址。坐标可选，服务端计算后不保存。正式外卖由老板独立启用，现金或刷卡货到付款。USDT 模拟仅对购物车生成 15 分钟演示账单。
- 收银只按 AED 登记小票，一票可含同次用餐多批及有依据的收银机独有项。差异未决不得结清。店长和老板可以更正、登记全票退款、导出日结。旧逐单收款入口已停用。
- WhatsApp 仅人工联系。Telegram 用户与员工均须真机验证，不使用营业群做测试。
- 升级前核对 D1 备份、已执行迁移、正式员工和菜单。未核准的测试桌不可启用。暂停接单仍允许处理已有订单和预约。

## Identity upgrade (phase 1B)
- Guest sign-in is Telegram-only: automatic inside the Mini App, private bot code in a browser. Use /login for guests and /stafflogin for staff.
- Guest sessions are server-side, last 7 days and are revoked on sign-out. Signed-out visitors can browse only: no ordering, reservation, pickup or Qingci replies. Guests without Telegram see WhatsApp and phone contact entries.
- Staff sign in at /staff-login with their own Telegram account; the previous link-approval flow is removed. Roles: owner, manager, cashier_waiter, waiter, cashier, kitchen, marketing. Refunds can be recorded only by a manager or owner. Multiple owners are allowed. Changing a role or disabling a member revokes all of that member's sessions.

## V22 additions
- Owner-controlled loyalty program: disabled by default; review bilingual terms and points/tier rules before enabling. Points awarded only once for completed paid enrolled-member orders; full refunds reverse points. Owner-generated coupons use fixed AED discounts, minimum spend, expiry, global usage caps and one active redemption per guest. Guest reviews accepted once for paid completed live orders. No automatic promotional message is sent.
- Live availability by time and party size, preselected dishes attached to booking, optional linkage from confirmed reservation to order.
- Actual ledger period summaries, knowledge textual revisions and AI-associated order metrics. These metrics indicate prior successful chat within 24 hours, not causal attribution.
