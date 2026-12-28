import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {deliveryApi, deliveryQuote} from '../dist/server/delivery.js';

const address = {area:'Test', building:'A', floor:'G', unit:'1'};
const verified = (km, subtotal, zone = {}) => deliveryQuote({...address, km, ...zone}, subtotal, true);
for (const [km, subtotal, zone, fee] of [
  [0, 0, {}, 5000], [15, 29999, {creek:true}, 5000], [15.01, 29999, {}, 10000],
  [20, 49999, {city:true}, 10000], [20, 50000, {city:true}, 0],
  [10, 30000, {creek:true}, 0], [16, 50000, {city:false}, 10000]
]) {
  assert.deepEqual(verified(km, subtotal, zone),
    {km, subtotalFils:subtotal, feeFils:fee, totalFils:subtotal+fee});
}
for (const km of [-1, 20.001, Infinity, NaN, '10', false]) {
  assert.equal(verified(km, 50000, {city:true}), null);
}
assert.equal(verified(10, 50000, {city:'false'}), null);
for (const value of [-1, 1.5, '20000', NaN]) assert.equal(deliveryQuote(address, value), null);
for (const invalid of [{unit:' '}, {area:0}, {building:null}, {floor:''},
  {lat:12}, {lat:91,lng:0}, {lat:0,lng:-181}]) {
  assert.equal(deliveryQuote({...address,...invalid}, 100), null);
}
const forged = {...address, area:'云溪港', lat:0, lng:0, km:1, creek:true, city:true};
const pending = subtotalFils => ({subtotalFils, km:null, feeFils:null, totalFils:null});
assert.deepEqual(deliveryQuote(forged, 50000), pending(50000));
assert.deepEqual(deliveryQuote(forged, 50000, 'true'), pending(50000));
assert.deepEqual(deliveryQuote(address, 50000, true), pending(50000));

const db = new DatabaseSync(':memory:');
for (const file of readdirSync('drizzle').filter(f => f.endsWith('.sql')).sort()) {
  db.exec(readFileSync('drizzle/'+file, 'utf8'));
}
const DB = {prepare(sql) {
  const stmt = db.prepare(sql);
  let args = [];
  return {
    bind(...params) { args = params; return this },
    async first() { return stmt.get(...args) ?? null },
    async all() { return {results:stmt.all(...args)} },
    async run() { return {meta:stmt.run(...args)} }
  };
}};
const SITE = 'https://test.invalid';
const ctx = {
  SITE,
  json:(value,status=200) => Response.json(value,{status}),
  bad:(error,status=400) => Response.json({error},{status}),
  session:async r => r.headers.has('guest') ? {id:r.headers.get('guest')} : null,
  staffSession:async r => r.headers.has('staff') ? {id:'2',role:r.headers.get('staff')} : null,
  tg:async () => assert.fail('Unexpected Telegram call')
};
async function post(path, body, headers = {guest:'1'}) {
  const r = new Request(SITE+'/api/commerce/'+path, {
    method:'POST', headers:{origin:SITE,...headers}, body:JSON.stringify(body)
  });
  const reply = await deliveryApi(r, {DB}, ctx);
  return {status:reply.status, data:await reply.json()};
}
const save = db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES (?,?,0)');
for (const [id, options] of [['test-dish',{}], ['off',{active:false}], ['onsite',{delivery:false}], ['weighed',{inquiry:true}]]) {
  save.run(id, JSON.stringify({id, name:'Test', nameZh:'测试', group:'chinese',
    priceFils:25005, active:true, approved:true, delivery:true, stock:2, ...options}));
}
const item = {id:'test-dish', qty:2, priceFils:1, lineFils:2};
const cart = {items:[item], subtotalFils:1, amount_aed_fils:1, feeFils:10, address:forged, staff:true};
for (const path of ['delivery-quote','demo-invoice','demo-confirm']) {
  assert.equal((await post(path, cart, {})).status, 401);
  assert.equal((await post(path, cart, {guest:'1', origin:'https://other.invalid'})).status, 403);
}
for (const items of [[], [null], [item,item], ...[0,1.5,3,31,'1'].map(qty => [{...item,qty}]),
  ...['off','onsite','weighed','missing'].map(id => [{...item,id}])]) {
  for (const path of ['delivery-quote','demo-invoice']) {
    assert.equal((await post(path,{items,address})).data.error, 'invalid_items');
  }
}
const quote = headers => post('delivery-quote',cart,headers);
assert.deepEqual((await quote()).data.quote, pending(50010));
assert.deepEqual((await quote({guest:'1',staff:'kitchen'})).data.quote, pending(50010));
assert.deepEqual((await quote({guest:'1',staff:'manager'})).data.quote, pending(50010));
assert.deepEqual((await quote({staff:'waiter'})).data.quote,
  {km:1, subtotalFils:50010, feeFils:0, totalFils:50010});
assert.equal((await post('delivery-quote',{...cart,address:{...address,km:21}},{staff:'manager'})).status,400);
assert.equal((await post('delivery-quote',{...cart,address:{}})).status,400);
db.exec(`INSERT INTO restaurant_settings(id,body,updated_at) VALUES (1,'{"minDeliveryFils":50011}',0)`);
assert.equal((await quote()).data.error,'minimum_order');
db.exec('DELETE FROM restaurant_settings WHERE id=1');
assert.equal(db.prepare('SELECT count(*) n FROM demo_invoices').get().n,0);

const create = () => post('demo-invoice',cart);
const confirm = (id, guest='1') => post('demo-confirm',{invoice_id:id},{guest});
const first = await create();
assert.equal(first.status,201);
const invoice = first.data.invoice;
assert.equal(invoice.amount_aed_fils,50010);
assert.equal(invoice.amount_usdt_cents,13617);
assert.equal(invoice.expires_at-invoice.created_at,900000);
assert.equal(invoice.state,'pending');
assert.equal(invoice.test_only,true);
assert.equal(invoice.actual_collected_fils,0);
assert.equal('user_id' in invoice,false);
assert.equal((await confirm(invoice.id,'3')).status,404);
const [a,b] = await Promise.all([confirm(invoice.id),confirm(invoice.id)]);
assert.equal(a.status,200);
assert.equal(b.status,200);
assert.deepEqual(a.data.invoice,b.data.invoice);
assert.notEqual(a.data.reused,b.data.reused);
assert.equal(a.data.invoice.state,'simulated_confirmed');
assert.match(a.data.invoice.receipt,/^TEST-/);
assert.equal(a.data.invoice.actual_collected_fils,0);
assert.equal((await confirm(invoice.id,'3')).status,404);
const expiring = (await create()).data.invoice;
const realNow = Date.now;
try {
  Date.now = () => expiring.expires_at;
  assert.equal((await confirm(expiring.id)).data.error,'invoice_expired');
  assert.deepEqual((await confirm(invoice.id)).data.invoice,a.data.invoice);
} finally {
  Date.now = realNow;
}
assert.equal(db.prepare('SELECT count(*) n FROM demo_invoices WHERE receipt IS NOT NULL').get().n,1);
for (const table of ['guest_orders','operation_events','staff_notification_log','sandbox_payments',
  'actual_receipts','actual_refunds']) {
  assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0,table);
}
assert.equal(db.prepare("SELECT json_extract(body,'$.stock') stock FROM restaurant_products WHERE id='test-dish'").get().stock,2);
db.close();
console.log('PASS: delivery fees, trusted distance, cart validation, isolated demo invoices, expiry and confirmation retries.');
