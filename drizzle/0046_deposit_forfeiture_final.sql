-- v78 (Beta 2026-12-31 定版): deposit forfeiture rule finalized.
-- Rule: once a deposit is paid it cannot be cancelled back - a guest who
-- cancels or no-shows forfeits it in full ("一旦支付，不可取消，顾客违约不退").
-- This is still only a rule record: no code path auto-charges or auto-forfeits;
-- deposits are collected offline / via POS and registered by settlement.
-- Changes:
--  1. seating_policies CHECK widened with 'non_refundable' (table rebuild,
--     data, index and the single-active trigger preserved).
--  2. Existing collectable policies whose forfeiture was left 'undefined'
--     are finalized to 'non_refundable'. Non-collectable rows keep
--     'undefined' (no deposit exists to forfeit). Already-versioned policy
--     rows keep their amounts; only the rule label is finalized.
--  3. guest_reservations gains policy_forfeiture so a confirmed booking
--     snapshots the forfeiture wording alongside policy_id/policy_version;
--     later policy versions never rewrite an existing booking's snapshot.
CREATE TABLE seating_policies_v2 (
 id TEXT PRIMARY KEY NOT NULL,
 table_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>=1),
 minimum_fils INTEGER CHECK(minimum_fils IS NULL OR (typeof(minimum_fils)='integer' AND minimum_fils>=0)),
 deposit_fils INTEGER CHECK(deposit_fils IS NULL OR (typeof(deposit_fils)='integer' AND deposit_fils>=0)),
 deposit_collectable INTEGER NOT NULL DEFAULT 0 CHECK(deposit_collectable IN (0,1)),
 forfeiture TEXT NOT NULL DEFAULT 'undefined'
  CHECK(forfeiture IN ('undefined','non_refundable_late_cancel','non_refundable','refundable')),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','retired')),
 note TEXT,
 created_by TEXT,
 created_at INTEGER NOT NULL,
 UNIQUE(table_id,version)
);
--> statement-breakpoint
INSERT INTO seating_policies_v2(id,table_id,version,minimum_fils,deposit_fils,deposit_collectable,forfeiture,status,note,created_by,created_at)
 SELECT id,table_id,version,minimum_fils,deposit_fils,deposit_collectable,forfeiture,status,note,created_by,created_at FROM seating_policies;
--> statement-breakpoint
DROP TABLE seating_policies;
--> statement-breakpoint
ALTER TABLE seating_policies_v2 RENAME TO seating_policies;
--> statement-breakpoint
CREATE INDEX seating_policies_table ON seating_policies(table_id,status);
--> statement-breakpoint
CREATE TRIGGER seating_policy_single_active
AFTER UPDATE OF status ON seating_policies WHEN NEW.status='active'
BEGIN
 UPDATE seating_policies SET status='retired'
 WHERE table_id=NEW.table_id AND id<>NEW.id AND status='active';
END;
--> statement-breakpoint
UPDATE seating_policies SET forfeiture='non_refundable'
 WHERE deposit_collectable=1 AND forfeiture='undefined';
--> statement-breakpoint
ALTER TABLE guest_reservations ADD COLUMN policy_forfeiture TEXT;
