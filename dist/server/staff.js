import {redeemCode} from './telegram-codes.js';
// 员工身份与权限：Telegram 登录组件验签 → 查员工表 → 服务端会话。登录不再依赖"链接批准"。
import {verifyWidget,issueTableGuest,revokeTableGuests,listTableGuests} from './guest-access.js';
import {logAudit,logDiff} from './audit.js';
const channel=e=>/^@[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(e.TELEGRAM_CHANNEL||'')?e.TELEGRAM_CHANNEL:null;
/* v77 (Agent C) 岗位体系：老板独立；店长为门店最高管理；副店长/主管/副主管/领班为
   岗位角色（DRAFT_ROLES）——其 ROLE_MATRIX 默认值自 v78 起为正式默认（Beta 2026-12-31），
   存量账号 review_state='legacy' 仍不自动升降权，只能由老板/店长人工指派。
   收银改为「独立授予」能力 cashier_collect：不属于任何角色的默认清单，由老板/店长按人授予，
   与退款能力 refund 分离（收款≠退款）。营销能力 marketing 同样可按人委派。
   v78 权限模型（Beta 2026-12-31 拍板）曾定：店长最高、老板只看不管（只读集）。
   v80 再定版（Beta 2026-12-31 02:02 最新口径，覆盖 v78）：老板与店长完全同级、
   同为系统全部权限——「就是两个老板、两个店长，有一个就行」。两人均可按人增授
   （grants）或收回（revokes，迁移 0047）单项能力，收回立即生效；系统不变量由
   「保留一位老板」放宽为「至少保留一个启用的全权账号（老板或店长）」（迁移 0048）。 */
const ROLES=['manager','deputy_manager','supervisor','deputy_supervisor','lead','cashier_waiter','waiter','cashier','kitchen','marketing'];
export const STAFF_ROLES=['owner',...ROLES]; /* 导出供 web-accounts.js 复用同一角色枚举（网页账户分配角色） */
export const DRAFT_ROLES=['deputy_manager','supervisor','deputy_supervisor','lead'];
export const ROLE_LABELS={owner:['老板','Owner'],manager:['店长','Manager'],deputy_manager:['副店长','Deputy manager'],
 supervisor:['主管','Supervisor'],deputy_supervisor:['副主管','Deputy supervisor'],lead:['领班','Team lead'],
 cashier_waiter:['收银兼服务员','Cashier & waiter'],waiter:['服务员','Waiter'],cashier:['收银','Cashier'],
 kitchen:['厨房','Kitchen'],marketing:['营销','Marketing']};
export const ROLE_LEVELS={owner:100,manager:90,deputy_manager:80,supervisor:70,deputy_supervisor:60,lead:50,
 cashier_waiter:40,cashier:40,waiter:30,kitchen:20,marketing:20};
export const roleLevel=role=>ROLE_LEVELS[role]??0;
/* 可按人授予/收回的能力（超出角色默认清单）。cashier_collect=独立收银授权（登记收款），
   与 refund（退款，老板/店长全权硬边界）严格分离；marketing=营销能力委派。 */
export const GRANTABLE_CAPABILITIES=['cashier_collect','marketing'];
export const REVIEW_STATES=['legacy','pending','approved'];
/* 厨房档口（业务事实：点心/烤鸭/拉面/炒锅/上杂/日料/打荷/杂工）。员工 station='' 表示未分配。 */
export const KITCHEN_STATIONS=[{id:'dimsum',label:['点心','Dim sum']},{id:'roast',label:['烤鸭烧味','Roast & duck']},
 {id:'noodle',label:['拉面','Noodles']},{id:'wok',label:['炒锅','Wok']},{id:'upper',label:['上杂','Upper station']},
 {id:'japanese',label:['日料','Japanese']},{id:'prep',label:['打荷','Prep pass']},{id:'general',label:['杂工','General']}];
export const STATION_IDS=KITCHEN_STATIONS.map(s=>s.id);
/* 菜单分类 → 档口的草案映射（D/门店确认前仅作通知分发草案；未映射分类归「待分配」，
   kitchen_station_map 表中的覆盖优先于草案）。分类 id 来自 docs/menu/menu-2026.json。 */
export const STATION_DRAFT_MAP={'dim-sum':'dimsum','cantonese-roasts':'roast','noodles':'noodle',
 'wok-specialties':'wok','sashimi':'japanese','nigiri-sushi':'japanese','rolls-gunkan':'japanese',
 'tempura-specialties':'japanese'};
const TELEGRAM_ID=/^[1-9][0-9]{0,15}$/;
const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const hash=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
const token=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const now=()=>Date.now();
const clean=(x,max)=>typeof x==='string'?x.trim().slice(0,max):'';
function cookie(r,key){return (r.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(key+'='))?.slice(key.length+1)||''}
function setCookie(key,value,age){return key+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age}
const sessionCookie=(v,age)=>setCookie('hp_staff_session',v,age);
export const STAFF_SESSION_SECONDS=12*3600;
// v80 角色权限（Beta 2026-12-31 再定版）：老板与店长完全同级、同享 FULL 全权；
// 其余岗位沿用 C 的 ROLE_MATRIX 草案值作为正式默认，老板/店长可按人增授/收回（见下）。
// 硬边界：退款、取消审批、员工管理、设置（含 VAT 开关）、知识发布、改价核定仅老板/店长；
// 独立收银授权 cashier_collect 可由老板/店长授予服务员/主管等岗位（与 refund 分离）。
const FULL=['operations','manage_orders','manage_reservations','financial_view','refund','alerts','marketing','staff','menu','settings','crm','loyalty','knowledge','knowledge_publish','cancel_approve','reports'];
const FRONTLINE=['operations','manage_orders','manage_reservations','financial_view','alerts','menu','crm','loyalty'];
export const rolePermissions={
 owner:FULL,
 manager:FULL,
 /* 新岗位正式默认：高风险审批（refund/cancel_approve/staff/settings/knowledge_publish）一律不给。 */
 deputy_manager:['operations','manage_orders','manage_reservations','financial_view','alerts','marketing','menu','crm','loyalty','knowledge','reports'],
 supervisor:[...FRONTLINE,'reports'],
 deputy_supervisor:FRONTLINE,
 lead:['operations','manage_orders','manage_reservations','alerts','menu','crm','loyalty'],
 cashier_waiter:FRONTLINE,
 waiter:FRONTLINE,
 cashier:FRONTLINE,
 kitchen:['kitchen','menu_soldout','alerts'],
 marketing:['marketing','knowledge_draft','loyalty','menu_view','alerts']
};
export const ALL_CAPABILITIES=[...new Set([...Object.values(rolePermissions).flat(),...GRANTABLE_CAPABILITIES])];
export const isManagerRole=role=>role==='owner'||role==='manager';
/* 全权账号判定（v80）：老板与店长同级全权。系统不变量=至少保留一个启用的
   全权账号（见迁移 0048 触发器 keep_full_authority 与员工管理写路径的同口径校验）。 */
export const isFullAuthority=staff=>!!staff&&isManagerRole(staff.role);
export const parseGrants=raw=>{try{const g=JSON.parse(raw||'[]');return Array.isArray(g)?[...new Set(g.filter(x=>GRANTABLE_CAPABILITIES.includes(x)))]:[]}catch{return[]}};
/* 可收回能力：任一已知能力都可由店长按人收回（在默认权限之上做减法）；
   收回存 staff_access_profiles.revokes_json（迁移 0047），与 grants 相反、不落日志外字段。 */
export const REVOKABLE_CAPABILITIES=ALL_CAPABILITIES;
export const parseRevokes=raw=>{try{const g=JSON.parse(raw||'[]');return Array.isArray(g)?[...new Set(g.filter(x=>ALL_CAPABILITIES.includes(x)))]:[]}catch{return[]}};
export const parseScope=raw=>{try{const s=JSON.parse(raw||'{}')||{};const list=k=>Array.isArray(s[k])?[...new Set(s[k].filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim().slice(0,40)))].slice(0,60):[];
 return {areas:list('areas'),tables:list('tables')}}catch{return {areas:[],tables:[]}}};
export const effectiveCapabilities=staff=>{if(!staff)return[];const base=rolePermissions[staff.role]||[];
 const granted=Array.isArray(staff.grants)?staff.grants:parseGrants(staff.grants_json);
 const revoked=Array.isArray(staff.revokes)?staff.revokes:parseRevokes(staff.revokes_json);
 return [...new Set([...base,...granted])].filter(c=>!revoked.includes(c))};
/* 未知能力默认拒绝：不在 ALL_CAPABILITIES 内、或角色与授予均未包含 → false。前端隐藏不算权限。 */
export const permitted=(staff,permission)=>!!staff&&ALL_CAPABILITIES.includes(permission)&&effectiveCapabilities(staff).includes(permission);
/* ---- 三类主体统一授权契约 allowed(actor, capability, scope)（A/B/D 接线入口） ----
   actor 形态（任选其一，函数按形态判别，不信任调用方自报的 kind 字段以外的声明）：
   - 员工：staffSession() 的返回（含 role/grants/scope），或 {role} 兼容旧调用（等价 permitted）。
   - 顾客：guestSession() 的返回 {id,...}（无 role 字段）→ kind='customer'，仅本人资源能力。
   - 桌客：resolveTableGuest() 的返回 {kind:'table_guest',table_id,dining_id} → 仅本次餐次能力，
     且 scope 必须命中同一 tableId 与 diningId；凭证过期/撤销/清台后 resolve 即为 null，自然拒绝。
   scope 可选字段：{area, tableId, diningId, ownerId}。未知能力、未知主体、范围不命中 → 一律 false。
   本函数只做判定，不发放任何身份；端点仍须先完成各自的会话解析。 */
export const TABLE_GUEST_CAPABILITIES=['menu_view','table_browse','table_order_add','table_order_view','table_order_confirm'];
export const CUSTOMER_CAPABILITIES=['menu_view','order_create','order_view_own','order_cancel_request','reservation_create','reservation_view_own','loyalty'];
export const ACTOR_CAPABILITIES={staff:ALL_CAPABILITIES,table_guest:TABLE_GUEST_CAPABILITIES,customer:CUSTOMER_CAPABILITIES};
export function actorKind(actor){
 if(!actor||typeof actor!=='object')return null;
 if(actor.kind==='table_guest'&&actor.table_id&&actor.dining_id)return 'table_guest';
 if(typeof actor.role==='string'&&STAFF_ROLES.includes(actor.role))return 'staff';
 if(actor.id!=null&&actor.role===undefined)return 'customer';
 return null;
}
export function allowed(actor,capability,scope={}){
 const kind=actorKind(actor);
 if(!kind||typeof capability!=='string')return false;
 if(kind==='staff'){
  if(!permitted(actor,capability))return false;
  return scopeAllows(actor,scope);
 }
 if(kind==='table_guest'){
  if(!TABLE_GUEST_CAPABILITIES.includes(capability))return false;
  /* 桌客能力只对凭证所属的桌与餐次有效：scope 给出桌/餐次时必须双双命中。 */
  if(scope.tableId!=null&&String(scope.tableId)!==String(actor.table_id))return false;
  if(scope.diningId!=null&&String(scope.diningId)!==String(actor.dining_id))return false;
  return true;
 }
 /* customer：仅目录内能力；带 ownerId 的资源校验必须本人。 */
 if(!CUSTOMER_CAPABILITIES.includes(capability))return false;
 if(scope.ownerId!=null&&String(scope.ownerId)!==String(actor.id))return false;
 return true;
}
/* 负责范围：scope 为空 = 不限制（存量兼容）；非空时桌/区域须命中。A/B 在各自端点调用。 */
export function scopeAllows(staff,{area,tableId}={}){
 if(!staff)return false;
 const scope=staff.scope||parseScope(staff.scope_json);
 if(tableId!=null&&scope.tables.length)return scope.tables.includes(String(tableId));
 if(area!=null&&scope.areas.length)return scope.areas.includes(String(area));
 return true;
}
/* 授权矩阵（供员工页与总控审查）：角色、层级、默认能力、是否草案、可授予能力。 */
export const ROLE_MATRIX=STAFF_ROLES.map(role=>({role,label:ROLE_LABELS[role],level:ROLE_LEVELS[role],
 draft:DRAFT_ROLES.includes(role),permissions:rolePermissions[role]}));
/* 运行时幂等补齐 0026 的新表（沿用 notifications ensureNotifySchema 先例），未跑迁移的库也可安全调用。
   附加档案独立成表 staff_access_profiles，不给 staff_members 加列，保持存量写入口径不变。 */
const accessEnsured=new WeakSet();
export async function ensureAccessSchema(e){
 if(!e?.DB||accessEnsured.has(e.DB))return;
 await e.DB.prepare(`CREATE TABLE IF NOT EXISTS staff_access_profiles (user_id TEXT PRIMARY KEY NOT NULL,
  grants_json TEXT NOT NULL DEFAULT '[]', scope_json TEXT NOT NULL DEFAULT '{}', station TEXT NOT NULL DEFAULT '',
  review_state TEXT NOT NULL DEFAULT 'legacy', updated_at INTEGER NOT NULL DEFAULT 0,
  revokes_json TEXT NOT NULL DEFAULT '[]')`).run();
 /* 0047 之前的库补列（迁移 0047 同义；重复补列报错忽略）。 */
 await e.DB.prepare(`ALTER TABLE staff_access_profiles ADD COLUMN revokes_json TEXT NOT NULL DEFAULT '[]'`).run().catch(()=>{});
 await e.DB.prepare(`CREATE TABLE IF NOT EXISTS table_guest_sessions (token_hash TEXT PRIMARY KEY NOT NULL,
  table_id TEXT NOT NULL, dining_id TEXT NOT NULL, issued_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, revoked_at INTEGER)`).run();
 await e.DB.prepare('CREATE INDEX IF NOT EXISTS table_guest_sessions_dining ON table_guest_sessions(dining_id, revoked_at)').run();
 await e.DB.prepare(`CREATE TABLE IF NOT EXISTS kitchen_station_map (category TEXT PRIMARY KEY NOT NULL,
  station TEXT NOT NULL, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0)`).run();
 accessEnsured.add(e.DB);
}
export async function staffAccessProfile(e,userId){
 await ensureAccessSchema(e).catch(()=>{});
 const p=await e.DB.prepare('SELECT grants_json,scope_json,station,review_state,revokes_json FROM staff_access_profiles WHERE user_id=?')
  .bind(String(userId)).first().catch(()=>null);
 return {grants:parseGrants(p?.grants_json),revokes:parseRevokes(p?.revokes_json),scope:parseScope(p?.scope_json),station:p?.station||'',
  review_state:REVIEW_STATES.includes(p?.review_state)?p.review_state:'legacy',
  grants_json:p?.grants_json||'[]',revokes_json:p?.revokes_json||'[]',scope_json:p?.scope_json||'{}'};
}
export async function staffSession(r,e){
 if(!e.DB)return null;const v=cookie(r,'hp_staff_session');if(!/^[0-9a-f]{64}$/.test(v))return null;
 const u=await e.DB.prepare("SELECT staff_members.user_id AS id,staff_members.role,staff_members.label,staff_members.telegram_name AS name,staff_members.telegram_username AS username FROM staff_sessions JOIN staff_members ON staff_members.user_id=staff_sessions.user_id WHERE token_hash=? AND expires_at>? AND enabled=1").bind(await hash(v),now()).first();
 if(!u||!STAFF_ROLES.includes(u.role))return null;
 const profile=await staffAccessProfile(e,u.id);
 return {...u,level:roleLevel(u.role),grants:profile.grants,revokes:profile.revokes,scope:profile.scope,station:profile.station,review_state:profile.review_state};
}
async function log(e,actor,action,target){
 await e.DB.prepare('INSERT INTO staff_access_log(id,actor,action,target,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),String(actor),action,String(target),now()).run();
}
async function findMember(e,id){
 if(!e.DB||!TELEGRAM_ID.test(String(id)))return null;
 const m=await e.DB.prepare('SELECT * FROM staff_members WHERE user_id=?').bind(String(id)).first();
 return m?.enabled===1&&STAFF_ROLES.includes(m.role)?m:null
}
export async function mayOpenStaff(e,tg,id){
 if(await findMember(e,id))return true;
 if(!e.DB||!TELEGRAM_ID.test(String(id)))return false;
 const existing=await e.DB.prepare("SELECT user_id FROM staff_members WHERE role='owner' LIMIT 1").first();
 if(existing)return false;
 const ch=channel(e);if(!ch)return false;
 const status=await tg(e,'getChatMember',{chat_id:ch,user_id:Number(id)});
 return status?.status==='creator'
}
// 登录时的授权：已在员工表内 → 放行；尚无老板且来者是官方频道创建者 → 一次性认领老板。
async function authorize(e,tg,user){
 const old=await findMember(e,user.id);if(old)return old;
 if(!await mayOpenStaff(e,tg,user.id))return null;
 const res=await e.DB.prepare("INSERT OR IGNORE INTO staff_members(user_id,role,enabled,label,telegram_name,telegram_username,added_by,created_at,updated_at) SELECT ?,'owner',1,'Restaurant owner',?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM staff_members WHERE role='owner')").bind(user.id,clean(user.name,120),clean(user.username,64),user.id,now(),now()).run();
 if(res.meta?.changes===1)await log(e,user.id,'bootstrap_owner',user.id);
 return findMember(e,user.id)
}
export async function staffApi(r,e,ctx){
 const {json,bad,SITE}=ctx,p=new URL(r.url).pathname;
 if(!e.DB)return bad('database_unavailable',503);
 if(r.method==='POST'&&r.headers.get('origin')!==SITE)return bad('origin',403);
 if(p==='/api/staff/widget'&&r.method==='POST'){
  if(!e.TELEGRAM_BOT_TOKEN)return bad('not_configured',503);
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  const user=x?.code?await redeemCode(r,e,'staff',x.code):await verifyWidget(x?.widget,e.TELEGRAM_BOT_TOKEN);if(!user)return bad('invalid_or_expired_data',401);
  const member=await authorize(e,ctx.tg,user);if(!member)return bad('staff_not_authorized',403);
  const v=token();await e.DB.prepare('INSERT INTO staff_sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)').bind(await hash(v),member.user_id,now()+STAFF_SESSION_SECONDS*1000,now()).run();
  await log(e,member.user_id,'login',member.user_id);
  await logAudit(e,{staff:{id:member.user_id,role:member.role,label:member.label},module:'auth',entityType:'staff',entityId:member.user_id,objectLabel:member.label||member.user_id,action:'login',field:'session',oldValue:'signed_out',newValue:'signed_in'});
  return json({role:member.role},200,{'set-cookie':sessionCookie(v,STAFF_SESSION_SECONDS)})
 }
 if(p==='/api/staff/logout'&&r.method==='POST'){
  const who=await staffSession(r,e);
  const v=cookie(r,'hp_staff_session');if(/^[0-9a-f]{64}$/.test(v))await e.DB.prepare('DELETE FROM staff_sessions WHERE token_hash=?').bind(await hash(v)).run();
  if(who)await logAudit(e,{staff:who,module:'auth',entityType:'staff',entityId:who.id,objectLabel:who.label||who.id,action:'logout',field:'session',oldValue:'signed_in',newValue:'signed_out'});
  return json({ok:true},200,{'set-cookie':sessionCookie('',0)})
 }
 const staff=await staffSession(r,e);
 if(!staff)return bad('staff_login_required',401);
 if(p==='/api/staff/me'&&r.method==='GET')return json({staff,permissions:effectiveCapabilities(staff)});
 /* ---- 公共 iPad 桌客凭证：发行/撤销/查询。发行需运营权限且桌在本人负责范围内；
    凭证本身只存哈希，明文仅在发行响应中出现一次（供录入 iPad），列表只回元数据。 ---- */
 if(p==='/api/staff/table-guest'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  const tableId=clean(x.tableId,40);
  if(!tableId)return bad('invalid_request');
  if(x.action==='revoke'){
   /* 桌客凭证发行/撤销是写操作，只认 manage_orders（老板/店长同权，均含此能力）。 */
   if(!permitted(staff,'manage_orders'))return bad('staff_permission_denied',403);
   const t=await e.DB.prepare('SELECT area FROM dining_tables WHERE id=?').bind(tableId).first().catch(()=>null);
   if(!t)return bad('not_found',404);
   if(!scopeAllows(staff,{area:t.area,tableId}))return bad('staff_scope_denied',403);
   const n=await revokeTableGuests(e,{tableId});
   await log(e,staff.id,'table_guest_revoke',tableId+' x'+n);
   return json({ok:true,revoked:n});
  }
  if(!permitted(staff,'manage_orders'))return bad('staff_permission_denied',403);
  const t=await e.DB.prepare('SELECT area FROM dining_tables WHERE id=?').bind(tableId).first().catch(()=>null);
  if(!t)return bad('not_found',404);
  if(!scopeAllows(staff,{area:t.area,tableId}))return bad('staff_scope_denied',403);
  const issued=await issueTableGuest(e,{tableId,issuedBy:staff.id});
  if(!issued)return bad('table_not_open',409);
  await log(e,staff.id,'table_guest_issue',tableId+' '+issued.dining_id);
  await logAudit(e,{staff,module:'access',entityType:'table',entityId:tableId,objectLabel:tableId+'桌',action:'table_guest_issue',field:'table_guest',oldValue:null,newValue:issued.dining_id});
  return json({ok:true,...issued});
 }
 if(p==='/api/staff/table-guest'&&r.method==='GET'){
  if(!permitted(staff,'operations')&&!permitted(staff,'manage_orders'))return bad('staff_permission_denied',403);
  const tableId=clean(new URL(r.url).searchParams.get('tableId')||'',40);
  if(!tableId)return bad('invalid_request');
  return json({sessions:await listTableGuests(e,tableId)});
 }
 /* 员工管理仅 'staff' 能力（老板/店长同权，v80）；无此能力者读写一律拒绝。
    未知路径仍回 404，不因权限门变成 403。 */
 const canManageStaff=permitted(staff,'staff');
 if(!['/api/staff/matrix','/api/staff/migration-preview','/api/staff/station-map','/api/staff/members','/api/staff/disable'].includes(p))return bad('not_found',404);
 if(r.method==='GET'&&!canManageStaff)return bad('staff_permission_denied',403);
 if(r.method!=='GET'&&!canManageStaff)return bad('staff_permission_denied',403);
 if(p==='/api/staff/matrix'&&r.method==='GET')
  return json({roles:ROLE_MATRIX,grantable:GRANTABLE_CAPABILITIES,revokable:REVOKABLE_CAPABILITIES,stations:KITCHEN_STATIONS,reviewStates:REVIEW_STATES});
 if(p==='/api/staff/migration-preview'&&r.method==='GET'){
  /* 存量账号迁移预览（只读）：列出每位员工在新岗位体系中的位置与待审核状态，不做任何升降权。 */
  const x=await e.DB.prepare(`SELECT m.user_id,m.role,m.enabled,m.label,m.created_at,
   p.grants_json,p.revokes_json,p.scope_json,p.station,COALESCE(p.review_state,'legacy') AS review_state
   FROM staff_members m LEFT JOIN staff_access_profiles p ON p.user_id=m.user_id ORDER BY m.created_at`).all();
  const members=(x.results||[]).map(m=>({...m,grants:parseGrants(m.grants_json),revokes:parseRevokes(m.revokes_json),scope:parseScope(m.scope_json),
   level:roleLevel(m.role),draftRole:DRAFT_ROLES.includes(m.role),
   note:m.review_state==='legacy'?'存量账号：权限保持现状，待老板审核确认（不自动升降权）':'已进入新体系审核流程'}));
  return json({members,summary:{total:members.length,legacy:members.filter(m=>m.review_state==='legacy').length,
   pending:members.filter(m=>m.review_state==='pending').length,approved:members.filter(m=>m.review_state==='approved').length}});
 }
 if(p==='/api/staff/station-map'&&r.method==='GET'){
  const rows=await e.DB.prepare('SELECT category,station,updated_by,updated_at FROM kitchen_station_map ORDER BY category').all();
  const overrides={};for(const row of rows.results||[])overrides[row.category]=row.station;
  return json({draft:STATION_DRAFT_MAP,overrides,effective:{...STATION_DRAFT_MAP,...overrides},stations:KITCHEN_STATIONS});
 }
 if(p==='/api/staff/station-map'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  const category=clean(x.category,60),station=clean(x.station,32);
  if(!category||(station&&!STATION_IDS.includes(station)))return bad('invalid_station_map');
  if(!station)await e.DB.prepare('DELETE FROM kitchen_station_map WHERE category=?').bind(category).run();
  else await e.DB.prepare('INSERT INTO kitchen_station_map(category,station,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT(category) DO UPDATE SET station=excluded.station,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(category,station,staff.id,now()).run();
  await log(e,staff.id,'station_map_update',category+' -> '+(station||'(draft)'));
  return json({ok:true});
 }
 if(p==='/api/staff/members'&&r.method==='GET'){
  const x=await e.DB.prepare(`SELECT m.user_id,m.role,m.enabled,m.label,m.telegram_name,m.telegram_username,m.created_at,m.updated_at,
   p.grants_json,p.revokes_json,p.scope_json,p.station,COALESCE(p.review_state,'legacy') AS review_state
   FROM staff_members m LEFT JOIN staff_access_profiles p ON p.user_id=m.user_id ORDER BY m.created_at`).all();
  const logs=await e.DB.prepare('SELECT actor,action,target,created_at FROM staff_access_log ORDER BY created_at DESC LIMIT 100').all();
  return json({members:(x.results||[]).map(m=>({...m,grants:parseGrants(m.grants_json),revokes:parseRevokes(m.revokes_json),scope:parseScope(m.scope_json),level:roleLevel(m.role)})),logs:logs.results||[]})
 }
 if(p==='/api/staff/members'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  const id=String(x.id||''),role=x.role,label=clean(x.label,120);
  if(!TELEGRAM_ID.test(id)||!Number.isSafeInteger(Number(id))||!STAFF_ROLES.includes(role)||!label||id===staff.id)return bad('invalid_staff');
  const existing=await e.DB.prepare('SELECT role,label,enabled FROM staff_members WHERE user_id=?').bind(id).first();
  const existingProfile=existing?await staffAccessProfile(e,id):null;
  if(existing){existing.grants_json=existingProfile.grants_json;existing.revokes_json=existingProfile.revokes_json;existing.scope_json=existingProfile.scope_json;
   existing.station=existingProfile.station;existing.review_state=existingProfile.review_state}
  // 全权守卫（v80）：员工管理由全权账号（老板/店长完全同级）执行，两者可管理任何
  // 账号（含对方与同级），唯一限制是系统不变量：不得把最后一个启用的全权账号降为
  // 非全权角色（与迁移 0048 触发器 keep_full_authority 同口径，此处先行返回 409）。
  if(!isFullAuthority(staff))return bad('staff_permission_denied',403);
  if(existing&&existing.enabled===1&&isManagerRole(existing.role)&&!isManagerRole(role)){
   const left=await e.DB.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE enabled=1 AND role IN ('owner','manager') AND user_id<>?").bind(id).first();
   if(!left||left.n<1)return bad('last_owner',409);
  }
  /* 附加字段（独立授权/收回/负责范围/档口/审核状态）：未提供 = 保持原值，绝不因普通改名/改角色而清空。
     审核状态置 approved 仅全权账号可为；其余附加字段同由全权账号改。 */
  const touchesAccess=['grants','revokes','scope','station','reviewState'].some(k=>x[k]!==undefined);
  if(touchesAccess&&!isFullAuthority(staff))return bad('staff_permission_denied',403);
  if(x.reviewState!==undefined&&!REVIEW_STATES.includes(x.reviewState))return bad('invalid_staff');
  if(x.reviewState==='approved'&&!isFullAuthority(staff))return bad('staff_permission_denied',403);
  if(x.grants!==undefined&&(!Array.isArray(x.grants)||x.grants.some(g=>!GRANTABLE_CAPABILITIES.includes(g))))return bad('invalid_staff');
  if(x.revokes!==undefined&&(!Array.isArray(x.revokes)||x.revokes.some(g=>!REVOKABLE_CAPABILITIES.includes(g))))return bad('invalid_staff');
  if(x.scope!==undefined&&(typeof x.scope!=='object'||x.scope===null||Array.isArray(x.scope)))return bad('invalid_staff');
  if(x.station!==undefined&&x.station!==''&&!STATION_IDS.includes(x.station))return bad('invalid_staff');
  const grants=x.grants!==undefined?[...new Set(x.grants)]:parseGrants(existing?.grants_json);
  const revokes=x.revokes!==undefined?[...new Set(x.revokes)]:parseRevokes(existing?.revokes_json);
  const scope=x.scope!==undefined?parseScope(JSON.stringify(x.scope)):parseScope(existing?.scope_json);
  const station=x.station!==undefined?x.station:(existing?.station||'');
  const reviewState=x.reviewState!==undefined?x.reviewState:(existing?.review_state||'legacy');
  try{await e.DB.prepare('INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,label=excluded.label,enabled=1,updated_at=excluded.updated_at').bind(id,role,label,staff.id,now(),now()).run()}catch(err){if(String(err).includes('last_owner'))return bad('last_owner',409);throw err}
  await e.DB.prepare(`INSERT INTO staff_access_profiles(user_id,grants_json,revokes_json,scope_json,station,review_state,updated_at)
   VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET grants_json=excluded.grants_json,revokes_json=excluded.revokes_json,scope_json=excluded.scope_json,
   station=excluded.station,review_state=excluded.review_state,updated_at=excluded.updated_at`)
   .bind(id,JSON.stringify(grants),JSON.stringify(revokes),JSON.stringify(scope),station,reviewState,now()).run();
  // 角色变化后旧会话作废，员工必须重新登录。
  if(existing)await e.DB.prepare('DELETE FROM staff_sessions WHERE user_id=?').bind(id).run();
  await log(e,staff.id,existing?'staff_update':'staff_add',id+' '+role);
  await logDiff(e,{staff,module:'staff',entityType:'staff',entityId:id,objectLabel:label+' · '+id,action:existing?'staff_update':'staff_add'},
   [{field:'role',oldValue:existing?.role??null,newValue:role},
    {field:'label',oldValue:existing?.label??null,newValue:label},
    {field:'enabled',oldValue:existing?.enabled??null,newValue:1},
    {field:'grants',oldValue:existing?parseGrants(existing.grants_json):null,newValue:grants},
    {field:'revokes',oldValue:existing?parseRevokes(existing.revokes_json):null,newValue:revokes},
    {field:'station',oldValue:existing?.station??null,newValue:station},
    {field:'review_state',oldValue:existing?.review_state??null,newValue:reviewState}]);
  return json({ok:true})
 }
 if(p==='/api/staff/disable'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  const id=String(x.id||'');if(!TELEGRAM_ID.test(id)||id===staff.id)return bad('invalid_staff');
  const target=await e.DB.prepare('SELECT role,enabled,label FROM staff_members WHERE user_id=?').bind(id).first();
  if(!target||target.enabled!==1)return bad('not_found',404);
  if(!isFullAuthority(staff))return bad('staff_permission_denied',403);
  /* v80 不变量：停用全权账号前须仍有另一个启用的全权账号（老板或店长均可）。 */
  if(isManagerRole(target.role)){const left=await e.DB.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE enabled=1 AND role IN ('owner','manager') AND user_id<>?").bind(id).first();if(!left||left.n<1)return bad('last_owner',409)}
  let res;try{res=await e.DB.prepare('UPDATE staff_members SET enabled=0,updated_at=? WHERE user_id=? AND enabled=1').bind(now(),id).run()}catch(err){if(String(err).includes('last_owner'))return bad('last_owner',409);throw err}if(!res.meta?.changes)return bad('not_found',404);
  await e.DB.prepare('DELETE FROM staff_sessions WHERE user_id=?').bind(id).run();
  await log(e,staff.id,'staff_disable',id);
  await logAudit(e,{staff,module:'staff',entityType:'staff',entityId:id,objectLabel:(target.label||id)+' · '+id,action:'staff_disable',field:'enabled',oldValue:1,newValue:0,note:'role='+target.role});
  return json({ok:true})
 }
 return bad('not_found',404);
}
