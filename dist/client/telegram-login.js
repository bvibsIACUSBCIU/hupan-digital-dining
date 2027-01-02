'use strict';
/* 网页账户（用户名+密码）登录/注册：与 Telegram 登录并存。注册默认普通用户（顾客）；
   被店长分配员工角色的账户用同一表单登录员工端（服务端同时签发员工会话）。
   staff=true 时仅当服务端返回 staff 角色才回调 onLogin，否则提示无员工权限。 */
async function mountWebLogin(container,{staff=false,zh=true,onLogin}={}){
 if(!container||container.dataset.webMounted)return;
 container.dataset.webMounted='1';
 const text=(a,b)=>zh?a:b;
 let registrationOpen=true;
 try{const r=await fetch('/api/web/config');const d=await r.json();registrationOpen=d.registrationOpen!==false}catch{}
 let mode='login';
 function draw(){
  container.innerHTML=`<form class="hp-login hp-web-login">
   <h3>${staff?text('员工网页账户','Staff web account'):text('网页账户','Web account')}</h3>
   <input name="username" required maxlength="32" aria-label="${text('用户名','Username')}" placeholder="${text('用户名','Username')}" autocomplete="username" autocapitalize="none" spellcheck="false" autocorrect="off">
   <input name="password" type="password" required maxlength="72" aria-label="${text('密码','Password')}" placeholder="${text('密码（至少 6 位）','Password (6+ characters)')}" autocomplete="${mode==='login'?'current-password':'new-password'}">
   <button type="submit">${mode==='login'?text('登录','Sign in'):text('注册并登录','Register & sign in')}</button>
   <small role="status"></small>
   ${mode==='login'
     ?(registrationOpen?`<p><a href="#" data-web-mode="register">${text('没有账户？用用户名+密码注册','No account? Register with a username & password')}</a></p>`:`<p>${text('注册已关闭，请联系餐厅。','Registration is closed.')}</p>`)
     :`<p><a href="#" data-web-mode="login">${text('已有账户？直接登录','Have an account? Sign in')}</a></p>`}
  </form>`;
  const form=container.querySelector('form'),status=form.querySelector('small'),submit=form.querySelector('button');
  form.querySelector('[data-web-mode]')?.addEventListener('click',ev=>{ev.preventDefault();mode=ev.currentTarget.dataset.webMode;draw()});
  form.onsubmit=async event=>{
   event.preventDefault();
   if(submit.disabled)return;
   const username=form.elements.username.value.trim(),password=form.elements.password.value;
   submit.disabled=true;status.textContent=text('处理中…','Working…');
   try{
    const res=await fetch(mode==='login'?'/api/web/login':'/api/web/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password})});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'request_failed');
    form.reset();
    if(staff&&!data.staff){status.textContent=text('此账户没有员工权限，请联系店长分配。','This account has no staff role. Ask the manager.');return}
    await onLogin?.(data);
   }catch(err){
    status.textContent=({invalid_credentials:text('用户名或密码不正确。','Wrong username or password.'),
     username_taken:text('用户名已被注册，换一个试试。','That username is taken.'),
     invalid_username:text('用户名需 3–32 位，仅限字母、数字、下划线、点、横线。','Username: 3–32 chars, letters/digits/_ . - only.'),
     invalid_password:text('密码至少 6 位。','Password must be at least 6 characters.'),
     registration_closed:text('注册已关闭。','Registration is closed.'),
     account_disabled:text('账户已停用，请联系餐厅。','This account is disabled.'),
     rate_limited:text('请稍后再试。','Try again later.')})[err.message]||text('操作失败，请重试。','Failed. Please retry.');
   }finally{submit.disabled=false}
  };
 }
 draw();
}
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
