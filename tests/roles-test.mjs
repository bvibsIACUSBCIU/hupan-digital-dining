import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {permitted,rolePermissions,staffApi} from '../dist/server/staff.js';
import {launchApi} from '../dist/server/launch.js';
import {loyaltyApi} from '../dist/server/loyalty.js';
import {knowledgeApi} from '../dist/server/qing-knowledge.js';
import {tablesApi} from '../dist/server/tables.js';
import {settlementApi} from '../dist/server/settlement.js';

// v80 权限矩阵（Beta 2026-12-31 再定版，覆盖 v78「店长最高、老板只读」）：老板与
// 店长完全同级、同享全部权限（即 v52 全等口径恢复并定版）；前线可编辑；
// 高风险硬边界仅老板/店长。v78 的「老板无写能力」断言已按新口径改写为同权断言。
assert.ok(rolePermissions.manager.includes('refund')&&rolePermissions.manager.includes('staff')&&rolePermissions.manager.includes('settings'),'店长全权');
assert.deepEqual(rolePermissions.owner,rolePermissions.manager,'老板与店长能力集完全相同（v80 同级）');
for(const p of ['refund','staff','settings','manage_orders','manage_reservations','cancel_approve','knowledge_publish','marketing','menu'])
  assert.ok(permitted({role:'owner'},p),'老板同权：有写能力 '+p);
for(const p of ['operations','financial_view','reports','crm','loyalty','knowledge','alerts'])
  assert.ok(permitted({role:'owner'},p),'老板可查看 '+p);
for(const role of ['cashier','waiter','cashier_waiter']){
  for(const p of ['manage_orders','manage_reservations','financial_view','menu','crm','loyalty'])
    assert.ok(permitted({role},p),role+' 可编辑 '+p);
  for(const p of ['refund','staff','settings','marketing','knowledge_publish','cancel_approve','reports'])
    assert.ok(!permitted({role},p),role+' 硬边界 '+p);
}
assert.ok(permitted({role:'kitchen'},'kitchen')&&permitted({role:'kitchen'},'menu_soldout'));
assert.ok(!permitted({role:'kitchen'},'financial_view')&&!permitted({role:'kitchen'},'menu'));
assert.ok(permitted({role:'marketing'},'marketing')&&permitted({role:'marketing'},'knowledge_draft')&&permitted({role:'marketing'},'loyalty'));
assert.ok(!permitted({role:'marketing'},'knowledge_publish')&&!permitted({role:'marketing'},'operations'));

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={sql,bind(...a){args=a;return s},
  async first(){return db.prepare(sql).get(...args)||null},
  async all(){return{results:db.prepare(sql).all(...args)}},
  async run(){return{meta:db.prepare(sql).run(...args)}}};return s},
  async batch(ss){const out=[];for(const s of ss)out.push(/^\s*(SELECT|WITH)/i.test(s.sql)?await s.all():await s.run());return out}};
const SITE='https://roles.invalid',env={DB};
const ctx={SITE,json:(d,s=200)=>Response.json(d,{status:s}),bad:(error,s=400)=>Response.json({error},{status:s}),
  session:async()=>null,tg:async()=>({message_id:1}),
  staffSession:async r=>r.headers.get('role')?{id:'staff-'+r.headers.get('role'),role:r.headers.get('role')}:null};
async function call(handler,path,role,body){
  const r=await handler(new Request(SITE+path,{method:body===undefined?'GET':'POST',
    headers:{origin:SITE,'content-type':'application/json',...(role?{role}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})}),env,ctx);
  return{status:r.status,j:await r.json().catch(()=>({}))};
}

// 菜单改价：店长直接生效，前线待审，厨房仅售罄，营销只读。
const dish={id:'test-dish',name:'Test Dish',nameZh:'测试菜',priceFils:10000,group:'chinese',
  active:true,stock:null,dinein:true,pickup:true,delivery:false,approved:true};
let r=await call(launchApi,'/api/operations/launch/product','manager',dish);
assert.equal(r.status,200);assert.equal(r.j.product.approved,true);
r=await call(launchApi,'/api/operations/launch/product','manager',
  {...dish,priceFils:11000,approved:false,expectedUpdatedAt:r.j.product.updatedAt});
assert.equal(r.status,200);assert.equal(r.j.product.approved,true,'店长改价免审直接生效');
assert.equal(r.j.pricePending,false);
const mgrAt=r.j.product.updatedAt;
r=await call(launchApi,'/api/operations/launch/product','cashier',
  {...dish,priceFils:12000,approved:true,expectedUpdatedAt:mgrAt});
assert.equal(r.status,200);assert.equal(r.j.product.approved,true,'前线改价待审期间保持核定（按现价可见）');
assert.equal(r.j.product.priceFils,11000,'待审期间现价不变');
assert.equal(r.j.product.pendingPriceFils,12000,'新价记为待审价');
assert.equal(r.j.pricePending,true);
const cashierAt=r.j.product.updatedAt;
r=await call(launchApi,'/api/operations/launch/product','waiter',
  {...dish,priceFils:12000,approved:true,expectedUpdatedAt:cashierAt});
assert.equal(r.j.product.priceFils,11000,'前线不能自行核定待审价（现价未切换）');
assert.equal(r.j.product.pendingPriceFils,12000);
const waiterAt=r.j.product.updatedAt;
r=await call(launchApi,'/api/operations/launch/product','manager',
  {...dish,priceFils:12000,approved:true,expectedUpdatedAt:waiterAt});
assert.equal(r.j.product.approved,true,'店长核定待审价');
assert.equal(r.j.product.priceFils,12000,'核定后切换新价');
assert.equal(r.j.product.pendingPriceFils,null);
const approvedAt=r.j.product.updatedAt;
r=await call(launchApi,'/api/operations/launch/product','kitchen',
  {...dish,priceFils:12000,stock:0,expectedUpdatedAt:approvedAt});
assert.equal(r.status,200);assert.equal(r.j.product.stock,0,'厨房售罄标记');
r=await call(launchApi,'/api/operations/launch/product','kitchen',
  {...dish,priceFils:13000,stock:0,expectedUpdatedAt:r.j.product.updatedAt});
assert.equal(r.status,403,'厨房不可改价');
r=await call(launchApi,'/api/operations/launch/product','marketing',
  {...dish,priceFils:12000,expectedUpdatedAt:approvedAt});
assert.equal(r.status,403,'营销菜单只读');
assert.equal((await call(launchApi,'/api/operations/launch/settings','marketing')).status,200,'营销可看菜单');
assert.equal((await call(launchApi,'/api/operations/launch/crm','marketing')).status,403,'营销不可看 CRM');
assert.equal((await call(launchApi,'/api/operations/launch/crm','waiter')).status,200,'服务员 CRM 可编辑入口');

// 会员/发券：营销与前线可发券，规则仅老板/店长。
const coupon={code:'ROLE-TEST',discount_fils:1000,minimum_fils:5000,max_uses:5,expires_at:Date.now()+86400000};
assert.equal((await call(loyaltyApi,'/api/operations/loyalty/coupon','marketing',coupon)).status,200,'营销发券');
assert.equal((await call(loyaltyApi,'/api/operations/loyalty/coupon','kitchen',{...coupon,code:'ROLE-K'})).status,403);
const rule={enabled:false,pointsPerAed:1,silverFils:1000,goldFils:2000,benefitsZh:'x',benefitsEn:'x'};
assert.equal((await call(loyaltyApi,'/api/operations/loyalty','cashier',rule)).status,403,'会员规则硬边界');
assert.equal((await call(loyaltyApi,'/api/operations/loyalty','manager',rule)).status,200,'店长改会员规则');

// 知识：营销草稿可存不可发，店长可发。
const form=new FormData();form.set('title','测试知识');form.set('category','brand');form.set('body','测试正文内容');
const save=await knowledgeApi(new Request(SITE+'/api/operations/knowledge/save',
  {method:'POST',headers:{origin:SITE,role:'marketing'},body:form}),env,ctx);
assert.equal(save.status,200,'营销知识草稿');
const saved=await save.json();
assert.equal((await call(knowledgeApi,'/api/operations/knowledge/publish','marketing',
  {id:saved.id,revision:saved.revision})).status,403,'营销不可发布知识');
assert.equal((await call(knowledgeApi,'/api/operations/knowledge/publish','manager',
  {id:saved.id,revision:saved.revision})).status,200,'店长发布知识');

// 桌台：收银可开台；厨房/营销无桌台权限。
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code) VALUES('T1','Hall',4,1,'code1')");
assert.equal((await call(tablesApi,'/api/operations/tables','cashier')).status,200);
const tables=(await call(tablesApi,'/api/operations/tables','cashier')).j.tables;
assert.equal((await call(tablesApi,'/api/operations/tables/open','cashier',
  {id:'T1',version:tables[0].version})).status,200,'收银开台');
assert.equal((await call(tablesApi,'/api/operations/tables','kitchen')).status,403);

// 收银：服务员可看/登记，退款与导出硬边界。
assert.equal((await call(settlementApi,'/api/operations/settlement','waiter')).status,200);
assert.equal((await call(settlementApi,'/api/operations/settlement/export','waiter')).status,403);
assert.equal((await call(settlementApi,'/api/operations/settlement','waiter',
  {action:'refund',mode:'trial',ticket_id:'x',reference:'y'})).status,403,'退款仅店长');

// 员工管理（v80 同级模型）：老板/店长互为同级全权，可创建/修改/停用任何账号
// （含对方与同级），唯一限制是系统不变量——最后一个启用的全权账号不可降级/停用
// （API 409 + DB 触发器 0048 兜底）。v78 的层级守卫断言已按新口径逐项改写。
const seed=db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,'1',0,0)");
seed.run('1','owner','Owner');seed.run('2','manager','Manager');seed.run('3','manager','Manager2');seed.run('4','waiter','Waiter');
const token='a'.repeat(64);
const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
db.prepare('INSERT INTO staff_sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,0)')
  .run(hash,'2',Date.now()+3600000);
async function staffCall(path,body){
  const r=await staffApi(new Request(SITE+'/api/staff/'+path,
    {method:body===undefined?'GET':'POST',
     headers:{origin:SITE,'content-type':'application/json',cookie:'hp_staff_session='+token},
     ...(body===undefined?{}:{body:JSON.stringify(body)})}),env,{...ctx,tg:async()=>null});
  return r.status;
}
assert.equal(await staffCall('members'),200,'店长可看员工名单');
assert.equal(await staffCall('members',{id:'5',role:'cashier',label:'Cashier'}),200,'店长新增下级');
assert.equal(await staffCall('members',{id:'4',role:'kitchen',label:'Waiter'}),200,'店长改下级');
assert.equal(await staffCall('members',{id:'6',role:'manager',label:'M3'}),200,'店长可创建同级店长（v80 同级）');
assert.equal(await staffCall('members',{id:'7',role:'owner',label:'O2'}),200,'店长可创建老板（v80 同级）');
assert.equal(await staffCall('members',{id:'1',role:'manager',label:'Owner'}),200,'店长可把老板转为店长（仍有其他全权账号）');
assert.equal(await staffCall('members',{id:'1',role:'owner',label:'Owner'}),200,'店长可把店长转回老板');
assert.equal(await staffCall('members',{id:'3',role:'waiter',label:'M2'}),200,'店长可降级同级店长（仍有其他全权账号）');
assert.equal(await staffCall('disable',{id:'7'}),200,'店长可停用另一位老板（仍有全权账号）');
assert.equal(await staffCall('disable',{id:'6'}),200,'店长可停用同级店长（仍有全权账号）');
assert.equal(await staffCall('disable',{id:'5'}),200,'店长停用下级');
/* 最后一个全权账号保护：此时仅剩 '1'(owner) 与操作者 '2'(manager) 两位全权。
   操作者把 '1' 降级后只剩自己——允许；再经 DB 直改把操作者也降级/停用应被触发器阻止。 */
assert.equal(await staffCall('members',{id:'1',role:'waiter',label:'Owner'}),200,'降级另一位全权账号后仍剩操作者本人');
let triggerBlocked=false;
try{db.prepare("UPDATE staff_members SET enabled=0 WHERE user_id='2'").run()}catch{triggerBlocked=true}
assert.ok(triggerBlocked,'DB 触发器（0048）阻止停用最后一个全权账号');
assert.equal(db.prepare("SELECT enabled FROM staff_members WHERE user_id='2'").get().enabled,1,'最后全权账号仍启用');
let demoteBlocked=false;
try{db.prepare("UPDATE staff_members SET role='waiter' WHERE user_id='2'").run()}catch{demoteBlocked=true}
assert.ok(demoteBlocked,'DB 触发器（0048）阻止降级最后一个全权账号');
/* 全权账号之间互转不受触发器阻挡：把 '1' 从 waiter 恢复为 manager（非全权→全权）后，
   '2' 转 owner 亦可（操作后仍有全权账号）。 */
db.prepare("UPDATE staff_members SET role='manager' WHERE user_id='1'").run();
db.prepare("UPDATE staff_members SET role='owner' WHERE user_id='2'").run();
assert.equal(db.prepare("SELECT role FROM staff_members WHERE user_id='2'").get().role,'owner','店长转老板放行（v80 互转）');

console.log('PASS roles v80: owner/manager equal full authority, frontline editable, hard boundaries, price approval tiers, kitchen sold-out, marketing draft/coupon, peer staff management with last-full-authority guard.');
