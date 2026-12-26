CREATE TABLE IF NOT EXISTS qing_knowledge_revisions (doc_id TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, body TEXT NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY(doc_id,revision));
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS knowledge_revision_insert AFTER INSERT ON qing_knowledge BEGIN INSERT OR IGNORE INTO qing_knowledge_revisions VALUES (NEW.id,NEW.revision,NEW.title,NEW.category,NEW.body,NEW.updated_at,NEW.updated_by); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS knowledge_revision_update AFTER UPDATE OF revision ON qing_knowledge WHEN NEW.revision!=OLD.revision BEGIN INSERT OR IGNORE INTO qing_knowledge_revisions VALUES (OLD.id,OLD.revision,OLD.title,OLD.category,OLD.body,OLD.updated_at,OLD.updated_by); INSERT OR IGNORE INTO qing_knowledge_revisions VALUES (NEW.id,NEW.revision,NEW.title,NEW.category,NEW.body,NEW.updated_at,NEW.updated_by); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_order_inventory_guard BEFORE INSERT ON guest_orders WHEN NEW.mode='live' BEGIN SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM restaurant_settings WHERE id=1 AND json_extract(body,'$.live')=1) OR EXISTS (SELECT 1 FROM json_each(NEW.items_json) l LEFT JOIN restaurant_products p ON p.id=json_extract(l.value,'$.id') WHERE p.id IS NULL OR json_extract(p.body,'$.active')!=1 OR json_extract(p.body,'$.approved')!=1 OR json_extract(p.body,'$.priceFils')!=json_extract(l.value,'$.priceFils') OR json_extract(p.body,'$.'||NEW.fulfil)!=1 OR (json_extract(p.body,'$.stock') IS NOT NULL AND json_extract(p.body,'$.stock')<json_extract(l.value,'$.qty'))) THEN RAISE(ABORT,'stock_or_price_changed') END; END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_order_inventory_reserve AFTER INSERT ON guest_orders WHEN NEW.mode='live' BEGIN UPDATE restaurant_products SET body=json_set(body,'$.stock',json_extract(body,'$.stock')-(SELECT json_extract(value,'$.qty') FROM json_each(NEW.items_json) WHERE json_extract(value,'$.id')=restaurant_products.id)),updated_at=NEW.created_at WHERE json_extract(body,'$.stock') IS NOT NULL AND id IN (SELECT json_extract(value,'$.id') FROM json_each(NEW.items_json)); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS live_order_inventory_release AFTER UPDATE OF status ON guest_orders WHEN NEW.mode='live' AND NEW.status IN ('cancelled','rejected') AND OLD.status IN ('submitted','reviewed') BEGIN UPDATE restaurant_products SET body=json_set(body,'$.stock',json_extract(body,'$.stock')+(SELECT json_extract(value,'$.qty') FROM json_each(NEW.items_json) WHERE json_extract(value,'$.id')=restaurant_products.id)),updated_at=NEW.updated_at WHERE json_extract(body,'$.stock') IS NOT NULL AND id IN (SELECT json_extract(value,'$.id') FROM json_each(NEW.items_json)); END;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS qing_usage_user_time ON qing_usage(user_id,created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS receipts_created ON actual_receipts(created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS refunds_created ON actual_refunds(created_at);
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN preorder_json TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN reservation_id TEXT;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS order_reservation ON guest_orders(reservation_id);
