// Agent E / E02: migration drills.
//  1. Empty database: full migration chain applies cleanly, core tables exist.
//  2. Migration numbering audit: baseline 0000-0025 files are intact and
//     contiguous; any new file must be >= 0026 (contract: append-only).
//     Post-0025 numbers follow the frozen segment allocation (contract 02:
//     gaps inside/between segments are allowed): C 0026-0030, D 0031-0035,
//     B 0036-0040, A 0041-0045. Controller-reviewed at integration time:
//     strict global contiguity was replaced by segment-ownership audit.
//  3. Upgrade drill: build a database at the 0025 schema, seed sentinel
//     "legacy" rows, then apply every later migration and prove the legacy
//     rows and their money amounts survive byte-identical.
// Run: node tests/muse-integration-migrations.mjs
import assert from 'node:assert/strict';
import {makeDb, applyMigrations, migrationFiles, first, run} from './muse-integration-fixture.mjs';

const BASELINE = [
  '0000_campaigns.sql', '0001_channel_navigation.sql', '0002_operations.sql',
  '0003_staff_access.sql', '0004_staff_notifications.sql', '0005_sandbox_payments.sql',
  '0006_qing_usage.sql', '0007_qing_knowledge.sql', '0008_launch.sql',
  '0009_inventory_knowledge.sql', '0010_loyalty.sql', '0011_foundation.sql',
  '0012_identity.sql', '0013_service.sql', '0014_settlement.sql', '0015_menu.sql',
  '0016_schedule.sql', '0017_demo.sql', '0018_tables.sql', '0019_service_guards.sql',
  '0020_telegram_codes.sql', '0021_cancel_requests.sql', '0022_other_payment_method.sql',
  '0023_operation_log.sql', '0024_notification_prefs.sql', '0025_reservation_tg.sql'
];

// --- 2. numbering audit ------------------------------------------------------
const files = migrationFiles();
assert.deepEqual(files.slice(0, BASELINE.length), BASELINE,
  'baseline migrations 0000-0025 must not be renamed, removed or reordered');
{
  // Baseline stays contiguous (checked above). New files: strictly
  // increasing, unique, >= 0026, and inside a reserved segment.
  // v78 extension (controller, per Beta's 2026-12-31 decisions): numbers
  // from 0046 onward form the post-v77 decision segment; the four frozen
  // v77 segments above are unchanged.
  const SEGMENTS = [[26, 30], [31, 35], [36, 40], [41, 45], [46, 99]];
  const seen = new Set();
  let prev = 25;
  for (const name of files.slice(BASELINE.length)) {
    const n = Number(name.slice(0, 4));
    assert.ok(n >= 26, 'new migration must be >= 0026: ' + name);
    assert.ok(n > prev, 'migration numbering must strictly increase: ' + name);
    assert.ok(!seen.has(n), 'duplicate migration number: ' + name);
    assert.ok(SEGMENTS.some(([lo, hi]) => n >= lo && n <= hi),
      'migration outside reserved segments: ' + name);
    seen.add(n); prev = n;
  }
}

// --- 1. empty database -------------------------------------------------------
{
  const db = makeDb();
  applyMigrations(db);
  const tables = new Set(db.prepare(
    "SELECT name FROM sqlite_master WHERE type IN ('table','view')").all().map(r => r.name));
  for (const t of ['guest_orders', 'dining_tables', 'actual_receipts', 'actual_refunds',
    'settlement_order_state', 'restaurant_settings', 'staff_members', 'guest_reservations']) {
    assert.ok(tables.has(t), 'missing core table after full migration: ' + t);
  }
  console.log('PASS empty-db full migration, core tables present');
}

// --- 3. 0025 -> latest upgrade drill -----------------------------------------
{
  const db = makeDb();
  applyMigrations(db, {through: '0025'});
  // Sentinel legacy rows written against the 0025 schema. The dine-in order
  // needs its enabled dining table first (trigger require_open_table, 0013).
  run(db, "INSERT INTO dining_tables VALUES ('qa-visit','qa-area',4,1,'qa-code','qa-visit')");
  // Live-mode order inserts require the live flag (trigger in 0009).
  run(db, "INSERT INTO restaurant_settings VALUES (1,'{\"live\":true}',1)");
  run(db, `INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,
    phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,
    status,source,created_at,updated_at,mode,dining_id,table_id,pos_ref,service_day)
    VALUES ('qa-legacy-order','qa-user','qa-legacy-order','','','qa-name','qa-phone','dinein','qa-address',
    '','','[]',10000,0,10000,'cash','ready','qa-test',1700000000000,1700000000000,'live','qa-visit',
    'qa-visit','qa-pos','2026-01-01')`);
  // Post-0014 the ledger is settlement_tickets/allocations; direct inserts
  // into actual_receipts are rejected by design ('invalid settlement').
  run(db, `INSERT INTO settlement_tickets VALUES ('qa-legacy-ticket','live','2026-01-01','A','QA-LEG',
    'card',10000,'[{"order_id":"qa-legacy-order","amount_fils":10000}]','[]',0,'qa-test',
    1700000000000,NULL,'qa legacy',0)`);
  // A trigger expands the ticket's allocations JSON into settlement_allocations.
  const before = first(db, 'SELECT * FROM guest_orders WHERE id=?', 'qa-legacy-order');
  const colsBefore = new Set(Object.keys(before));
  const countsBefore = {
    orders: first(db, 'SELECT count(*) n FROM guest_orders').n,
    allocations: first(db, 'SELECT count(*) n FROM settlement_allocations').n
  };
  applyMigrations(db, {after: '0025'});
  const after = first(db, 'SELECT * FROM guest_orders WHERE id=?', 'qa-legacy-order');
  // Every column that existed at 0025 must survive byte-identical. Columns
  // added by later migrations may only appear with their documented legacy
  // defaults (0041: pricing_version 'legacy', no external order linkage).
  const projected = Object.fromEntries(Object.entries(after).filter(([k]) => colsBefore.has(k)));
  assert.deepEqual({...projected}, {...before}, 'legacy order row must survive upgrade unchanged');
  const added = Object.keys(after).filter(k => !colsBefore.has(k));
  if (added.includes('pricing_version')) assert.equal(after.pricing_version, 'legacy');
  if (added.includes('external_order_id')) assert.equal(after.external_order_id, null);
  if (added.includes('external_paid')) assert.equal(after.external_paid, 0);
  assert.equal(first(db, 'SELECT count(*) n FROM guest_orders').n, countsBefore.orders);
  assert.equal(first(db, 'SELECT count(*) n FROM settlement_allocations').n, countsBefore.allocations);
  assert.equal(first(db, "SELECT amount_fils FROM settlement_allocations WHERE order_id='qa-legacy-order'").amount_fils, 10000);
  const extra = migrationFiles().filter(f => f.slice(0, 4) > '0025');
  console.log('PASS 0025 upgrade drill, legacy rows conserved; post-0025 migrations applied: ' +
    (extra.length ? extra.join(', ') : '(none yet)'));
}
console.log('muse-integration-migrations: OK');
