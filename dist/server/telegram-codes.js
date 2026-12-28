import {hashToken} from './guest-access.js';
import {allow,clientIp} from './platform.js';

// Only the authenticated bot webhook can issue a code. No browser approval links.
const alphabet='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const digest=(portal,code)=>hashToken('hupan-login-v1/'+portal+'/'+code);

export async function sendLoginCode(e,ctx,m,portal){
 const id=String(m.from?.id);
 if(!/^[1-9]\d{0,15}$/.test(id)||m.from.is_bot||m.chat?.type!=='private'||String(m.chat.id)!==id)return;
 if(!await allow(e,'tg_code_issue',id,5,60000))return;
 const staff=portal==='staff';
 const code=Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>alphabet[n&31]).join('');
 const now=Date.now();
 await e.DB.prepare('DELETE FROM telegram_login_codes WHERE expires_at<=?').bind(now).run();
 await e.DB.prepare(`INSERT INTO telegram_login_codes(user_id,portal,digest,name,username,expires_at)
  VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,portal) DO UPDATE SET digest=excluded.digest,
  name=excluded.name,username=excluded.username,expires_at=excluded.expires_at`)
  .bind(id,portal,await digest(portal,code),[m.from.first_name,m.from.last_name].filter(Boolean).join(' ').slice(0,120),
   String(m.from.username||'').slice(0,64),now+180000).run();
 const host=new URL(ctx.SITE).hostname;
 const sent=await ctx.tg(e,'sendMessage',{chat_id:m.chat.id,parse_mode:'HTML',
  text:(staff?'湖畔员工登录 · Staff sign-in':'湖畔顾客登录 · Guest sign-in')+'\n<code>'+code+'</code>\n'+
   '3 分钟有效。仅在您自己打开的 '+host+' 输入，切勿发给任何人。非本人操作请忽略。\nValid for 3 minutes. Enter only on '+host+'. Never share this code.'});
 return !!sent;
}

export async function redeemCode(r,e,portal,raw){
 if(typeof raw!=='string'||raw.length>32||!e.DB)return null;
 const code=raw.replace(/[\s-]/g,'').toUpperCase();
 if(code.length!==12||![...code].every(c=>alphabet.includes(c)))return null;
 if(!await allow(e,'tg_code_redeem_'+portal,clientIp(r),portal==='staff'?15:100,60000))return null;
 // Concurrent requests cannot both consume the same code.
 return e.DB.prepare(`DELETE FROM telegram_login_codes WHERE digest=? AND portal=? AND expires_at>?
  RETURNING user_id AS id,name,username`).bind(await digest(portal,code),portal,Date.now()).first();
}
