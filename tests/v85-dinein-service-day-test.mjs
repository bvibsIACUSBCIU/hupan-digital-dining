/* v85 堂食提交不得被「期望时间」口径拦截（双端全功能测试疑似缺陷）：
   现象——同一 WebView 会话先走自提流程后，绑桌堂食在结账点提交被横幅
   「请选择营业时段内的未来时间」(outside_hours) 拦下，而堂食表单根本没有
   日期/时间输入。定位结论：前端无此校验，服务端 submit() 对堂食单也走了
   serviceDate(当前时刻) 的服务窗口校验——打烊后/凌晨/截单后，当前时刻不
   在任何窗口内即整单拒绝，文案却是自提口径的「选未来时间」。
   修复口径：堂食单的所属营业日改走 currentServiceDay()——先精确匹配窗口，
   不在窗口内时回落到最近一个已开始营业的营业日（堂食顾客已绑定员工开台
   的餐次，开台动作本身即门控）；自提/配送的时间校验保持不变。 */
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
let nowMs=Date.parse('2030-01-01T08:00:00Z'); // Dubai 2030-01-01 12:00（周二，营业内）
Date.now=()=>nowMs;
const {operations}=await import('../dist/server/operations.js');
const {serviceDate,currentServiceDay}=await import('../dist/server/schedule.js');

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
db.exec("INSERT INTO restaurant_settings VALUES (1,'{\"live\":true,\"paused\":false,\"deliveryApproved\":true}',0)");
db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES (?,?,1)').run('m26-003',JSON.stringify({id:'m26-003',name:'TEST Dish',nameZh:'测试菜',priceFils:5800,group:'chinese',active:true,approved:true,dinein:true,delivery:true,pickup:true}));
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('03','room',4,1,'code03','visit1')");
const site='https://hupan-dining-vic.eth87666.chatgpt.site',env={DB,TELEGRAM_CHANNEL:'@HUPANDDUBAI'};
const guest={id:'100',name:'TEST Guest',username:'testguest'};
const ctx={SITE:site,json:(d,s=200)=>Response.json(d,{status:s}),bad:(code,s=400)=>Response.json({error:code},{status:s}),
 session:async r=>r.headers.get('X-Test-Identity')==='guest'?guest:null,
 staffSession:async()=>null,
 tg:async()=>({message_id:1})};
async function req(path,who,body){
 const r=await operations(new Request(site+path,{method:'POST',headers:{'X-Test-Identity':who||'',origin:site,'content-type':'application/json'},body:JSON.stringify(body)}),env,ctx);
 return{status:r.status,data:await r.json()};
}
const ITEM='m26-003',TOTAL=6090; // 5800 + VAT 290（v78 口径）
const base={sid:crypto.randomUUID(),source:'telegram_direct',pay:'cash',name:'TEST only',phone:'0500000000',acceptLive:true};

/* 阶段 A：同一会话先走自提（营业内、未来时间）——成功，模拟会话里留下
   自提流程的 date/time 状态。 */
let r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',date:'2030-01-01',time:'19:30',items:[{id:ITEM,qty:1}],expected_total_fils:TOTAL});
assert.equal(r.status,201,JSON.stringify(r.data));

/* 阶段 B：同会话转堂食（已绑桌开台），提交载荷仍带着自提流程残留的
   date/time 字段；提交时刻为迪拜 2030-01-02 00:30——已过 01-01 打烊
   (23:00)、未到 01-02 营业开始 (12:00)。修复前此处被 outside_hours 拦截；
   修复后堂食不得要求期望时间，应成功且营业日归属上一营业日 2030-01-01。 */
nowMs=Date.parse('2030-01-01T20:30:00Z');
assert.equal(await serviceDate(env,'2030-01-02','00:30'),null,'前提：当前时刻不在任何服务窗口内');
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'dinein',code:'code03',diningId:'visit1',date:'2030-01-01',time:'19:30',items:[{id:ITEM,qty:1}],expected_total_fils:TOTAL});
assert.equal(r.status,201,'堂食提交不得被期望时间口径拦截: '+JSON.stringify(r.data));
const dineRow=db.prepare('SELECT service_day,pickup_date,fulfil FROM guest_orders WHERE id=?').get(r.data.order.id);
assert.equal(dineRow.service_day,'2030-01-01','堂食单营业日应回落到最近已开始的营业日');
assert.equal(dineRow.pickup_date,null,'堂食单不带自提日期');
assert.equal(await currentServiceDay(env),'2030-01-01');

/* 阶段 C：营业内堂食不回归——营业日为当日。 */
nowMs=Date.parse('2030-01-02T08:00:00Z'); // Dubai 2030-01-02 12:00
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'dinein',code:'code03',diningId:'visit1',items:[{id:ITEM,qty:1}],expected_total_fils:TOTAL});
assert.equal(r.status,201,JSON.stringify(r.data));
assert.equal(db.prepare('SELECT service_day FROM guest_orders WHERE id=?').get(r.data.order.id).service_day,'2030-01-02');

/* 阶段 D：自提时间校验不放松——窗口外时间与过去时间仍拦 outside_hours。 */
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',date:'2030-01-02',time:'03:00',items:[{id:ITEM,qty:1}],expected_total_fils:TOTAL});
assert.equal(r.status,409);assert.equal(r.data.error,'outside_hours','自提窗口外时间仍须拦截');
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',date:'2030-01-02',time:'11:59',items:[{id:ITEM,qty:1}],expected_total_fils:TOTAL});
assert.equal(r.status,409);assert.equal(r.data.error,'outside_hours','自提过去/窗口外时间仍须拦截');

/* 阶段 E：配送时间校验不放松。 */
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'delivery',date:'2030-01-02',time:'03:00',items:[{id:ITEM,qty:1}],expected_total_fils:TOTAL,address:{area:'TEST',building:'b',floor:'1',unit:'u'}});
assert.equal(r.status,409);assert.equal(r.data.error,'outside_hours','配送窗口外时间仍须拦截');

console.log('v85-dinein-service-day-test PASS');
