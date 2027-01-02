/* v102 订单号改版（Beta 定版：全店唯一一条日流水，不分渠道）：
   1) 同一营业日内跨渠道连续增长：堂食 T0001 → 外卖 O0002 → 自提 P0003
      （字母标渠道，数字是全局当日流水）；长 ID = HP-YYMMDD-<字母><4位流水>；
   2) 跨营业日流水重置回 0001；
   3) 并发提交流水不重号、ID 不重复；
   4) guestOrder 输出 day_seq + short_no；历史订单（旧长 ID、day_seq NULL）
      仍可读、short_no 为 null、按完整旧 ID 仍可核验交餐；
   5) 自提核验：输短号（P0003）命中当日单；错号 409；跨日同号 409（限当日）；
      完整新长 ID 仍可核验（兼容）；pickup-lookup 可按 number 选单；
   6) 运行时兜底：未跑迁移 0051 的老库下单自动补列补表、照常生成新号；
   7) 客户端/服务端展示接线：operations-ui 主显 orderNo、dining 用 short_no、
      settlement 批次带 day_seq 且可按短号搜索。 */
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {operations} from '../dist/server/operations.js';
import {newOrderId,orderShortNo} from '../dist/server/service.js';

const migrations=fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort();
function buildDb(files){const d=new DatabaseSync(':memory:');for(const f of files)d.exec(fs.readFileSync('drizzle/'+f,'utf8'));return d}
function wrap(db){return{prepare(sql){let args=[];const s={_sql:sql,_args:()=>args,bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s},
 async batch(stmts){const out=[];for(const s of stmts)out.push({meta:db.prepare(s._sql).run(...s._args()),results:[]});return out}}}
const db=buildDb(migrations);
const DB=wrap(db);
const site='https://hupan-dining-vic.eth87666.chatgpt.site';
const users={web:{id:'web:11111111-2222-3333-4444-555555555555',name:'Web Guest'},tg:{id:'100',name:'TG Guest',username:'tgguest'}};
for(let i=1;i<=8;i++)users['u'+i]={id:'web:00000000-0000-0000-0000-00000000000'+i,name:'U'+i};
db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES ('200','manager',1,'Boss','200',0,0)").run();
const ctx={SITE:site,json:(d,s=200)=>Response.json(d,{status:s}),bad:(code,s=400)=>Response.json({error:code},{status:s}),
 session:async r=>users[r.headers.get('X-Test-Identity')]||null,
 staffSession:async r=>r.headers.get('X-Test-Identity')==='boss'?{id:'200',role:'manager'}:null,
 tg:async()=>({message_id:1})};
const env={DB};
async function call(path,who,body){const r=await operations(new Request(site+path,{method:body===undefined?'GET':'POST',headers:{'X-Test-Identity':who||'',origin:site,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,ctx);return{status:r.status,data:await r.json()}}
const order=(who,x)=>call('/api/commerce/orders',who,x);
const status=(id,s,extra={})=>call('/api/operations/status','boss',{type:'order',id,status:s,...extra});
const base={sid:crypto.randomUUID(),source:'web',pay:'cash',items:[{id:'m26-003',qty:2}],acceptTrial:true};
const pickup=(who,date,extra={})=>order(who,{...base,key:crypto.randomUUID(),fulfil:'pickup',date,time:'19:30',expected_total_fils:12180,...extra});
const ADDR={area:'Creek Harbour',building:'Tower 1',floor:'3',unit:'302'};

/* 单元：号段拼装 */
assert.equal(newOrderId('2027-01-02','dinein',1),'HP-270102-T0001');
assert.equal(newOrderId('2027-01-02','delivery',2),'HP-270102-O0002');
assert.equal(orderShortNo({fulfil:'pickup',day_seq:3}),'P0003');
assert.equal(orderShortNo({fulfil:'pickup',day_seq:null}),null);

/* 1) 同日跨渠道连续：T0001 → O0002 → P0003（迪拜 2030-01-02 12:00） */
Date.now=()=>Date.parse('2030-01-02T08:00:00Z');
db.prepare("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('T1','hall',4,1,'tabcode1',NULL)").run();
let r=await order('web',{...base,key:crypto.randomUUID(),fulfil:'dinein',code:'tabcode1',expected_total_fils:12180});
assert.equal(r.status,201,'堂食提交成功：'+JSON.stringify(r.data));
assert.equal(r.data.order.id,'HP-300102-T0001');
assert.equal(r.data.order.day_seq,1);
assert.equal(r.data.order.short_no,'T0001');
r=await order('web',{...base,key:crypto.randomUUID(),fulfil:'delivery',date:'2030-01-02',time:'19:30',expected_total_fils:12180,name:'TEST D',phone:'0500000002',address:ADDR});
assert.equal(r.status,201,'外卖提交成功：'+JSON.stringify(r.data));
assert.equal(r.data.order.id,'HP-300102-O0002');
assert.equal(r.data.order.day_seq,2,'外卖接着堂食的全局流水，不是渠道内从 1 起');
assert.equal(r.data.order.short_no,'O0002');
r=await pickup('tg','2030-01-02',{name:'TEST P',phone:'0500000003'});
assert.equal(r.status,201,'自提提交成功：'+JSON.stringify(r.data));
assert.equal(r.data.order.id,'HP-300102-P0003');
assert.equal(r.data.order.day_seq,3);
assert.equal(r.data.order.short_no,'P0003');
const p3=r.data.order.id;

/* 2) 跨营业日重置回 0001 */
Date.now=()=>Date.parse('2030-01-03T08:00:00Z');
r=await pickup('web','2030-01-03',{name:'TEST N',phone:'0500000004'});
assert.equal(r.status,201);
assert.equal(r.data.order.id,'HP-300103-P0001');
assert.equal(r.data.order.day_seq,1,'新营业日流水重置');
const nextDayP1=r.data.order.id;
/* 先把次日单推进到 ready，供第 5) 跨日同号核验用 */
assert.equal((await status(nextDayP1,'reviewed',{time:'19:30'})).status,200);
assert.equal((await status(nextDayP1,'ready')).status,200);

/* 5a) pickup-lookup 按短号选单（回到 01-02 口径） */
Date.now=()=>Date.parse('2030-01-02T08:00:00Z');
assert.equal((await status(p3,'reviewed',{time:'19:30'})).status,200);
assert.equal((await status(p3,'ready')).status,200);
r=await call('/api/operations/pickup-lookup?number=P0003','boss');
assert.equal(r.status,200);
assert.ok(r.data.orders.some(o=>o.id===p3&&o.short_no==='P0003'),'按短号 P0003 选到当日自提单');

/* 5b) 短号核验：错号 409、对号 200 */
r=await status(p3,'deliver',{orderNumber:'P0002'});
assert.equal(r.status,409);
assert.equal(r.data.error,'order_number_required');
r=await status(p3,'deliver',{orderNumber:'P0003'});
assert.equal(r.status,200,'输短号 P0003 核验交餐成功');

/* 4) 历史订单：旧长 ID、day_seq NULL，仍可读可核验 */
const legacyId='HP-4DC3C40B-C2B5-4F41-949B-90C98F0ACB04';
db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,created_at,updated_at,mode,pickup_date,service_day,dispatch_json,vat_fils,payment_status)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
 .run(legacyId,'100','legacy-key','','','TEST L','0500000009','pickup','','19:30','',JSON.stringify([{id:'m26-003',name:'X',nameZh:'X',qty:1,price_fils:5800}]),5800,0,6090,'cash','ready','test',Date.now(),Date.now(),'trial','2030-01-02','2030-01-02','{}',290,'not_collected');
r=await call('/api/commerce/my','tg');
assert.equal(r.status,200);
const legacy=r.data.orders.find(o=>o.id===legacyId);
assert.ok(legacy,'历史订单仍在顾客订单列表');
assert.equal(legacy.day_seq,null);
assert.equal(legacy.short_no,null,'历史订单无短号，顾客端回落旧短码');
r=await status(legacyId,'deliver',{orderNumber:legacyId});
assert.equal(r.status,200,'完整旧长 ID 仍可核验交餐');

/* 5c) 跨日同号：次日 P0001 在 01-04 口径下输 P0001 核验应被拒 */
Date.now=()=>Date.parse('2030-01-04T08:00:00Z');
r=await status(nextDayP1,'deliver',{orderNumber:'P0001'});
assert.equal(r.status,409);
assert.equal(r.data.error,'order_number_required','跨日同号不误交：核验限当日营业日');

/* 3) 并发：8 单同日提交，流水恰为 1..8 且不重号 */
const rs=await Promise.all(Array.from({length:8},(_,i)=>pickup('u'+(i+1),'2030-01-04',{name:'TEST C'+i,phone:'050000001'+i})));
for(const x of rs)assert.equal(x.status,201,'并发提交成功：'+JSON.stringify(x.data));
const seqs=rs.map(x=>x.data.order.day_seq).sort((a,b)=>a-b);
assert.deepEqual(seqs,[1,2,3,4,5,6,7,8],'并发流水 1..8 无重号无缺号');
assert.equal(new Set(rs.map(x=>x.data.order.id)).size,8,'长 ID 唯一');
for(const x of rs)assert.match(x.data.order.id,/^HP-300104-P\d{4}$/);

/* 6) 运行时兜底：无 0051 迁移的老库 */
Date.now=()=>Date.parse('2030-01-02T08:00:00Z');
const db2=buildDb(migrations.filter(f=>f!=='0051_order_day_seq.sql'));
const env2={DB:wrap(db2)};
const r2=await operations(new Request(site+'/api/commerce/orders',{method:'POST',headers:{'X-Test-Identity':'web',origin:site,'content-type':'application/json'},body:JSON.stringify({...base,key:crypto.randomUUID(),fulfil:'pickup',date:'2030-01-02',time:'19:30',expected_total_fils:12180,name:'TEST F',phone:'0500000007'})}),env2,ctx);
const d2=await r2.json();
assert.equal(r2.status,201,'老库下单成功：'+JSON.stringify(d2));
assert.match(d2.order.id,/^HP-300102-P0001$/,'老库自动补列补表后照常生成新号');

/* 7) 展示接线 */
const opsUi=fs.readFileSync('dist/client/operations-ui.js','utf8');
assert.ok(opsUi.includes('const orderNo=')&&opsUi.includes("padStart(4,'0')"),'管理端主显短号 orderNo 接线');
assert.ok(!opsUi.includes("+' · '+esc(o.id)+'</h3>"),'管理端详情标题不再以长 ID 打头');
const dining=fs.readFileSync('dist/client/dining.js','utf8');
assert.ok(dining.includes('o.short_no||shortOrderId(o.id)'),'顾客端订单页主显 short_no');
const settleClient=fs.readFileSync('dist/client/settlement.js','utf8');
assert.ok(settleClient.includes('orderShortNo'),'收银批次显示/搜索接短号');
const settleServer=fs.readFileSync('dist/server/settlement.js','utf8');
assert.ok(settleServer.includes('o.day_seq'),'收银服务端待结批次下发 day_seq');

console.log('v102-order-numbers-test: OK');
