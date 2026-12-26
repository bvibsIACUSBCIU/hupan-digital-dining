const channel=e=>/^@[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(e.TELEGRAM_CHANNEL||'')?e.TELEGRAM_CHANNEL:null;
const ROLES=['manager','cashier','kitchen','marketing'];
const STAFF_ROLES=['owner',...ROLES];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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
const browserCookie=(v,age)=>setCookie('hp_staff_challenge',v,age);
const rolePermissions={
 owner:['operations','manage_orders','manage_reservations','financial_view','alerts','marketing','staff'],
 manager:['operations','manage_orders','manage_reservations','financial_view','alerts'],
 cashier:['operations','financial_view','alerts'],
 kitchen:['kitchen'],
 marketing:['marketing']
};
export const permitted=(staff,permission)=>!!staff&&rolePermissions[staff.role]?.includes(permission)===true;
export async function staffSession(r,e){
 if(!e.DB)return null;const v=cookie(r,'hp_staff_session');if(!/^[0-9a-f]{64}$/.test(v))return null;
 const u=await e.DB.prepare("SELECT staff_members.user_id AS id,staff_members.role,staff_members.label,staff_members.telegram_name AS name,staff_members.telegram_username AS username FROM staff_sessions JOIN staff_members ON staff_members.user_id=staff_sessions.user_id WHERE token_hash=? AND expires_at>? AND enabled=1").bind(await hash(v),now()).first();
 return u&&STAFF_ROLES.includes(u.role)?u:null;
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
async function bootstrapOwner(e,tg,from){
 const id=String(from.id);const old=await findMember(e,id);if(old)return old;
 if(!await mayOpenStaff(e,tg,id))return null;
 // One-time first owner. A channel posting administrator can never claim this.
 const res=await e.DB.prepare("INSERT OR IGNORE INTO staff_members(user_id,role,enabled,label,telegram_name,telegram_username,added_by,created_at,updated_at) SELECT ?,'owner',1,'Restaurant owner',?,?,?, ?,? WHERE NOT EXISTS (SELECT 1 FROM staff_members WHERE role='owner')").bind(id,clean((from.first_name||'')+' '+(from.last_name||''),120),clean(from.username,64),id,now(),now()).run();
 if(res.meta?.changes===1)await log(e,id,'bootstrap_owner',id);
 return findMember(e,id)
}
async function getChallenge(r,e){
 const [id,v]=cookie(r,'hp_staff_challenge').split('.');
 if(!UUID.test(id||'')||!v||!/^[0-9a-f]{64}$/.test(v))return null;
 return e.DB.prepare('SELECT * FROM staff_challenges WHERE id=? AND browser_hash=? AND expires_at>?').bind(id,await hash(v),now()).first()
}
export async function staffApi(r,e,ctx){
 const {json,bad,SITE}=ctx,p=new URL(r.url).pathname;
 if(!e.DB)return bad('database_unavailable',503);
 if(r.method==='POST'&&r.headers.get('origin')!==SITE)return bad('origin',403);
 if(p==='/api/staff/challenge'&&r.method==='POST'){
  const id=crypto.randomUUID(),v=token(),code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0'),expires=now()+5*60*1000;
  // Remove expired temporary credentials; live sessions/approvals remain intact.
  await e.DB.prepare('DELETE FROM staff_challenges WHERE expires_at<?').bind(now()-60*60*1000).run();
  await e.DB.prepare('INSERT INTO staff_challenges(id,browser_hash,code,expires_at,created_at) VALUES (?,?,?,?,?)').bind(id,await hash(v),code,expires,now()).run();
  return json({code,expires_at:expires,url:'https://t.me/'+e.TELEGRAM_BOT_USERNAME.replace(/^@/,'')+'?start=staff_'+id},201,{'set-cookie':browserCookie(id+'.'+v,300)})
 }
 if(p==='/api/staff/poll'&&r.method==='POST'){
  const c=await getChallenge(r,e);if(!c)return bad('challenge_expired',410);
  if(c.state==='pending')return json({approved:false});
  if(c.state!=='approved'||!c.user_id)return bad('challenge_closed',409);
  const member=await findMember(e,c.user_id);if(!member)return bad('staff_not_authorized',403);
  const res=await e.DB.prepare("UPDATE staff_challenges SET state='consumed' WHERE id=? AND state='approved' AND expires_at>?").bind(c.id,now()).run();
  if(res.meta?.changes!==1)return bad('challenge_closed',409);
  const v=token();await e.DB.prepare('INSERT INTO staff_sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)').bind(await hash(v),member.user_id,now()+12*3600000,now()).run();
  await log(e,member.user_id,'login',member.user_id);
  return json({approved:true,role:member.role},200,{'set-cookie':sessionCookie(v,43200)})
 }
 if(p==='/api/staff/logout'&&r.method==='POST'){
  const v=cookie(r,'hp_staff_session');if(/^[0-9a-f]{64}$/.test(v))await e.DB.prepare('DELETE FROM staff_sessions WHERE token_hash=?').bind(await hash(v)).run();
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
  if(!TELEGRAM_ID.test(id)||!Number.isSafeInteger(Number(id))||!ROLES.includes(role)||!label||id===staff.id)return bad('invalid_staff');
  const existing=await e.DB.prepare('SELECT role FROM staff_members WHERE user_id=?').bind(id).first();if(existing?.role==='owner')return bad('owner_protected',403);
  await e.DB.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET role=excluded.role,label=excluded.label,enabled=1,updated_at=excluded.updated_at WHERE staff_members.role!='owner'").bind(id,role,label,staff.id,now(),now()).run();
  await log(e,staff.id,existing?'staff_update':'staff_add',id+' '+role);return json({ok:true})
 }
 if(p==='/api/staff/disable'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  const id=String(x.id||'');if(!TELEGRAM_ID.test(id)||id===staff.id)return bad('invalid_staff');
  const res=await e.DB.prepare("UPDATE staff_members SET enabled=0,updated_at=? WHERE user_id=? AND role!='owner' AND enabled=1").bind(now(),id).run();if(res.meta?.changes!==1)return bad('not_found',404);
  await e.DB.prepare('DELETE FROM staff_sessions WHERE user_id=?').bind(id).run();
  await log(e,staff.id,'staff_disable',id);return json({ok:true})
 }
 return bad('not_found',404);
}
export async function staffBotStart(e,ctx,m,id){
 const {tg}=ctx;
 if(!UUID.test(id)||!m?.from||!e.DB)return false;
 const c=await e.DB.prepare("SELECT id,code FROM staff_challenges WHERE id=? AND state='pending' AND expires_at>?").bind(id,now()).first();
 if(!c){await tg(e,'sendMessage',{chat_id:m.chat.id,text:'登录请求已过期，请在后台重新生成。 / Login request expired.'});return true}
 if(!await mayOpenStaff(e,tg,m.from.id)){await tg(e,'sendMessage',{chat_id:m.chat.id,text:'此账号尚未获得湖畔员工权限，请联系餐厅负责人。 / This account has not been authorized by the restaurant owner.'});return true}
 await tg(e,'sendMessage',{chat_id:m.chat.id,text:'湖畔员工后台登录验证 / Hu Pan staff login\n\n校验码 / Verification code: '+c.code+'\n\n仅在你本人刚才发起电脑或网页后台登录、且两边校验码相同时批准。否则请拒绝。\nApprove only if you personally started this browser login and the codes match. Never approve someone else’s request.',reply_markup:{inline_keyboard:[[{text:'批准登录 · Approve',callback_data:'hp_allow:'+id},{text:'拒绝 · Deny',callback_data:'hp_deny:'+id}]]}});return true
}
export async function staffBotCallback(e,ctx,q){
 const {tg}=ctx;if(typeof q?.data!=='string'||!q.data.startsWith('hp_'))return false;
 const [action,id]=q.data.split(':');
 if(!['hp_allow','hp_deny'].includes(action)||!UUID.test(id||'')||q.message?.chat?.type!=='private'||q.message.chat.id!==q.from.id||!e.DB)return false;
 const answer=async(text)=>tg(e,'answerCallbackQuery',{callback_query_id:q.id,text,show_alert:true});
 const c=await e.DB.prepare("SELECT * FROM staff_challenges WHERE id=? AND state='pending' AND expires_at>?").bind(id,now()).first();
 if(!c){await answer('请求已过期或已处理 / Request closed');return true}
 if(!await mayOpenStaff(e,tg,q.from.id)){await answer('未授权 / Not authorized');return true}
 if(action==='hp_deny'){
  await e.DB.prepare("UPDATE staff_challenges SET state='denied' WHERE id=? AND state='pending'").bind(id).run();await answer('已拒绝 / Denied');return true
 }
 const member=await bootstrapOwner(e,tg,q.from);if(!member){await answer('未授权 / Not authorized');return true}
 await e.DB.prepare("UPDATE staff_members SET telegram_name=?,telegram_username=?,updated_at=? WHERE user_id=?").bind(clean((q.from.first_name||'')+' '+(q.from.last_name||''),120),clean(q.from.username,64),now(),member.user_id).run();
 const res=await e.DB.prepare("UPDATE staff_challenges SET state='approved',user_id=? WHERE id=? AND state='pending' AND expires_at>?").bind(member.user_id,id,now()).run();
 await answer(res.meta?.changes===1?'已批准，请回到后台 / Approved. Return to browser.':'请求已关闭 / Request closed');
 return true
}
