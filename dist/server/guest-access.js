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
