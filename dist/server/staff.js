import {redeemCode} from './telegram-codes.js';
// 员工身份与权限：Telegram 登录组件验签 → 查员工表 → 服务端会话。登录不再依赖"链接批准"。
import {verifyWidget} from './guest-access.js';
import {logAudit,logDiff} from './audit.js';
const channel=e=>/^@[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(e.TELEGRAM_CHANNEL||'')?e.TELEGRAM_CHANNEL:null;
const ROLES=['manager','cashier_waiter','waiter','cashier','kitchen','marketing'];
const STAFF_ROLES=['owner',...ROLES];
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
// v52 角色权限（Beta 2026-12-29 修订）：店长与老板功能全等（仅员工管理层级受限，见 staffApi）；
// 收银/服务员/收银兼服务员原「查看」全部可编辑；硬边界：取消审批、员工管理、营业正式开关、
// 退款/收款更正、营销与知识发布仅老板/店长（营销角色可发营销与知识草稿）；改价前线提交待审。
const FULL=['operations','manage_orders','manage_reservations','financial_view','refund','alerts','marketing','staff','menu','settings','crm','loyalty','knowledge','knowledge_publish','cancel_approve','reports'];
const FRONTLINE=['operations','manage_orders','manage_reservations','financial_view','alerts','menu','crm','loyalty'];
export const rolePermissions={
 owner:FULL,
 manager:FULL,
 cashier_waiter:FRONTLINE,
 waiter:FRONTLINE,
 cashier:FRONTLINE,
 kitchen:['kitchen','menu_soldout','alerts'],
 marketing:['marketing','knowledge_draft','loyalty','menu_view','alerts']
};
export const isManagerRole=role=>role==='owner'||role==='manager';
export const permitted=(staff,permission)=>!!staff&&rolePermissions[staff.role]?.includes(permission)===true;
export async function staffSession(r,e){
 if(!e.DB)return null;const v=cookie(r,'hp_staff_session');if(!/^[0-9a-f]{64}$/.test(v))return null;
 const u=await e.DB.prepare("SELECT staff_members.user_id AS id,staff_members.role,staff_members.label,staff_members.telegram_name AS name,staff_members.telegram_username AS username FROM staff_sessions JOIN staff_members ON staff_members.user_id=staff_sessions.user_id WHERE token_hash=? AND expires_at>? AND enabled=1").bind(await hash(v),now()).first();
 return u&&STAFF_ROLES.includes(u.role)?u:null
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
 if(p==='/api/staff/me'&&r.method==='GET')return json({staff,permissions:rolePermissions[staff.role]});
 if(!permitted(staff,'staff'))return bad('staff_permission_denied',403);
 if(p==='/api/staff/members'&&r.method==='GET'){
  const x=await e.DB.prepare('SELECT user_id,role,enabled,label,telegram_name,telegram_username,created_at,updated_at FROM staff_members ORDER BY created_at').all();
  const logs=await e.DB.prepare('SELECT actor,action,target,created_at FROM staff_access_log ORDER BY created_at DESC LIMIT 100').all();
  return json({members:x.results||[],logs:logs.results||[]})
 }
 if(p==='/api/staff/members'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  const id=String(x.id||''),role=x.role,label=clean(x.label,120);
  if(!TELEGRAM_ID.test(id)||!Number.isSafeInteger(Number(id))||!STAFF_ROLES.includes(role)||!label||id===staff.id)return bad('invalid_staff');
  const existing=await e.DB.prepare('SELECT role,label,enabled FROM staff_members WHERE user_id=?').bind(id).first();
  // 店长可管理下级，但不可新增/修改老板与同级店长账号。
  if(staff.role==='manager'&&(isManagerRole(role)||isManagerRole(existing?.role)))return bad('staff_permission_denied',403);
  try{await e.DB.prepare('INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,label=excluded.label,enabled=1,updated_at=excluded.updated_at').bind(id,role,label,staff.id,now(),now()).run()}catch(err){if(String(err).includes('last_owner'))return bad('last_owner',409);throw err}
  // 角色变化后旧会话作废，员工必须重新登录。
  if(existing)await e.DB.prepare('DELETE FROM staff_sessions WHERE user_id=?').bind(id).run();
  await log(e,staff.id,existing?'staff_update':'staff_add',id+' '+role);
  await logDiff(e,{staff,module:'staff',entityType:'staff',entityId:id,objectLabel:label+' · '+id,action:existing?'staff_update':'staff_add'},
   [{field:'role',oldValue:existing?.role??null,newValue:role},
    {field:'label',oldValue:existing?.label??null,newValue:label},
    {field:'enabled',oldValue:existing?.enabled??null,newValue:1}]);
  return json({ok:true})
 }
 if(p==='/api/staff/disable'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  const id=String(x.id||'');if(!TELEGRAM_ID.test(id)||id===staff.id)return bad('invalid_staff');
  const target=await e.DB.prepare('SELECT role,enabled,label FROM staff_members WHERE user_id=?').bind(id).first();
  if(!target||target.enabled!==1)return bad('not_found',404);
  if(staff.role==='manager'&&isManagerRole(target.role))return bad('staff_permission_denied',403);
  if(target.role==='owner'){const left=await e.DB.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE role='owner' AND enabled=1 AND user_id<>?").bind(id).first();if(!left||left.n<1)return bad('last_owner',409)}
  let res;try{res=await e.DB.prepare('UPDATE staff_members SET enabled=0,updated_at=? WHERE user_id=? AND enabled=1').bind(now(),id).run()}catch(err){if(String(err).includes('last_owner'))return bad('last_owner',409);throw err}if(!res.meta?.changes)return bad('not_found',404);
  await e.DB.prepare('DELETE FROM staff_sessions WHERE user_id=?').bind(id).run();
  await log(e,staff.id,'staff_disable',id);
  await logAudit(e,{staff,module:'staff',entityType:'staff',entityId:id,objectLabel:(target.label||id)+' · '+id,action:'staff_disable',field:'enabled',oldValue:1,newValue:0,note:'role='+target.role});
  return json({ok:true})
 }
 return bad('not_found',404);
}
