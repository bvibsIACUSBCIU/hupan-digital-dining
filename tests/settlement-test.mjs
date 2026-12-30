import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {settlementApi} from '../dist/server/settlement.js';

const db=new DatabaseSync(':memory:');
const first=(sql,...params)=>db.prepare(sql).get(...params);
const run=(sql,...params)=>db.prepare(sql).run(...params);
const count=table=>first('SELECT count(*) n FROM '+table).n;
const today=new Date(Date.now()+4*3600000).toISOString().slice(0,10);
const day=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
function order(id,total,mode='trial',dining='visit',serviceDay=day,fulfil='dinein') {
  run(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,
    phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,
    status,source,created_at,updated_at,mode,dining_id,table_id,pos_ref,service_day)
    VALUES (?,'test-user',?,'','','private-name','private-phone',?,'private-address','','','[]',?,0,?,
    'cash','ready','test',?,?,?, ?,?,'check-01',?)`,id,id,fulfil,total,total,Date.now(),Date.now(),mode,
    fulfil==='dinein'?dining:null,fulfil==='dinein'?dining:null,serviceDay);
}
for (const name of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()) {
  if (name==='0014_settlement.sql') {
    db.exec(`INSERT INTO restaurant_settings VALUES (1,'{"live":true}',1);
      INSERT INTO dining_tables VALUES ('visit','room',4,1,'c1','visit'),('other','room',4,1,'c2','other');`);
    order('legacy',100,'live','visit',null,'pickup');
    run("INSERT INTO actual_receipts VALUES ('old','legacy',100,'card','old ref','test',?)",Date.parse(day));
    run("INSERT INTO actual_refunds VALUES ('r-old','old',100,'old refund','test',?)",Date.parse(day));
  }
  db.exec(readFileSync('drizzle/'+name,'utf8'));
}
const DB={
  prepare(sql) {
    let args=[];
    return {
      bind(...a){args=a;return this},
      async run(){return {meta:run(sql,...args)}},
      async first(){return first(sql,...args)??null},
      async all(){return {results:db.prepare(sql).all(...args)}}
    };
  },
  async batch(statements){return Promise.all(statements.map(s=>s.all()))}
};
const SITE='https://test.invalid';
async function call(role,x,path='',origin=SITE){
  const ctx={SITE,json:data=>Response.json(data),bad:(error,status=400)=>Response.json({error},{status}),
    staffSession:async()=>role?{role,id:'test-'+role}:null};
  const r=new Request(SITE+'/api/operations/settlement'+path,{method:x?'POST':'GET',
    headers:{origin,'content-type':'application/json'},body:x?JSON.stringify(x):undefined});
  const res=await settlementApi(r,{DB},ctx);
  return {status:res.status,data:res.headers.get('content-type').includes('json')?await res.json():await res.text()};
}
const report=async (mode,d=day,role='manager')=>(await call(role,null,'?day='+d+'&mode='+mode)).data;
const state=id=>first('SELECT * FROM settlement_order_state WHERE order_id=?',id);
const line=(order_id,amount_fils)=>({order_id,amount_fils});
const ticket=(mode,ids=['a','b'])=>({action:'collect',mode,service_day:day,terminal:'A',ticket_no:'001',
  method:'card',amount_fils:26000,allocations:[line(ids[0],18000),line(ids[1],6000)],
  pos_items:[{amount_fils:2000,reason:'POS tea #1'}]});
const post=async (x,expected=200,role='cashier')=>{
  const res=await call(role,x);
  assert.equal(res.status,expected,JSON.stringify(res.data));
  return res.data;
};
const trial=ticket('trial'),live=ticket('live',['c','d']);
const refund=(ticket_id,mode='live')=>({action:'refund',ticket_id,mode,reference:'=TEST-REF'});
assert.equal(state('legacy').status,'refunded');
assert.equal((await report('live')).total.net_fils,0);
db.exec(`UPDATE restaurant_settings SET body='{"live":false}';
  INSERT INTO guest_preferences(user_id,member,updated_at) VALUES ('test-user',1,1);
  INSERT INTO loyalty_settings VALUES (1,'{"enabled":true,"pointsPerAed":1}',1);`);
order('a',18000);order('b',6000);order('z',6000,'trial','other');
assert.equal((await call(null)).status,401);
assert.equal((await call('cashier',trial,'','https://other.invalid')).status,403);
for(const role of ['kitchen','marketing']) {
  assert.equal((await call(role)).status,403);
  await post(trial,403,role);
}
assert.equal((await call('waiter')).status,200,'服务员可登记收款');
assert.equal((await call('waiter',null,'/export')).status,403,'导出仅店长');
assert.equal((await call('cashier',null,'/export')).status,403);
assert.equal((await call('manager',null,'?day=2026-02-29')).status,400);
const list=await report('trial',day,'cashier');
assert.equal(list.orders.length,3);
assert.equal(list.total,undefined);
assert(!JSON.stringify(list).includes('private-'));
await post(live,409);
for(const patch of [{amount_fils:26000.1},{amount_fils:'26000'},{method:'usdt'},
  {pos_items:[{amount_fils:2000,reason:' '}]},{allocations:[line('a',18000),line('a',18000)]}])
  await post({...trial,...patch},400);
for(const patch of [{service_day:today},{allocations:[line('a',18000),line('z',6000)]},
  {allocations:[line('a',17999),line('b',6001)]}]) await post({...trial,...patch},409);
const diff=await post({...trial,amount_fils:25999},200,'cashier_waiter');
assert.equal(diff.difference_fils,-1);
assert.equal(state('a').settled,0);
assert.throws(()=>db.exec("UPDATE guest_orders SET status='completed' WHERE id='a'"),/payment_required/);
assert.throws(()=>db.exec("UPDATE guest_orders SET status='cancelled' WHERE id='b'"),/refund_required/);
await post({...trial,ticket_no:'002'},409);
await post(refund(diff.ticket_id,'trial'),409,'manager');
const fix={...trial,action:'correct',replaces:diff.ticket_id,reason:'checked paper POS total'};
await post(fix,403);
await post({...fix,amount_fils:25999},400,'manager');
await post({...fix,reason:''},400,'manager');
const fixed=await post(fix,200,'manager');
assert.equal(fixed.settled,true);
assert.equal(state('a').settled,1);
await post(fix,409,'manager'); /* v78：更正/退款归店长 */
const training=await report('trial');
assert.equal(training.tickets[0].original_difference_fils,-1);
assert.equal(training.total.received_fils,26000);
assert.equal(training.total.allocated_net_fils,24000);
assert.equal(training.total.pos_net_fils,2000);
const cashierTicket=(await report('trial',day,'cashier')).tickets[0];
assert.equal(cashierTicket.actor,undefined);
assert.equal(cashierTicket.original_allocations,undefined);
const exported=(await call('manager',null,'/export?mode=trial&day='+day)).data.trim().split('\r\n');
const receivedColumn=exported[0].split(',').indexOf('received_fils');
assert.deepEqual(exported.slice(1).map(row=>row.split(',')[receivedColumn]).filter(n=>Number(n)>0),['26000']);
run("UPDATE guest_orders SET status='completed' WHERE id IN ('a','b')");
await post(refund(fixed.ticket_id,'trial'),200,'manager');
assert.equal(state('b').settled,0);
assert.equal(first("SELECT payment_status FROM guest_orders WHERE id='a'").payment_status,'not_collected');
assert.equal(count('actual_receipts'),1);
assert.equal(count('actual_refunds'),1);
assert.equal(count('loyalty_points'),0);

db.exec(`UPDATE restaurant_settings SET body='{"live":true}'`);
order('c',18000,'live');order('d',6000,'live');order('e',6000,'live');
await post({...trial,ticket_no:'003',allocations:[line('c',18000),line('b',6000)]},409);
assert.throws(()=>run("INSERT INTO actual_receipts VALUES ('bypass','c',18000,'cash','x','test',1)"),/invalid settlement/);
db.exec(`CREATE TRIGGER test_fail BEFORE INSERT ON actual_receipts WHEN NEW.order_id='d'
 BEGIN SELECT RAISE(ABORT,'invalid settlement'); END;`);
await post(live,409);
assert.equal(state('c'),undefined);
assert.equal(count('actual_receipts'),1);
db.exec('DROP TRIGGER test_fail');
const sale=await post(live);
assert.equal(state('c').settled,1);
assert.equal(first("SELECT sum(amount_fils) n FROM actual_receipts WHERE order_id IN ('c','d')").n,24000);
await post({...live,allocations:[line('e',6000)],ticket_no:'001',terminal:'a'},409);
await post({...live,ticket_no:'002'},409);
const daily=await report('live');
assert.equal(daily.total.received_fils,26100); // also includes the historical 100
assert.equal(daily.total.net_fils,26000);
assert.equal(daily.total.pos_net_fils,2000);
assert.equal(daily.channels.card.allocated_net_fils,24000);
assert.equal(daily.total.open_fils,6000);
assert.equal(daily.total.due_fils,32100);
run("UPDATE guest_orders SET status='completed' WHERE id IN ('c','d')");
assert.equal(first('SELECT sum(points) n FROM loyalty_points').n,240);
assert.throws(()=>run(`INSERT INTO actual_refunds SELECT 'split',id,amount_fils,'x','test',1
 FROM actual_receipts WHERE order_id='c'`),/whole ticket/);
const reverse=refund(sale.ticket_id);
for(const role of ['cashier','cashier_waiter']) await post(reverse,403,role);
await post({...reverse,amount_fils:18000},400,'manager');
await post({...reverse,mode:'trial'},409,'manager');
db.exec(`CREATE TRIGGER test_refund BEFORE INSERT ON actual_refunds WHEN
 NEW.receipt_id=(SELECT id FROM actual_receipts WHERE order_id='d')
 BEGIN SELECT RAISE(ABORT,'invalid refund'); END;`);
await post(reverse,409,'manager');
assert.equal(count('actual_refunds'),1);
assert.equal(state('c').settled,1);
db.exec('DROP TRIGGER test_refund');
await post(reverse,200,'manager');
await post(reverse,409,'manager');
assert.equal(first("SELECT count(*) n FROM guest_orders WHERE payment_status='refunded' AND id IN ('c','d')").n,2);
assert.equal(first('SELECT count(*) n FROM loyalty_points WHERE reversed_at IS NOT NULL').n,2);
assert.equal((await report('live')).total.net_fils,26000);
const next=await report('live',today);
assert.equal(next.total.refunded_fils,26000);
assert.equal(next.total.net_fils,-26000);
assert.equal(next.channels.card.pos_net_fils,-2000);
let csv=(await call('manager',null,'/export?mode=live&day='+today)).data;
assert(csv.includes("'=TEST-REF"));
order('cod',3000,'live','visit',day,'delivery');
await post({...live,ticket_no:'COD',allocations:[line('cod',3000)],amount_fils:3000,pos_items:[],method:'cash'});
assert.equal(state('cod').settled,1);
const disputed=await post({...live,ticket_no:'short',allocations:[line('e',6000)],amount_fils:5999,pos_items:[]});
assert.equal(disputed.settled,false);
assert.equal(first("SELECT count(*) n FROM actual_receipts WHERE order_id='e'").n,0);
assert.equal((await report('live')).total.difference_fils,-1);
order('f',6000,'live');
const opposite=await post({...live,ticket_no:'over',allocations:[line('f',6000)],amount_fils:6001,pos_items:[]});
const offset=await report('live');
assert.equal(offset.total.difference_fils,0);
assert.equal(offset.total.disputes,2);
assert.equal(offset.balanced,false,'opposite differences cannot clear each other');
await post({...live,action:'correct',replaces:opposite.ticket_id,reason:'checked wrong batch',
  ticket_no:'over',allocations:[line('e',6000)],amount_fils:6000,pos_items:[]},409,'manager');
assert.equal(state('f').ticket_id,opposite.ticket_id,'a failed correction keeps the original dispute');
// Live mode never accepts writes to the historical training ledger.
order('training-write',100,'trial','visit',today,'pickup');
await post({...trial,ticket_no:'training',service_day:today,amount_fils:100,allocations:[line('training-write',100)],pos_items:[]},409);
db.exec(`UPDATE restaurant_settings SET body='{"live":false}'`);
for(let i=0;i<205;i++){
  order('sample-'+i,100,'trial','visit',today,'pickup');
  await post({...trial,ticket_no:'S-'+i,service_day:today,amount_fils:100,allocations:[line('sample-'+i,100)],pos_items:[]});
}
csv=(await call('manager',null,'/export?mode=trial&day='+today)).data;
assert.equal(csv.match(/"sale"/g).length,205);
assert(!csv.includes('private-'));
assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
console.log('PASS settlement: sorted migrations, legacy, access, trial, POS, discrepancies, atomicity, duplicates, full refunds, points, day/channel totals and 205-sale CSV');
