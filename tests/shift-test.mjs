import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {operations} from '../dist/server/operations.js';
import {tablesApi} from '../dist/server/tables.js';
import {overdueAlerts} from '../dist/server/notifications.js';
import {settlementApi} from '../dist/server/settlement.js';
import {deliveryQuote} from '../dist/server/delivery.js';

const db=new DatabaseSync(':memory:');
for(const f of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync('drizzle/'+f,'utf8'));
const DB={
 prepare(sql){
  let args=[];
  const stmt=db.prepare(sql);
  return {
   bind(...v){args=v;return this},
   async first(){return stmt.get(...args)??null},
   async all(){return {results:stmt.all(...args)}},
   async run(){
    const total=()=>db.prepare('SELECT total_changes() n').get().n;
    const before=total();stmt.run(...args);
    // Local D1 also counts changes made by database triggers.
    return {meta:{changes:total()-before}};
   }
  };
 },
 async batch(stmts){
  db.exec('BEGIN');
  try{const results=[];for(const s of stmts)results.push(await s.run());db.exec('COMMIT');return results}
  catch(e){db.exec('ROLLBACK');throw e}
 }
};
const day='2030-01-02';
let time=Date.parse(day+'T14:00:00+04:00');
Date.now=()=>time;
let failBot=false;
const SITE='https://test.invalid';
const env={DB,TELEGRAM_BOT_TOKEN:'test-only'};
const ctx={SITE,json:(x,status=200)=>Response.json(x,{status}),bad:(error,status=400)=>Response.json({error},{status}),
 session:async r=>({id:r.headers.get('test')}),staffSession:async r=>{
  const id=r.headers.get('test');
  return {id,role:({a:'waiter',b:'waiter',m:'manager',c:'cashier',k:'kitchen'})[id]};
 },tg:async()=>{if(failBot)throw Error('offline');return {message_id:1}}};
async function call(path,who,x){
 const r=new Request(SITE+'/api/'+path,{method:x?'POST':'GET',headers:{test:who,origin:SITE},body:x?JSON.stringify(x):undefined});
 const f=path.includes('/table')?tablesApi:path.endsWith('settlement')?settlementApi:operations;
 const result=await f(r,env,ctx);return {status:result.status,...await result.json()};
}
const cfg={live:true,deliveryApproved:true,origin:{lat:25,lng:55}};
const config=()=>db.prepare("INSERT OR REPLACE INTO restaurant_settings VALUES (1,?,0)").run(JSON.stringify(cfg));
config();
const product={id:'dish',name:'TEST',nameZh:'演练',priceFils:12000,group:'chinese',active:true,approved:true,dinein:true,delivery:true,pickup:true,stock:3};
db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES (?,?,1)').run(product.id,JSON.stringify(product));
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('A','Hall',4,1,'test','round1');INSERT INTO staff_members(user_id,role,added_by,created_at,updated_at) VALUES('10','owner','test',1,1)");
const item=()=>({items:[{id:'dish',qty:1}],acceptLive:true,key:crypto.randomUUID(),fulfil:'dinein',code:'test',diningId:'round1',pay:'cash',expected_total_fils:12600});
const order=(uid,x)=>call('commerce/orders',uid,x);
const status=(who,id,status,extra)=>call('operations/status',who,{type:'order',id,status,...extra});
const rows=()=>db.prepare('SELECT * FROM guest_orders').all();
const stock=()=>JSON.parse(db.prepare('SELECT body FROM restaurant_products').get().body).stock;
cfg.paused=true;config();assert.equal((await order('1',item())).error,'paused');
cfg.paused=false;config();
assert.equal((await order('1',{...item(),code:'old'})).error,'table_closed');
const first=item();
failBot=true;
const burst=await Promise.all([order('1',first),order('1',first),order('1',first)]);
assert.equal(new Set(burst.map(x=>x.order.id)).size,1);assert.equal(stock(),2);
assert.equal(rows().length,1);
assert.equal(db.prepare('SELECT delivery_state FROM staff_notification_log').get().delivery_state,'unconfirmed');
const next=(await order('2',item())).order;
const last=(await order('1',item())).order;
assert.equal(stock(),0);assert.equal((await order('2',item())).status,400);
assert.equal((await call('commerce/my','1')).orders.length,2);
assert.deepEqual((await call('commerce/my','2')).orders.map(x=>x.id),[next.id]);
assert.equal((await call('commerce/cancel','1',{type:'order',id:next.id})).status,404);
assert.equal((await call('commerce/cancel','2',{type:'order',id:next.id})).status,200);
assert.equal(stock(),0);
assert.equal((await status('a',next.id,'reviewed')).status,409);
assert.equal((await status('a',next.id,'cancel_approve')).status,403);
assert.equal((await status('m',next.id,'cancel_reject',{note:'已备餐'})).status,200);
assert.equal((await call('commerce/cancel','2',{type:'order',id:next.id})).status,200);
assert.equal((await status('m',next.id,'cancel_approve')).status,200);
assert.equal(stock(),1);
time+=11*60000;await overdueAlerts(env,ctx);await overdueAlerts(env,ctx);
assert.equal(db.prepare("SELECT count(*) n FROM staff_notification_log WHERE event_state='overdue'").get().n,2);
const ids=[burst[0].order.id,last.id];
for(const id of ids){
 const claims=await Promise.all(['a','b'].map(staff=>status(staff,id,'reviewed')));
 assert.deepEqual(claims.map(x=>x.status).sort(),[200,409]);
 const assigned=claims[0].ok?'a':'b',pos={verified:true,pos_ref:'P-TEST'};
 /* v100：胜出者核单即自动录 POS 进备餐——不再有第二次录 POS 动作，
    任何人重复推进都应冲突；POS 号为系统自动号而非手工号。 */
 assert.equal((await status(assigned==='a'?'b':'a',id,'preparing',pos)).error,'invalid_transition');
 assert.equal((await status(assigned,id,'preparing',pos)).error,'invalid_transition');
 const auto=db.prepare('SELECT pos_ref FROM guest_orders WHERE id=?').get(id).pos_ref;
 assert.ok(auto&&auto!=='P-TEST','v100：POS 号于核单时自动生成');
 assert.equal((await status('k',id,'ready')).status,200,'厨房备妥');
 assert.equal((await status('a',id,'deliver')).ok,true);
 assert.equal((await status('b',id,'completed')).error,'payment_required');
}
assert.ok(rows().filter(x=>x.status==='ready').every(x=>x.guest_notice==='failed'));
const clear=()=>call('operations/tables/clear','a',{id:'A',version:0});
assert.equal((await clear()).status,409);
const receipt={mode:'live',action:'collect',service_day:day,method:'card',ticket_no:'T1',amount_fils:27200,
 allocations:ids.map(order_id=>({order_id,amount_fils:12600})),pos_items:[{amount_fils:2000,reason:'TEST extra'}]};
assert.equal((await call('operations/settlement','a',{action:'refund',mode:'live',ticket_id:'x',reference:'y'})).status,403,'服务员不可退款');
assert.equal((await call('operations/settlement','c',receipt)).settled,true);
assert.equal((await call('operations/settlement','c',receipt)).status,409);
for(const id of ids)assert.equal((await status('a',id,'completed')).ok,true);
/* v91 第 9 条：两单完成且已结清后桌台已自动清台回空桌，手动清台（旧版本）
   必然冲突；随后手动开台仍可用（版本号取自动清台事件序 1）。 */
assert.equal(db.prepare("SELECT dining_id FROM dining_tables WHERE id='A'").get().dining_id,null,'结清完成应自动清台');
assert.equal((await clear()).status,409);
assert.deepEqual((await call('commerce/my','1')).orders.map(x=>x.id).sort(),[...ids].sort()); // completed orders remain after clearing
assert.ok((await call('commerce/my','1')).orders.every(x=>x.status==='completed'));
assert.equal((await call('operations/tables/open','a',{id:'A',version:1})).ok,true);
assert.equal((await order('1',item())).error,'table_closed');
assert.equal((await order('1',first)).error,'table_closed');
assert.equal(stock(),1);
const address={area:'TEST',building:'B',floor:'3',unit:'2',lat:25.01,lng:55.01};
const quote=deliveryQuote(address,12000,false,cfg.origin);
assert.ok(quote.km>1&&quote.km<2);
const delivery={...item(),address,date:day,time:'17:00',name:'TEST',phone:'00000000',fulfil:'delivery'};
const d=(await order('1',delivery)).order;
assert.ok(d.feePending);assert.ok(!JSON.stringify(rows()).includes('25.01'));
assert.equal((await status('b',d.id,'reviewed',{time:'17:05',km:2})).ok,true);
assert.equal((await call('commerce/accept-fee','1',{id:d.id,status:'decline_fee'})).ok,true);
assert.equal(stock(),1);
const manual=await call('operations/manual','a',{...delivery,key:crypto.randomUUID(),source:'whatsapp',fulfil:'pickup'});
assert.equal(manual.status,201);
assert.equal(rows().find(o=>o.id===manual.order.id).entered_by,'a');
assert.equal((await call('commerce/my','1')).orders.length,3); // 2 completed + 1 cancelled retained
assert.throws(()=>db.exec("UPDATE staff_members SET role='waiter' WHERE user_id='10'"),/last_owner/);
assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
console.log('PASS shift: multi-guest live fixtures, last portion, retries, claims, POS, staff permissions, alerts, settlement, clearing, fee decline and manual orders.');
