CREATE TABLE IF NOT EXISTS loyalty_settings (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, updated_at INTEGER NOT NULL);
--> statement-breakpoint
ALTER TABLE guest_preferences ADD COLUMN member INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE guest_preferences ADD COLUMN birthday_month INTEGER;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS loyalty_points (order_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, points INTEGER NOT NULL CHECK(points>=0), created_at INTEGER NOT NULL, reversed_at INTEGER);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS guest_reviews (order_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5), comment TEXT NOT NULL, created_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS restaurant_coupons (code TEXT PRIMARY KEY, discount_fils INTEGER NOT NULL CHECK(discount_fils>0), minimum_fils INTEGER NOT NULL CHECK(minimum_fils>0), max_uses INTEGER NOT NULL CHECK(max_uses>0), expires_at INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, created_by TEXT NOT NULL);
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN discount_fils INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN coupon_code TEXT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS order_coupon ON guest_orders(coupon_code,user_id,status);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_coupon_guard BEFORE INSERT ON guest_orders WHEN NEW.coupon_code IS NOT NULL BEGIN SELECT CASE WHEN NEW.mode!='live' OR NOT EXISTS (SELECT 1 FROM restaurant_coupons c WHERE c.code=NEW.coupon_code AND c.enabled=1 AND c.expires_at>NEW.created_at AND NEW.subtotal_fils>=c.minimum_fils AND NEW.discount_fils=MIN(c.discount_fils,NEW.subtotal_fils-1) AND NEW.total_fils=NEW.subtotal_fils+NEW.fee_fils-NEW.discount_fils AND (SELECT COUNT(*) FROM guest_orders o WHERE o.coupon_code=c.code AND o.status NOT IN ('cancelled','rejected'))<c.max_uses AND NOT EXISTS (SELECT 1 FROM guest_orders o WHERE o.coupon_code=c.code AND o.user_id=NEW.user_id AND o.status NOT IN ('cancelled','rejected'))) THEN RAISE(ABORT,'coupon_unavailable') END; END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS loyalty_award AFTER UPDATE OF status ON guest_orders WHEN NEW.mode='live' AND NEW.status='completed' AND OLD.status!='completed' AND NEW.payment_status='collected' BEGIN INSERT OR IGNORE INTO loyalty_points(order_id,user_id,points,created_at) SELECT NEW.id,NEW.user_id,CAST(NEW.total_fils*json_extract(l.body,'$.pointsPerAed')/100 AS INTEGER),NEW.updated_at FROM loyalty_settings l JOIN guest_preferences g ON g.user_id=NEW.user_id WHERE l.id=1 AND json_extract(l.body,'$.enabled')=1 AND g.member=1; END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS loyalty_refund_reverse AFTER UPDATE OF payment_status ON guest_orders WHEN NEW.payment_status='refunded' AND OLD.payment_status!='refunded' BEGIN UPDATE loyalty_points SET reversed_at=NEW.updated_at WHERE order_id=NEW.id AND reversed_at IS NULL; END;
