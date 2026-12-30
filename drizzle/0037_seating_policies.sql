-- Agent B (seating): versioned minimum-spend / deposit policies per table.
-- A policy is only a rule record: it never charges, deducts or forfeits money.
-- Funds are registered by Agent A's settlement domain from verified receipts.
-- forfeiture stays 'undefined' until the restaurant confirms the late-cancel
-- threshold; collectable=1 only means staff MAY collect the deposit in person.
CREATE TABLE seating_policies (
 id TEXT PRIMARY KEY NOT NULL,
 table_id TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>=1),
 minimum_fils INTEGER CHECK(minimum_fils IS NULL OR (typeof(minimum_fils)='integer' AND minimum_fils>=0)),
 deposit_fils INTEGER CHECK(deposit_fils IS NULL OR (typeof(deposit_fils)='integer' AND deposit_fils>=0)),
 deposit_collectable INTEGER NOT NULL DEFAULT 0 CHECK(deposit_collectable IN (0,1)),
 forfeiture TEXT NOT NULL DEFAULT 'undefined'
  CHECK(forfeiture IN ('undefined','non_refundable_late_cancel','refundable')),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','retired')),
 note TEXT,
 created_by TEXT,
 created_at INTEGER NOT NULL,
 UNIQUE(table_id,version)
);
--> statement-breakpoint
CREATE INDEX seating_policies_table ON seating_policies(table_id,status);
--> statement-breakpoint
-- At most one active policy per table: activating one retires the others.
CREATE TRIGGER seating_policy_single_active
AFTER UPDATE OF status ON seating_policies WHEN NEW.status='active'
BEGIN
 UPDATE seating_policies SET status='retired'
 WHERE table_id=NEW.table_id AND id<>NEW.id AND status='active';
END;
