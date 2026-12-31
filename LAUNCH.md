# HU PAN · 首批营业准备

正式站已接单。请按 [操作卡](docs/湖畔_首批门店操作卡.md) 处理真实业务。旧演练指南不能用于正式站，禁止在正式账本录入虚构小票。正式站的演练账本只读。

- 正式菜单仅显示已审核上架项。库存由 D1 在正式下单时扣除。备餐前取消或拒绝归还库存，已录收银机后的取消不自动回补。
- 堂食由顾客扫码绑桌后直接点菜：提交订单时系统自动开桌，加菜凭桌码并入同一餐次；员工也可预先手动开台。结账收款全部结清且订单完成后桌台自动清台回空桌，手动清台作兜底。服务员在两张独立表单完成核单和原 POS 登记，厨房只读。预约占桌 90 分钟，员工确认才生效。自提必须核验订单号。
- 外卖地址用于配送，演练只填虚构地址。坐标可选，服务端计算后不保存。正式外卖由老板独立启用，现金或刷卡货到付款。首页到店指南下方设有独立的 USDT 模拟入口，可为配送购物车生成 15 分钟演示账单。
- 收银只按 AED 登记小票，一票可含同次用餐多批及有依据的收银机独有项。差异未决不得结清。店长和老板可以更正、登记全票退款、导出日结。旧逐单收款入口已停用。
- WhatsApp 仅人工联系。Telegram 用户与员工均须真机验证，不使用营业群做测试。
- 升级前核对 D1 备份、已执行迁移、正式员工和菜单。未核准的测试桌不可启用。暂停接单仍允许处理已有订单和预约。

## 阶段二首批本地验收

仅在隔离的本地环境中使用虚构数据。此批不需要新增数据库迁移。

| 角色 | 操作 | 预期结果 |
|---|---|---|
| 未登录顾客 | 打开青瓷 | 只显示登录和人工联系入口 |
| 已登录顾客 | 问“北京烤鸭可以外卖吗？”和“明天营业时间” | 显示菜单渠道、预计等待时间和指定营业日的营业或休息安排，标出来源 |
| 已登录顾客 | 问“明天 2 位，19:00 有位吗？”并点选时段 | 进入订位页，带入日期、人数和时间。若余位变化，时间留空并提示重选。未提交时后台没有预约 |
| 店长 | 设售罄、改价、重新审核后分别查询 | 先显示售罄，待审核时查不到菜品，重新上架后显示新价 |
| 老板 | 进入接单后台的知识中心，保存含 sample@example.invalid 的草稿，再发布 | 阻止发布。改为公开内容后可发布，新问题能检索到该资料，撤下后停止检索 |
| 老板或店长 | 刷新青瓷 AI 运营中心 | 可查看当日模型请求和余量，使用达 80% 时显示提醒 |

- 直接查菜、营业时间和订位不占模型额度。按迪拜自然日，每位顾客最多 20 次模型请求，全店最多 150 次。失败和系统探测都占用总额，顾客报表排除系统探测。默认在第 120 次提示。费用上限待核定。
- 发布前逐条核对标题和文字是否可公开，尤其需复查旧资料中从文件名生成的标题。自动检查只覆盖常见文本格式，图片及扫描件仍需手工录入。撤下后不会清除顾客已看到的回复。
- 遇到过敏、清真等问题，请顾客直接联系店员确认。人工入口提供联系方式，系统不会替顾客发消息。

## Identity upgrade (phase 1B)
- Guest sign-in is Telegram-only: automatic inside the Mini App, private bot code in a browser. Use /login for guests and /stafflogin for staff.
- Guest sessions are server-side, last 7 days and are revoked on sign-out. Signed-out visitors can browse only: no ordering, reservation, pickup or Qingci replies. Guests without Telegram see WhatsApp and phone contact entries.
- Staff sign in at /staff-login with their own Telegram account; the previous link-approval flow is removed. Roles: owner, manager, cashier_waiter, waiter, cashier, kitchen, marketing. Refunds can be recorded only by a manager or owner. Multiple owners are allowed. Changing a role or disabling a member revokes all of that member's sessions.

## V22 additions
- Owner-controlled loyalty program: disabled by default; review bilingual terms and points/tier rules before enabling. Points awarded only once for completed paid enrolled-member orders; full refunds reverse points. Owner-generated coupons use fixed AED discounts, minimum spend, expiry, global usage caps and one active redemption per guest. Guest reviews accepted once for paid completed live orders. No automatic promotional message is sent.
- Live availability by time and party size, preselected dishes attached to booking, optional linkage from confirmed reservation to order.
- Actual ledger period summaries, knowledge textual revisions and AI-associated order metrics. These metrics indicate prior successful chat within 24 hours, not causal attribution.
