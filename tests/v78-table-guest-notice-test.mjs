/* v78 E-P2-01 回归：桌客（iPad 共享设备）订单的合成 user_id 不是 Telegram 数字 id，
   service.notify() 发送前必须校验：非数字跳过发送、guest_notice 记 'skipped'，
   不得以 NaN chat_id 发起请求或误报 'failed'；真实 Telegram 顾客仍正常 'sent'。
   口径与 Agent E 复现脚本 tests/fixtures/muse-repro-table-guest-nan.mjs 一致。 */
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {changeOrder}=await import('../dist/server/service.js');

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)??null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s},
 async batch(stmts){return Promise.all(stmts.map(s=>s.run()))}};
const e={DB};
const calls=[];
const ctx={SITE:'https://test.invalid',
 json:(d,s=200)=>Response.json(d,{status:s}),
 bad:(code,s=400)=>Response.json({ok:false,error:code},{status:s}),
 /* 模拟真实 Telegram Bot API：非有限 chat_id 一律拒绝（修复前会命中并记 failed）。 */
 tg:async(_e,method,body)=>{calls.push({method,body});
  if(method==='sendMessage'&&!Number.isFinite(body.chat_id))throw new Error('400 Bad Request: chat not found');
  return{message_id:42}},
 waitUntil:p=>p};

db.exec("INSERT INTO restaurant_settings VALUES (1,'{\"live\":true,\"paused\":false}',0)");
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('03','room',4,1,'code03','visit1')");
db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES (?,?,1)')
 .run('d1',JSON.stringify({id:'d1',nameZh:'凉拌黄瓜',name:'Cucumber',priceFils:5800,approved:true,active:true,dinein:true,pickup:true,delivery:true}));
const today=new Date(Date.now()+4*3600000).toISOString().slice(0,10);
const items=JSON.stringify([{id:'d1',name:'Cucumber',nameZh:'凉拌黄瓜',qty:1,priceFils:5800,lineFils:5800}]);
const insert=db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,
 fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,
 created_at,updated_at,mode,dining_id,table_id,service_day)
 VALUES (?,?,?,'','','','','dinein','','19:00','',?,5800,0,5800,'cash','submitted','ipad',?,?,'live','visit1','03',?)`);
insert.run('HP-TG1','table_guest:03:visit1','tg-key-1',items,Date.now(),Date.now(),today);
insert.run('HP-TG2','424242','tg-key-2',items,Date.now(),Date.now(),today);

const manager={id:'102',role:'manager'};

/* 1. 桌客单状态变更：不发出任何 sendMessage，guest_notice='skipped'（不再是 'failed'）。 */
let res=await changeOrder(e,ctx,manager,{type:'order',id:'HP-TG1',status:'reviewed'});
assert.equal(res.status,200);
let row=db.prepare('SELECT status,guest_notice FROM guest_orders WHERE id=?').get('HP-TG1');
assert.equal(row.status,'preparing','v100：核单后自动进备餐');
assert.equal(row.guest_notice,'skipped','桌客单应记 skipped 而非 failed');
assert.equal(calls.filter(c=>c.method==='sendMessage').length,0,'桌客单不得发起 Telegram 发送');

/* 2. 真实 Telegram 顾客单：照常发送且 chat_id 为数字，guest_notice='sent'。
   v100：一次核单连发两段通知（已核单 + 备餐中），与旧流程两次点击的序列一致。 */
res=await changeOrder(e,ctx,manager,{type:'order',id:'HP-TG2',status:'reviewed'});
assert.equal(res.status,200);
row=db.prepare('SELECT status,guest_notice FROM guest_orders WHERE id=?').get('HP-TG2');
assert.equal(row.status,'preparing','v100：核单后自动进备餐');
assert.equal(row.guest_notice,'sent');
const sends=calls.filter(c=>c.method==='sendMessage');
assert.equal(sends.length,2,'v100：已核单与备餐中各一条顾客通知');
assert.equal(sends[0].body.chat_id,424242);
assert.ok(Number.isFinite(sends[0].body.chat_id),'不得出现 NaN chat_id');

console.log('v78-table-guest-notice-test PASS');
