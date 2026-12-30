'use strict';
const venue=n=>'/assets/venue/'+String(n).padStart(3,'0')+'.webp';
function homeServiceLinks(){
 return ['dinein','pickup','delivery'].map(serviceButton).join('')+btn(T('My orders','我的订单'),['go','orders'],'outline')+
  btn(S.user?T('My account','我的账户'):T('Sign in','登录'),S.user?['go','member']:'loginPage','outline');
}
function homeChannel(){
 if(!tgConfig.channel)return '';
 return '<section class="channel-join"><div><p>'+T('HU PAN · Official Channel','湖畔 · 官方订阅频道')+'</p><h2>'+T('Stay close to Hu Pan','与湖畔保持联系')+'</h2><span>'+T('Stories, seasonal menus and invitations.','文化故事、时令菜品及专属活动。')+'</span></div>'+
  '<a class="btn primary" href="https://t.me/'+E(tgConfig.channel.slice(1))+'" target="_blank" rel="noopener">'+T('Join our Telegram channel','订阅 Telegram 频道')+'</a></section>';
}
function homeStatus(){
 const paused=launchCfg&&launchCfg.paused;
 /* 截单时间与服务端 schedule.normal 同口径：周五至周日 23:45，其余 22:45（迪拜时间）。 */
 const wd=new Intl.DateTimeFormat('en-US',{weekday:'short',timeZone:'Asia/Dubai'}).format(new Date());
 const cutoff=['Fri','Sat','Sun'].includes(wd)?'23:45':'22:45';
 return '<span class="home-status-dot'+(paused?' paused':'')+'"></span><b>'+(paused?T('Ordering paused','暂停接单'):T('Open now','营业中'))+'</b><span class="muted">'+(paused?T('You can still browse the menu and check orders.','仍可浏览菜单与查看订单。'):T('Last order today '+cutoff,'今日 '+cutoff+' 截单'))+'</span><a class="home-guide-link" href="#home-visit">'+T('Visit guide','到店指南')+' ›</a>';
}
function homeSignature(){
 if(typeof menu==='undefined'||!catalogReady)return '';
 const signed=menu.filter(d=>d.active&&Array.isArray(d.tags)&&d.tags.includes('signature'));
 const dishes=(signed.length?signed:menu.filter(d=>d.active)).slice(0,4);
 if(!dishes.length)return '';
 return '<div class="home-signature-head"><h2>'+T('Hu Pan signatures','湖畔招牌')+'</h2><a href="'+menuHash+'" data-menu-entry>'+T('Full menu','全部菜单')+' ›</a></div><div class="home-signature-grid">'+
  dishes.map(d=>'<article class="sig-card">'+picture(d)+'<div class="sig-card-body"><h3>'+E(tm(d,'name'))+'</h3><div class="sig-card-foot"><b>'+E(amount(d.priceFils??(Number(d.price)||0)*100))+'</b><span class="plate-action" data-plate-action="'+d.id+'">'+dishActionHtml(d)+'</span></div></div></article>').join('')+'</div>';
}
/* 到店指南优先用公共品牌模块（brand.js，已确认公开事实）；模块未加载时回落原有文案。 */
function visitSection(){
 if(window.HuPanBrand?.visitHtml)return window.HuPanBrand.visitHtml();
 return '<p>'+T('Mon–Thu · Noon to 11 pm · Last order 10:45 pm','周一至周四 12:00–23:00 · 22:45 截单')+'<br>'+T('Fri–Sun · Noon to midnight · Last order 11:45 pm','周五至周日 12:00–次日 00:00 · 23:45 截单')+'</p>'+
  '<a href="https://www.google.com/maps/search/?api=1&query=Hu+Pan+Dubai+Creek+Harbour" target="_blank" rel="noopener">'+T('Directions · Dubai Creek Harbour','地图导航 · 迪拜云溪港')+'</a>';
}
function home(){
 return `<section class="waterfront">
 <img src="${venue(33)}" fetchpriority="high" alt="Dubai Creek Harbour">
 <div><small>DUBAI CREEK HARBOUR</small>
 <h1>${T('A table by<br>the Creek','云溪水岸<br>湖畔一席')}</h1>
 <p>${T('Cantonese cuisine, dim sum & Japanese classics','广府风味 · 手工点心 · 经典和食')}</p>
 <a class="btn primary" href="${menuHash}" data-menu-entry>${T('Start ordering','开始点餐')}</a>${btn(T('Reserve a table','预订餐桌'),"book","outline")}</div></section>
 <div class="home-status" id="home-status">${homeStatus()}</div>
 <div class="service-links">${homeServiceLinks()}</div>
 <div id="home-menu-status">${warning()}</div>
 <section class="home-signature" id="home-signature">${homeSignature()}</section>
 <a class="ai-entry" href="#/ai" ${actionAttrs(['go','ai'])}><span class="ai-entry-icon">${icon('spark')}</span><span class="ai-entry-text"><b>${T('Ask Qingci','问问青瓷')}</b><small>${T('Tell us your party size and budget — we will compose a table for you.','按人数和预算，帮你搭配一桌菜')}</small></span><span class="ai-entry-arrow">↗</span></a>
 <section class="creek"><div><small>HU PAN · 湖畔</small><h2>${T('From dim sum to dusk','从午市点心到水岸晚宴')}</h2>
 <p>${T('Overlooking the Dubai skyline, Hu Pan brings Cantonese roasts, fresh seafood and the Japanese counter together at the waterfront. Ask our team about a private room or a terrace table.','在云溪港望向迪拜天际线。明炉烧味、生猛海鲜、日式板前，从午后的一笼点心到晚间的围桌家宴。包间及露台座位请联系餐厅。')}</p>
 </div>
 <img src="${venue(19)}" loading="lazy" decoding="async" alt="Hu Pan waterfront dining"></section>
 <section class="home-journal" aria-labelledby="home-journal-title">
 <h2 id="home-journal-title">${T('Inside Hu Pan','湖畔光影')}</h2>${journalContent()}</section>
 <section class="visit" id="home-visit"><h2>${T('Plan your visit','到店指南')}</h2>
 ${visitSection()}
 ${contactLinks()}${btn(T('USDT simulation','USDT 模拟'),['go','sandbox'],'outline')}</section>
 <div id="home-channel">${homeChannel()}</div>`;
}
function journalPage(){
 return back('home')+pageHeading(T('Inside Hu Pan','湖畔光影'))+journalContent();
}
function journalContent(){
 return `<div class="venue-grid">
 ${stories.map((s,i)=>`<article><img src="${venue([7,19,32,34,8,47][i])}" alt="${E(tm(s,'title'))}" loading="lazy" decoding="async"><h3>${E(tm(s,'title'))}</h3><p>${E(tm(s,'body'))}</p></article>`).join('')}
 ${['hu-pan','restaurant','interior','kitchen','kitchen-closeup','hupan-dusk','evening'].map((v,i)=>`<video controls muted playsinline preload="none" data-poster="${venue([1,4,2,17,18,23,25][i])}" data-video="/assets/${v}.mp4"></video>`).join('')}
 ${Array.from({length:47},(_,i)=>`<img loading="lazy" decoding="async" src="${venue(i+1)}" alt="Hu Pan venue photo ${i+1}">`).join('')}</div>`;
}
