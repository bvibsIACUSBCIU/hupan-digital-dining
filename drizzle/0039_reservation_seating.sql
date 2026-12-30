-- Agent B (seating): reservation seating preferences, manual expansion review
-- and the policy snapshot taken when a booking is confirmed.
-- expand_status: none -> pending (guest/staff asks to exceed one table's
-- capacity, e.g. joined tables) -> approved/rejected by owner/manager only.
-- Approval never charges anything; it only relaxes the single-table capacity
-- guard for the table a manager explicitly assigns.
ALTER TABLE guest_reservations ADD COLUMN pref_zone TEXT;
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN pref_table_id TEXT;
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN expand_status TEXT NOT NULL DEFAULT 'none'
 CHECK(expand_status IN ('none','pending','approved','rejected'));
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN policy_id TEXT;
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN policy_version INTEGER;
