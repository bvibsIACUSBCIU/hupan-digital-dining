'use strict';
const $=id=>document.getElementById(id);
let lang='zh',cfg;
const next=new URLSearchParams(location.search).get('next');
/* v52 登录即工作台：老板驾驶舱/店长指挥台/收银台/服务员桌台地图/厨房KDS/营销工作台；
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
 if(next&&allowed[next]){location.replace('/'+next);return}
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
function draw(){mountLogin($('staffCode'),cfg,true,lang==='zh',route)}
$('lang').onclick=()=>{
 lang=lang==='zh'?'en':'zh';document.documentElement.lang=lang;$('lang').textContent=lang==='zh'?'EN':'中文';
 document.querySelectorAll('[data-zh]').forEach(el=>el.textContent=el.dataset[lang]);draw();
};
fetch('/api/staff/me').then(r=>r.ok?r.json():null).then(x=>{if(x?.staff)route(x)}).catch(()=>{});
fetch('/api/telegram/config').then(r=>r.json()).then(x=>{cfg=x;draw()}).catch(draw);
