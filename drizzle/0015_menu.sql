-- Keep 0009's inventory checks, reservation and release triggers intact.
ALTER TABLE restaurant_products ADD COLUMN menu_actor TEXT;
--> statement-breakpoint
ALTER TABLE restaurant_products ADD COLUMN menu_revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE menu_history (
  id INTEGER PRIMARY KEY,
  product_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT NOT NULL,
  changed_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX menu_history_product ON menu_history(product_id,id);
--> statement-breakpoint
CREATE TRIGGER menu_price_review BEFORE UPDATE OF body ON restaurant_products
WHEN json_extract(NEW.body,'$.approved')=1
 AND json_extract(NEW.body,'$.priceFils') IS NOT json_extract(OLD.body,'$.priceFils')
BEGIN
  SELECT RAISE(ABORT,'menu_price_review');
END;
--> statement-breakpoint
CREATE TRIGGER menu_created AFTER INSERT ON restaurant_products BEGIN
  INSERT INTO menu_history(product_id,actor,action,after_json,changed_at)
  VALUES(NEW.id,COALESCE(NEW.menu_actor,'system'),
    CASE WHEN NEW.menu_revision=0 THEN 'import' ELSE 'create' END,NEW.body,NEW.updated_at);
END;
--> statement-breakpoint
CREATE TRIGGER menu_edited AFTER UPDATE OF body ON restaurant_products BEGIN
  INSERT INTO menu_history(product_id,actor,action,before_json,after_json,changed_at)
  VALUES(NEW.id,
    CASE WHEN NEW.menu_revision=OLD.menu_revision THEN 'system' ELSE NEW.menu_actor END,
    CASE WHEN NEW.menu_revision=OLD.menu_revision THEN 'inventory'
         WHEN json_extract(NEW.body,'$.priceFils') IS NOT json_extract(OLD.body,'$.priceFils') THEN 'price'
         WHEN json_extract(NEW.body,'$.approved')=1 AND json_extract(OLD.body,'$.approved') IS NOT 1 THEN 'approve'
         WHEN json_extract(OLD.body,'$.approved')=1 AND json_extract(NEW.body,'$.approved') IS NOT 1 THEN 'unapprove'
         ELSE 'edit' END,OLD.body,NEW.body,NEW.updated_at);
  -- An order and a menu edit can share a millisecond. Invalidate stale forms even then.
  UPDATE restaurant_products SET updated_at=OLD.updated_at+1
    WHERE id=NEW.id AND NEW.updated_at<=OLD.updated_at;
END;
