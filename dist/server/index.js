import {sendLoginCode,redeemCode} from './telegram-codes.js';
import {overdueAlerts,handlePrefCallback,staffPrefs,prefsKeyboard,prefsText} from './notifications.js';
import {changeOrder} from './service.js';
import {changeReservation} from './schedule.js';
import {deliveryApi} from './delivery.js';
import {tablesApi} from './tables.js';
import {scheduleApi} from './schedule.js';
import {settlementApi,financeApi} from './settlement.js';
import {loyaltyApi} from './loyalty.js';
import {launchApi,printedCatalog,publicCatalog} from './launch.js';
import {knowledgeApi} from './qing-knowledge.js';
import {qingApi,consult,telegramReply} from './qing-ai.js';
import {sandboxPayments} from './sandbox-payments.js';
import {staffApi,staffSession,mayOpenStaff,permitted} from './staff.js';
import {operations} from './operations.js';
import {auditApi} from './audit.js';
import {channel,channelAccess,channelStatus,marketing,publishNavigation} from './marketing.js';
import {allow,clientIp,logLine,newRequestId,pruneRateLimits,secure} from './platform.js';
import {verifyInit,verifyWidget,issueGuestSession,guestSession,revokeGuestSession,pruneGuestSessions,sessionCookie,GUEST_SESSION_MS,tableGuestFromRequest} from './guest-access.js';
import {brandApi} from './brand.js';
import {webApi,webAccountActive,isWebUserId} from './web-accounts.js';
const enc=new TextEncoder(),dec=new TextDecoder();
const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...extra}});
const bad=(code,status=400)=>json({ok:false,error:code},status);
/* 顾客端干净路由：每个视图一个可直达/可分享的路径，全部由同一个 SPA 入口
   承接（guestApp 按路径无关地取根文档，再由前端按 pathname 定位视图）。
   与管理端独立页面（/tables、/reservations 等）不重名。 */
const CUSTOMER_ROUTES=new Set(['/menu','/reserve','/qingci','/account','/cart','/checkout','/orders']);
async function guestApp(r,e){
 // Static HTML validators cannot validate the live catalog inserted into the page.
 // 干净路由本身没有对应静态文件，统一取根文档资产。
 const asset=await e.ASSETS.fetch(new Request(new URL('/',r.url)));
 if(asset.status!==200||!asset.headers.get('content-type')?.startsWith('text/html'))return asset;
 let timer;
 const {source,catalog}=await Promise.race([
  publicCatalog(e).then(catalog=>({source:'database',catalog}),()=>({source:'printed-unavailable',catalog:printedCatalog})),
  new Promise(resolve=>{timer=setTimeout(()=>resolve({source:'printed-timeout',catalog:printedCatalog}),1500)})
 ]).finally(()=>clearTimeout(timer));
 const data=JSON.stringify(catalog).replace(/</g,'\\u003c');
 const html=(await asset.text()).replace('<!-- public-catalog -->',()=>'<script id="catalog-bootstrap" type="application/json" data-source="'+source+'">'+data+'</script>');
 const headers=new Headers(asset.headers);
 for(const name of ['content-length','content-encoding','etag','last-modified','cf-cache-status'])headers.delete(name);
 headers.set('x-hupan-catalog-source',source);
 return new Response(html,{headers});
}
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const mac=async(key,msg)=>crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',typeof key==='string'?enc.encode(key):key,{name:'HMAC',hash:'SHA-256'},false,['sign']),enc.encode(msg));
function same(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0}
const configured=e=>!!(e.TELEGRAM_BOT_TOKEN&&e.TELEGRAM_BOT_USERNAME&&e.TELEGRAM_WEBHOOK_SECRET);
const cookie=(value,age)=>sessionCookie(value,age);
/* 顾客识别：先试公共 iPad 桌客凭证（Agent C）。命中时以 table_guest 上下文
   处理：身份只绑定本桌本次用餐（合成 id 按 table+dining 隔离），不签发、
   不依赖 guest 会话 Cookie，也不继承任何顾客/员工身份。未命中回落原
   Telegram guest 会话。 */
const session=async(r,e)=>{
 const tgHit=await tableGuestFromRequest(r,e).catch(()=>null);
 if(tgHit)return {id:'table_guest:'+tgHit.table_id+':'+tgHit.dining_id,name:'',username:'',kind:'table_guest',table_id:tgHit.table_id,dining_id:tgHit.dining_id,expires_at:tgHit.expires_at};
 const guest=await guestSession(r,e);
 /* 网页账户（用户名+密码）：会话同走 guest_sessions，仅追加停用校验，停用即失效。 */
 if(guest&&isWebUserId(guest.id)){
  if(!await webAccountActive(e,guest.id).catch(()=>false))return null;
  return {...guest,kind:'web'};
 }
 return guest;
};
async function tg(e,method,body={}){try{const r=await fetch('https://api.telegram.org/bot'+e.TELEGRAM_BOT_TOKEN+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});const j=await r.json();return j.ok?j.result:null}catch{return null}}
// Coarse per-address limits on public writes. They are deliberately generous: every guest in the
// restaurant shares one public address, so the per-account limits below are the real control.
const IP_LIMITS={'/api/telegram/login':['login',100,60000],'/api/telegram/logout':['logout',60,60000],'/api/web/login':['web_login',100,60000],'/api/web/register':['web_register',30,60000],'/api/web/logout':['web_logout',60,60000],'/api/staff/widget':['staff_login',30,60000],'/api/commerce/event':['event',600,60000],'/api/marketing/visit':['visit',300,60000],'/api/commerce/orders':['orders_ip',300,60000],'/api/commerce/reservations':['reservations_ip',200,60000]};
const USER_LIMITS={'/api/commerce/demo-invoice':['demo',10,60000],'/api/commerce/orders':['orders',10,60000],'/api/commerce/reservations':['reservations',6,60000],'/api/commerce/coupon':['coupon',10,60000],'/api/commerce/coupons':['coupons',10,60000],'/api/qingci/chat':['chat',6,60000]};
const tooMany=windowMs=>json({ok:false,error:'rate_limited'},429,{'retry-after':String(Math.ceil(windowMs/1000))});
async function handler(r,e,execution){
 /* v106: plaintext HTTP is never served (zone "Always Use HTTPS" is off and
    there is no HSTS at the edge). 308 keeps method+body semantics for POSTs. */
 const reqUrl=new URL(r.url);
 if(reqUrl.protocol==='http:'){reqUrl.protocol='https:';return new Response(null,{status:308,headers:{location:reqUrl.toString()}})}
 const SITE=typeof e.SITE==='string'?e.SITE.replace(/\/$/,''):'';
 if(!SITE)return bad('site_not_configured',503);
 /* v106: reject oversized API bodies before any parsing or DB work. The one
    legitimate large upload (knowledge files) keeps its own 8MB path check.
    Requests without Content-Length fall through; handlers still parse with
    their own field caps (e.g. qing chat caps the raw text at 6500 chars). */
 if(r.method==='POST'&&reqUrl.pathname.startsWith('/api/')&&reqUrl.pathname!=='/api/operations/knowledge/save'){
  const cl=Number(r.headers.get('content-length'));
  if(Number.isFinite(cl)&&cl>262144)return bad('payload_too_large',413);
 }
 const menuButtons=[[{text:'Open Hu Pan · 打开湖畔',web_app:{url:SITE+'/?from=tg'}}],[{text:'Menu · 菜单',web_app:{url:SITE+'/menu?from=tg'}},{text:'Reserve · 订位',web_app:{url:SITE+'/reserve?from=tg'}}],[{text:'Qingci · 青瓷管家',web_app:{url:SITE+'/qingci?from=tg'}},{text:'Orders · 我的订单',web_app:{url:SITE+'/orders?from=tg'}}],[{text:'WhatsApp · 人工服务',url:'https://wa.me/971585886266?text=Hello%20HU%20PAN'}]];
 const u=new URL(r.url),p=u.pathname;
 if(r.method==='POST'&&p.startsWith('/api/')&&!p.startsWith('/api/telegram/webhook')){
  const ipRule=IP_LIMITS[p];
  if(ipRule&&!await allow(e,ipRule[0],clientIp(r),ipRule[1],ipRule[2]))return tooMany(ipRule[2]);
  const userRule=USER_LIMITS[p];
  if(userRule){const who=await session(r,e);if(who&&!await allow(e,userRule[0],who.id,userRule[1],userRule[2]))return tooMany(userRule[2])}
  // Sampled housekeeping, not a security decision.
  if(Math.random()<0.01){await pruneRateLimits(e);await pruneGuestSessions(e)}
 }
 const service={json,bad,session,staffSession,SITE,tg,waitUntil:execution?.waitUntil?.bind(execution)};
 if(p.startsWith('/api/operations/audit'))return auditApi(r,e,service);
 if(p.startsWith('/api/operations/settlement'))return settlementApi(r,e,service);
 if(p.startsWith('/api/operations/finance'))return financeApi(r,e,service);
 if(p.startsWith('/api/operations/tables')||p==='/api/commerce/table')return tablesApi(r,e,service);
 if(p.startsWith('/api/operations/schedule')||['/api/commerce/availability','/api/commerce/reservations'].includes(p))return scheduleApi(r,e,service);
 if(['/api/commerce/demo-invoice','/api/commerce/demo-confirm','/api/commerce/delivery-quote'].includes(p))return deliveryApi(r,e,service);
 if(p==='/api/operations/launch/finance'&&r.method==='POST')return bad('use_settlement',410);
 if(p.startsWith('/api/commerce/sandbox-'))return bad('use_demo_invoice',410);
 if(p.startsWith('/api/operations/loyalty')||['/api/commerce/loyalty','/api/commerce/coupon','/api/commerce/coupons','/api/commerce/review'].includes(p))return loyaltyApi(r,e,service);
 if(p.startsWith('/api/operations/launch/')||['/api/commerce/catalog','/api/commerce/availability','/api/commerce/product-image','/api/commerce/profile'].includes(p))return launchApi(r,e,service);
 if(p.startsWith('/api/qingci/')||p==='/api/operations/qing-usage')return qingApi(r,e,{json,bad,session,staffSession,SITE});
 if(p==='/api/operations/knowledge'||p.startsWith('/api/operations/knowledge/'))return knowledgeApi(r,e,{json,bad,staffSession,SITE});
 if(p.startsWith('/api/staff/'))return staffApi(r,e,{json,bad,tg,SITE});
 if(p.startsWith('/api/web/'))return webApi(r,e,service);
 if(p==='/api/operations/sandbox-payments')return sandboxPayments(r,e,{json,bad,tg,session,staffSession,SITE,waitUntil:execution?.waitUntil?.bind(execution)});
 if(p.startsWith('/api/commerce/')||p.startsWith('/api/operations/'))return operations(r,e,{json,bad,tg,session,staffSession,SITE,waitUntil:execution?.waitUntil?.bind(execution)});
 if(p.startsWith('/api/marketing/'))return marketing(r,e,service);
 if(p==='/api/brand/profile')return brandApi(r,e,{json,bad});
 if(p==='/api/telegram/config'&&r.method==='GET')return json({configured:configured(e),username:configured(e)?e.TELEGRAM_BOT_USERNAME.replace(/^@/,''):null,botId:configured(e)&&/^[1-9][0-9]{0,15}:/.test(e.TELEGRAM_BOT_TOKEN)?e.TELEGRAM_BOT_TOKEN.split(':')[0]:null,channel:channel(e)});
 if(p==='/api/telegram/session'&&r.method==='GET')return json({user:await session(r,e)});
 if(p==='/api/telegram/logout'&&r.method==='POST'){if(r.headers.get('origin')!==SITE)return bad('origin',403);try{await revokeGuestSession(r,e)}catch{return bad('logout_failed',503)}return json({ok:true},200,{'set-cookie':cookie('',0)})}
 if(p==='/api/telegram/login'&&r.method==='POST'){
  if(!configured(e))return bad('not_configured',503);
  if(r.headers.get('origin')!==SITE)return bad('origin',403);
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  // 小程序内用 initData；浏览器用 Telegram 登录组件的签名数据。两者都校验 Telegram 签名。
  const user=x?.code?await redeemCode(r,e,'guest',x.code):x?.initData?await verifyInit(x.initData,e.TELEGRAM_BOT_TOKEN):x?.widget?await verifyWidget(x.widget,e.TELEGRAM_BOT_TOKEN):null;
  if(!user)return bad('invalid_or_expired_data',401);
  try{const token=await issueGuestSession(e,user);return json({user},200,{'set-cookie':cookie(token,GUEST_SESSION_MS/1000)})}catch{return bad('save_failed',500)}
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
  const commands=await tg(e,'setMyCommands',{commands:[{command:'start',description:'Welcome to Hu Pan · 欢迎来到湖畔'},{command:'menu',description:'Explore the menu · 浏览菜单'},{command:'reserve',description:'Reserve a table · 预约'},{command:'qingci',description:'Dining concierge · 青瓷管家'},{command:'orders',description:'My orders · 我的订单'},{command:'help',description:'Help · 帮助'}]});
  const info=await tg(e,'getWebhookInfo');
  return json({ok:!!(webhook&&menu&&commands&&info?.url===SITE+'/api/telegram/webhook'),username:bot.username,webhook:info?.url===SITE+'/api/telegram/webhook',menu:!!menu,commands:!!commands,pending:info?.pending_update_count??null,channel:await channelStatus(e,tg)});
 }
 if(p==='/api/telegram/webhook'&&r.method==='POST'){
  if(!configured(e))return bad('not_configured',503);
  if(!same(r.headers.get('X-Telegram-Bot-Api-Secret-Token'),e.TELEGRAM_WEBHOOK_SECRET))return bad('unauthorized',401);
  let payload;try{payload=await r.json()}catch{return bad('invalid_request')}
  if(payload.callback_query){
   const cb=payload.callback_query;
   /* v55 通知按钮回调：偏好切换；取消同意/拒绝（老板/店长同权，v80；复核待审批状态）。 */
   if(String(cb.data||'').startsWith('hp_pref:')){await handlePrefCallback(e,service,cb);return json({ok:true})}
   const cx=String(cb.data||'').match(/^hp_cx:([ar]):(order|reservation):([A-Za-z0-9-]{4,60})$/);
   if(cx&&cb.from?.id&&cb.message?.chat?.type==='private'&&cb.message.chat.id===cb.from.id){
    const member=e.DB?await e.DB.prepare('SELECT user_id AS id,role,label FROM staff_members WHERE user_id=? AND enabled=1').bind(String(cb.from.id)).first():null;
    if(!member||!['owner','manager'].includes(member.role)){
     await tg(e,'answerCallbackQuery',{callback_query_id:cb.id,text:'仅老板/店长可审批 / Owner or manager only',show_alert:true});
     return json({ok:true});
    }
    const action=cx[1]==='a'?'cancel_approve':'cancel_reject';
    const res=cx[2]==='order'
     ?await changeOrder(e,service,member,{type:'order',id:cx[3],status:action})
     :await changeReservation(e,service,member,{id:cx[3],status:action});
    if(res.ok){
     await tg(e,'answerCallbackQuery',{callback_query_id:cb.id,
      text:action==='cancel_approve'?'✅ 已同意取消 / Approved':'↩️ 已拒绝取消 / Declined'});
    }else{
     await tg(e,'answerCallbackQuery',{callback_query_id:cb.id,
      text:'已处理或状态已变更，请打开后台核对 / Already handled; check Operations',show_alert:true});
     await tg(e,'editMessageReplyMarkup',{chat_id:cb.message.chat.id,message_id:cb.message.message_id,reply_markup:{inline_keyboard:[]}});
    }
   }
   return json({ok:true});
  }
  const m=payload.message;if(m?.chat?.type!=='private'||typeof m.text!=='string')return json({ok:true});
  const cmd=m.text.trim().split(/\s/)[0].split('@')[0].toLowerCase();
  const arg=m.text.trim().split(/\s+/)[1]||'';
  if(cmd==='/login'||cmd==='/stafflogin'||(cmd==='/start'&&['web_login','staff_login'].includes(arg))){
   if(!m.from?.id||m.chat.id!==m.from.id||m.from.is_bot)return json({ok:true});
   const staff=cmd==='/stafflogin'||(cmd==='/start'&&arg==='staff_login');
   if(staff&&!await mayOpenStaff(e,tg,m.from.id)){
    await tg(e,'sendMessage',{chat_id:m.chat.id,text:'此账号未获员工授权，请联系老板核对 /whoami 显示的数字 ID。 / This account has no staff access.'});
    return json({ok:true});
   }
   const sent=await sendLoginCode(e,service,m,staff?'staff':'guest');
   return sent===false?bad('delivery_failed',502):json({ok:true});
  }
  if(cmd==='/setdomain'||m.text.trim().toLowerCase()===new URL(SITE).hostname){
   await tg(e,'sendMessage',{chat_id:m.chat.id,text:'请在 @BotFather 设置域名。网页顾客登录发送 /login ，员工登录发送 /stafflogin 。'});
   return json({ok:true});
  }
  if(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/i.test(m.text.trim())){
   await tg(e,'sendMessage',{chat_id:m.chat.id,text:'登录码请仅在湖畔网页输入。 / Enter the login code on the Hu Pan website only.'});
   return json({ok:true});
  }
  if(cmd==='/alerts'){
   const member=e.DB&&m.from?.id?await e.DB.prepare('SELECT role FROM staff_members WHERE user_id=? AND enabled=1').bind(String(m.from.id)).first():null;
   if(!member){await tg(e,'sendMessage',{chat_id:m.chat.id,text:'此账号未获员工授权。 / This account has no staff access.'});return json({ok:true})}
   const prefs=await staffPrefs(e,m.from.id);
   const sent=await tg(e,'sendMessage',{chat_id:m.chat.id,text:prefsText(member.role,prefs.lang),reply_markup:prefsKeyboard(prefs,prefs.lang)});
   return sent?json({ok:true}):bad('delivery_failed',502);
  }
  if(cmd==='/whoami'){const sent=await tg(e,'sendMessage',{chat_id:m.chat.id,text:'Your Telegram user ID / 你的 Telegram 用户 ID: '+String(m.from.id)+'\n仅在餐厅负责人需要授权员工账号时提供。'});return sent?json({ok:true}):bad('delivery_failed',502)}
  if(cmd==='/admin'){
   if(!await mayOpenStaff(e,tg,m.from?.id)){await tg(e,'sendMessage',{chat_id:m.chat.id,text:'员工后台仅限老板授权的账号使用。 / Staff access is restricted.'});return json({ok:true})}
   const sent=await tg(e,'sendMessage',{chat_id:m.chat.id,text:'Hu Pan · Staff Portal / 湖畔员工登录。请在独立网页发起验证。',reply_markup:{inline_keyboard:[[{text:'Staff login · 员工登录',url:SITE+'/staff-login'}]]}});
   return sent?json({ok:true}):bad('delivery_failed',502);
  }
  if(!cmd.startsWith('/')&&m.from?.id){
   const work=async()=>{const a=await consult(e,m.from,'telegram',m.text,[],'tg-'+String(payload.update_id));if(a.error==='ai_duplicate')return;await tg(e,'sendMessage',{chat_id:m.chat.id,text:telegramReply(a),reply_markup:{inline_keyboard:menuButtons}})};
   if(execution?.waitUntil){execution.waitUntil(work());return json({ok:true})}await work();return json({ok:true});
  }
  if(!['/start','/menu','/reserve','/qingci','/orders','/help'].includes(cmd))return json({ok:true});
  const zh=(m.from?.language_code||'').startsWith('zh');
  const copy=cmd==='/qingci'?(zh?'您好，我是青瓷。直接发送您的用餐问题，或打开小程序。':'Hello, I am Qingci. Send me your dining question, or open the Mini App.'):zh?'欢迎来到湖畔。探索东方美食与日本料理、下午茶及青瓷文化。点击下方入口浏览菜单或预约体验。':'Welcome to Hu Pan, where the East meets the world. Explore Chinese and Japanese cuisine, afternoon tea and porcelain culture. Open the dining experience below.';
  const order={'/menu':1,'/reserve':1,'/qingci':2,'/orders':2,'/help':3}[cmd];const rows=order?[menuButtons[order],...menuButtons.filter((_,i)=>i!==order)]:[...menuButtons];
  if(channel(e))rows.push([{text:'Official channel · 官方频道',url:'https://t.me/'+channel(e).slice(1)}]);
  const result=await tg(e,'sendMessage',{chat_id:m.chat.id,text:copy,reply_markup:{inline_keyboard:rows}});
  return result?json({ok:true}):bad('delivery_failed',502);
 }
 if(p.startsWith('/api/telegram/'))return bad('not_found',404);
 if(!e.ASSETS)return new Response('Site assets unavailable',{status:503});
 if(r.method==='GET'&&(p==='/'||p==='/index.html'||CUSTOMER_ROUTES.has(p)))return guestApp(r,e);
 const versionedScript=p.match(/^\/v\d+\/(app\.js|dining\.js)$/);
 if(versionedScript&&(r.method==='GET'||r.method==='HEAD'))return e.ASSETS.fetch(new Request(new URL('/'+versionedScript[1],u),r));
 return e.ASSETS.fetch(r);
}
export default {
 async scheduled(controller,e,ctx){
  await overdueAlerts(e,{tg,SITE:e.SITE,waitUntil:ctx.waitUntil.bind(ctx)});
 },
 async fetch(r,e,execution){
 const id=newRequestId(),started=Date.now(),p=new URL(r.url).pathname;
 let res;
 try{res=await handler(r,e,execution)}
 catch(err){logLine('error',{id,method:r.method,path:p,error:String(err?.name||'Error')});res=bad('request_failed',500)}
 res=secure(res,p,id);
 if(p.startsWith('/api/'))logLine('log',{id,method:r.method,path:p,status:res.status,ms:Date.now()-started});
 return res
}};
export {verifyInit,handler};
