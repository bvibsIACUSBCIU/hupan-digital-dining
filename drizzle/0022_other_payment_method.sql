-- v53: allow 'other' payment method (cash/card/other big buttons at the till).
-- SQLite cannot alter a CHECK constraint, so both ledger tables are rebuilt.
-- Production: apply explicitly (wrangler d1 migrations apply) before relying on
-- 'other'; until then the Worker reports methods=[cash,card] and rejects 'other'
-- with other_method_not_enabled, so cash/card keep working without this migration.
PRAGMA foreign_keys=OFF;
--> statement-breakpoint
DROP VIEW IF EXISTS settlement_order_state;
--> statement-breakpoint
DROP TRIGGER IF EXISTS actual_receipt_only_live;
--> statement-breakpoint
DROP TRIGGER IF EXISTS settlement_whole_refund;
--> statement-breakpoint
DROP TRIGGER IF EXISTS settlement_validate;
--> statement-breakpoint
DROP TRIGGER IF EXISTS settlement_apply;
--> statement-breakpoint
DROP TRIGGER IF EXISTS settlement_reverse;
--> statement-breakpoint
DROP TRIGGER IF EXISTS settlement_order_guard;
--> statement-breakpoint
DROP TRIGGER IF EXISTS actual_receipt_status;
--> statement-breakpoint
DROP TRIGGER IF EXISTS actual_refund_check;
--> statement-breakpoint
DROP TRIGGER IF EXISTS actual_refund_status;
--> statement-breakpoint
CREATE TABLE settlement_tickets_v53 (
 id TEXT PRIMARY KEY NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('trial','live')),
 service_day TEXT NOT NULL,
 terminal TEXT NOT NULL COLLATE NOCASE,
 ticket_no TEXT NOT NULL COLLATE NOCASE,
 method TEXT NOT NULL CHECK(method IN ('cash','card','other')),
 amount_fils INTEGER NOT NULL CHECK(typeof(amount_fils)='integer' AND amount_fils>0),
 allocations TEXT NOT NULL CHECK(json_type(allocations)='array' AND json_array_length(allocations)>0),
 pos_items TEXT NOT NULL CHECK(json_type(pos_items)='array'),
 difference_fils INTEGER NOT NULL CHECK(typeof(difference_fils)='integer'),
 actor TEXT NOT NULL, created_at INTEGER NOT NULL,
 replaces TEXT UNIQUE REFERENCES settlement_tickets_v53(id),
 reason TEXT NOT NULL DEFAULT '',
 superseded INTEGER NOT NULL DEFAULT 0 CHECK(superseded IN (0,1))
);
--> statement-breakpoint
INSERT INTO settlement_tickets_v53 SELECT * FROM settlement_tickets;
--> statement-breakpoint
DROP TABLE settlement_tickets;
--> statement-breakpoint
ALTER TABLE settlement_tickets_v53 RENAME TO settlement_tickets;
--> statement-breakpoint
CREATE UNIQUE INDEX settlement_number ON settlement_tickets(mode,service_day,terminal,ticket_no) WHERE superseded=0;
--> statement-breakpoint
CREATE TABLE actual_receipts_v53 (id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE, amount_fils INTEGER NOT NULL CHECK(amount_fils>0), method TEXT NOT NULL CHECK(method IN ('cash','card','other')), reference TEXT NOT NULL, actor TEXT NOT NULL, created_at INTEGER NOT NULL, FOREIGN KEY(order_id) REFERENCES guest_orders(id));
--> statement-breakpoint
INSERT INTO actual_receipts_v53 SELECT * FROM actual_receipts;
--> statement-breakpoint
DROP TABLE actual_receipts;
--> statement-breakpoint
ALTER TABLE actual_receipts_v53 RENAME TO actual_receipts;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS receipts_created ON actual_receipts(created_at);
--> statement-breakpoint
CREATE VIEW settlement_order_state AS
 SELECT a.order_id,t.id AS ticket_id,t.mode,t.service_day,t.ticket_no,
 CASE WHEN r.ticket_id IS NOT NULL THEN 'refunded' WHEN t.difference_fils<>0 THEN 'difference' ELSE 'balanced' END AS status,
 CASE WHEN t.difference_fils=0 AND r.ticket_id IS NULL AND (t.mode='trial' OR o.payment_status='collected')
 THEN 1 ELSE 0 END AS settled
 FROM settlement_allocations a JOIN settlement_tickets t ON a.ticket_id=t.id
 JOIN guest_orders o ON o.id=a.order_id LEFT JOIN settlement_refunds r ON r.ticket_id=t.id
 WHERE t.superseded=0;
--> statement-breakpoint
CREATE TRIGGER actual_receipt_only_live BEFORE INSERT ON actual_receipts BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM guest_orders o JOIN settlement_allocations a ON a.order_id=o.id
   JOIN settlement_tickets t ON t.id=a.ticket_id
   WHERE o.id=NEW.order_id AND o.mode='live' AND t.mode='live'
     AND o.fulfil IN ('pickup','dinein','delivery') AND o.status IN ('preparing','ready')
     AND o.payment_status='not_collected' AND o.total_fils=NEW.amount_fils
     AND a.amount_fils=NEW.amount_fils AND t.method=NEW.method AND t.actor=NEW.actor
     AND t.difference_fils=0 AND t.superseded=0 AND t.ticket_no=NEW.reference
 ) THEN RAISE(ABORT,'invalid settlement') END;
END;
--> statement-breakpoint
CREATE TRIGGER settlement_whole_refund BEFORE INSERT ON actual_refunds BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM actual_receipts p JOIN settlement_allocations a ON a.order_id=p.order_id
   JOIN settlement_refunds r ON r.ticket_id=a.ticket_id
   WHERE p.id=NEW.receipt_id AND r.reference=NEW.reference AND r.actor=NEW.actor
 ) THEN RAISE(ABORT,'whole ticket refund required') END;
END;
--> statement-breakpoint
CREATE TRIGGER settlement_validate BEFORE INSERT ON settlement_tickets BEGIN
 SELECT CASE WHEN NEW.mode='live' AND NOT EXISTS (
    SELECT 1 FROM restaurant_settings WHERE id=1 AND json_extract(body,'$.live')=1
 ) THEN RAISE(ABORT,'settlement mode changed') END;
 SELECT CASE WHEN EXISTS (
    SELECT 1 FROM json_each(NEW.pos_items) WHERE json_type(value,'$.amount_fils') IS NOT 'integer'
     OR json_extract(value,'$.amount_fils')<=0 OR coalesce(length(trim(json_extract(value,'$.reason'))),0)=0
 ) OR NEW.difference_fils<>NEW.amount_fils
    - (SELECT sum(json_extract(value,'$.amount_fils')) FROM json_each(NEW.allocations))
    - (SELECT coalesce(sum(json_extract(value,'$.amount_fils')),0) FROM json_each(NEW.pos_items))
 THEN RAISE(ABORT,'invalid allocation') END;
 SELECT CASE WHEN EXISTS (
   SELECT 1 FROM json_each(NEW.allocations) l LEFT JOIN guest_orders o ON o.id=json_extract(l.value,'$.order_id')
   WHERE o.id IS NULL OR o.mode<>NEW.mode OR o.status NOT IN ('preparing','ready')
    OR o.payment_status<>'not_collected' OR o.payment_method='usdt'
    OR o.fulfil NOT IN ('pickup','dinein','delivery')
    OR coalesce(nullif(o.service_day,''),nullif(o.pickup_date,''),date(o.created_at/1000,'unixepoch','+4 hours'))<>NEW.service_day
    OR json_type(l.value,'$.amount_fils') IS NOT 'integer' OR o.total_fils<>json_extract(l.value,'$.amount_fils')
    OR (json_array_length(NEW.allocations)>1 AND (o.fulfil<>'dinein' OR nullif(o.dining_id,'') IS NULL OR
      o.dining_id IS NOT (SELECT dining_id FROM guest_orders WHERE id=json_extract(NEW.allocations,'$[0].order_id'))))
 ) THEN RAISE(ABORT,'invalid settlement order') END;
 SELECT CASE WHEN NEW.replaces IS NOT NULL AND (
   NEW.difference_fils<>0 OR length(trim(NEW.reason))=0 OR NOT EXISTS (
     SELECT 1 FROM settlement_tickets WHERE id=NEW.replaces AND superseded=0 AND difference_fils<>0
      AND mode=NEW.mode AND service_day=NEW.service_day AND terminal=NEW.terminal AND ticket_no=NEW.ticket_no
   )
 ) THEN RAISE(ABORT,'invalid settlement correction') END;
 UPDATE settlement_tickets SET superseded=1 WHERE id=NEW.replaces;
 DELETE FROM settlement_allocations WHERE ticket_id=NEW.replaces;
END;
-- The order PK locks disputed batches too. ABORT rolls back the header, all
-- allocations, status changes and any supersession, even without D1 batch().
--> statement-breakpoint
CREATE TRIGGER settlement_apply AFTER INSERT ON settlement_tickets BEGIN
 INSERT INTO settlement_allocations(order_id,ticket_id,amount_fils)
   SELECT json_extract(value,'$.order_id'),NEW.id,json_extract(value,'$.amount_fils') FROM json_each(NEW.allocations);
 INSERT INTO actual_receipts(id,order_id,amount_fils,method,reference,actor,created_at)
   SELECT lower(hex(randomblob(16))),order_id,amount_fils,NEW.method,NEW.ticket_no,NEW.actor,NEW.created_at
   FROM settlement_allocations WHERE ticket_id=NEW.id AND NEW.mode='live' AND NEW.difference_fils=0;
END;
--> statement-breakpoint
CREATE TRIGGER settlement_reverse AFTER INSERT ON settlement_refunds BEGIN
 SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM settlement_tickets WHERE id=NEW.ticket_id AND superseded=0 AND difference_fils=0
    AND service_day<=NEW.service_day
 ) THEN RAISE(ABORT,'invalid settlement refund') END;
 INSERT INTO actual_refunds(id,receipt_id,amount_fils,reference,actor,created_at)
   SELECT lower(hex(randomblob(16))),p.id,p.amount_fils,NEW.reference,NEW.actor,NEW.created_at
   FROM settlement_allocations a JOIN settlement_tickets t ON a.ticket_id=t.id
   JOIN actual_receipts p ON p.order_id=a.order_id WHERE t.id=NEW.ticket_id AND t.mode='live';
 SELECT CASE WHEN EXISTS (
    SELECT 1 FROM settlement_allocations a JOIN settlement_tickets t ON a.ticket_id=t.id
    JOIN guest_orders o ON o.id=a.order_id WHERE t.id=NEW.ticket_id AND t.mode='live' AND o.payment_status<>'refunded'
 ) THEN RAISE(ABORT,'incomplete settlement refund') END;
END;
--> statement-breakpoint
CREATE TRIGGER settlement_order_guard BEFORE UPDATE OF status ON guest_orders
 WHEN OLD.status<>NEW.status AND NEW.status IN ('cancelled','rejected','completed') BEGIN
 SELECT CASE WHEN NEW.status='completed' AND (OLD.mode='live' OR OLD.service_day IS NOT NULL
   OR EXISTS (SELECT 1 FROM settlement_allocations WHERE order_id=OLD.id))
   AND NOT EXISTS (SELECT 1 FROM settlement_order_state WHERE order_id=OLD.id AND settled=1)
 THEN RAISE(ABORT,'payment_required') END;
 SELECT CASE WHEN NEW.status IN ('cancelled','rejected') AND EXISTS (
   SELECT 1 FROM settlement_order_state WHERE order_id=OLD.id AND status<>'refunded'
 ) THEN RAISE(ABORT,'refund_required') END;
END;

--> statement-breakpoint
CREATE TRIGGER actual_receipt_status AFTER INSERT ON actual_receipts BEGIN UPDATE guest_orders SET payment_status='collected',payment_method=NEW.method,updated_at=NEW.created_at WHERE id=NEW.order_id; END;
--> statement-breakpoint
CREATE TRIGGER actual_refund_check BEFORE INSERT ON actual_refunds BEGIN SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM actual_receipts a JOIN guest_orders o ON o.id=a.order_id WHERE a.id=NEW.receipt_id AND a.amount_fils=NEW.amount_fils AND o.payment_status='collected') THEN RAISE(ABORT,'invalid refund') END; END;
--> statement-breakpoint
CREATE TRIGGER actual_refund_status AFTER INSERT ON actual_refunds BEGIN UPDATE guest_orders SET payment_status='refunded',updated_at=NEW.created_at WHERE id=(SELECT order_id FROM actual_receipts WHERE id=NEW.receipt_id); END;
--> statement-breakpoint
PRAGMA foreign_keys=ON;
