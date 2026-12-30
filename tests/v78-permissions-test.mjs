/* v78 权限模型负向回归（Beta 2026-12-31 定版）：
   - 店长 = 最高权限（全权 + 员工管理 + 按人增授/收回）；
   - 老板 = 只看不管：全部只读端点可达，一切写操作 API 403；
   - 店长增授/收回立即生效（收回后对应端点即刻 403），角色默认权限不被误伤；
   - 高风险能力（退款/VAT 开关/订金口径偏离）只在店长手里。 */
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

/* ---------- 1. 老板只读：读端点可达 ---------- */
assert.equal((await staff('/api/staff/me',ownerCk)).j.staff.role,'owner');
assert.deepEqual((await staff('/api/staff/me',ownerCk)).j.permissions,
 ['operations','financial_view','alerts','reports','crm','loyalty','menu_view','knowledge'],'老板能力集=只读集');
assert.equal((await staff('/api/staff/members',ownerCk)).status,200,'老板可看员工名单');
assert.equal((await staff('/api/staff/matrix',ownerCk)).status,200,'老板可看权限矩阵');
assert.equal((await call(operations,'/api/operations/overview',ownerCk)).status,200,'老板可看运营总览');
assert.equal((await call(settlementApi,'/api/operations/settlement?mode=trial',ownerCk)).status,200,'老板可看收银报表');
assert.equal((await call(financeApi,'/api/operations/finance?mode=trial&from=2030-01-01&to=2030-01-02',ownerCk)).status,200,'老板可看财务中心');
assert.equal((await call(auditApi,'/api/operations/audit',ownerCk)).status,200,'老板可看审计日志');
assert.equal((await call(tablesApi,'/api/operations/tables',ownerCk)).status,200,'老板可看桌台');
assert.equal((await call(loyaltyApi,'/api/operations/loyalty',ownerCk)).status,200,'老板可看会员/券');
assert.equal((await call(knowledgeApi,'/api/operations/knowledge',ownerCk)).status,200,'老板可看知识库');

/* ---------- 2. 老板只读：写操作全拒（403） ---------- */
const ownerWrites=[
 [staffApi,'/api/staff/members',{id:'301',role:'waiter',label:'X'},'员工管理'],
 [staffApi,'/api/staff/disable',{id:'300'},'停用员工'],
 [staffApi,'/api/staff/station-map',{category:'x',station:'wok'},'档口映射'],
 [staffApi,'/api/staff/table-guest',{tableId:'03'},'桌客凭证发行'],
 [operations,'/api/operations/pricing',{vatEnabled:false},'VAT 开关'],
 [operations,'/api/operations/status',{type:'order',id:'HP-X',status:'cancel_approve'},'订单取消审批'],
 [operations,'/api/operations/manual',{key:'123e4567-e89b-12d3-a456-426614174000',fulfil:'pickup',items:[]},'人工代录单'],
 [settlementApi,'/api/operations/settlement',{mode:'trial',action:'collect',ticket_no:'T',method:'cash',service_day:'2030-01-01',amount_fils:100,allocations:[]},'收款登记'],
 [settlementApi,'/api/operations/settlement',{mode:'trial',action:'refund',ticket_id:'T',reference:'R'},'退款'],
 [settlementApi,'/api/operations/settlement/fx',{action:'register',mode:'trial',ticket_no:'F',currency:'CNY',amount_minor:100},'外币登记'],
 [loyaltyApi,'/api/operations/loyalty/coupon',{code:'TEST-V78',discount_fils:100,minimum_fils:200,max_uses:1,expires_at:Date.now()+86400000},'创建优惠券'],
 [loyaltyApi,'/api/operations/loyalty',{enabled:true,pointsPerAed:1,silverFils:1,goldFils:2,benefitsZh:'x',benefitsEn:'y'},'会员规则'],
 [knowledgeApi,'/api/operations/knowledge/publish',{id:'00000000-0000-0000-0000-000000000000',revision:1},'知识发布'],
 [knowledgeApi,'/api/operations/knowledge/delete',{id:'00000000-0000-0000-0000-000000000000',confirm:true},'知识删除'],
 [launchApi,'/api/operations/launch/settings',{live:false},'营业设置'],
 [launchApi,'/api/operations/launch/product',{id:'x',name:'X',nameZh:'X',priceFils:100,group:'chinese',active:true,approved:true},'菜品改价'],
 [tablesApi,'/api/operations/tables/policy',{tableId:'T1',minimumFils:1,activate:true},'桌台政策'],
 [tablesApi,'/api/operations/tables/open',{id:'T1',version:0},'开台'],
];
for(const [api,path,body,label] of ownerWrites){
 const r=await call(api,path,ownerCk,body);
 assert.equal(r.status,403,'老板写操作应 403：'+label+'（实际 '+r.status+'）');
}

/* ---------- 3. 店长全权对照：同批写操作不被权限门拒绝 ---------- */
assert.equal((await call(operations,'/api/operations/pricing',managerCk,{vatEnabled:false})).status,200,'店长可关 VAT');
assert.equal((await call(operations,'/api/operations/pricing',managerCk,{vatEnabled:true})).status,200,'店长可开 VAT');
const mgrSettle=await call(settlementApi,'/api/operations/settlement',managerCk,{mode:'trial',action:'refund',ticket_id:'NOPE',reference:'R'});
assert.notEqual(mgrSettle.j.error,'staff_permission_denied','店长退款不被权限门拒绝');

/* ---------- 4. 店长增授/收回：立即生效，默认不误伤 ---------- */
const me=async ck=>(await staff('/api/staff/me',ck)).j;
assert.ok(!(await me(waiterCk)).permissions.includes('cashier_collect'),'服务员默认无独立收银');
let r=await staff('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',grants:['cashier_collect']});
assert.equal(r.status,200,'店长增授 cashier_collect');
waiterCk=seedSession('300','d'); // 成员更新已撤销旧会话，重新登录
assert.ok((await me(waiterCk)).permissions.includes('cashier_collect'),'增授立即生效');
assert.ok(!(await me(waiterCk)).permissions.includes('refund'),'增授收银不带退款');
/* 收回默认能力 manage_orders：对应写端点即刻 403；其余默认保持。 */
r=await staff('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',grants:['cashier_collect'],revokes:['manage_orders']});
assert.equal(r.status,200,'店长收回默认能力');
waiterCk=seedSession('300','e');
const perms=(await me(waiterCk)).permissions;
assert.ok(!perms.includes('manage_orders'),'收回立即生效（me 不含 manage_orders）');
assert.ok(perms.includes('manage_reservations')&&perms.includes('financial_view'),'未收回的默认权限保持');
assert.ok(perms.includes('cashier_collect'),'增授不被收回操作误伤');
const blocked=await call(operations,'/api/operations/status',waiterCk,{type:'order',id:'HP-X',status:'reviewed'});
assert.equal(blocked.status,403,'被收回能力对应端点即刻拒绝');
/* 解除收回 → 默认恢复。 */
r=await staff('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',grants:['cashier_collect'],revokes:[]});
assert.equal(r.status,200);
waiterCk=seedSession('300','f');
assert.ok((await me(waiterCk)).permissions.includes('manage_orders'),'解除收回后默认恢复');
/* 非法收回值拒绝；老板连读带写都不能碰授权。 */
r=await staff('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',revokes:['nope']});
assert.equal(r.status,400,'未知能力不可收回');
r=await staff('/api/staff/members',ownerCk,{id:'300',role:'waiter',label:'Waiter',revokes:['menu']});
assert.equal(r.status,403,'老板不可收回他人权限');

/* ---------- 5. 岗位默认（正式默认）逐项未被本轮改动误伤 ---------- */
for(const [role,list] of Object.entries(rolePermissions)){
 if(role==='owner'||role==='manager')continue;
 assert.deepEqual(effectiveCapabilities({role}),list,role+' 默认权限保持');
}
assert.deepEqual(effectiveCapabilities({role:'owner'}),
 ['operations','financial_view','alerts','reports','crm','loyalty','menu_view','knowledge']);
assert.ok(permitted({role:'manager'},'refund')&&permitted({role:'manager'},'staff')&&permitted({role:'manager'},'settings'),'店长高风险能力齐备');
assert.ok(!permitted({role:'deputy_manager'},'refund')&&!permitted({role:'supervisor'},'settings'),'新岗位默认不含高风险能力');

console.log('PASS v78-permissions: owner read-only (reads 200 / writes 403 across 17 endpoints), manager supreme, grant/revoke immediate effect, role defaults intact.');
