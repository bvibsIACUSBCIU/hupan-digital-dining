import {loyaltyApi} from './loyalty.js';
import {launchApi} from './launch.js';
import {knowledgeApi} from './qing-knowledge.js';
import {qingApi,qingAsk} from './qing-ai.js';
import {sandboxPayments} from './sandbox-payments.js';
import {staffApi,staffSession,staffBotStart,staffBotCallback,mayOpenStaff,permitted} from './staff.js';
import {operations} from './operations.js';
import {channel,channelAccess,channelStatus,marketing,publishNavigation} from './marketing.js';
const enc=new TextEncoder(),dec=new TextDecoder();
const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...extra}});
const bad=(code,status=400)=>json({ok:false,error:code},status);
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const mac=async(key,msg)=>crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',typeof key==='string'?enc.encode(key):key,{name:'HMAC',hash:'SHA-256'},false,['sign']),enc.encode(msg));
function same(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
const configured=e=>!!(e.TELEGRAM_BOT_TOKEN&&e.TELEGRAM_BOT_USERNAME&&e.TELEGRAM_WEBHOOK_SECRET);
const cookie=(value,age)=>'hp_tg='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age;
async function verifyInit(data,token){
 if(typeof data!=='string'||!data||data.length>12000)return null;
 const p=new URLSearchParams(data), hash=p.get('hash'), date=Number(p.get('auth_date')), now=Math.floor(Date.now()/1000);
 if(!hash||!Number.isSafeInteger(date)||date>now+60||now-date>300||new Set([...p.keys()]).size!==[...p.keys()].length)return null;
 const canonical=[...p.entries()].filter(([k])=>k!=='hash').sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
 if(!same(hex(await mac(await mac('WebAppData',token),canonical)),hash))return null;
 try{const u=JSON.parse(p.get('user'));if(!Number.isSafeInteger(u.id)||u.id<=0)return null;return {id:String(u.id),name:String(u.first_name||'')+' '+String(u.last_name||''),username:String(u.username||'')}}catch{return null}
}
async function sessionKey(e){return mac(e.TELEGRAM_BOT_TOKEN,'hu-pan/session/v1')}
async function issue(e,u){const p=b64(enc.encode(JSON.stringify({...u,name:u.name.trim().slice(0,120),username:u.username.slice(0,64),exp:Math.floor(Date.now()/1000)+86400})));return p+'.'+b64(await mac(await sessionKey(e),p))}
async function session(r,e){if(!configured(e))return null;try{const raw=(r.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('hp_tg='))?.slice(6);if(!raw||raw.length>3000)return null;const [p,s]=raw.split('.');if(!same(s,b64(await mac(await sessionKey(e),p))))return null;const u=JSON.parse(dec.decode(unb64(p)));if(u.exp<=Date.now()/1000)return null;return {id:u.id,name:u.name,username:u.username}}catch{return null}}
async function tg(e,method,body={}){try{const r=await fetch('https://api.telegram.org/bot'+e.TELEGRAM_BOT_TOKEN+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const j=await r.json();return j.ok?j.result:null}catch{return null}}
async function handler(r,e,execution){
 const SITE=typeof e.SITE==='string'?e.SITE.replace(/\/$/,''):'';
 if(!SITE)return bad('site_not_configured',503);
 const menuButtons=[[{text:'Open Hu Pan · 打开湖畔',web_app:{url:SITE+'/?from=tg'}}],[{text:'Menu · 菜单',web_app:{url:SITE+'/?from=tg&view=menu'}},{text:'Reserve · 订位',web_app:{url:SITE+'/?from=tg&view=reserve'}}],[{text:'Qingci · 青瓷管家',web_app:{url:SITE+'/?from=tg&view=ai'}}]];
 const u=new URL(r.url),p=u.pathname;
 if(p.startsWith('/api/operations/loyalty')||['/api/commerce/loyalty','/api/commerce/coupon','/api/commerce/review'].includes(p))return loyaltyApi(r,e,{json,bad,session,staffSession,SITE});
 if(p.startsWith('/api/operations/launch/')||['/api/commerce/catalog','/api/commerce/availability','/api/commerce/product-image','/api/commerce/profile'].includes(p))return launchApi(r,e,{json,bad,session,staffSession,SITE});
 if(p.startsWith('/api/qingci/')||p==='/api/operations/qing-usage')return qingApi(r,e,{json,bad,session,staffSession,SITE});
 if(p==='/api/operations/knowledge'||p.startsWith('/api/operations/knowledge/'))return knowledgeApi(r,e,{json,bad,staffSession,SITE});
 if(p.startsWith('/api/staff/'))return staffApi(r,e,{json,bad,tg,SITE});
 if(p.startsWith('/api/commerce/sandbox-')||p==='/api/operations/sandbox-payments')return sandboxPayments(r,e,{json,bad,tg,session,staffSession,SITE,waitUntil:execution?.waitUntil?.bind(execution)});
 if(p.startsWith('/api/commerce/')||p.startsWith('/api/operations/'))return operations(r,e,{json,bad,tg,session,staffSession,SITE,waitUntil:execution?.waitUntil?.bind(execution)});
 if(p.startsWith('/api/marketing/'))return marketing(r,e,{json,bad,tg,staffSession,SITE});
 if(p==='/api/telegram/config'&&r.method==='GET')return json({configured:configured(e),username:configured(e)?e.TELEGRAM_BOT_USERNAME.replace(/^@/,''):null,channel:channel(e)});
 if(p==='/api/telegram/session'&&r.method==='GET')return json({user:await session(r,e)});
 if(p==='/api/telegram/logout'&&r.method==='POST'){if(r.headers.get('origin')!==SITE)return bad('origin',403);return json({ok:true},200,{'set-cookie':cookie('',0)})}
 if(p==='/api/telegram/login'&&r.method==='POST'){
  if(!configured(e))return bad('not_configured',503);
  if(r.headers.get('origin')!==SITE)return bad('origin',403);
  try{const {initData}=await r.json(),user=await verifyInit(initData,e.TELEGRAM_BOT_TOKEN);if(!user)return bad('invalid_or_expired_data',401);return json({user},200,{'set-cookie':cookie(await issue(e,user),86400)})}catch{return bad('invalid_request')}
 }
 if(p==='/api/telegram/navigation'&&r.method==='POST'){
  if(!configured(e)||!e.TELEGRAM_SETUP_SECRET)return bad('not_configured',503);
  if(!same(r.headers.get('authorization'),'Bearer '+e.TELEGRAM_SETUP_SECRET))return bad('unauthorized',401);
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  if(x.confirm!==true)return bad('confirmation_required');
  return publishNavigation(e,{json,bad,tg,SITE});
 }
 if(p==='/api/telegram/setup'&&r.method==='POST'){
  if(!configured(e)||!e.TELEGRAM_SETUP_SECRET)return bad('not_configured',503);
  if(!same(r.headers.get('authorization'),'Bearer '+e.TELEGRAM_SETUP_SECRET))return bad('unauthorized',401);
  const bot=await tg(e,'getMe');
  if(!bot||bot.username?.toLowerCase()!==e.TELEGRAM_BOT_USERNAME.replace(/^@/,'').toLowerCase())return bad('bot_verification_failed',502);
  const webhook=await tg(e,'setWebhook',{url:SITE+'/api/telegram/webhook',secret_token:e.TELEGRAM_WEBHOOK_SECRET,allowed_updates:['message','callback_query'],drop_pending_updates:false});
  const menu=await tg(e,'setChatMenuButton',{menu_button:{type:'web_app',text:'Hu Pan 湖畔',web_app:{url:SITE+'/?from=tg'}}});
  const commands=await tg(e,'setMyCommands',{commands:[{command:'start',description:'Welcome to Hu Pan · 欢迎来到湖畔'},{command:'menu',description:'Explore the menu · 浏览菜单'},{command:'reserve',description:'Reserve a table · 预约'},{command:'qingci',description:'Dining concierge · 青瓷管家'},{command:'help',description:'Help · 帮助'}]});
  const info=await tg(e,'getWebhookInfo');
  return json({ok:!!(webhook&&menu&&commands&&info?.url===SITE+'/api/telegram/webhook'),username:bot.username,webhook:info?.url===SITE+'/api/telegram/webhook',menu:!!menu,commands:!!commands,pending:info?.pending_update_count??null,channel:await channelStatus(e,tg)});
 }
 if(p==='/api/telegram/webhook'&&r.method==='POST'){
  if(!configured(e))return bad('not_configured',503);
  if(!same(r.headers.get('X-Telegram-Bot-Api-Secret-Token'),e.TELEGRAM_WEBHOOK_SECRET))return bad('unauthorized',401);
  let payload;try{payload=await r.json()}catch{return bad('invalid_request')}
  if(payload.callback_query){await staffBotCallback(e,{tg},payload.callback_query);return json({ok:true})}
  const m=payload.message;if(m?.chat?.type!=='private'||typeof m.text!=='string')return json({ok:true});
  const cmd=m.text.trim().split(/\s/)[0].split('@')[0].toLowerCase();
  const arg=m.text.trim().split(/\s+/)[1]||'';
  if(cmd==='/start'&&arg.startsWith('staff_')){await staffBotStart(e,{tg},m,arg.slice(6));return json({ok:true})}
  if(cmd==='/whoami'){const sent=await tg(e,'sendMessage',{chat_id:m.chat.id,text:'Your Telegram user ID / 你的 Telegram 用户 ID: '+String(m.from.id)+'\n仅在餐厅负责人需要授权员工账号时提供。'});return sent?json({ok:true}):bad('delivery_failed',502)}
  if(cmd==='/admin'){
   if(!await mayOpenStaff(e,tg,m.from?.id)){await tg(e,'sendMessage',{chat_id:m.chat.id,text:'员工后台仅限老板授权的账号使用。 / Staff access is restricted.'});return json({ok:true})}
   const sent=await tg(e,'sendMessage',{chat_id:m.chat.id,text:'Hu Pan · Staff Portal / 湖畔员工登录。请在独立网页发起验证。',reply_markup:{inline_keyboard:[[{text:'Staff login · 员工登录',url:SITE+'/staff-login'}]]}});
   return sent?json({ok:true}):bad('delivery_failed',502);
  }
  if(!cmd.startsWith('/')&&m.from?.id){
   const work=async()=>{const a=await qingAsk(e,m.from,'telegram',m.text,[],'tg-'+String(payload.update_id));if(a.error==='ai_duplicate')return;await tg(e,'sendMessage',{chat_id:m.chat.id,text:a.reply||(a.error==='ai_limit'?'今日智能问答额度已用完，请明日再试或使用菜单。 / Daily AI limit reached. Please try tomorrow or open the menu.':'青瓷暂时无法连接，请稍后再试。 / Qingci is temporarily unavailable. Please try again later.'),reply_markup:{inline_keyboard:menuButtons}})};
   if(execution?.waitUntil){execution.waitUntil(work());return json({ok:true})}await work();return json({ok:true});
  }
  if(!['/start','/menu','/reserve','/qingci','/help'].includes(cmd))return json({ok:true});
  const zh=(m.from?.language_code||'').startsWith('zh');
  const copy=cmd==='/qingci'?(zh?'您好，我是青瓷。直接发送您的用餐问题，或打开小程序。':'Hello, I am Qingci. Send me your dining question, or open the Mini App.'):zh?'欢迎来到湖畔。探索东方美食与日本料理、下午茶及青瓷文化。点击下方入口浏览菜单或预约体验。':'Welcome to Hu Pan, where the East meets the world. Explore Chinese and Japanese cuisine, afternoon tea and porcelain culture. Open the dining experience below.';
  const order={'/menu':1,'/reserve':1,'/qingci':2}[cmd];const rows=order?[menuButtons[order],...menuButtons.filter((_,i)=>i!==order)]:[...menuButtons];
  if(channel(e))rows.push([{text:'Official channel · 官方频道',url:'https://t.me/'+channel(e).slice(1)}]);
  const result=await tg(e,'sendMessage',{chat_id:m.chat.id,text:copy,reply_markup:{inline_keyboard:rows}});
  return result?json({ok:true}):bad('delivery_failed',502);
 }
 if(p.startsWith('/api/telegram/'))return bad('not_found',404);
 if(!e.ASSETS)return new Response('Site assets unavailable',{status:503});
 return e.ASSETS.fetch(r);
}
export default {async fetch(r,e,execution){try{return await handler(r,e,execution)}catch{return bad('request_failed',500)}}};
export {verifyInit,handler};
