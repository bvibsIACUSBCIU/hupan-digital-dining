-- Agent B (seating): lookup indexes for preference/expansion review queues
-- and policy snapshots.
CREATE INDEX reservations_pref_table ON guest_reservations(pref_table_id)
 WHERE pref_table_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX reservations_expand_pending ON guest_reservations(expand_status)
 WHERE expand_status='pending';
--> statement-breakpoint
CREATE INDEX seating_imports_created ON seating_imports(created_at);
