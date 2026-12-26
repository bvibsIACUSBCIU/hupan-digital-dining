CREATE TABLE IF NOT EXISTS restaurant_settings (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, updated_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS restaurant_products (id TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at INTEGER NOT NULL);
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN mode TEXT NOT NULL DEFAULT 'trial';
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN mode TEXT NOT NULL DEFAULT 'trial';
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN table_id TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS confirmed_table_slot ON guest_reservations(date,time,table_id) WHERE mode='live' AND status IN ('reviewed','completed') AND table_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS actual_receipts (id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE, amount_fils INTEGER NOT NULL CHECK(amount_fils>0), method TEXT NOT NULL CHECK(method IN ('cash','card')), reference TEXT NOT NULL, actor TEXT NOT NULL, created_at INTEGER NOT NULL, FOREIGN KEY(order_id) REFERENCES guest_orders(id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS actual_refunds (id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL UNIQUE, amount_fils INTEGER NOT NULL CHECK(amount_fils>0), reference TEXT NOT NULL, actor TEXT NOT NULL, created_at INTEGER NOT NULL, FOREIGN KEY(receipt_id) REFERENCES actual_receipts(id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS guest_preferences (user_id TEXT PRIMARY KEY, marketing_consent INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS actual_receipt_only_live BEFORE INSERT ON actual_receipts BEGIN SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM guest_orders WHERE id=NEW.order_id AND mode='live' AND fulfil IN ('pickup','dinein') AND status IN ('reviewed','preparing','ready') AND payment_status='not_collected' AND total_fils=NEW.amount_fils) THEN RAISE(ABORT,'invalid settlement') END; END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS actual_receipt_status AFTER INSERT ON actual_receipts BEGIN UPDATE guest_orders SET payment_status='collected',payment_method=NEW.method,updated_at=NEW.created_at WHERE id=NEW.order_id; END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS actual_refund_check BEFORE INSERT ON actual_refunds BEGIN SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM actual_receipts a JOIN guest_orders o ON o.id=a.order_id WHERE a.id=NEW.receipt_id AND a.amount_fils=NEW.amount_fils AND o.payment_status='collected') THEN RAISE(ABORT,'invalid refund') END; END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS actual_refund_status AFTER INSERT ON actual_refunds BEGIN UPDATE guest_orders SET payment_status='refunded',updated_at=NEW.created_at WHERE id=(SELECT order_id FROM actual_receipts WHERE id=NEW.receipt_id); END;
