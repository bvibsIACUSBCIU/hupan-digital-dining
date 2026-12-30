# 周末点心自助（Weekend Dim Sum Buffet）

- 商品 ID：`pkg-weekend-dimsum-buffet`（自定义商品，不占用 2026 菜单编号，不影响既有 SKU）
- 价格：AED 188 / 位（priceFils=18800），按位计价（`perPerson:true`）
- 可售时段：周六、周日 12:00–17:00（迪拜时间，`saleWindow`，结束时刻不含）
- 渠道：仅堂食
- 上线方式：不预置为数据库商品行（避免改变既有商品基数）。草稿载荷在
  `dist/server/catalog-rules.js` 的 `weekendBuffetProduct`，经 safeProduct 校验；
  老板在菜单管理中按此内容新建，核定并上架后才可售卖。在此之前顾客端不可见、不可售。

## 待餐厅确认（确认前不正式启用）

1. AED 188 是否含 5% VAT（菜单价为未税口径，自助口径未定）
2. 儿童价（年龄界限与价格）
3. 最后入座时间（17:00 是结束时间还是最后入座时间未定）
4. 自助包含的菜品清单（自助菜单另补）

## 资格接口（供 A 交易 / B 预约调用）

`dist/server/catalog-rules.js` 的 `productEligibility(product, {when, qty, channel})`：
统一校验核定/上架状态、价格待定、询价、渠道、库存与可售时段，并返回
`totalFils = priceFils × qty`（按位商品 qty 为人数）。未核定、未上架、
时段外或窗口未配置一律 fail-closed（eligible=false 并给出 reasons）。
写入时用 `eligibilitySnapshot(product, result, when)` 留快照（单价、数量、
总额、库存、价格版本、校验时间），事后改价不改已留痕的报价。

## 厨房档口映射（供 C 通知路由）

同文件的 `stationForProduct(product)` / `stationForGroup(group)`：按菜单
分类映射到点心部、烧味档（含烤鸭）、拉面档、炒锅、上杂、日料档、茶饮档；
未知分类回落通用「厨房」，不丢单。
