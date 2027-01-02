'use strict';
const $=id=>document.getElementById(id);
let lang='zh',cfg;
const loginParams=new URLSearchParams(location.search);
const next=loginParams.get('next');
/* v59：Bot/书签深链经登录保留目标（订单号/锚点），只接受白名单形状，防开放重定向。 */
const nextOrder=/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(loginParams.get('order')||'')?loginParams.get('order'):null;
const nextHash=/^[a-z][a-z-]{0,29}$/.test(loginParams.get('hash')||'')?loginParams.get('hash'):null;
/* v52 登录即工作台：Hupan 经营后台（老板/店长）/收银台/服务员桌台地图/厨房KDS/营销工作台；
   收银兼服务员双模式默认落在待办更忙的一边。 */
async function route(x){
 const role=x.staff?.role||x.role;
 const defaults={owner:'/operations',manager:'/operations',cashier:'/operations',waiter:'/tables',
  cashier_waiter:'/operations',kitchen:'/operations',marketing:'/marketing'};
 const allowed={operations:role!=='marketing',staff:['owner','manager'].includes(role),
  marketing:['owner','manager','marketing'].includes(role),tables:['owner','manager','cashier','waiter','cashier_waiter'].includes(role),
  settlement:['owner','manager','cashier','waiter','cashier_waiter'].includes(role),
  reservations:['owner','manager','cashier','waiter','cashier_waiter'].includes(role),
  audit:['owner','manager'].includes(role),
  launch:true};
 if(next&&allowed[next]){let target='/'+next;
   if(nextOrder&&(next==='operations'||next==='settlement'))target+='?order='+encodeURIComponent(nextOrder);
   if(nextHash)target+='#'+nextHash;
   location.replace(target);return}
 if(role==='cashier_waiter'){
  try{
   const r=await fetch('/api/operations/overview');const d=r.ok?await r.json():null;
   const orders=d?.orders||[];
   const cashier=orders.filter(o=>['submitted','reviewed'].includes(o.status)||(o.status==='ready'&&o.delivered_at&&!o.settled)).length;
   const waiter=orders.filter(o=>o.status==='ready'&&!o.delivered_at).length;
   location.replace(waiter>cashier?'/tables':'/operations');return;
  }catch{}
 }
 location.replace(defaults[role]||'/operations');
}
function draw(){mountLogin($('staffCode'),cfg,true,lang==='zh',route);
 const webBox=$('webStaffLogin');if(webBox){delete webBox.dataset.webMounted;mountWebLogin(webBox,{staff:true,zh:lang==='zh',onLogin:route})}}
$('lang').onclick=()=>{
 lang=lang==='zh'?'en':'zh';document.documentElement.lang=lang;$('lang').textContent=lang==='zh'?'EN':'中文';
 document.querySelectorAll('[data-zh]').forEach(el=>el.textContent=el.dataset[lang]);draw();
};
fetch('/api/staff/me').then(r=>r.ok?r.json():null).then(x=>{if(x?.staff)route(x)}).catch(()=>{});
fetch('/api/telegram/config').then(r=>r.json()).then(x=>{cfg=x;draw()}).catch(draw);
