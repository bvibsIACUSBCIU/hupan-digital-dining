// Agent E / A02 + E03(core): cross-domain money conservation through the real
// settlement API (isolated in-memory D1, mock sessions, no network).
// Proves, across the operations/settlement boundary:
//  - report() totals reconcile exactly with raw SQL sums of receipts;
//  - trial and live ledgers stay isolated from each other;
//  - collecting a ticket never rewrites the historical order amounts;
//  - settlement endpoints reject anonymous and out-of-scope roles.
// Run: node tests/muse-integration-conservation.mjs
import assert from 'node:assert/strict';
import {settlementApi} from '../dist/server/settlement.js';
import {makeDb, applyMigrations, d1, first, run, seedOrder} from './muse-integration-fixture.mjs';

const db = makeDb();
applyMigrations(db);
const DB = d1(db);
const SITE = 'https://test.invalid';
const day = '2026-01-02';

async function call(role, body, path = '', origin = SITE) {
  const ctx = {
    SITE,
    json: data => Response.json(data),
    bad: (error, status = 400) => Response.json({error}, {status}),
    staffSession: async () => role ? {role, id: 'qa-' + role} : null
  };
  const r = new Request(SITE + '/api/operations/settlement' + path, {
    method: body ? 'POST' : 'GET',
    headers: {origin, 'content-type': 'application/json'},
    body: body ? JSON.stringify(body) : undefined
  });
  const res = await settlementApi(r, {DB}, ctx);
  return {status: res.status, data: await res.json()};
}
const report = async (mode, role = 'manager') =>
  (await call(role, null, '?day=' + day + '&mode=' + mode)).data;

// Dine-in orders require an enabled dining table (trigger require_open_table).
run(db, "INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('visit','room',4,1,'qa-c1','visit')");
// A live-mode order can only be inserted while the live flag is on (guard in
// 0009); seed it first, then close live so the trial ledger is the working one.
run(db, "INSERT INTO restaurant_settings VALUES (1,'{\"live\":true}',1)");
seedOrder(db, {id: 'qa-live', total: 99000, mode: 'live', serviceDay: day});
run(db, "UPDATE restaurant_settings SET body='{\"live\":false}' WHERE id=1");
seedOrder(db, {id: 'qa-a', total: 18000, mode: 'trial', serviceDay: day});
seedOrder(db, {id: 'qa-b', total: 6000, mode: 'trial', serviceDay: day});

// Negative access across the domain boundary.
assert.equal((await call(null, null)).status, 401, 'anonymous settlement access must be 401');
assert.equal((await call('kitchen', null)).status, 403, 'kitchen must not read settlement');
assert.equal((await call('marketing', null)).status, 403, 'marketing must not read settlement');

// Snapshot historical amounts before any settlement activity.
const historyBefore = db.prepare('SELECT id,subtotal_fils,fee_fils,total_fils FROM guest_orders ORDER BY id').all();

// Collect both trial orders on one cash ticket.
const ticket = {
  action: 'collect', mode: 'trial', service_day: day, terminal: 'A', ticket_no: 'QA-001',
  method: 'cash', amount_fils: 24000,
  allocations: [{order_id: 'qa-a', amount_fils: 18000}, {order_id: 'qa-b', amount_fils: 6000}],
  pos_items: []
};
const collected = await call('cashier', ticket);
assert.equal(collected.status, 200, JSON.stringify(collected.data));

// Report reconciles with raw SQL.
const sqlAllocated = first(db,
  'SELECT coalesce(sum(amount_fils),0) s FROM settlement_allocations').s;
const trial = await report('trial');
assert.equal(trial.total.allocated_net_fils, 24000, 'trial allocated must equal collected fils');
assert.equal(trial.total.allocated_net_fils, sqlAllocated, 'report must reconcile with SQL allocation sum');

// Ledger isolation: the live order never leaks into trial and vice versa.
const live = await report('live');
assert.notEqual(live.total.allocated_net_fils, 24000, 'live report must not include trial collection');
assert.equal(first(db, "SELECT count(*) n FROM settlement_order_state WHERE order_id='qa-live'").n, 0,
  'live order must stay untouched by trial collection');

// History is immutable: settlement activity never rewrites order amounts.
const historyAfter = db.prepare('SELECT id,subtotal_fils,fee_fils,total_fils FROM guest_orders ORDER BY id').all();
assert.deepEqual(historyAfter, historyBefore, 'historical order amounts must not change after collection');

console.log('muse-integration-conservation: OK');
