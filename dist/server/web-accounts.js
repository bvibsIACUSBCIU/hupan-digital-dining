// 网页账户体系（用户名+密码，2027-01-02 Beta 契约）：浏览器注册/登录，与 Telegram 登录并存。
// 设计：web_accounts 独立存凭据（PBKDF2 加盐哈希）；顾客身份复用 guest_accounts/guest_sessions
// （user_id='web:<uuid>'），员工身份复用 staff_members/staff_sessions（user_id 同上），
// 因此同一套 session 校验、角色与权限矩阵全部沿用，停用即删会话与现有员工口径一致。
// 密码与哈希永不出现在日志与接口响应中（platform.logLine 只记 path/status）。
import {issueGuestSession,sessionCookie,revokeGuestSession,GUEST_SESSION_MS,STAFF_SESSION_MS} from './guest-access.js';
import {allow,clientIp,recentCount,noteCount,clearCount} from './platform.js';
import {staffSession,isFullAuthority,STAFF_ROLES} from './staff.js';
import {logAudit} from './audit.js';
const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const shaHex=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
const randomHex=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
function same(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
const now=()=>Date.now();
export const WEB_ID_PREFIX='web:';
export const webUserId=id=>WEB_ID_PREFIX+id;
export const isWebUserId=id=>typeof id==='string'&&id.startsWith(WEB_ID_PREFIX);

/* ---- 密码：PBKDF2-HMAC-SHA256（WebCrypto），随机 16 字节盐，100k 轮（Workers 上限内）。
   存储格式 pbkdf2$<iterations>$<saltHex>$<hashHex>；校验恒定时间比较。 ---- */
const PBKDF2_ITERATIONS=100000;
async function pbkdf2(password,salt,iterations){
 const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
 return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations,hash:'SHA-256'},key,256));
}
export async function hashPassword(password){
 const salt=crypto.getRandomValues(new Uint8Array(16));
 return 'pbkdf2$'+PBKDF2_ITERATIONS+'$'+hex(salt)+'$'+await pbkdf2(password,salt,PBKDF2_ITERATIONS);
}
export async function verifyPassword(password,stored){
 const parts=typeof stored==='string'?stored.split('$'):[];
 if(parts.length!==4||parts[0]!=='pbkdf2')return false;
 const iterations=Number(parts[1]);
 if(!Number.isSafeInteger(iterations)||iterations<1000||iterations>1000000||!/^[0-9a-f]{32}$/.test(parts[2])||!/^[0-9a-f]{64}$/.test(parts[3]))return false;
 const salt=Uint8Array.from(parts[2].match(/../g).map(h=>parseInt(h,16)));
 return same(await pbkdf2(password,salt,iterations),parts[3]);
}

/* ---- 表（迁移 0049 同义；运行时幂等补齐，沿用 staff.js ensureAccessSchema 先例）。 ---- */
const schemaEnsured=new WeakSet();
export async function ensureWebSchema(e){
 if(!e?.DB||schemaEnsured.has(e.DB))return;
 await e.DB.prepare(`CREATE TABLE IF NOT EXISTS web_accounts (id TEXT PRIMARY KEY NOT NULL,
  username TEXT NOT NULL, username_key TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, last_login_at INTEGER NOT NULL DEFAULT 0)`).run();
 await e.DB.prepare('CREATE INDEX IF NOT EXISTS web_accounts_created ON web_accounts(created_at)').run();
 schemaEnsured.add(e.DB);
}

/* 注册开关：存 restaurant_settings.body.webRegistration（launch.js defaults 同名字段）。
   v106 安全口径：DB 里的显式布尔值优先（员工页开关）；字段缺失时回落环境变量
   WEB_REGISTRATION_OPEN——只有 dev 的 wrangler.json 设为 '1'，生产配置无此变量，
   因此合并上生产后默认关闭，不再依赖合并时人工改默认值（Beta 2027-01-02 定的
   合并门）。实测（2027-01-02，D1 只读）：dev 库该字段已显式存 true，prod 库无此
   字段，两边行为都与预期一致。 */
export async function registrationOpen(e){
 try{const r=await e.DB.prepare('SELECT body FROM restaurant_settings WHERE id=1').first();
  if(r){const body=JSON.parse(r.body);if(typeof body.webRegistration==='boolean')return body.webRegistration}
 }catch{}
 return e?.WEB_REGISTRATION_OPEN==='1';
}
async function setRegistrationOpen(e,open){
 const r=await e.DB.prepare('SELECT body FROM restaurant_settings WHERE id=1').first().catch(()=>null);
 let body={};try{if(r)body=JSON.parse(r.body)||{}}catch{body={}}
 body.webRegistration=open===true;
 await e.DB.prepare('INSERT INTO restaurant_settings(id,body,updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at').bind(JSON.stringify(body),now()).run();
}

/* 停用即失效：index.js 的 session() 对 web: 身份追加此校验（Telegram 身份不受影响）。 */
export async function webAccountActive(e,userId){
 if(!isWebUserId(userId))return true;
 await ensureWebSchema(e).catch(()=>{});
 const a=await e.DB.prepare('SELECT enabled FROM web_accounts WHERE id=?').bind(userId.slice(WEB_ID_PREFIX.length)).first().catch(()=>null);
 return !!a&&a.enabled===1;
}

const LOGIN_FAIL_WINDOW=600000,LOGIN_FAIL_MAX=15;
const USERNAME_RE=/^[A-Za-z0-9_.-]{3,32}$/;
const validUsername=u=>typeof u==='string'&&USERNAME_RE.test(u);
const validPassword=p=>typeof p==='string'&&p.length>=6&&p.length<=72;
const publicUser=a=>({id:webUserId(a.id),name:a.username,username:a.username,kind:'web'});
const staffCookie=(v,age)=>'hp_staff_session='+v+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
function respond(json,data,status,cookies=[]){
 const headers=new Headers({'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
 for(const c of cookies)headers.append('set-cookie',c);
 return new Response(JSON.stringify(data),{status,headers});
}
async function staffMemberFor(e,userId){
 const m=await e.DB.prepare('SELECT user_id,role,enabled FROM staff_members WHERE user_id=?').bind(userId).first().catch(()=>null);
 return m&&m.enabled===1&&STAFF_ROLES.includes(m.role)?m:null;
}
async function issueStaffSession(e,userId){
 const v=randomHex();
 await e.DB.prepare('INSERT INTO staff_sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)').bind(await shaHex(v),userId,now()+STAFF_SESSION_MS,now()).run();
 return staffCookie(v,STAFF_SESSION_MS/1000);
}
/* 登录成功统一出口：签发顾客会话；账户已分配员工角色时同时签发员工会话。 */
async function loginResponse(e,ctx,account,status=200){
 const userId=webUserId(account.id);
 const token=await issueGuestSession(e,{id:userId,name:account.username,username:account.username});
 const cookies=[sessionCookie(token,GUEST_SESSION_MS/1000)];
 let staff=null;
 const member=await staffMemberFor(e,userId);
 if(member){cookies.push(await issueStaffSession(e,userId));staff={role:member.role}}
 await e.DB.prepare('UPDATE web_accounts SET last_login_at=? WHERE id=?').bind(now(),account.id).run();
 return respond(ctx.json,{ok:true,user:publicUser(account),staff},status,cookies);
}
async function fullAuthorityLeft(e,exceptUserId){
 const left=await e.DB.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE enabled=1 AND role IN ('owner','manager') AND user_id<>?").bind(exceptUserId).first();
 return left?left.n:0;
}

export async function webApi(r,e,ctx){
 const {json,bad,SITE}=ctx,p=new URL(r.url).pathname;
 if(!e.DB)return bad('database_unavailable',503);
 await ensureWebSchema(e);
 if(p==='/api/web/config'&&r.method==='GET')return json({registrationOpen:await registrationOpen(e)});
 if(r.method==='POST'&&r.headers.get('origin')!==SITE)return bad('origin',403);
 let x=null;
 if(r.method==='POST'){
  /* v98 缺陷1：logout 是无请求体 POST，r.json() 对空体必抛错 → 旧写法在
     到达 logout 处理前就 400，会话永不注销。改稳健解析：空体按 {} 处理
     （无参接口可达处理函数）；非空但非法 JSON 仍 400，各接口自身的参数
     校验（用户名/密码/布尔开关等）不放松。 */
  const text=await r.text().catch(()=>null);
  if(text===null)return bad('invalid_request');
  if(!text.trim())x={};
  else{try{x=JSON.parse(text)}catch{return bad('invalid_request')}}
 }

 if(p==='/api/web/register'&&r.method==='POST'){
  if(!await registrationOpen(e))return bad('registration_closed',403);
  /* v106 防刷号：index.js 已有同 IP 30 次/分钟的粗限；这里再加 20 次/小时/IP
     的慢速上限——正常注册测试（个位数/小时）不受影响，批量刷号会被截断。 */
  if(!await allow(e,'web_register_hour',clientIp(r),20,3600000))return bad('rate_limited',429);
  const username=typeof x?.username==='string'?x.username.trim():'';
  if(!validUsername(username))return bad('invalid_username');
  if(!validPassword(x?.password))return bad('invalid_password');
  const key=username.toLowerCase();
  const dup=await e.DB.prepare('SELECT id FROM web_accounts WHERE username_key=?').bind(key).first();
  if(dup)return bad('username_taken',409);
  const account={id:crypto.randomUUID(),username};
  try{
   await e.DB.prepare('INSERT INTO web_accounts(id,username,username_key,password_hash,enabled,created_at,last_login_at) VALUES (?,?,?,?,1,?,0)')
    .bind(account.id,username,key,await hashPassword(x.password),now()).run();
  }catch(err){if(String(err).includes('UNIQUE'))return bad('username_taken',409);throw err}
  return loginResponse(e,ctx,account,201);
 }

 if(p==='/api/web/login'&&r.method==='POST'){
  const username=typeof x?.username==='string'?x.username.trim():'';
  const key=username.toLowerCase();
  /* v106 登录爆破防护（按账号维度，补 index.js 只有同 IP 100 次/分钟粗限的缺口）：
     同一用户名 10 分钟内失败 15 次后，本窗口内拒绝一切该用户名的登录尝试
     （含正确密码），窗口结束自动恢复；成功登录清零。阈值取 15：真人输错 15 次
     极罕见，而在线爆破被压到 ≤90 次/小时/账号。计数对不存在的用户名同样进行，
     响应口径不变（统一 invalid_credentials），不产生新的枚举信号。 */
  if(username&&await recentCount(e,'web_login_fail',key,LOGIN_FAIL_WINDOW)>=LOGIN_FAIL_MAX)return bad('rate_limited',429);
  const account=username?await e.DB.prepare('SELECT * FROM web_accounts WHERE username_key=?').bind(key).first():null;
  /* 账号不存在与密码错误同口径，避免枚举；密码先验、停用后报，保证停用判定不被绕过。 */
  if(!account||!await verifyPassword(typeof x?.password==='string'?x.password:'',account.password_hash)){
   if(username)await noteCount(e,'web_login_fail',key,LOGIN_FAIL_WINDOW);
   return bad('invalid_credentials',401);
  }
  if(account.enabled!==1)return bad('account_disabled',403);
  await clearCount(e,'web_login_fail',key);
  return loginResponse(e,ctx,account);
 }

 if(p==='/api/web/logout'&&r.method==='POST'){
  try{await revokeGuestSession(r,e)}catch{}
  const v=(r.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('hp_staff_session='))?.slice('hp_staff_session='.length)||'';
  if(/^[0-9a-f]{64}$/.test(v))await e.DB.prepare('DELETE FROM staff_sessions WHERE token_hash=?').bind(await shaHex(v)).run().catch(()=>{});
  return respond(json,{ok:true},200,[sessionCookie('',0),staffCookie('',0)]);
 }

 /* ---- 管理端：仅全权账号（老板/店长同权，'staff' 能力域）。 ---- */
 if(p.startsWith('/api/web/admin/')){
  const staff=await staffSession(r,e);
  if(!staff)return bad('staff_login_required',401);
  if(!isFullAuthority(staff))return bad('staff_permission_denied',403);
  if(p==='/api/web/admin/accounts'&&r.method==='GET'){
   const rows=await e.DB.prepare(`SELECT a.id,a.username,a.enabled,a.created_at,a.last_login_at,
    m.role AS staff_role,m.enabled AS staff_enabled FROM web_accounts a
    LEFT JOIN staff_members m ON m.user_id=('web:'||a.id) ORDER BY a.created_at`).all();
   return json({registrationOpen:await registrationOpen(e),accounts:(rows.results||[]).map(a=>({
    id:a.id,username:a.username,enabled:a.enabled===1,created_at:a.created_at,last_login_at:a.last_login_at,
    staffRole:a.staff_role&&a.staff_enabled===1?a.staff_role:null}))});
  }
  if(p==='/api/web/admin/registration'&&r.method==='POST'){
   if(typeof x?.open!=='boolean')return bad('invalid_request');
   await setRegistrationOpen(e,x.open);
   await logAudit(e,{staff,module:'settings',entityType:'settings',entityId:'web_registration',objectLabel:'网页注册开关',action:'web_registration',field:'webRegistration',oldValue:!x.open,newValue:x.open});
   return json({ok:true,registrationOpen:x.open});
  }
  if(p==='/api/web/admin/role'&&r.method==='POST'){
   const account=typeof x?.id==='string'?await e.DB.prepare('SELECT * FROM web_accounts WHERE id=?').bind(x.id).first():null;
   if(!account)return bad('not_found',404);
   const role=x?.role===null||x?.role==='customer'?null:x?.role;
   if(role!==null&&!STAFF_ROLES.includes(role))return bad('invalid_role');
   const userId=webUserId(account.id);
   const existing=await staffMemberFor(e,userId);
   /* 全权不变量（与员工管理同口径）：不得把最后一个启用的全权账号降为非全权。 */
   if(existing&&['owner','manager'].includes(existing.role)&&!(role&&['owner','manager'].includes(role))
    &&await fullAuthorityLeft(e,userId)<1)return bad('last_owner',409);
   if(role===null){
    await e.DB.prepare('DELETE FROM staff_members WHERE user_id=?').bind(userId).run();
   }else{
    await e.DB.prepare(`INSERT INTO staff_members(user_id,role,enabled,label,telegram_name,telegram_username,added_by,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,label=excluded.label,enabled=excluded.enabled,updated_at=excluded.updated_at`)
     .bind(userId,role,account.enabled===1?1:0,account.username,account.username,'',staff.id,now(),now()).run();
   }
   /* 角色变化后旧员工会话作废（与员工管理同口径）。 */
   await e.DB.prepare('DELETE FROM staff_sessions WHERE user_id=?').bind(userId).run();
   await logAudit(e,{staff,module:'staff',entityType:'web_account',entityId:account.id,objectLabel:account.username,action:'web_role',field:'role',oldValue:existing?.role??null,newValue:role});
   return json({ok:true,staffRole:role});
  }
  if(p==='/api/web/admin/enabled'&&r.method==='POST'){
   const account=typeof x?.id==='string'?await e.DB.prepare('SELECT * FROM web_accounts WHERE id=?').bind(x.id).first():null;
   if(!account)return bad('not_found',404);
   if(typeof x?.enabled!=='boolean')return bad('invalid_request');
   const userId=webUserId(account.id);
   const existing=await staffMemberFor(e,userId);
   if(!x.enabled&&existing&&['owner','manager'].includes(existing.role)&&await fullAuthorityLeft(e,userId)<1)return bad('last_owner',409);
   await e.DB.prepare('UPDATE web_accounts SET enabled=? WHERE id=?').bind(x.enabled?1:0,account.id).run();
   await e.DB.prepare('UPDATE staff_members SET enabled=?,updated_at=? WHERE user_id=?').bind(x.enabled?1:0,now(),userId).run();
   if(!x.enabled){
    /* 停用即失效：顾客与员工现有会话一并删除（session() 另有 enabled 校验兜底）。 */
    await e.DB.prepare('DELETE FROM guest_sessions WHERE user_id=?').bind(userId).run();
    await e.DB.prepare('DELETE FROM staff_sessions WHERE user_id=?').bind(userId).run();
   }
   await logAudit(e,{staff,module:'staff',entityType:'web_account',entityId:account.id,objectLabel:account.username,action:'web_enabled',field:'enabled',oldValue:account.enabled===1,newValue:x.enabled});
   return json({ok:true,enabled:x.enabled});
  }
  return bad('not_found',404);
 }
 return bad('not_found',404);
}
