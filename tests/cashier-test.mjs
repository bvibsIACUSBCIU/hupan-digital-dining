import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {posPrefix,nextPosRef,assignPosSuggestions,reviewCollect,changeOrder} from '../dist/server/service.js';
import {collectTicket,settlementApi} from '../dist/server/settlement.js';

// v53 收银核单一步化：自动 POS 号、改号留痕、核单并收款、同桌合并、其他方式。
const db=new DatabaseSync(':memory:');
for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())
  db.exec(readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},
  async first(){return db.prepare(sql).get(...args)||null},
  async all(){return{results:db.prepare(sql).all(...args)}},
  async run(){return{meta:db.prepare(sql).run(...args)}}};return s},
  async batch(stmts){return Promise.all(stmts.map(s=>s.all()))}};
const e={DB};
const ctx={SITE:'https://test.invalid',json:(d,s=200)=>Response.json(d,{status:s}),
  bad:(code,s=400)=>Response.json({ok:false,error:code},{status:s}),
  tg:async()=>({message_id:1}),waitUntil:p=>p};
const cashier={id:'202',role:'cashier'},kitchen={id:'201',role:'kitchen'};
const today=new Date(Date.now()+4*3600000).toISOString().slice(0,10);
const mmdd=today.slice(5,7)+today.slice(8,10);
db.exec(`INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('03','room',4,1,'code03','visit1'),('04','room',4,1,'code04','visit2')`);
let seq=0;
function order(id,{fulfil='dinein',total=5800,status='submitted',dining='visit1',table='03',pos=null}={}){
  seq++;
  db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,
    fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,
    created_at,updated_at,mode,dining_id,table_id,pos_ref,pickup_date,service_day)
    VALUES (?,'guest',?,'','','','',?,'','19:00','','[]',?,0,?,'cash',?,'test',?,?, 'trial',?,?,?,?,?)`)
    .run(id,'key'+seq,fulfil,total,total,status,Date.now()+seq,Date.now()+seq,
      fulfil==='dinein'?dining:null,fulfil==='dinein'?table:null,pos,fulfil==='dinein'?null:today,today);
}
const row=id=>db.prepare('SELECT * FROM guest_orders WHERE id=?').get(id);
const settled=id=>db.prepare('SELECT settled FROM settlement_order_state WHERE order_id=?').get(id)?.settled;

// 自动号规则：日期-桌号-序号 / 自提 PK / 外卖 DL
assert.equal(posPrefix({service_day:'2026-12-29',fulfil:'dinein',table_id:'3'}),'1229-03-');
assert.equal(posPrefix({service_day:'2026-12-29',fulfil:'pickup'}),'1229-PK-');
assert.equal(posPrefix({service_day:'2026-12-29',fulfil:'delivery'}),'1229-DL-');
assert.equal(nextPosRef({service_day:today,fulfil:'dinein',table_id:'03'},new Set([mmdd+'-03-01',mmdd+'-03-02'])),mmdd+'-03-03');
const batch=[{status:'submitted',service_day:today,fulfil:'dinein',table_id:'03'},
             {status:'reviewed',service_day:today,fulfil:'dinein',table_id:'03'},
             {status:'submitted',service_day:today,fulfil:'pickup'}];
assignPosSuggestions(batch,new Set([today+'|'+mmdd+'-03-01']));
assert.equal(batch[0].pos_suggested,mmdd+'-03-02');
assert.equal(batch[1].pos_suggested,mmdd+'-03-03','同批建议号不重号');
assert.equal(batch[2].pos_suggested,mmdd+'-PK-01');

// 核单并收款一步：submitted → preparing + 已结清，小票号=自动 POS 号
order('o1');
let r=await reviewCollect(e,ctx,cashier,{id:'o1',method:'cash'},collectTicket);
assert.equal(r.status,200);let body=await r.json();
assert.equal(body.pos_ref,mmdd+'-03-01');assert.equal(row('o1').status,'preparing');
assert.equal(settled('o1'),1);
let ticket=db.prepare('SELECT * FROM settlement_tickets WHERE id=?').get(body.ticket_id);
assert.equal(ticket.ticket_no,body.pos_ref);assert.equal(ticket.method,'cash');assert.equal(ticket.amount_fils,5800);
// 重试幂等
r=await reviewCollect(e,ctx,cashier,{id:'o1',method:'cash'},collectTicket);
assert.equal((await r.json()).already,true);

// 改号留痕：自动号 03-02 改为手工号
order('o2');
r=await reviewCollect(e,ctx,cashier,{id:'o2',method:'card',pos_auto:mmdd+'-03-02',pos_ref:'TILL-99',ticket_no:'TILL-99'},collectTicket);
assert.equal(r.status,200);body=await r.json();assert.equal(body.pos_ref,'TILL-99');
const trace=db.prepare("SELECT * FROM operation_events WHERE entity_id='o2' AND state='pos_ref_changed'").get();
assert.ok(trace&&trace.note.includes(mmdd+'-03-02')&&trace.note.includes('TILL-99')&&trace.actor==='staff:202','改号留痕含原号/新号/操作人');

// v100 核单直达厨房：核单即自动生成 POS 号进备餐，后核单自动顺延不重号
order('o3',{dining:'visit2',table:'04'});
r=await changeOrder(e,ctx,cashier,{type:'order',id:'o3',status:'reviewed'});
assert.equal(r.status,200);
assert.equal(row('o3').status,'preparing','v100：核单即进备餐，无需第二次录 POS');
assert.equal(row('o3').pos_ref,mmdd+'-04-01','v100：核单自动生成 POS 号');
order('o4',{dining:'visit2',table:'04'});
await changeOrder(e,ctx,cashier,{type:'order',id:'o4',status:'reviewed'});
assert.equal(row('o4').pos_ref,mmdd+'-04-02','v100：后核单自动顺延不重号');
// 存量兜底：v100 前已核单未录 POS 的旧单仍可走原录 POS 动作（手工号照常）
order('o4b',{dining:'visit2',table:'04',status:'reviewed'});db.exec("UPDATE guest_orders SET claimed_by='202' WHERE id='o4b'");
r=await changeOrder(e,ctx,cashier,{type:'order',id:'o4b',status:'preparing',verified:true,pos_ref:'LEGACY-04',pos_auto:mmdd+'-04-03'});
assert.equal(r.status,200);assert.equal((await r.json()).pos_ref,'LEGACY-04');

// 同桌合并结账：o3+o4 一张小票
r=await collectTicket(DB,cashier,{action:'collect',mode:'trial',service_day:today,terminal:'POS',
  ticket_no:mmdd+'-04-01',method:'cash',amount_fils:11600,
  allocations:[{order_id:'o3',amount_fils:5800},{order_id:'o4',amount_fils:5800}]},ctx);
assert.equal(r.status,200,await r.clone().text());assert.equal(settled('o3'),1);assert.equal(settled('o4'),1);

// 其他支付方式（迁移 0022 后）
order('o5',{fulfil:'pickup',status:'reviewed'});db.exec("UPDATE guest_orders SET claimed_by='202' WHERE id='o5'");
r=await reviewCollect(e,ctx,cashier,{id:'o5',method:'other'},collectTicket);
assert.equal(r.status,200,await r.clone().text());body=await r.json();
assert.equal(body.pos_ref,mmdd+'-PK-01');
assert.equal(db.prepare('SELECT method FROM settlement_tickets WHERE id=?').get(body.ticket_id).method,'other');
// 日结汇总含 other 渠道
const reportRes=await settlementApi(new Request(ctx.SITE+'/api/operations/settlement?day='+today+'&mode=trial'),
  e,{...ctx,staffSession:async()=>({id:'200',role:'manager'})});
const report=await reportRes.json();
assert.deepEqual(report.methods,['cash','card','other']);
assert.equal(report.channels.other.received_fils,5800);
assert.equal(report.channels.cash.received_fils,5800+11600);

// 权限与外卖边界
order('o6');
assert.equal((await reviewCollect(e,ctx,kitchen,{id:'o6',method:'cash'},collectTicket)).status,403,'厨房不可收款');
order('o7',{fulfil:'delivery'});
r=await reviewCollect(e,ctx,cashier,{id:'o7',method:'cash'},collectTicket);
assert.equal(r.status,409);assert.equal((await r.json()).error,'delivery_review_required');

// 前端接线
const ops=readFileSync('dist/client/operations-ui.js','utf8');
for(const k of ['核单并收款','同桌合并结账','paymethods','pos_suggested','回车定位','review-collect'])
  assert.ok(ops.includes(k),'operations-ui missing '+k);
const settle=readFileSync('dist/client/settlement.js','utf8');
for(const k of ['同桌合并结账一键全选','点差额进原票','diff-alert','payMethods'])
  assert.ok(settle.includes(k),'settlement missing '+k);
console.log('PASS cashier: auto POS no. + trace + collision bump, review-&-collect one step, merge table checkout, other method, permissions.');
