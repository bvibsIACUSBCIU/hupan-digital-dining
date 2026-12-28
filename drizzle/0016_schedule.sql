-- Overrides are keyed by the Dubai date on which service starts.
CREATE TABLE schedule_hours (
 date TEXT PRIMARY KEY NOT NULL,
 closed INTEGER NOT NULL CHECK(closed IN (0,1)),
 opening TEXT, cutoff TEXT, closing TEXT,
 revision TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL,
 CHECK(closed=1 OR (opening IS NOT NULL AND cutoff IS NOT NULL AND closing IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN entered_by TEXT;
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN minimum_fils INTEGER CHECK(minimum_fils IS NULL OR (typeof(minimum_fils)='integer' AND minimum_fils>=0));
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN deposit_fils INTEGER CHECK(deposit_fils IS NULL OR (typeof(deposit_fils)='integer' AND deposit_fils>=0));
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN service_day TEXT;
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN guest_notice TEXT;
--> statement-breakpoint
CREATE INDEX reservations_calendar ON guest_reservations(date,time,status);
--> statement-breakpoint
CREATE INDEX reservations_occupied ON guest_reservations(mode,table_id,date,time)
 WHERE status IN ('reviewed','completed') AND table_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX reservations_service ON guest_reservations(COALESCE(service_day,date)) WHERE status='reviewed';
