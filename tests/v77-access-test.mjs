// v77 (Agent C) 身份与运营授权：新岗位草案矩阵、独立收银授权、负责范围、存量审核迁移预览、
// 公共 iPad 桌客凭证（跨桌/清台/撤销/过期/旧凭证）、厨房档口分发、10 分钟超时升级与去重、通知隐私。
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {permitted,rolePermissions,ROLE_MATRIX,ROLE_LEVELS,DRAFT_ROLES,GRANTABLE_CAPABILITIES,
 scopeAllows,staffApi} from '../dist/server/staff.js';
import {issueTableGuest,resolveTableGuest,revokeTableGuests,tableGuestFromRequest} from '../dist/server/guest-access.js';
import {queueAlert,overdueAlerts,kitchenStationsFor} from '../dist/server/notifications.js';
import {menu2026} from '../dist/server/catalog.js';

const db=new DatabaseSync(':memory:');
for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())
 db.exec(readFileSync('drizzle/'+f,'utf8'));
assert.ok(readdirSync('drizzle').includes('0026_access.sql'),'迁移 0026 存在');
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},
 async first(){return db.prepare(sql).get(...args)??null},
 async all(){return{results:db.prepare(sql).all(...args)}},
 async run(){const before=db.prepare('SELECT total_changes() n').get().n;
  db.prepare(sql).run(...args);
  return{meta:{changes:db.prepare('SELECT total_changes() n').get().n-before}}}};return s},
 async batch(stmts){const r=[];for(const s of stmts)r.push(await s.run());return r}};
const SITE='https://access.invalid',e={DB,TELEGRAM_BOT_TOKEN:'test-token'};
const ctx={SITE,json:(d,s=200)=>Response.json(d,{status:s}),bad:(error,s=400)=>Response.json({error},{status:s}),
 tg:async()=>({message_id:1})};
const sha=s=>createHash('sha256').update(s).digest('hex');
function seedMember(id,role,label=role){
 db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,'100',0,0)").run(id,role,label);
}
function seedSession(id,ch){
 const token=ch.repeat(64);
 db.prepare('INSERT INTO staff_sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,0)').run(sha(token),id,Date.now()+3600000);
 return 'hp_staff_session='+token;
}
async function call(path,cookie,body,method){
 const r=await staffApi(new Request(SITE+path,{method:method||(body===undefined?'GET':'POST'),
  headers:{origin:SITE,cookie,'content-type':'application/json'},
  ...(body===undefined?{}:{body:JSON.stringify(body)})}),e,ctx);
 return {status:r.status,j:await r.json().catch(()=>({}))};
}

/* ---------- 1. 岗位矩阵与能力（C01/C02 单元层） ---------- */
/* v80 再定版（Beta 2026-12-31）：老板与店长完全同级全权（v78 老板只读集已废止）。 */
assert.ok(rolePermissions.manager.includes('refund')&&rolePermissions.manager.includes('staff'),'店长全权');
assert.deepEqual(rolePermissions.owner,rolePermissions.manager,'老板能力集与店长完全相同（v80 同级）');
for(const role of DRAFT_ROLES)assert.ok(ROLE_MATRIX.find(r=>r.role===role)?.draft,role+' 标记为草案');
{const order=['owner','manager','deputy_manager','supervisor','deputy_supervisor','lead','waiter'];
 for(let i=1;i<order.length;i++)assert.ok(ROLE_LEVELS[order[i-1]]>ROLE_LEVELS[order[i]],'层级顺序 '+order[i-1]+'>'+order[i]);}
for(const p of ['refund','cancel_approve','staff','settings','knowledge_publish'])
 for(const role of DRAFT_ROLES)assert.ok(!permitted({role},p),role+' 草案不含高风险 '+p);
assert.ok(permitted({role:'supervisor'},'reports')&&permitted({role:'deputy_manager'},'financial_view'));
assert.ok(!permitted({role:'lead'},'financial_view'),'领班草案不看财务');
assert.equal(permitted({role:'owner'},'no_such_capability'),false,'未知能力默认拒绝');
assert.deepEqual(GRANTABLE_CAPABILITIES,['cashier_collect','marketing']);
// 独立收银授权：与退款分离
assert.equal(permitted({role:'waiter'},'cashier_collect'),false,'服务员默认无收银授权');
assert.equal(permitted({role:'waiter',grants:['cashier_collect']},'cashier_collect'),true,'授予后可收款');
assert.equal(permitted({role:'waiter',grants:['cashier_collect']},'refund'),false,'收银授权不含退款');
assert.equal(permitted({role:'cashier',grants:[]},'cashier_collect'),false,'收银授权独立于角色，按人授予');
// 负责范围
assert.equal(scopeAllows({role:'waiter',scope:{areas:[],tables:[]}}),true,'空范围=存量兼容不限制');
assert.equal(scopeAllows({role:'waiter',scope:{areas:[],tables:['01']}},{tableId:'01'}),true);
assert.equal(scopeAllows({role:'waiter',scope:{areas:[],tables:['01']}},{tableId:'02'}),false,'范围外桌拒绝');
assert.equal(scopeAllows({role:'waiter',scope:{areas:['Hall'],tables:[]}},{area:'Patio'}),false,'范围外区域拒绝');

/* ---------- 2. staffApi：层级守卫、授予、审核、矩阵、迁移预览 ---------- */
seedMember('100','owner','Owner');seedMember('200','manager','Manager');
const ownerCk=seedSession('100','a'),managerCk=seedSession('200','b');
let r=await call('/api/staff/members',managerCk,{id:'300',role:'manager',label:'Peer'});
assert.equal(r.status,200,'店长可新增同级店长（v80 同级互管；v78 的 403 断言已改写）');
r=await call('/api/staff/members',managerCk,{id:'305',role:'owner',label:'Boss'});
assert.equal(r.status,200,'店长可新增老板（v80 同级互管）');
r=await call('/api/staff/members',managerCk,{id:'305',role:'waiter',label:'Demoted'});
assert.equal(r.status,200,'店长可降级另一位老板（仍有其他全权账号）');
r=await call('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter'});
assert.equal(r.status,200,'店长可新增下级服务员');
r=await call('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',grants:['refund']});
assert.equal(r.status,400,'不可授予清单外能力（refund 不是可授予项）');
r=await call('/api/staff/members',ownerCk,{id:'300',role:'waiter',label:'Waiter',grants:['cashier_collect']});
assert.equal(r.status,200,'老板同权：可授予（v80；v78 的 403 断言已改写）');
r=await call('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',grants:['cashier_collect'],scope:{tables:['01']}});
assert.equal(r.status,200,'店长授予独立收银 + 负责桌范围');
const waiterCk=seedSession('300','c');
r=await call('/api/staff/me',waiterCk);
assert.ok(r.j.permissions.includes('cashier_collect'),'被授予者 me 含 cashier_collect');
assert.ok(!r.j.permissions.includes('refund'),'被授予者 me 不含 refund');
assert.deepEqual(r.j.staff.scope.tables,['01'],'me 带负责范围');
r=await call('/api/staff/members',ownerCk,{id:'300',role:'waiter',label:'Waiter',reviewState:'approved'});
assert.equal(r.status,200,'老板同权：可置审核通过（v80）');
r=await call('/api/staff/members',managerCk,{id:'300',role:'waiter',label:'Waiter',reviewState:'approved'});
assert.equal(r.status,200,'店长可置审核通过');
r=await call('/api/staff/members',ownerCk);
assert.equal(r.j.members.find(m=>m.user_id==='300').review_state,'approved','成员列表回显审核状态');
assert.ok(r.j.members.find(m=>m.user_id==='300').grants.includes('cashier_collect'),'成员列表回显授予（普通更新未清空）');
r=await call('/api/staff/matrix',ownerCk);
assert.equal(r.status,200);assert.equal(r.j.roles.length,11,'矩阵含 11 个岗位');
assert.ok(r.j.roles.find(x=>x.role==='deputy_manager').draft,'矩阵标注草案岗位');
const waiterCk2=seedSession('300','f'); // 此前的成员更新已按规则撤销旧会话，重新登录
r=await call('/api/staff/matrix',waiterCk2);
assert.equal(r.status,403,'无 staff 权限不可看矩阵');
const before=db.prepare('SELECT COUNT(*) n FROM staff_members').get().n;
r=await call('/api/staff/migration-preview',ownerCk);
assert.equal(r.status,200);assert.equal(r.j.summary.total,before,'预览覆盖全部存量账号');
assert.ok(r.j.members.find(m=>m.user_id==='200').note.includes('不自动升降权'),'预览声明不自动升降权');
assert.equal(db.prepare('SELECT COUNT(*) n FROM staff_members').get().n,before,'预览零写入');
r=await call('/api/staff/station-map',managerCk,{category:'tea-refreshments',station:'wok'});
assert.equal(r.status,200,'档口映射覆盖可写（店长）');
r=await call('/api/staff/station-map',managerCk,{category:'tea-refreshments',station:'nope'});
assert.equal(r.status,400,'非法档口拒绝');
r=await call('/api/staff/station-map',ownerCk);
assert.equal(r.j.effective['tea-refreshments'],'wok','覆盖优先于草案');
assert.equal(r.j.effective['dim-sum'],'dimsum','草案映射仍在');

/* ---------- 3. 公共 iPad 桌客凭证（C03/C04） ---------- */
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('01','Hall',4,1,'code01','dining-A')");
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('02','Hall',4,1,'code02','dining-B')");
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('03','Hall',4,1,'code03',NULL)");
seedMember('400','kitchen','Cook');const kitchenCk=seedSession('400','d');
r=await call('/api/staff/table-guest',kitchenCk,{tableId:'01'});
assert.equal(r.status,403,'厨房无发行权限');
r=await call('/api/staff/table-guest',ownerCk,{tableId:'03'});
assert.equal(r.status,409,'老板同权：越过权限门，与店长一样未开台 409（v80）');
r=await call('/api/staff/table-guest',managerCk,{tableId:'03'});
assert.equal(r.status,409,'未开台不可发行');
r=await call('/api/staff/table-guest',waiterCk2,{tableId:'02'});
assert.equal(r.status,403,'范围外桌不可发行（服务员只负责 01 桌）');
r=await call('/api/staff/table-guest',waiterCk2,{tableId:'01'});
assert.equal(r.status,200,'负责范围内可发行');
const token1=r.j.token;assert.match(token1,/^[0-9a-f]{64}$/,'明文凭证仅发行时出现一次');
let g=await resolveTableGuest(e,token1);
assert.equal(g.table_id,'01');assert.equal(g.dining_id,'dining-A','凭证绑定本餐次');
assert.equal(g.kind,'table_guest');
g=await tableGuestFromRequest(new Request(SITE,{headers:{'x-hp-table-guest':token1}}),e);
assert.equal(g.dining_id,'dining-A','请求头携带凭证可解析');
const issued2=await issueTableGuest(e,{tableId:'01',issuedBy:'100'});
assert.equal(await resolveTableGuest(e,token1),null,'重新发行后旧凭证失效');
assert.ok(await resolveTableGuest(e,issued2.token),'新凭证有效');
db.exec("UPDATE dining_tables SET dining_id=NULL WHERE id='01'");
assert.equal(await resolveTableGuest(e,issued2.token),null,'清台后凭证立即失效（不继承上一桌）');
db.exec("UPDATE dining_tables SET dining_id='dining-C' WHERE id='01'");
const issued3=await issueTableGuest(e,{tableId:'01',issuedBy:'100'});
assert.ok(await resolveTableGuest(e,issued3.token),'新餐次可重新发行');
assert.equal(await revokeTableGuests(e,{diningId:'dining-C'}),1,'按餐次撤销（B 清台接线点）');
assert.equal(await resolveTableGuest(e,issued3.token),null,'撤销后失效');
const past=Date.now()-1000;
db.prepare("INSERT INTO table_guest_sessions(token_hash,table_id,dining_id,issued_by,created_at,expires_at) VALUES (?,?,?,?,?,?)")
 .run(sha('e'.repeat(64)),'01','dining-C','100',past-7200000,past);
assert.equal(await resolveTableGuest(e,'e'.repeat(64)),null,'过期凭证拒绝');
assert.equal(await resolveTableGuest(e,'not-a-token'),null,'伪造凭证拒绝');
r=await call('/api/staff/table-guest?tableId=01',ownerCk);
assert.ok(r.j.sessions.length>=3&&!('token' in r.j.sessions[0]),'列表只回元数据不回明文');

/* ---------- 4. 厨房档口分发 + 去重 + 隐私（C05/C06） ---------- */
seedMember('301','kitchen','Dimsum cook');seedMember('302','kitchen','Wok cook');seedMember('303','kitchen','Floater');
db.prepare("INSERT INTO staff_access_profiles(user_id,grants_json,scope_json,station,review_state,updated_at) VALUES ('301','[]','{}','dimsum','approved',0)").run();
db.prepare("INSERT INTO staff_access_profiles(user_id,grants_json,scope_json,station,review_state,updated_at) VALUES ('302','[]','{}','wok','approved',0)").run();
r=await call('/api/staff/station-map',managerCk,{category:'tea-refreshments',station:''});
assert.equal(r.status,200,'删除映射覆盖，茶饮恢复未映射（待分配）');
const dimItem=menu2026.find(p=>p.group==='dim-sum'),wokItem=menu2026.find(p=>p.group==='wok-specialties'),
 teaItem=menu2026.find(p=>p.group==='tea-refreshments');
assert.ok(dimItem&&wokItem&&teaItem,'菜单样本齐全');
const line=p=>({id:p.id,name:p.name,nameZh:p.nameZh,qty:1,priceFils:p.priceFils,lineFils:p.priceFils});
db.exec("INSERT INTO restaurant_settings VALUES (1,'{\"live\":true,\"paused\":false}',0)");
for(const p of [dimItem,wokItem,teaItem])
 db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES (?,?,1)')
  .run(p.id,JSON.stringify({id:p.id,name:p.name,nameZh:p.nameZh,priceFils:p.priceFils,approved:true,active:true,dinein:true,pickup:true,delivery:true}));
function seedOrder(id,items,created=Date.now()){
 const sum=items.reduce((s,i)=>s+i.lineFils,0);
 db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,
  fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,
  created_at,updated_at,mode,dining_id,table_id,service_day)
  VALUES (?,'900',?,'GuestName','guestuser','Secret Name','0500000000','dinein','Secret Address','19:00','花生过敏',?,?,0,?,'cash','submitted','test',?,?,'live','dining-C','01','2026-12-30')`)
  .run(id,'k-'+id,JSON.stringify(items),sum,sum,created,created);
}
const sent=[];
const nctx={SITE,json:ctx.json,bad:ctx.bad,tg:async(_e,method,body)=>{
 if(method==='sendMessage')sent.push(body);return method==='sendMessage'?{message_id:sent.length}:true}};
seedOrder('HP-S1',[line(dimItem)]);
await queueAlert(e,nctx,'order','HP-S1','preparing');
let kitchenGot=sent.filter(s=>s.text.includes('待备餐')).map(s=>s.chat_id);
assert.deepEqual(kitchenGot,[301],'点心单只推点心档口');
assert.ok(!sent[0].text.includes('AED'),'厨房通知不含金额');
assert.ok(!/Secret|0500000000/.test(sent[0].text),'厨房通知不含顾客联系方式');
await queueAlert(e,nctx,'order','HP-S1','preparing');
assert.equal(sent.filter(s=>s.text.includes('待备餐')).length,1,'同事件重复触发去重');
sent.length=0;
seedOrder('HP-S2',[line(wokItem)]);
await queueAlert(e,nctx,'order','HP-S2','preparing');
assert.deepEqual(sent.filter(s=>s.text.includes('待备餐')).map(s=>s.chat_id),[302],'炒锅单只推炒锅档口');
sent.length=0;
seedOrder('HP-S3',[line(teaItem)]);
await queueAlert(e,nctx,'order','HP-S3','preparing');
assert.deepEqual(sent.filter(s=>s.text.includes('待备餐')).map(s=>s.chat_id).sort(),[303,400],'未映射分类归待分配厨房（全部未分配档口的厨房）');
const ks=await kitchenStationsFor(e,[line(dimItem),line(teaItem)]);
assert.ok(ks.stations.has('dimsum')&&ks.unassigned,'档口解析：已映射+未映射混合');

/* ---------- 5. 超时升级（C05）：10 分钟提醒后再 10 分钟未处理 → 升级老板，只升一次 ---------- */
seedOrder('HP-E1',[line(dimItem)],Date.now()-25*60000);
db.prepare(`INSERT INTO staff_notification_log(recipient_id,entity_type,entity_id,event_state,delivery_state,created_at,updated_at)
 VALUES ('200','order','HP-E1','overdue','sent',?,?)`).run(Date.now()-900000,Date.now()-900000);
sent.length=0;
await overdueAlerts(e,nctx);
const esc=sent.filter(s=>s.text.includes('超时升级'));
assert.equal(esc.length,1,'升级只发一次');
assert.equal(esc[0].chat_id,100,'升级送达老板');
sent.length=0;
await overdueAlerts(e,nctx);
assert.equal(sent.filter(s=>s.text.includes('超时升级')).length,0,'升级不重复');

console.log('PASS v77-access: draft role matrix & levels; unknown capability denied; independent cashier grant separated from refund; scope checks; legacy review preview (read-only); station map overrides; table_guest issue/resolve/revoke/expire/clear-table invalidation & cross-table binding; kitchen station routing with unassigned pool; notification dedup, privacy, 10+10min escalation.');
