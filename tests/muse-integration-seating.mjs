// Agent E / B01 (data side): reconcile the merchant-supplied 75-table seating
// fixture (tests/fixtures/muse-seating-75.csv, copied verbatim from the
// handover package reference/seating-75.csv) against the confirmed business
// facts in reference/03-餐厅业务事实.md:
//   75 unique tables, 342-353 seats, per-zone table/seat counts,
//   T6=6 / T7=8 / T56=6 / T57=8, VIP-1..4 minimum spend + deposit,
//   T59 large hall table 12-15 with minimum spend 6000 and NO deposit yet
//   (deposit exception still undecided -> deposit must stay empty here).
// This validates the import source data only; the B-domain import itself is
// Agent B's delivery and is re-tested after integration.
// Run: node tests/muse-integration-seating.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const tables = parseCsv(readFileSync('tests/fixtures/muse-seating-75.csv', 'utf8').replace(/^﻿/, ''));
assert.equal(tables.length, 75, 'fixture must contain exactly 75 tables');
assert.equal(new Set(tables.map(t => t.table_id)).size, 75, 'table_id must be unique');

const sum = (rows, k) => rows.reduce((s, r) => s + Number(r[k] || 0), 0);
assert.equal(sum(tables, 'capacity_min_or_standard'), 342, 'standard seats must total 342');
assert.equal(sum(tables, 'capacity_max'), 353, 'max seats must total 353');

const byZone = {};
for (const t of tables) (byZone[t.zone] ??= []).push(t);
const zoneFacts = { // zone: [tables, standard seats, max seats]
  GF_HALL: [11, 46, 46], GF_JAPANESE_COUNTER: [2, 8, 8], GF_TERRACE: [17, 76, 76],
  FF_HALL: [9, 46, 49], FF_BAR_COUNTER: [2, 8, 8], FF_PRIVATE_ROOM: [4, 28, 36],
  FF_TERRACE: [30, 130, 130]
};
assert.deepEqual(Object.keys(byZone).sort(), Object.keys(zoneFacts).sort(), 'zone set must match business facts');
for (const [zone, [n, std, max]] of Object.entries(zoneFacts)) {
  assert.equal(byZone[zone].length, n, zone + ' table count');
  assert.equal(sum(byZone[zone], 'capacity_min_or_standard'), std, zone + ' standard seats');
  assert.equal(sum(byZone[zone], 'capacity_max'), max, zone + ' max seats');
}

const byId = Object.fromEntries(tables.map(t => [t.table_id, t]));
for (const [id, cap] of [['T6', 6], ['T7', 8], ['T56', 6], ['T57', 8]]) {
  assert.equal(Number(byId[id].capacity_max), cap, id + ' capacity');
}
const vip = { // id: [min, max, min_spend, deposit]
  'VIP-1': [12, 16, 6000, 1000], 'VIP-2': [6, 8, 3000, 500],
  'VIP-3': [6, 8, 3000, 500], 'VIP-4': [4, 4, 1500, 500]
};
for (const [id, [min, max, spend, dep]] of Object.entries(vip)) {
  const t = byId[id];
  assert.ok(t, id + ' must exist');
  assert.equal(Number(t.capacity_min_or_standard), min, id + ' min capacity');
  assert.equal(Number(t.capacity_max), max, id + ' max capacity');
  assert.equal(Number(t.min_spend_aed), spend, id + ' minimum spend');
  assert.equal(Number(t.deposit_aed), dep, id + ' deposit');
}
// T59: minimum spend confirmed, deposit exception still undecided.
assert.equal(Number(byId['T59'].capacity_min_or_standard), 12);
assert.equal(Number(byId['T59'].capacity_max), 15);
assert.equal(Number(byId['T59'].min_spend_aed), 6000);
assert.equal(byId['T59'].deposit_aed, '', 'T59 deposit must stay undecided/empty until the store confirms');
// Non-private-room tables carry no deposit in the confirmed facts.
for (const t of tables) {
  if (t.type !== 'private_room') assert.equal(t.deposit_aed, '', t.table_id + ' must not carry a deposit');
}
console.log('muse-integration-seating: OK (75 tables, 342-353 seats, zones + VIP/T59 reconcile)');
