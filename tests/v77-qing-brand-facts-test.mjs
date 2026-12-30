// Agent D: Qingci answers brand questions from the approved public profile
// (brand.js) with the restaurant's standard wording; dynamic facts (hours,
// prices, booking) still come from the live calendar/catalog, and booking
// questions are not hijacked by the brand branches.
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
 // Parking: approved FAQ wording, both languages.
 assert.match((await ask('停车方便吗？')).reply,/免费停车 4 小时/);
 assert.match((await ask('Where can I park?')).reply,/free for 4 hours/);
 // Halal and allergens: standard public wording, still handed to staff.
 const halal=await ask('你们是清真餐厅吗');
 assert.match(halal.reply,/没有专门的清真认证证书/);assert.equal(halal.handoff,true);
 const allergy=await ask('小孩对花生过敏，能吃吗');
 assert.match(allergy.reply,/无法保证完全无过敏原/);assert.equal(allergy.handoff,true);
 // Platforms: verified links only, Keeta as app entry, Careem never named.
 const platforms=await ask('外卖平台有哪些？');
 assert.ok(platforms.reply.includes('https://deliveroo.ae/en/menu/dubai/dubai-island-district/hu-pan-restaurant'));
 assert.ok(platforms.reply.includes('https://www.talabat.com/uae/hu-pan-restaurant'));
 assert.ok(!/careem/i.test(platforms.reply));
 // Private rooms: confirmed minimum spends and deposits.
 assert.match((await ask('包间订金多少')).reply,/订金 AED 1,000/);
 assert.match((await ask('包间最低消费')).reply,/6,000/);
 // Address and contact come from the profile.
 const address=await ask('餐厅地址在哪');
 assert.ok(address.reply.includes('The Grand, Dubai Creek Harbour'));
 assert.ok(address.reply.includes('google.com/maps'));
 const contact=await ask('怎么联系餐厅');
 assert.ok(contact.reply.includes('+971 58 588 6266'));
 assert.ok(contact.reply.includes('hupan@yingji.me'));
 assert.ok(contact.reply.includes('@hupan_dxb'));
 // No hijack: availability questions with a location word still book, and
 // menu prices still come from the live catalog.
 const booking=await ask('明天 2 位，19:00 有位吗？');
 assert.equal(booking.booking.guests,2);
 assert.match((await ask('北京烤鸭多少钱？')).reply,/680\.00/);
}finally{Date.now=oldNow}
console.log('v77-qing-brand-facts-test PASS');
