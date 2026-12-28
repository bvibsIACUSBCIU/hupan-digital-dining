-- Enforce staffing and service invariants inside each database write.
CREATE TRIGGER keep_enabled_owner BEFORE UPDATE OF role,enabled ON staff_members
 WHEN OLD.role='owner' AND OLD.enabled=1 AND (NEW.role<>'owner' OR NEW.enabled<>1)
 AND NOT EXISTS(SELECT 1 FROM staff_members WHERE role='owner' AND enabled=1 AND user_id<>OLD.user_id)
 BEGIN SELECT RAISE(ABORT,'last_owner'); END;
--> statement-breakpoint
CREATE TRIGGER revoke_staff_access AFTER UPDATE OF role,enabled ON staff_members
 WHEN OLD.role<>NEW.role OR NEW.enabled=0
 BEGIN DELETE FROM staff_sessions WHERE user_id=OLD.user_id; END;
--> statement-breakpoint
CREATE TRIGGER protect_confirmed_table BEFORE UPDATE OF enabled,capacity ON dining_tables
 WHEN EXISTS(SELECT 1 FROM guest_reservations b WHERE b.table_id=OLD.id
  AND b.status='reviewed' AND b.mode='live'
  AND (NEW.enabled=0 OR b.guests>NEW.capacity))
 BEGIN SELECT RAISE(ABORT,'active_booking_conflict'); END;
--> statement-breakpoint
CREATE INDEX orders_pending_review ON guest_orders(mode,status,created_at);
--> statement-breakpoint
CREATE INDEX bookings_pending_review ON guest_reservations(mode,status,created_at);
