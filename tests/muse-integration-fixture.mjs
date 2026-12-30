// Agent E (independent QA) shared fixture for muse-integration-*.mjs.
// In-memory SQLite + ordered drizzle migrations + D1-shaped adapter.
// Mirrors the idiom used by the existing tests/*.mjs suite; no production
// data, credentials or network access. Fake rows use the 'qa-' id prefix.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, readdirSync} from 'node:fs';

export function migrationFiles() {
  return readdirSync('drizzle').filter(f => f.endsWith('.sql')).sort();
}

// Apply migrations in filename order. Options:
//   through: only files whose 4-digit prefix is <= through (e.g. '0025')
//   after:   only files whose 4-digit prefix is >  after   (upgrade step)
export function applyMigrations(db, {through = null, after = null} = {}) {
  for (const name of migrationFiles()) {
    const num = name.slice(0, 4);
    if (through && num > through) continue;
    if (after && num <= after) continue;
    db.exec(readFileSync('drizzle/' + name, 'utf8'));
  }
}

export function makeDb() {
  return new DatabaseSync(':memory:');
}

export function first(db, sql, ...params) {
  return db.prepare(sql).get(...params);
}

export function run(db, sql, ...params) {
  return db.prepare(sql).run(...params);
}

// Minimal D1 adapter with the same shape as the existing test suites.
export function d1(db) {
  return {
    prepare(sql) {
      let args = [];
      return {
        bind(...a) { args = a; return this; },
        async run() { return {meta: db.prepare(sql).run(...args)}; },
        async first() { return db.prepare(sql).get(...args) ?? null; },
        async all() { return {results: db.prepare(sql).all(...args)}; }
      };
    },
    async batch(statements) { return Promise.all(statements.map(s => s.all())); }
  };
}

// Seed one guest order with the final (post-0025) schema, same column set as
// tests/settlement-test.mjs. All money is integer fils.
export function seedOrder(db, {id, total, mode = 'trial', serviceDay, fulfil = 'dinein', dining = 'visit'}) {
  run(db, `INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,
    phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,
    status,source,created_at,updated_at,mode,dining_id,table_id,pos_ref,service_day)
    VALUES (?,'qa-user',?,'','','qa-name','qa-phone',?,'qa-address','','','[]',?,0,?,
    'cash','ready','qa-test',?,?,?, ?,?,'qa-pos',?)`,
    id, id, fulfil, total, total, Date.now(), Date.now(), mode,
    fulfil === 'dinein' ? dining : null, fulfil === 'dinein' ? dining : null, serviceDay);
}
