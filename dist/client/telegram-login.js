'use strict';
// Both portals use a private Telegram message. The QR encodes only a public bot link.
function mountLogin(container,config,staff,zh,onLogin){
 if(!container)return;
 const text=(a,b)=>zh?a:b;
 if(!config?.configured||!/^\w{5,32}$/.test(config.username||'')){
  container.textContent=text('暂时无法连接登录服务，请刷新页面。','Sign-in is unavailable. Please refresh.');
  return;
 }
 const command=staff?'/stafflogin':'/login';
 const link='https://t.me/'+config.username+'?start='+(staff?'staff_login':'web_login');
 container.innerHTML=`<form class="hp-login">
  <a href="${link}" target="_blank" rel="noopener noreferrer" class="hp-open">${text('打开 Telegram 获取登录码','Get a sign-in code in Telegram')}</a>
  <canvas hidden aria-label="Telegram QR"></canvas>
  <p>${text('打开或扫码后点「开始」，也可以私聊','Tap Start, or message')} @${config.username} ${text('发送','with')} <strong>${command}</strong>。<br>${text('回到本页，粘贴湖畔机器人发来的 12 位登录码。','Return here and paste the 12-character code from Hu Pan.')}</p>
  <input name="code" required maxlength="24" aria-label="${text('湖畔登录码','Hu Pan code')}" placeholder="${text('湖畔登录码 · 3 分钟有效','Hu Pan code · 3 minutes')}" autocapitalize="characters" autocomplete="off" spellcheck="false" autocorrect="off">
  <button type="submit">${staff?text('登录员工后台','Sign in to staff portal'):text('登录湖畔','Sign in to Hu Pan')}</button>
  <small role="status">${text('不要输入 Telegram 官方验证码或密码。','Never enter your Telegram account password or Telegram verification code.')}</small>
 </form>`;
 const form=container.querySelector('form'),status=form.querySelector('small'),submit=form.querySelector('button');
 form.onsubmit=async event=>{
  event.preventDefault();
  if(submit.disabled)return;
  const code=form.elements.code.value.replace(/[\s-]/g,'').toUpperCase();
  if(!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/.test(code)){
   status.textContent=text('请粘贴湖畔机器人发来的完整 12 位登录码。','Paste the 12-character code from the Hu Pan bot.');return;
  }
  submit.disabled=true;status.textContent=text('正在登录…','Signing in…');
  try{
   const res=await fetch(staff?'/api/staff/widget':'/api/telegram/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code})});
   const data=await res.json();
   if(!res.ok)throw Error(data.error);
   form.reset();await onLogin(data);
  }catch(e){
   status.textContent=e.message==='staff_not_authorized'?text('请联系老板核对员工授权。','Ask the owner to check staff access.'):
    e.message==='rate_limited'?text('请稍后再试。','Try again later.'):
    text('未能登录，请重新发送 '+command+' 并输入最新登录码。','Send '+command+' again and enter the latest code.');
  }finally{submit.disabled=false}
 };
 if(!matchMedia('(min-width: 640px)').matches)return;
 import('./vendor/tables-qr.js').then(({default:QR})=>{
  const qr=new QR(0,3);qr.addData(link);qr.make();
  const n=qr.getModuleCount(),canvas=form.querySelector('canvas');
  canvas.width=canvas.height=(n+8)*4;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#163a2e';
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))ctx.fillRect((x+4)*4,(y+4)*4,4,4);
  canvas.hidden=false;
 }).catch(()=>{});
}
