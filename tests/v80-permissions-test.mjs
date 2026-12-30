/* v80 权限模型回归（Beta 2026-12-31 再定版，覆盖 v78「店长最高、老板只读」）：
   - 老板与店长完全同级：能力集逐项相同（FULL），老板读端点可达、写端点放行抽测；
   - 增授/收回对老板、店长都生效（任一全权账号可操作，收回立即生效）；
   - 高风险能力（退款/VAT 开关/订金口径偏离）老板/店长同享，前线仍不可及；
   - 系统不变量：至少保留一个启用的全权账号——老板↔店长互转/停用其中一位放行，
     最后一个全权账号的降级/停用由 DB 触发器（迁移 0048）原子阻止。
   本文件取代 tests/v78-permissions-test.mjs（已删除）：v78 的「老板写全 403」断言
   已按新口径逐项改写为「老板写放行」，未删除任何断言意图（读可达/写把关/增减即时
   生效/默认不误伤四组覆盖保持）。 */
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {permitted,effectiveCapabilities,rolePermissions,staffApi,staffSession} from '../dist/server/staff.js';
import {operations} from '../dist/server/operations.js';
import {settlementApi,financeApi} from '../dist/server/settlement.js';
import {launchApi} from '../dist/server/launch.js';
import {loyaltyApi} from '../dist/server/loyalty.js';
import {knowledgeApi} from '../dist/server/qing-knowledge.js';
import {tablesApi} from '../dist/server/tables.js';
import {auditApi} from '../dist/server/audit.js';

const db=new DatabaseSync(':memory:');
for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())
 db.exec(readFileSync('drizzle/'+f,'utf8'));
assert.ok(readdirSync('drizzle').includes('0047_staff_revokes.sql'),'迁移 0047 存在');
assert.ok(readdirSync('drizzle').includes('0048_full_authority_guard.sql'),'迁移 0048 存在');
const DB={prepare(sql){let args=[];const s={sql,bind(...a){args=a;return s},
 async first(){return db.prepare(sql).get(...args)??null},
 async all(){return{results:db.prepare(sql).all(...args)}},
 async run(){const before=db.prepare('SELECT total_changes() n').get().n;
  db.prepare(sql).run(...args);
  return{meta:{changes:db.prepare('SELECT total_changes() n').get().n-before}}}};return s},
 async batch(stmts){const out=[];for(const s of stmts)out.push(/^\s*(SELECT|WITH)/i.test(s.sql)?await s.all():await s.run());return out}};
const SITE='https://perm.invalid',e={DB,TELEGRAM_BOT_TOKEN:'test-token',TELEGRAM_CHANNEL:'@HUPANDDUBAI'};
const sha=s=>createHash('sha256').update(s).digest('hex');
function seedMember(id,role,label=role){
 db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,'100',0,0)").run(id,role,label);
}
function seedSession(id,ch){
 const token=Array(64).fill(ch).join('');
 db.prepare('INSERT INTO staff_sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,0)').run(sha(token),id,Date.now()+3600000);
 return 'hp_staff_session='+token;
}
seedMember('100','owner','Owner');seedMember('200','manager','Manager');seedMember('300','waiter','Waiter');
const ownerCk=seedSession('100','a'),managerCk=seedSession('200','b');
let waiterCk=seedSession('300','c');
const ctx={SITE,json:(d,s=200)=>Response.json(d,{status:s}),bad:(error,s=400)=>Response.json({error},{status:s}),
 tg:async()=>({message_id:1}),session:async()=>null,staffSession};
async function call(api,path,cookie,body){
 const r=await api(new Request(SITE+path,{method:body===undefined?'GET':'POST',
  headers:{origin:SITE,cookie:cookie||'','content-type':'application/json'},
  ...(body===undefined?{}:{body:JSON.stringify(body)})}),e,ctx);
 return {status:r.status,j:await r.json().catch(()=>({}))};
}
const staff=(path,cookie,body)=>call(staffApi,path,cookie,body);
const FULL=['operations','manage_orders','manage_reservations','financial_view','refund','alerts','marketing','staff','menu','settings','crm','loyalty','knowledge','knowledge_publish','cancel_approve','reports'];

/* ---------- 1. 老板与店长同级：能力集逐项相同 ---------- */
assert.deepEqual(effectiveCapabilities({role:'owner'}),FULL,'老板能力集=全权集');
assert.deepEqual(effectiveCapabilities({role:'manager'}),FULL,'店长能力集=全权集');
assert.deepEqual(effectiveCapabilities({role:'owner'}),effectiveCapabilities({role:'manager'}),'老板与店长能力集完全相同（v80 同级）');
assert.deepEqual((await staff('/api/staff/me',ownerCk)).j.permissions,FULL,'老板 me 权限=全权集');
assert.deepEqual((await staff('/api/staff/me',managerCk)).j.permissions,FULL,'店长 me 权限=全权集');

/* ---------- 2. 老板读端点可达（与 v78 同一组） ---------- */
assert.equal((await staff('/api/staff/me',ownerCk)).j.staff.role,'owner');
assert.equal((await staff('/api/staff/members',ownerCk)).status,200,'老板可看员工名单');
assert.equal((await staff('/api/staff/matrix',ownerCk)).status,200,'老板可看权限矩阵');
assert.equal((await call(operations,'/api/operations/overview',ownerCk)).status,200,'老板可看运营总览');
assert.equal((await call(settlementApi,'/api/operations/settlement?mode=trial',ownerCk)).status,200,'老板可看收银报表');
assert.equal((await call(financeApi,'/api/operations/finance?mode=trial&from=2030-01-01&to=2030-01-02',ownerCk)).status,200,'老板可看财务中心');
assert.equal((await call(auditApi,'/api/operations/audit',ownerCk)).status,200,'老板可看审计日志');
assert.equal((await call(tablesApi,'/api/operations/tables',ownerCk)).status,200,'老板可看桌台');
assert.equal((await call(loyaltyApi,'/api/operations/loyalty',ownerCk)).status,200,'老板可看会员/券');
assert.equal((await call(knowledgeApi,'/api/operations/knowledge',ownerCk)).status,200,'老板可看知识库');

/* ---------- 3. 老板写操作放行（v78 同一组端点，断言由全 403 改为放行） ---------- */
/* 严格 200 组：参数合法、目标存在，成功即证明越过权限门且执行成功。 */
assert.equal((await call(operations,'/api/operations/pricing',ownerCk,{vatEnabled:false})).status,200,'老板可关 VAT');
assert.equal((await call(operations,'/api/operations/pricing',ownerCk,{vatEnabled:true})).status,200,'老板可开 VAT');
assert.equal((await staff('/api/staff/members',ownerCk,{id:'301',role:'waiter',label:'Temp'})).status,200,'老板可创建员工');
assert.equal((await staff('/api/staff/disable',ownerCk,{id:'301'})).status,200,'老板可停用员工');
assert.equal((await staff('/api/staff/station-map',ownerCk,{category:'x',station:'wok'})).status,200,'老板可改档口映射');
assert.equal((await call(loyaltyApi,'/api/operations/loyalty/coupon',ownerCk,
 {code:'TEST-V80',discount_fils:100,minimum_fils:200,max_uses:1,expires_at:Date.now()+86400000})).status,200,'老板可创建优惠券');
assert.equal((await call(loyaltyApi,'/api/operations/loyalty',ownerCk,
 {enabled:true,pointsPerAed:1,silverFils:1,goldFils:2,benefitsZh:'x',benefitsEn:'y'})).status,200,'老板可改会员规则');
/* 放行抽测组：目标不存在/参数待校验，结果可以是业务错误，但绝不能是权限拒绝。 */
const ownerWritesSampled=[
 [settlementApi,'/api/operations/settlement',{mode:'trial',action:'collect',ticket_no:'T',method:'cash',service_day:'2030-01-01',amount_fils:100,allocations:[]},'收款登记'],
 [settlementApi,'/api/operations/settlement',{mode:'trial',action:'refund',ticket_id:'T',reference:'R'},'退款'],
 [settlementApi,'/api/operations/settlement/fx',{action:'register',mode:'trial',ticket_no:'F',currency:'CNY',amount_minor:100},'外币登记'],
 [knowledgeApi,'/api/operations/knowledge/publish',{id:'00000000-0000-0000-0000-000000000000',revision:1},'知识发布'],
 [knowledgeApi,'/api/operations/knowledge/delete',{id:'00000000-0000-0000-0000-000000000000',confirm:true},'知识删除'],
 [launchApi,'/api/operations/launch/settings',{live:false},'营业设置'],
 [launchApi,'/api/operations/launch/product',{id:'x',name:'X',nameZh:'X',priceFils:100,group:'chinese',active:true,approved:true},'菜品改价'],
 [tablesApi,'/api/operations/tables/policy',{tableId:'T1',minimumFils:1,activate:true},'桌台政策'],
 [tablesApi,'/api/operations/tables/open',{id:'T1',version:0},'开台'],
 [operations,'/api/operations/status',{type:'order',id:'HP-X',status:'cancel_approve'},'订单取消审批'],
 [operations,'/api/operations/manual',{key:'123e4567-e89b-12d3-a456-426614174000',fulfil:'pickup',items:[]},'人工代录单'],
 [staffApi,'/api/staff/table-guest',{tableId:'03'},'桌客凭证发行'],
];
for(const [api,path,body,label] of ownerWritesSampled){
 const r=await call(api,path,ownerCk,body);
 assert.notEqual(r.j.error,'staff_permission_denied','老板写操作不应被权限门拒绝：'+label+'（实际 '+r.status+'/'+r.j.error+'）');
}

/* ---------- 4. 店长同权对照（与 v78 同一组） ---------- */
assert.equal((await call(operations,'/api/operations/pricing',managerCk,{vatEnabled:false})).status,200,'店长可关 VAT');
assert.equal((await call(operations,'/api/operations/pricing',managerCk,{vatEnabled:true})).status,200,'店长可开 VAT');
const mgrSettle=await call(settlementApi,'/api/operations/settlement',managerCk,{mode:'trial',action:'refund',ticket_id:'NOPE',reference:'R'});
assert.notEqual(mgrSettle.j.error,'staff_permission_denied','店长退款不被权限门拒绝');
const ownSettle=await call(settlementApi,'/api/operations/settlement',ownerCk,{mode:'trial',action:'refund',ticket_id:'NOPE',reference:'R'});
assert.notEqual(ownSettle.j.error,'staff_permission_denied','老板退款不被权限门拒绝（与店长同口径）');

/* ---------- 5. 增授/收回：老板与店长都可操作，立即生效 ---------- */
const me=async ck=>(await staff('/api/staff/me',ck)).j;
assert.ok(!(await me(waiterCk)).permissions.includes('cashier_collect'),'服务员默认无独立收银');
let r=await staff('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',grants:['cashier_collect']});
assert.equal(r.status,200,'店长增授 cashier_collect');
waiterCk=seedSession('300','d'); // 成员更新已撤销旧会话，重新登录
assert.ok((await me(waiterCk)).permissions.includes('cashier_collect'),'增授立即生效');
assert.ok(!(await me(waiterCk)).permissions.includes('refund'),'增授收银不带退款');
/* 老板收回默认能力 manage_orders：对应写端点即刻 403；其余默认保持。 */
r=await staff('/api/staff/members',ownerCk,{id:'300',role:'waiter',label:'Waiter',grants:['cashier_collect'],revokes:['manage_orders']});
assert.equal(r.status,200,'老板收回默认能力（v80 同权）');
waiterCk=seedSession('300','e');
const perms=(await me(waiterCk)).permissions;
assert.ok(!perms.includes('manage_orders'),'收回立即生效（me 不含 manage_orders）');
assert.ok(perms.includes('manage_reservations')&&perms.includes('financial_view'),'未收回的默认权限保持');
assert.ok(perms.includes('cashier_collect'),'增授不被收回操作误伤');
const blocked=await call(operations,'/api/operations/status',waiterCk,{type:'order',id:'HP-X',status:'reviewed'});
assert.equal(blocked.status,403,'被收回能力对应端点即刻拒绝');
/* 店长解除收回 → 默认恢复；老板再增授营销亦生效（双向交叉验证两人都可管）。 */
r=await staff('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',grants:['cashier_collect'],revokes:[]});
assert.equal(r.status,200,'店长解除收回');
waiterCk=seedSession('300','f');
assert.ok((await me(waiterCk)).permissions.includes('manage_orders'),'解除收回后默认恢复');
r=await staff('/api/staff/members',ownerCk,{id:'300',role:'waiter',label:'Waiter',grants:['cashier_collect','marketing']});
assert.equal(r.status,200,'老板增授营销');
waiterCk=seedSession('300','9'); // 令牌须为十六进制字符（会话校验 ^[0-9a-f]{64}$）
assert.ok((await me(waiterCk)).permissions.includes('marketing'),'老板增授立即生效');
/* 非法收回值对两个全权账号都拒绝。 */
r=await staff('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',revokes:['nope']});
assert.equal(r.status,400,'未知能力不可收回（店长）');
r=await staff('/api/staff/members',ownerCk,{id:'300',role:'waiter',label:'Waiter',revokes:['nope']});
assert.equal(r.status,400,'未知能力不可收回（老板）');

/* ---------- 6. 最后一个全权账号保护（API 互管放行 + DB 触发器兜底） ---------- */
/* 店长停用老板：仍有店长在位 → 放行（v78 时此动作 403）。 */
r=await staff('/api/staff/disable',managerCk,{id:'100'});
assert.equal(r.status,200,'店长可停用老板（仍有全权账号：店长本人）');
assert.equal(db.prepare("SELECT enabled FROM staff_members WHERE user_id='100'").get().enabled,0,'老板已停用');
/* 店长新建一位店长后降级之：仍有操作者本人在位 → 放行。 */
r=await staff('/api/staff/members',managerCk,{id:'400',role:'manager',label:'Second manager'});
assert.equal(r.status,200,'店长可新建同级店长');
r=await staff('/api/staff/members',managerCk,{id:'400',role:'waiter',label:'Demoted'});
assert.equal(r.status,200,'降级另一位全权账号后仍剩操作者，放行');
/* 此刻唯一启用的全权账号是店长 '200'：DB 直改停用/降级都应被 0048 触发器阻止；
   API 层的 last_owner 409 是同口径纵深防御（操作者本人即最后全权时，API 先以
   「不能改自己」拦截，故最终不变量由触发器保证，此处以触发器为准断言）。 */
let trigStop=false;try{db.prepare("UPDATE staff_members SET enabled=0 WHERE user_id='200'").run()}catch{trigStop=true}
assert.ok(trigStop,'触发器阻止停用最后一个全权账号');
let trigDemote=false;try{db.prepare("UPDATE staff_members SET role='waiter' WHERE user_id='200'").run()}catch{trigDemote=true}
assert.ok(trigDemote,'触发器阻止降级最后一个全权账号');
assert.equal(db.prepare("SELECT enabled FROM staff_members WHERE user_id='200'").get().enabled,1,'最后全权账号仍启用');
/* 全权之间互转放行：店长转老板（操作后仍是全权）不被触发器阻挡。 */
db.prepare("UPDATE staff_members SET role='owner' WHERE user_id='200'").run();
assert.equal(db.prepare("SELECT role FROM staff_members WHERE user_id='200'").get().role,'owner','店长转老板放行（v80 互转）');

/* ---------- 7. 岗位默认（正式默认）逐项未被本轮改动误伤 ---------- */
for(const [role,list] of Object.entries(rolePermissions)){
 if(role==='owner'||role==='manager')continue;
 assert.deepEqual(effectiveCapabilities({role}),list,role+' 默认权限保持');
}
assert.ok(permitted({role:'owner'},'refund')&&permitted({role:'owner'},'staff')&&permitted({role:'owner'},'settings'),'老板高风险能力齐备（v80）');
assert.ok(permitted({role:'manager'},'refund')&&permitted({role:'manager'},'staff')&&permitted({role:'manager'},'settings'),'店长高风险能力齐备');
assert.ok(!permitted({role:'deputy_manager'},'refund')&&!permitted({role:'supervisor'},'settings'),'新岗位默认不含高风险能力');

console.log('PASS v80-permissions: owner/manager equal full authority (reads 200, writes allowed across sampled endpoints), grant/revoke by either with immediate effect, last-full-authority guard (API peer management + 0048 trigger), role defaults intact.');
