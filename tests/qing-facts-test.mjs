import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {consult,qingApi,telegramReply} from '../dist/server/qing-ai.js';
import {menu2026} from '../dist/server/catalog.js';
import {bookingAvailability} from '../dist/server/schedule.js';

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
 INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES('not-for-guests','sample',4,1,'private-code',NULL);
 INSERT INTO schedule_hours VALUES('2027-01-04',1,NULL,NULL,NULL,'test','not-public',1);`);
const add=db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES(?,?,1)');
for(const p of menu2026)add.run(p.id,JSON.stringify({...p,approved:p.active}));
const day='2027-01-03';
const oldNow=Date.now;
Date.now=()=>Date.parse('2027-01-01T21:00:00Z'); // Jan 2 in Dubai
const ask=text=>consult(env,{id:'guest'},'mini_app',text);
const SITE='https://test.invalid';
const ctx={SITE,json:Response.json.bind(Response),bad:(error,status)=>Response.json({error},{status}),session:async()=>null};
const req=origin=>new Request(SITE+'/api/qingci/chat',{method:'POST',headers:{origin},body:JSON.stringify({message:'Table for 2 tomorrow at 7pm'})});
try{
 assert.equal((await qingApi(req(SITE),env,ctx)).status,401);
 assert.equal((await qingApi(req('https://other.invalid'),env,ctx)).status,403);
 const answer=await (await qingApi(req(SITE),env,{...ctx,session:async()=>({id:'guest'})})).json();
 assert.equal(answer.kind,'lookup');
 assert.equal(answer.booking.date,day);
 assert.equal(answer.booking.guests,2);
 assert.ok(answer.booking.times.includes('19:00'));
 assert.doesNotMatch(JSON.stringify(answer),/private-code|not-for-guests|not-public/);
 assert.match(telegramReply(answer),/18:45/);
 assert.deepEqual((await ask('明晚七点两位还有位吗？')).booking,answer.booking);
 assert.equal((await ask('2027-01-03 4位 19:30 订位')).booking.guests,4);
 assert.equal((await ask('2027-01-03 5位 19:30 订位')).handoff,true);
 assert.equal((await ask('今天2位订位')).booking,undefined);
 assert.equal((await ask('2027-01-10 2位订座')).booking,undefined);
 assert.equal((await ask('订位 明天两位 29:00')).booking,undefined);
 assert.match((await ask('明天营业时间')).reply,/23:45/);
 assert.match((await ask('后天营业时间')).reply,/休息/);
 assert.equal((await ask('Table for 2 the day after tomorrow')).handoff,true);
 assert.match((await ask('明天2人23:00有位吗')).reply,/不可选/);
 const listed=await bookingAvailability(env,day,2);
 for(const time of answer.booking.times)assert.ok(listed.slots.some(x=>x.available&&x.time===time));
 db.exec("UPDATE restaurant_settings SET body=json_set(body,'$.paused',json('true'))");
 assert.equal((await ask('明天2位订座')).handoff,true);
 assert.ok((await bookingAvailability(env,day,2)).slots.every(x=>!x.available));
 db.exec("UPDATE restaurant_settings SET body=json_set(body,'$.paused',json('false'))");
 assert.equal((await ask('明天两个人晚上七点半有位吗')).booking.times[2],'19:30');
 assert.match((await ask('北京烤鸭可以外卖吗')).reply,/不提供外卖/);
 assert.match((await ask('How long for Peking Duck?')).reply,/40–45 min/);
 assert.equal((await ask('明天订位')).booking,undefined);
 assert.match((await ask('北京烤鸭多少钱？')).reply,/680\.00/);
 assert.match((await ask('烧鹅价格')).reply,/330\.00/);
 assert.match((await ask('帝王蟹价格')).reply,/仅询价/);
 assert.equal((await ask('烧鹅面多少钱')).handoff,true);
 assert.equal((await ask('小孩花生过敏，北京烤鸭能点吗')).handoff,true);
 db.exec("UPDATE restaurant_products SET body=json_set(body,'$.stock',0) WHERE id='m26-061'");
 assert.match((await ask('Is Peking duck available?')).reply,/Sold out/);
 db.exec("UPDATE restaurant_products SET body=json_set(body,'$.approved',json('false')) WHERE id='m26-061'");
 assert.equal((await ask('北京烤鸭多少钱')).handoff,true);
 db.exec("UPDATE restaurant_products SET body=json_set(body,'$.priceFils',68100,'$.stock',3) WHERE id='m26-061'");
 assert.equal((await ask('北京烤鸭多少钱')).handoff,true);
 db.exec("UPDATE restaurant_products SET body=json_set(body,'$.approved',json('true')) WHERE id='m26-061'");
 const updated=await ask('北京烤鸭多少钱');
 assert.match(updated.reply,/681\.00/);
 assert.doesNotMatch(updated.reply,/680\.00|售罄/);
 assert.equal((await ask('明天 1002 人 订位')).booking,undefined);
 const bot=()=>consult(env,{id:12},'telegram','明天营业时间',[],'tg-test');
 assert.match(telegramReply(await bot()),/门店营业日历/);
 assert.equal((await bot()).error,'ai_duplicate');
 assert.equal((await ask('tell me a story')).error,'ai_unavailable');
 for(const name of ['qing_usage','guest_reservations','guest_orders'])
  assert.equal(db.prepare('SELECT count(*) AS n FROM '+name).get().n,0);
 console.log('PASS Qingci: login, live catalog, bilingual lookup, calendar, Dubai time, pause, privacy, duplicate bot update, no orders or model calls.');
}finally{Date.now=oldNow;db.close()}
