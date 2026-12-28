'use strict';
const $=id=>document.getElementById(id);
let lang='zh',cfg;
const next=new URLSearchParams(location.search).get('next');
function route(x){
 const role=x.staff?.role||x.role;
 location.replace(role==='marketing'?'/marketing':role==='owner'&&['staff','marketing','operations'].includes(next)?'/'+next:'/operations');
}
function draw(){mountLogin($('staffCode'),cfg,true,lang==='zh',route)}
$('lang').onclick=()=>{
 lang=lang==='zh'?'en':'zh';document.documentElement.lang=lang;$('lang').textContent=lang==='zh'?'EN':'中文';
 document.querySelectorAll('[data-zh]').forEach(el=>el.textContent=el.dataset[lang]);draw();
};
fetch('/api/staff/me').then(r=>r.ok?r.json():null).then(x=>{if(x?.staff)route(x)}).catch(()=>{});
fetch('/api/telegram/config').then(r=>r.json()).then(x=>{cfg=x;draw()}).catch(draw);
