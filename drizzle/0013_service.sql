CREATE TABLE dining_tables (
 id TEXT PRIMARY KEY NOT NULL, area TEXT NOT NULL, capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 30),
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), code TEXT UNIQUE NOT NULL, dining_id TEXT UNIQUE
);
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN dining_id TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN table_id TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN claimed_by TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN pos_ref TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN pickup_date TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN dispatch_json TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN service_day TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN entered_by TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN delivered_at INTEGER;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN guest_notice TEXT;
--> statement-breakpoint
CREATE INDEX orders_dining ON guest_orders(dining_id,status);
--> statement-breakpoint
CREATE INDEX orders_service_day ON guest_orders(service_day,mode);
--> statement-breakpoint
CREATE TRIGGER require_open_table BEFORE INSERT ON guest_orders WHEN NEW.fulfil='dinein' BEGIN
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM dining_tables WHERE enabled=1 AND id=NEW.table_id AND dining_id=NEW.dining_id)
 THEN RAISE(ABORT,'table_closed') END;
END;
--> statement-breakpoint
CREATE TRIGGER require_pos BEFORE UPDATE OF status ON guest_orders WHEN NEW.status='preparing' AND NEW.service_day IS NOT NULL BEGIN
 SELECT CASE WHEN OLD.status!='reviewed' OR OLD.claimed_by IS NULL OR COALESCE(length(trim(NEW.pos_ref)),0)=0
 THEN RAISE(ABORT,'pos_required') END;
END;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN last_actor TEXT;
--> statement-breakpoint
ALTER TABLE guest_orders ADD COLUMN last_action TEXT;
--> statement-breakpoint
CREATE TRIGGER service_submit AFTER INSERT ON guest_orders WHEN NEW.service_day IS NOT NULL BEGIN
 INSERT INTO operation_events VALUES (lower(hex(randomblob(16))),'order',NEW.id,'submitted',COALESCE('staff:'||NEW.entered_by,'guest'),'',NEW.created_at);
END;
--> statement-breakpoint
CREATE TRIGGER service_progress AFTER UPDATE OF last_action ON guest_orders BEGIN
 INSERT INTO operation_events VALUES (lower(hex(randomblob(16))),'order',NEW.id,NEW.last_action,NEW.last_actor,CASE WHEN NEW.last_action='preparing' THEN NEW.pos_ref ELSE NEW.staff_note END,NEW.updated_at);
END;
