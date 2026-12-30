import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {logAudit,auditApi} from '../dist/server/audit.js';
import {changeOrder} from '../dist/server/service.js';
import {collectTicket} from '../dist/server/settlement.js';
import {launchApi} from '../dist/server/launch.js';
import {loyaltyApi} from '../dist/server/loyalty.js';
import {tablesApi} from '../dist/server/tables.js';
import {marketing} from '../dist/server/marketing.js';
import {knowledgeApi} from '../dist/server/qing-knowledge.js';
import {staffApi} from '../dist/server/staff.js';

// v54 操作日志：扩展 operation_events 单表记录全角色编辑行为。
function harness(db){
 const DB={prepare(sql){let args=[];const s={sql,bind(...a){args=a;return s},
   async first(){return db.prepare(sql).get(...args)||null},
   async all(){return{results:db.prepare(sql).all(...args)}},
   async run(){return{meta:db.prepare(sql).run(...args)}}};return s},
  async batch(ss){const out=[];for(const s of ss)out.push(/^\s*(SELECT|WITH)/i.test(s.sql)?await s.all():await s.run());return out}};
 return DB;
}
const SITE='https://audit.invalid';
const ctx={SITE,json:(d,s=200,extra={})=>Response.json(d,{status:s,headers:extra}),
 bad:(code,s=400)=>Response.json({ok:false,error:code},{status:s}),
 tg:async()=>({message_id:42}),waitUntil:p=>p,session:async()=>null};
const today=new Date(Date.now()+4*3600000).toISOString().slice(0,10);

// --- 1. 生产未跑 0023 时 ensureAudit 运行时补齐 + 历史回填 + 触发器富化 ---
{
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')&&x<'0023').sort())
  db.exec(readFileSync('drizzle/'+f,'utf8'));
 db.exec(`INSERT INTO staff_members VALUES ('101','owner',1,'老板甲','','','101',1,1);
  INSERT INTO dining_table_events(event_id,actor,action,table_id,area,capacity,created_at)
   VALUES ('e1','101','open','03','room',4,1000);
  INSERT INTO staff_access_log VALUES ('l1','101','login','101',2000);
  INSERT INTO restaurant_products(id,body,updated_at,menu_actor,menu_revision)
   VALUES ('dish1','{"nameZh":"凉拌黄瓜","priceFils":5800,"approved":true}',3000,'101',1);`);
 const e={DB:harness(db)};
 await logAudit(e,{staff:{id:'101',role:'owner',label:'老板甲'},module:'settings',entityType:'settings',
  entityId:'restaurant',objectLabel:'营业设置',action:'settings',field:'paused',oldValue:false,newValue:true});
 const cols=db.prepare('PRAGMA table_info(operation_events)').all().map(r=>r.name);
 assert.ok(cols.includes('actor_role')&&cols.includes('sensitive'),'ensure 补齐新列');
 const legacy=db.prepare("SELECT module,action,actor_role FROM operation_events WHERE id LIKE 'legacy-%' ORDER BY id").all();
 assert.equal(legacy.length,3,'桌台/员工/菜单历史回填');
 assert.ok(legacy.every(r=>r.actor_role==='owner'),'回填带角色');
 // 触发器：订单插入/流转自动富化（角色/旧新状态/来源）
 db.exec(`INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('03','room',4,1,'code03','visit1')`);
 db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,
  fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,
  created_at,updated_at,mode,dining_id,table_id,service_day,last_actor,last_action)
  VALUES ('HP-T1','guest','k1','','','','','dinein','','19:00','','[]',5800,0,5800,'cash','submitted','test',?,?, 'trial','visit1','03',?,'guest','submitted')`)
  .run(Date.now(),Date.now(),today);
 db.prepare(`UPDATE guest_orders SET status='cancelled',last_actor='staff:101',last_action='cancel_approve',updated_at=? WHERE id='HP-T1'`).run(Date.now()+1);
 const ev=db.prepare("SELECT * FROM operation_events WHERE entity_id='HP-T1' ORDER BY created_at").all();
 assert.equal(ev.length,2);
 assert.equal(ev[0].module,'order');assert.equal(ev[0].source,'miniapp');assert.equal(ev[0].new_value,'submitted');
 assert.equal(ev[1].actor_role,'owner');assert.equal(ev[1].old_value,'submitted');
 assert.equal(ev[1].new_value,'cancelled');assert.equal(ev[1].sensitive,1,'取消审批敏感标记');
}

// --- 2. 全迁移库：各模块写入 ---
const db=new DatabaseSync(':memory:');
for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())
 db.exec(readFileSync('drizzle/'+f,'utf8'));
const DB=harness(db),e={DB};
const owner={id:'101',role:'owner',label:'老板甲'};
const manager={id:'102',role:'manager',label:'店长乙'};
const cashier={id:'103',role:'cashier',label:'收银丙'};
db.exec(`INSERT INTO staff_members VALUES ('101','owner',1,'老板甲','','','101',1,1),
 ('102','manager',1,'店长乙','','','101',1,1),('103','cashier',1,'收银丙','','','101',1,1);
 INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('03','room',4,1,'code03',NULL),('04','room',4,1,'code04',NULL);
 INSERT INTO restaurant_settings VALUES (1,'{"live":true,"paused":false,"approved":true,"opening":"12:00","closing":"23:00","slotMinutes":90,"tables":[],"deliveryFeeFils":5000,"minDeliveryFils":0,"policyZh":"x","policyEn":"y"}',1);`);
const as=staff=>({...ctx,staffSession:async()=>staff});
async function call(handler,path,staff,body,method){
 const r=await handler(new Request(SITE+path,{method:method||(body===undefined?'GET':'POST'),
  headers:{origin:SITE,'content-type':'application/json'},
  ...(body===undefined?{}:{body:JSON.stringify(body)})}),e,as(staff));
 return{status:r.status,text:await r.text(),r};
}
const rows=(where='',...a)=>db.prepare('SELECT * FROM operation_events '+where+' ORDER BY created_at,rowid').all(...a);

// 菜单：店长改价（敏感）+ 厨房售罄
const dish={id:'test-dish',name:'Test Dish',nameZh:'测试菜',priceFils:10000,group:'chinese',
 active:true,stock:null,dinein:true,pickup:true,delivery:false,approved:true};
let r=await call(launchApi,'/api/operations/launch/product',manager,dish);
assert.equal(r.status,200,r.text);
const at1=JSON.parse(r.text).product.updatedAt;
r=await call(launchApi,'/api/operations/launch/product',manager,{...dish,priceFils:11000,expectedUpdatedAt:at1});
assert.equal(r.status,200,r.text);
const at2=JSON.parse(r.text).product.updatedAt;
r=await call(launchApi,'/api/operations/launch/product',{id:'104',role:'kitchen',label:'厨房丁'},
 {...dish,priceFils:11000,stock:0,expectedUpdatedAt:at2});
assert.equal(r.status,200,r.text);
let menu=rows("WHERE module='menu'");
assert.ok(menu.some(x=>x.action==='price'&&x.sensitive===1&&x.old_value==='AED 100.00'&&x.new_value==='AED 110.00'&&x.actor_role==='manager'),'改价敏感+旧新值');
assert.ok(menu.some(x=>x.action==='sold_out'&&x.actor_role==='kitchen'),'厨房售罄记录');

db.exec("UPDATE restaurant_products SET body=json_set(body,'$.stock',NULL) WHERE id='test-dish'");
// 营业设置：暂停开关 diff
r=await call(launchApi,'/api/operations/launch/settings',manager,
 {live:true,paused:true,deliveryApproved:false,approved:true,opening:'12:00',closing:'23:00',slotMinutes:90,
  tables:[],deliveryFeeFils:5000,minDeliveryFils:0,deliveryArea:'',policyZh:'x',policyEn:'y',origin:null});
assert.equal(r.status,200,r.text);
assert.ok(rows("WHERE module='settings' AND field='paused'").length===1,'营业设置 diff');
db.exec(`UPDATE restaurant_settings SET body=json_set(body,'$.paused',0) WHERE id=1`);

// 桌台开台/清台
r=await call(tablesApi,'/api/operations/tables/open',{id:'105',role:'waiter',label:'服务员戊'},{id:'03',version:0});
assert.equal(r.status,200,r.text);
r=await call(tablesApi,'/api/operations/tables/clear',{id:'105',role:'waiter',label:'服务员戊'},{id:'03',version:1});
assert.equal(r.status,200,r.text);
const tableRows=rows("WHERE module='table'");
assert.deepEqual(tableRows.map(x=>x.action),['table_open','table_clear']);
assert.equal(tableRows[0].object_label,'桌台 03');

// 收款登记/更正/退款（更正与退款敏感）
function order(id,total=5800){
 db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,
  fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,
  created_at,updated_at,mode,table_id,pos_ref,pickup_date,service_day,claimed_by)
  VALUES (?,'guest',?,'','','','','pickup','','19:00','','[]',?,0,?,'cash','preparing','test',?,?, 'live',NULL,'POS-1',?,?, '103')`)
  .run(id,'key-'+id,total,total,Date.now(),Date.now(),today,today);
}
order('HP-P1');order('HP-P2');
let res=await collectTicket(DB,cashier,{action:'collect',mode:'live',service_day:today,terminal:'POS',
 ticket_no:'T-1',method:'other',amount_fils:5800,allocations:[{order_id:'HP-P1',amount_fils:5800}]},ctx);
assert.equal(res.status,200,'other 方式可登记（0022 已含）');
const ticket1=(await res.json()).ticket_id;
res=await collectTicket(DB,manager,{action:'refund',mode:'live',ticket_id:ticket1,reference:'R-1'},ctx);
assert.equal(res.status,200);
res=await collectTicket(DB,cashier,{action:'collect',mode:'live',service_day:today,terminal:'POS',
 ticket_no:'T-2',method:'cash',amount_fils:6000,allocations:[{order_id:'HP-P2',amount_fils:5800}]},ctx);
assert.equal(res.status,200);
const ticket2=(await res.json()).ticket_id;
res=await collectTicket(DB,manager,{action:'correct',mode:'live',service_day:today,terminal:'POS',
 ticket_no:'T-2',method:'cash',amount_fils:5800,allocations:[{order_id:'HP-P2',amount_fils:5800}],
 replaces:ticket2,reason:'金额录错'},ctx);
assert.equal(res.status,200);
const settle=rows("WHERE module='settlement'");
assert.deepEqual(settle.map(x=>x.action),['collect','refund','collect','correct']);
assert.equal(settle[1].sensitive,1,'退款敏感');assert.equal(settle[3].sensitive,1,'收款更正敏感');
assert.ok(settle[0].new_value.includes('other'),'其他支付方式入日志');
assert.ok(settle[3].old_value.includes('AED 60.00')&&settle[3].new_value.includes('AED 58.00'),'更正旧新值');

// 优惠券发放/停用
r=await call(loyaltyApi,'/api/operations/loyalty/coupon',manager,
 {code:'TEST54',discount_fils:1000,minimum_fils:5000,max_uses:10,expires_at:Date.now()+86400000});
assert.equal(r.status,200,r.text);
r=await call(loyaltyApi,'/api/operations/loyalty/coupon',manager,{code:'TEST54',action:'disable'});
assert.equal(r.status,200,r.text);
assert.deepEqual(rows("WHERE module='coupon'").map(x=>x.action),['coupon_create','coupon_disable']);

// 营销草稿/发布/下线
const mctx={...ctx,staffSession:async()=>manager,
 tg:async(e,method)=>method==='getMe'?{id:1,username:'hupanbot',has_main_web_app:true}
  :method==='getChat'?{type:'channel',title:'Test'}
  :method==='getChatMember'?{status:'administrator',can_post_messages:true,can_edit_messages:true}
  :method==='deleteMessage'?true:{message_id:42}};
const menv={DB,TELEGRAM_CHANNEL:'@HupanTest',TELEGRAM_BOT_USERNAME:'hupanbot',TELEGRAM_BOT_TOKEN:'x'};
async function mcall(path,body){
 const resp=await marketing(new Request(SITE+path,{method:'POST',
  headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify(body)}),menv,mctx);
 return{status:resp.status,j:await resp.json().catch(()=>({}))};
}
let m=await mcall('/api/marketing/campaigns',{title:'TEST54 营销',body:'正文',image:'',target:'home'});
assert.equal(m.status,201,JSON.stringify(m.j));
const cid=m.j.id;
m=await mcall('/api/marketing/publish',{id:cid,confirm:true});
assert.equal(m.status,200,JSON.stringify(m.j));
m=await mcall('/api/marketing/delete',{id:cid,confirm:true});
assert.equal(m.status,200,JSON.stringify(m.j));
assert.deepEqual(rows("WHERE module='marketing'").map(x=>x.action),['draft_create','publish','unpublish']);

// v60 营销图库删图：未被引用可删（modal 确认在前端），被草稿引用时拦截并列出引用方
const imgStore=new Map();
const menv2={...menv,KB_FILES:{async put(k,v){imgStore.set(k,v)},async get(k){return imgStore.has(k)?{body:imgStore.get(k)}:null},async delete(k){imgStore.delete(k)},async list(){return{objects:[...imgStore.keys()].map(key=>({key}))}}}};
async function mcall2(path,body){
 const resp=await marketing(new Request(SITE+path,{method:'POST',
  headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify(body)}),menv2,mctx);
 return{status:resp.status,j:await resp.json().catch(()=>({}))};
}
async function uploadTestImage(){
 const png=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
 const resp=await marketing(new Request(SITE+'/api/marketing/image',{method:'POST',
  headers:{origin:SITE,'content-type':'image/png'},body:png}),menv2,mctx);
 assert.equal(resp.status,201);return (await resp.json()).value;
}
const imgA=await uploadTestImage();
let md=await mcall2('/api/marketing/image/delete',{key:imgA.slice(7),confirm:true});
assert.equal(md.status,200,JSON.stringify(md.j));assert.equal(imgStore.size,0,'未引用图片已删');
const imgB=await uploadTestImage();
const draftB=await mcall2('/api/marketing/campaigns',{title:'TEST60 引用图',body:'正文',image:imgB,target:'home'});
assert.equal(draftB.status,201);
md=await mcall2('/api/marketing/image/delete',{key:imgB.slice(7),confirm:true});
assert.equal(md.status,409);assert.equal(md.j.error,'image_referenced');
assert.equal(md.j.campaigns[0].title,'TEST60 引用图');assert.equal(imgStore.size,1,'被引用图片保留');
md=await mcall2('/api/marketing/image/delete',{key:imgB.slice(7)});
assert.equal(md.status,400,'删除需确认');
await mcall2('/api/marketing/delete',{id:draftB.j.id,confirm:true});
assert.equal(imgStore.size,0,'草稿删除后引用图随之清理');

// 知识保存/发布/删除
const kctx={...ctx,staffSession:async()=>manager}; /* v78：知识保存/发布/删除为店长写操作 */
const form=new FormData();form.set('title','TEST54 知识');form.set('category','brand');
form.set('body','湖畔测试知识正文');form.set('revision','0');
let resp=await knowledgeApi(new Request(SITE+'/api/operations/knowledge/save',
 {method:'POST',headers:{origin:SITE},body:form}),e,kctx);
assert.equal(resp.status,200);
const kid=(await resp.json()).id;
r=await call(knowledgeApi,'/api/operations/knowledge/publish',manager,{id:kid,revision:1});
assert.equal(r.status,200,r.text);
r=await call(knowledgeApi,'/api/operations/knowledge/delete',manager,{id:kid,confirm:true});
assert.equal(r.status,200,r.text);
assert.ok(rows("WHERE module='knowledge'").some(x=>x.action==='knowledge_publish'));
assert.ok(rows("WHERE module='knowledge'").some(x=>x.action==='knowledge_delete'));

// 员工新增/停用（真实会话 cookie）
{
 const {createHash}=await import('node:crypto');
 const token='a'.repeat(64);
 db.prepare('INSERT INTO staff_sessions VALUES (?,?,?,?)')
  .run(createHash('sha256').update(token).digest('hex'),'102',Date.now()+3600000,Date.now()); /* v78：员工管理由店长会话执行（原老板会话） */
 const sctx={...ctx};
 const post=async(path,body)=>{
  const resp=await staffApi(new Request(SITE+path,{method:'POST',
   headers:{origin:SITE,'content-type':'application/json',cookie:'hp_staff_session='+token},
   body:JSON.stringify(body)}),e,sctx);
  return{status:resp.status,j:await resp.json().catch(()=>({}))};
 };
 let s=await post('/api/staff/members',{id:'999000111',role:'waiter',label:'TEST员工54'});
 assert.equal(s.status,200,JSON.stringify(s.j));
 s=await post('/api/staff/disable',{id:'999000111'});
 assert.equal(s.status,200,JSON.stringify(s.j));
 s=await post('/api/staff/logout',{});
 assert.equal(s.status,200);
 const staffRows=rows("WHERE module IN ('staff','auth')");
 assert.ok(staffRows.some(x=>x.action==='staff_add'&&x.field==='role'&&x.new_value==='waiter'));
 assert.ok(staffRows.some(x=>x.action==='staff_disable'&&x.new_value==='0'));
 assert.ok(staffRows.some(x=>x.action==='logout'&&x.module==='auth'),'退出记录');
}

// --- 3. 日志查询：权限/筛选/搜索/敏感置顶/导出/只增不删 ---
async function audit(path,staff,method='GET'){
 const resp=await auditApi(new Request(SITE+path,{method}),e,as(staff));
 return{status:resp.status,text:await resp.text()};
}
assert.equal((await audit('/api/operations/audit',null)).status,401,'未登录 401');
assert.equal((await audit('/api/operations/audit',cashier)).status,403,'收银不可见 403');
assert.equal((await audit('/api/operations/audit',{id:'104',role:'kitchen'})).status,403,'厨房不可见 403');
assert.equal((await audit('/api/operations/audit',owner,'DELETE')).status,405,'无删除入口');
let a=await audit('/api/operations/audit?module=menu&role=manager',manager);
assert.equal(a.status,200);
let j=JSON.parse(a.text);
assert.ok(j.events.length>=1&&j.events.every(x=>x.module==='menu'&&x.actor_role==='manager'),'按模块+角色筛选');
assert.ok(j.events[0].dubai_time,'迪拜时间');
a=await audit('/api/operations/audit?q='+encodeURIComponent('测试菜'),owner);
j=JSON.parse(a.text);assert.ok(j.total>=2,'关键词搜索菜品');
a=await audit('/api/operations/audit?object=HP-P1',owner);
j=JSON.parse(a.text);assert.ok(j.events.some(x=>x.action==='collect'),'按对象筛选订单号');
a=await audit('/api/operations/audit?sensitive=1',owner);
j=JSON.parse(a.text);
assert.ok(j.total>=3&&j.events.every(x=>x.sensitive===1),'仅敏感筛选');
assert.ok(j.events.some(x=>x.action==='refund')&&j.events.some(x=>x.action==='price'),'敏感含退款/改价');
a=await audit('/api/operations/audit?actor=staff:103',owner);
j=JSON.parse(a.text);assert.ok(j.events.length>=1&&j.events.every(x=>x.actor==='staff:103'),'按人筛选');
a=await audit('/api/operations/audit/export?module=settlement',owner);
assert.equal(a.status,200);
assert.ok(a.text.includes('dubai_time')&&a.text.includes('refund'),'CSV 导出');
assert.equal((await audit('/api/operations/audit/export',cashier)).status,403,'导出同样限老板店长');

console.log('PASS: audit log ensure/backfill, order trigger, menu/settings/table/settlement/coupon/marketing/knowledge/staff records, sensitive flags, filters/search/export, manager-only 403.');
