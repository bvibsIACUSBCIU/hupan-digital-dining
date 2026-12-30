'use strict';
/* 公共品牌档案（顾客端模块）：与服务端 dist/server/brand.js 同源维护，
   只含餐厅已确认可公开的事实。文案按当前语言单语显示：优先用全站
   T(en, zh) 语言机制（与 hpI18n 同一 hpLang 偏好），缺失时回落中文。
   未核实链接绝不编造：Keeta 只有应用入口、无专属门店链接；
   未上线的 Careem 不列；不编微信号。平台入口只做跳转，不代表 API 同步。 */
(function(){
 const BT=(en,zh)=>typeof T==='function'?T(en,zh):zh;
 const EE=s=>typeof E==='function'?E(s):String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const profile={
  name:{en:'Hu Pan Restaurant & Lounge',zh:'湖畔餐厅'},
  group:{en:'Ying Ji Group',zh:'赢记集团'},
  address:{en:'The Grand, Dubai Creek Harbour, Dubai, UAE · Shop No. 11 + 12',zh:'The Grand, Dubai Creek Harbour, Dubai, UAE · Shop 11 + 12 号铺'},
  mapsUrl:'https://www.google.com/maps/search/?api=1&query=Hu+Pan+Restaurant+Dubai+Creek+Harbour&query_place_id=ChIJI5dpMNVnXz4Rk626ILVQ0QQ',
  parking:{en:'Marina Parking (underground) — free for 4 hours.',zh:'Marina Parking 地下停车场，免费停车 4 小时。'},
  phone:'+971 58 588 6266',
  whatsapp:'https://wa.me/971585886266',
  email:'hupan@yingji.me',
  instagram:'@hupan_dxb',
  hours:[
   {en:'Mon–Thu · 12:00–23:00 · Last order 22:45',zh:'周一至周四 12:00–23:00 · 22:45 截单'},
   {en:'Fri–Sun · 12:00–24:00 · Last order 23:45',zh:'周五至周日 12:00–次日 00:00 · 23:45 截单'}
  ],
  platforms:[
   {id:'deliveroo',name:'Deliveroo',status:'live',url:'https://deliveroo.ae/en/menu/dubai/dubai-island-district/hu-pan-restaurant'},
   {id:'talabat',name:'Talabat',status:'live',url:'https://www.talabat.com/uae/hu-pan-restaurant'},
   {id:'keeta',name:'Keeta',status:'app_only',url:'https://play.google.com/store/apps/details?gl=AE&id=com.sankuai.sailor.afooddelivery',
    note:{en:'Live on Keeta; no store link yet — search “Hu Pan” in the Keeta app.',zh:'已上线 Keeta；暂无专属门店链接，请在 Keeta 应用内搜索「Hu Pan」。'}}
  ]
 };
 function visitHtml(){
  const hours=profile.hours.map(h=>EE(BT(h.en,h.zh))).join('<br>');
  return '<p>'+hours+'</p>'+
   '<p>'+EE(BT(profile.address.en,profile.address.zh))+'<br>'+EE(BT(profile.parking.en,profile.parking.zh))+'</p>'+
   '<a href="'+profile.mapsUrl+'" target="_blank" rel="noopener">'+EE(BT('Directions · Dubai Creek Harbour','地图导航 · 迪拜云溪港'))+'</a>';
 }
 function platformLinksHtml(){
  return '<div class="brand-platforms">'+profile.platforms.map(p=>{
   const note=p.note?'<small>'+EE(BT(p.note.en,p.note.zh))+'</small>':'';
   return '<a class="brand-platform" href="'+p.url+'" target="_blank" rel="noopener"><b>'+EE(p.name)+'</b>'+note+'</a>';
  }).join('')+'</div>';
 }
 window.HuPanBrand={profile,visitHtml,platformLinksHtml};
})();
