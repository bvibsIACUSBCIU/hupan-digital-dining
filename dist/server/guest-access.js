// 顾客身份认证：Telegram 小程序 initData、浏览器 Telegram 登录组件、服务端可撤销会话。
const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const sha=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s)));
const hmac=async(key,msg)=>new Uint8Array(await crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']),enc.encode(msg)));
const randomHex=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
export function same(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
const clean=s=>String(s??'').trim();
const tokenId=x=>/^[1-9][0-9]{0,15}$/.test(String(x))&&Number.isSafeInteger(Number(x));
export const GUEST_SESSION_MS=7*24*3600*1000;
export const STAFF_SESSION_MS=12*3600*1000;

// Mini App 的 initData：HMAC 键为 HMAC_SHA256("WebAppData", bot_token)。
export async function verifyInit(data,token){
 if(typeof data!=='string'||!data||data.length>12000)return null;
 const p=new URLSearchParams(data), hash=p.get('hash'), date=Number(p.get('auth_date')), now=Math.floor(Date.now()/1000);
 if(!hash||!Number.isSafeInteger(date)||date>now+60||now-date>300||new Set([...p.keys()]).size!==[...p.keys()].length)return null;
 const canonical=[...p.entries()].filter(([k])=>k!=='hash').sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
 const key=await hmac(enc.encode('WebAppData'),token);
 if(!same(hex(await hmac(key,canonical)),hash))return null;
 try{const u=JSON.parse(p.get('user'));if(!Number.isSafeInteger(u.id)||u.id<=0)return null;return {id:String(u.id),name:(clean(u.first_name)+' '+clean(u.last_name)).trim().slice(0,120),username:clean(u.username).slice(0,64)}}catch{return null}
}

// 浏览器 Telegram 登录组件（旧版 iframe）：校验 hash = HMAC_SHA256(data_check_string, SHA256(bot_token))。
const WIDGET_FIELDS=new Set(['id','first_name','last_name','username','photo_url','auth_date','hash']);
export async function verifyWidget(raw,token,maxAgeSec=300){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const keys=Object.keys(raw);if(!keys.includes('hash')||keys.length>WIDGET_FIELDS.size||keys.some(k=>!WIDGET_FIELDS.has(k)))return null;
 const fields={};for(const k of keys){const v=raw[k];if(typeof v!=='string'&&typeof v!=='number')return null;fields[k]=String(v)}
 const hash=fields.hash;if(!/^[0-9a-f]{64}$/.test(hash)||!tokenId(fields.id))return null;
 const date=Number(fields.auth_date),now=Math.floor(Date.now()/1000);
 if(!Number.isInteger(date)||date>now+60||now-date>maxAgeSec)return null;
 const canonical=Object.keys(fields).filter(k=>k!=='hash'&&fields[k]!=='').sort().map(k=>k+'='+fields[k]).join('\n');
 if(!same(hex(await hmac(await sha(token),canonical)),hash))return null;
 return {id:fields.id,name:(clean(fields.first_name)+' '+clean(fields.last_name)).trim().slice(0,120),username:clean(fields.username).slice(0,64)};
}

export const hashToken=async t=>hex(await sha(t));
export function sessionToken(r,key='hp_tg'){const v=(r.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(key+'='))?.slice(key.length+1)||'';return /^[0-9a-f]{64}$/.test(v)?v:null}
export function sessionCookie(value,age,key='hp_tg'){return key+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age}

// 登录：更新或建立账号，写入服务端会话，返回 Cookie 值和账号信息。
export async function issueGuestSession(e,user,ttl=GUEST_SESSION_MS){
 const token=randomHex(),ts=Date.now();
 await e.DB.prepare('INSERT INTO guest_accounts(user_id,name,username,created_at,last_login_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET name=excluded.name,username=excluded.username,last_login_at=excluded.last_login_at').bind(user.id,user.name,user.username,ts,ts).run();
 await e.DB.prepare('INSERT INTO guest_sessions(token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)').bind(await hashToken(token),user.id,ts,ts+ttl).run();
 return token;
}
export async function guestSession(r,e){
 if(!e.DB)return null;
 const t=sessionToken(r);if(!t)return null;
 try{
  const u=await e.DB.prepare('SELECT a.user_id AS id,a.name,a.username FROM guest_sessions s JOIN guest_accounts a ON a.user_id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').bind(await hashToken(t),Date.now()).first();
  return u?{id:u.id,name:u.name,username:u.username}:null;
 }catch{return null}
}
export async function revokeGuestSession(r,e){
 const t=sessionToken(r);if(!t||!e.DB)return;
 await e.DB.prepare('DELETE FROM guest_sessions WHERE token_hash=?').bind(await hashToken(t)).run();
}
export async function pruneGuestSessions(e){
 if(!e.DB)return;try{await e.DB.prepare('DELETE FROM guest_sessions WHERE expires_at<?').bind(Date.now()-86400000).run()}catch{}
}

/* ---- 公共 iPad 桌客凭证（table_guest）：员工开台后发行，限本次用餐（dining_id）。
   凭证只是「这一桌这一餐」的短期钥匙：不含顾客身份、不继承员工会话或上一桌数据；
   清台（dining_id 变更/清空）、撤销或过期后立即失效。同一 dining 同时只保留一张有效凭证，
   重新发行即作废旧凭证。A/B 通过 resolveTableGuest 消费，勿以桌号本身冒充身份。 ---- */
export const TABLE_GUEST_MS=4*3600*1000;
export const TABLE_GUEST_COOKIE='hp_table_guest';
export async function issueTableGuest(e,{tableId,issuedBy,ttlMs=TABLE_GUEST_MS}={}){
 if(!e?.DB)return null;
 const t=await e.DB.prepare('SELECT id,dining_id FROM dining_tables WHERE id=? AND enabled=1').bind(String(tableId||'')).first().catch(()=>null);
 if(!t?.dining_id)return null;
 const ts=Date.now();
 await e.DB.prepare('UPDATE table_guest_sessions SET revoked_at=? WHERE dining_id=? AND revoked_at IS NULL').bind(ts,t.dining_id).run();
 const token=randomHex();
 await e.DB.prepare('INSERT INTO table_guest_sessions(token_hash,table_id,dining_id,issued_by,created_at,expires_at) VALUES (?,?,?,?,?,?)')
  .bind(await hashToken(token),t.id,t.dining_id,String(issuedBy||''),ts,ts+Math.max(60000,Number(ttlMs)||TABLE_GUEST_MS)).run();
 return {token,table_id:t.id,dining_id:t.dining_id,expires_at:ts+Math.max(60000,Number(ttlMs)||TABLE_GUEST_MS)};
}
export async function resolveTableGuest(e,token){
 if(!e?.DB||typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))return null;
 const s=await e.DB.prepare('SELECT table_id,dining_id,expires_at FROM table_guest_sessions WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?')
  .bind(await hashToken(token),Date.now()).first().catch(()=>null);
 if(!s)return null;
 const t=await e.DB.prepare('SELECT dining_id,enabled FROM dining_tables WHERE id=?').bind(s.table_id).first().catch(()=>null);
 if(!t||t.enabled!==1||t.dining_id!==s.dining_id)return null; /* 已清台/换餐/停用 → 失效 */
 return {kind:'table_guest',table_id:s.table_id,dining_id:s.dining_id,expires_at:s.expires_at};
}
export async function tableGuestFromRequest(r,e){
 const header=r.headers.get('x-hp-table-guest');
 const token=header&&/^[0-9a-f]{64}$/.test(header)?header:sessionToken(r,TABLE_GUEST_COOKIE);
 return token?resolveTableGuest(e,token):null;
}
export async function revokeTableGuests(e,{diningId,tableId}={}){
 if(!e?.DB)return 0;
 const where=diningId?'dining_id=?':tableId?'table_id=?':null;
 if(!where)return 0;
 const res=await e.DB.prepare('UPDATE table_guest_sessions SET revoked_at=? WHERE '+where+' AND revoked_at IS NULL')
  .bind(Date.now(),String(diningId||tableId)).run().catch(()=>null);
 return res?.meta?.changes||0;
}
export async function listTableGuests(e,tableId){
 if(!e?.DB)return [];
 const rows=await e.DB.prepare(`SELECT table_id,dining_id,issued_by,created_at,expires_at,revoked_at FROM table_guest_sessions
  WHERE table_id=? ORDER BY created_at DESC LIMIT 20`).bind(String(tableId||'')).all().catch(()=>({results:[]}));
 return (rows.results||[]).map(s=>({...s,active:!s.revoked_at&&s.expires_at>Date.now()}));
}
