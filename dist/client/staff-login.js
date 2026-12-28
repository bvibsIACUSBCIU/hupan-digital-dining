'use strict';
// 员工登录：Telegram 登录组件（弹窗）→ 服务端验签并查员工表 → 进入对应后台。
const $=id=>document.getElementById(id);let lang='zh',busy=false,cfg=null,widgetLoading=null;const t=(zh,en)=>lang==='zh'?zh:en;
const next=new URLSearchParams(location.search).get('next');
async function api(path,body){const r=await fetch('/api/staff/'+path,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw Error(j.error||'request_failed');return j}
function route(x){const role=x.staff?.role||x.role,p=role==='marketing'?'/marketing':role==='owner'&&['staff','marketing','operations'].includes(next)?'/'+next:'/operations';location.replace(p)}
function say(zh,en){$('status').textContent=t(zh,en)}
function loadWidget(){
 if(window.Telegram?.Login)return Promise.resolve();
 if(widgetLoading)return widgetLoading;
 widgetLoading=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://telegram.org/js/telegram-widget.js?22';s.async=true;s.onload=()=>window.Telegram?.Login?resolve():reject(Error('widget_unavailable'));s.onerror=()=>{widgetLoading=null;reject(Error('widget_unavailable'))};document.head.appendChild(s)});
 return widgetLoading;
}
$('begin').onclick=async()=>{
 if(busy)return;busy=true;$('begin').disabled=true;
 try{
  if(!cfg)cfg=await fetch('/api/telegram/config').then(r=>r.json());
  if(!cfg.configured||!cfg.botId)throw Error('not_configured');
  await loadWidget();
  const user=await new Promise((resolve,reject)=>{const done=(ok,v)=>{clearTimeout(timer);ok?resolve(v):reject(v)};const timer=setTimeout(()=>done(false,Error('cancelled')),180000);try{window.Telegram.Login.auth({bot_id:Number(cfg.botId),lang},u=>u&&u.hash?done(true,u):done(false,Error('cancelled')))}catch{done(false,Error('popup'))}});
  route(await api('widget',{widget:user}));
 }catch(e){
  const m={staff_not_authorized:['此 Telegram 账号尚未被授权为员工，请联系老板添加。','This Telegram account is not authorized as staff. Ask the owner to add it.'],invalid_or_expired_data:['Telegram 验证已过期，请重试。','Telegram verification expired. Please try again.'],not_configured:['Telegram 登录尚未启用。','Telegram sign-in is not enabled yet.'],cancelled:['登录未完成。若弹窗里提示域名或机器人未绑定，请联系管理员在 BotFather 完成绑定后重试。','Sign-in was not completed. If the pop-up reports an unlinked domain or bot, ask the administrator to link it in BotFather and try again.'],widget_unavailable:['无法加载 Telegram 登录组件，请检查网络后重试。','Could not load Telegram sign-in. Check your connection and try again.'],popup:['无法打开 Telegram 登录窗口，请允许弹出窗口后重试。','Could not open the Telegram window. Allow pop-ups and try again.']}[e.message];
  if(m)say(m[0],m[1]);else say('登录失败，请重试。','Sign-in failed. Please try again.');
 }finally{busy=false;$('begin').disabled=false}
};
$('lang').onclick=()=>{lang=lang==='zh'?'en':'zh';document.documentElement.lang=lang;$('lang').textContent=lang==='zh'?'EN':'中文';document.querySelectorAll('[data-zh]').forEach(e=>e.textContent=e.dataset[lang])};
api('me').then(route).catch(()=>{});
