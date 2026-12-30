/* 青瓷订金意图回归（2026-12-31 全功能测试缺陷）：订金退款/规则类问法必须命中
   v78 定版订金政策（订金一经支付不可取消；顾客取消或未到店，订金不予退还），
   不得只复读包间低消/订金金额条目，也不得被误路由成订位请求（哪怕问句里
   带「预订 / reservation」）。同时锁定既有正确问答不回归：包间低消、包间订金
   金额、停车、营业时间与真实订位。 */
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {qingFacts} from '../dist/server/qing-facts.js';
import {menu2026} from '../dist/server/catalog.js';

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(s=>s.endsWith('.sql')).sort())
 db.exec(fs.readFileSync('drizzle/'+f,'utf-8'));
const env={DB:{prepare(sql){
 const stmt=db.prepare(sql);
 let args=[];
 return {bind(...a){args=a;return this},async first(){return stmt.get(...args)},
  async all(){return {results:stmt.all(...args)}},async run(){return {meta:stmt.run(...args)}}};
}}};
db.exec(`INSERT INTO restaurant_settings VALUES(1,'{"live":true,"deliveryApproved":true}',1);
 INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES('table-1','sample',4,1,'code-1',NULL);`);
const add=db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES(?,?,1)');
for(const p of menu2026)add.run(p.id,JSON.stringify({...p,approved:p.active}));
const oldNow=Date.now;
Date.now=()=>Date.parse('2027-01-01T21:00:00Z'); // Jan 2 in Dubai
try{
 const ask=q=>qingFacts(env,q);
 const policyZh=/订金一经支付不可取消/,forfeitZh=/订金不予退还/;
 const policyEn=/cannot be cancelled and is non-refundable/;

 /* ---- 订金退款/政策类问法：命中不可退口径，且不触发订位 ---- */
 for(const q of ['订金能退吗','订金能不能退','订金可以退吗','订金规则','订金政策是什么','押金退不退','定金交了还能退吗']){
  const a=await ask(q);
  assert.ok(a,'应命中事实层：'+q);
  assert.match(a.reply,policyZh,q);
  assert.match(a.reply,forfeitZh,q);
  assert.equal(a.booking,undefined,'订金政策问法不得触发订位：'+q);
 }
 // 问句带「预订 / reservation」也必须走政策分支，不得回订位信息收集话术。
 for(const q of ['预订的订金能退吗','订金退吗，我想预订包间']){
  const a=await ask(q);
  assert.match(a.reply,forfeitZh,q);
  assert.equal(a.booking,undefined,q);
  assert.doesNotMatch(a.reply,/请写明日期、人数/,q);
 }
 for(const q of ['deposit refund','Is the deposit refundable?','Can I get a deposit refund if I cancel my reservation?','What is your deposit policy?']){
  const a=await ask(q);
  assert.ok(a,'should hit the facts layer: '+q);
  assert.match(a.reply,policyEn,q);
  assert.equal(a.booking,undefined,'deposit policy question must not start a booking: '+q);
  assert.doesNotMatch(a.reply,/Include a date and party size/,q);
 }
 // 政策答案仍带金额上下文（哪间包间收多少），不是一句空话。
 assert.match((await ask('订金能退吗')).reply,/订金 AED 1,000/);
 assert.match((await ask('deposit refund')).reply,/AED 1,000/);

 /* ---- 既有正确问答不回归 ---- */
 const minSpend=await ask('包间低消');
 assert.match(minSpend.reply,/6,000/);
 assert.match(minSpend.reply,/订金 AED 1,000/);
 assert.equal(minSpend.booking,undefined);
 assert.match((await ask('包间最低消费')).reply,/6,000/);
 // 纯金额问法仍走包间条目（v77 口径）。
 assert.match((await ask('包间订金多少')).reply,/订金 AED 1,000/);
 // 停车、营业时间保持原口径。
 assert.match((await ask('停车方便吗？')).reply,/免费停车 4 小时/);
 assert.match((await ask('Where can I park?')).reply,/free for 4 hours/);
 assert.match((await ask('明天营业时间')).reply,/23:45/);
 // 真实订位不被新分支劫持。
 const booking=await ask('明天 2 位，19:00 有位吗？');
 assert.equal(booking.booking.guests,2);
 assert.equal(booking.booking.date,'2027-01-03');
 // 普通取消预订（不涉及订金）仍走订位分支的信息收集话术，不误报订金政策。
 const plainBooking=await ask('我想预订明天的位子');
 assert.doesNotMatch(plainBooking?.reply||'',forfeitZh);
}finally{Date.now=oldNow;db.close()}
console.log('qing-deposit-intent-test PASS');
