'use strict';
const venue=n=>'/assets/venue/'+String(n).padStart(3,'0')+'.webp';
function home(){
 return `<section class="waterfront">
 <img src="${venue(33)}" alt="Dubai Creek Harbour">
 <div><small>DUBAI CREEK HARBOUR</small>
 <h1>${T('A table by<br>the Creek','云溪水岸<br>湖畔一席')}</h1>
 <p>${T('Cantonese cuisine, dim sum & Japanese classics','广府风味 · 手工点心 · 经典和食')}</p>
 ${btn(T('Explore menu','浏览菜单'),"openMenu()")}${btn(T('Reserve a table','预约餐桌'),"book()","outline")}</div></section>
 <div class="service-links">${['dinein','pickup','delivery'].map(serviceButton).join('')}${btn(T('My orders','我的订单'),"go('orders')",'outline')}${btn(S.user?T('My account','我的账户'):T('Sign in','登录'),S.user?"go('member')":"loginPage()",'outline')}</div>
 ${warning()}
 <section class="creek"><div><small>HU PAN · 湖畔</small><h2>${T('From dim sum to dusk','从午市点心到水岸晚宴')}</h2>
 <p>${T('Overlooking the Dubai skyline, Hu Pan brings Cantonese roasts, fresh seafood and the Japanese counter together at the waterfront. Ask our team about a private room or a terrace table.','在云溪港望向迪拜天际线。明炉烧味、生猛海鲜、日式板前，从午后的一笼点心到晚间的围桌家宴。包间及露台座位请联系餐厅。')}</p>
 ${btn(T('Our restaurant','走进湖畔'),"go('story')",'outline')}</div>
 <img src="${venue(19)}" loading="lazy" alt="Hu Pan waterfront dining"></section>
 <section class="visit"><h2>${T('Plan your visit','到店指南')}</h2>
 <p>${T('Mon–Thu · Noon to 11 pm · Last order 10:45 pm','周一至周四 12:00–23:00 · 22:45 截单')}<br>${T('Fri–Sun · Noon to midnight · Last order 11:45 pm','周五至周日 12:00–次日 00:00 · 23:45 截单')}</p>
 <a href="https://www.google.com/maps/search/?api=1&query=Hu+Pan+Dubai+Creek+Harbour" target="_blank" rel="noopener">${T('Directions · Dubai Creek Harbour','地图导航 · 迪拜云溪港')}</a>
 ${contactLinks()}${btn(T('USDT simulation','USDT 模拟'),"go('sandbox')",'outline')}</section>`;
}
function journalPage(){
 return back('home')+head(T('Inside Hu Pan','湖畔光影'))+`<div class="venue-grid">
 ${stories.map((s,i)=>`<article><img src="${venue([7,19,32,34,8,47][i])}" alt="${E(tm(s,'title'))}" loading="lazy"><h2>${E(tm(s,'title'))}</h2><p>${E(tm(s,'body'))}</p></article>`).join('')}
 ${['hu-pan','restaurant','interior','kitchen','kitchen-closeup','hupan-dusk','evening'].map((v,i)=>`<video controls muted playsinline preload="none" poster="${venue([1,4,2,17,18,23,25][i])}" src="/assets/${v}.mp4"></video>`).join('')}
 ${Array.from({length:47},(_,i)=>`<img loading="lazy" src="${venue(i+1)}" alt="Hu Pan venue photo ${i+1}">`).join('')}</div>`;
}
