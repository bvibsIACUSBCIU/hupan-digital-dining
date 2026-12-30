-- v77 (Agent A 交易与结算)：金额快照、渠道代录、外币实收、报价配置。
-- 只追加，不改 0000-0025 既有迁移。旧单新列默认即 legacy 口径，金额不变。
ALTER TABLE guest_orders ADD COLUMN vat_fils INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN vat_rate_bps INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN pricing_version TEXT NOT NULL DEFAULT 'legacy';
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN external_order_id TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN external_paid INTEGER NOT NULL DEFAULT 0 CHECK(external_paid IN (0,1));
--> statement-breakpoint
-- 渠道代录去重：同一来源 + 平台单号只落一单（部分唯一索引，普通单不受影响）。
CREATE UNIQUE INDEX IF NOT EXISTS guest_orders_external ON guest_orders(source,external_order_id) WHERE external_order_id IS NOT NULL;
--> statement-breakpoint
-- 0010 优惠券守卫的总额等式不含 VAT；重建为含 VAT 口径（vat_fils=0 时与旧式完全等价）。
DROP TRIGGER IF EXISTS live_coupon_guard;
--> statement-breakpoint
CREATE TRIGGER live_coupon_guard BEFORE INSERT ON guest_orders WHEN NEW.coupon_code IS NOT NULL BEGIN SELECT CASE WHEN NEW.mode!='live' OR NOT EXISTS (SELECT 1 FROM restaurant_coupons c WHERE c.code=NEW.coupon_code AND c.enabled=1 AND c.expires_at>NEW.created_at AND NEW.subtotal_fils>=c.minimum_fils AND NEW.discount_fils=MIN(c.discount_fils,NEW.subtotal_fils-1) AND NEW.total_fils=NEW.subtotal_fils+NEW.fee_fils-NEW.discount_fils+NEW.vat_fils AND (SELECT COUNT(*) FROM guest_orders o WHERE o.coupon_code=c.code AND o.status NOT IN ('cancelled','rejected'))<c.max_uses AND NOT EXISTS (SELECT 1 FROM guest_orders o WHERE o.coupon_code=c.code AND o.user_id=NEW.user_id AND o.status NOT IN ('cancelled','rejected'))) THEN RAISE(ABORT,'coupon_unavailable') END; END;
--> statement-breakpoint
-- 0009 库存预留/释放：平台已支付单不扣本店库存（平台侧自行管理），直营单不变。
DROP TRIGGER IF EXISTS live_order_inventory_reserve;
--> statement-breakpoint
CREATE TRIGGER live_order_inventory_reserve AFTER INSERT ON guest_orders WHEN NEW.mode='live' AND NEW.external_paid=0 BEGIN UPDATE restaurant_products SET body=json_set(body,'$.stock',json_extract(body,'$.stock')-(SELECT json_extract(value,'$.qty') FROM json_each(NEW.items_json) WHERE json_extract(value,'$.id')=restaurant_products.id)),updated_at=NEW.created_at WHERE json_extract(body,'$.stock') IS NOT NULL AND id IN (SELECT json_extract(value,'$.id') FROM json_each(NEW.items_json)); END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS live_order_inventory_release;
--> statement-breakpoint
CREATE TRIGGER live_order_inventory_release AFTER UPDATE OF status ON guest_orders WHEN NEW.mode='live' AND NEW.external_paid=0 AND NEW.status IN ('cancelled','rejected') AND OLD.status IN ('submitted','reviewed') BEGIN UPDATE restaurant_products SET body=json_set(body,'$.stock',json_extract(body,'$.stock')+(SELECT json_extract(value,'$.qty') FROM json_each(NEW.items_json) WHERE json_extract(value,'$.id')=restaurant_products.id)),updated_at=NEW.updated_at WHERE json_extract(body,'$.stock') IS NOT NULL AND id IN (SELECT json_extract(value,'$.id') FROM json_each(NEW.items_json)); END;
--> statement-breakpoint
-- 0014/0022 的完结守卫要求本店小票结清；平台已支付单款项在平台侧结清，
-- 重建时仅对 completed 条款豁免 external_paid=1（退款条款不变，无小票自然不触发）。
DROP TRIGGER IF EXISTS settlement_order_guard;
--> statement-breakpoint
CREATE TRIGGER settlement_order_guard BEFORE UPDATE OF status ON guest_orders
 WHEN OLD.status<>NEW.status AND NEW.status IN ('cancelled','rejected','completed') BEGIN
 SELECT CASE WHEN NEW.status='completed' AND OLD.external_paid=0 AND (OLD.mode='live' OR OLD.service_day IS NOT NULL
   OR EXISTS (SELECT 1 FROM settlement_allocations WHERE order_id=OLD.id))
   AND NOT EXISTS (SELECT 1 FROM settlement_order_state WHERE order_id=OLD.id AND settled=1)
 THEN RAISE(ABORT,'payment_required') END;
 SELECT CASE WHEN NEW.status IN ('cancelled','rejected') AND EXISTS (
   SELECT 1 FROM settlement_order_state WHERE order_id=OLD.id AND status<>'refunded'
 ) THEN RAISE(ABORT,'refund_required') END;
END;
--> statement-breakpoint
-- 报价/渠道配置（VAT 开关与税率、司机名单等）。单行表，body 为 JSON。
CREATE TABLE IF NOT EXISTS commerce_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, updated_at INTEGER NOT NULL
);
--> statement-breakpoint
-- 外币实收登记：只登记员工录入的原币金额/汇率/AED 值，系统不自动换算。
-- amount_minor 为原币最小单位（如分/美分）；rate_micro = 1 单位原币折 AED × 1e6（员工录入，可空）。
CREATE TABLE IF NOT EXISTS fx_receipts (
 id TEXT PRIMARY KEY NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('trial','live')),
 service_day TEXT NOT NULL,
 ticket_no TEXT NOT NULL,
 currency TEXT NOT NULL CHECK(currency<>'AED'),
 amount_minor INTEGER NOT NULL CHECK(typeof(amount_minor)='integer' AND amount_minor>0),
 rate_micro INTEGER CHECK(rate_micro IS NULL OR (typeof(rate_micro)='integer' AND rate_micro>0)),
 aed_fils INTEGER CHECK(aed_fils IS NULL OR (typeof(aed_fils)='integer' AND aed_fils>0)),
 expected_fils INTEGER CHECK(expected_fils IS NULL OR (typeof(expected_fils)='integer' AND expected_fils>0)),
 difference_fils INTEGER,
 actor TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS fx_receipts_day ON fx_receipts(mode,service_day);
