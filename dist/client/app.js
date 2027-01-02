'use strict';
document.documentElement.dataset.appVersion='v'+(document.documentElement.dataset.release||'?');
const get=(k,d)=>{try{return JSON.parse(localStorage.getItem('hp3-'+k))??d}catch{return d}};
const set=(k,v)=>{try{localStorage.setItem('hp3-'+k,JSON.stringify(v))}catch{}};
const menuHash='#hp-menu';
const launchHash=location.hash===menuHash?'':location.hash;
const telegramParams=new URLSearchParams(launchHash.slice(1));
function telegramLaunch(web=window.Telegram?.WebApp){
 const initData=telegramParams.get('tgWebAppData')||web?.initData||'';
 const data=new URLSearchParams(initData);
 let user=null;try{user=JSON.parse(data.get('user'))}catch{}
 return {initData,user,start:data.get('start_param')||'',platform:telegramParams.get('tgWebAppPlatform')||new URLSearchParams(location.search).get('tgWebAppPlatform')||web?.platform};
}
function preferredLanguage(){
 const saved=get('language',null);
 if(saved==='zh'||saved==='en')return saved;
 try{return sessionStorage.getItem('hp3-language')}catch{return null}
}
const savedLanguage=preferredLanguage();
const initialLanguage=['zh','en'].includes(savedLanguage)?savedLanguage:/^zh(?:[-_]|$)/i.test(telegramLaunch().user?.language_code||'')?'zh':'en';
const S={lang:initialLanguage,page:'home',filter:'all',query:'',cart:{},orders:[],reservations:[],user:null,member:false,consent:false,item:null,qty:1,itemNote:'',fulfil:'dinein',time:'19:00',guests:2,occasion:'casual',bookingDate:'',bookingDraft:{},context:null,story:'porcelain',pay:'cash',messages:[],chatType:'menu',planGuests:2,planBudget:500,lastPlan:[],profileReturn:'member'};
const T=(en,zh)=>S.lang==='zh'?zh:en;
const tm=(obj,k)=>T(obj[k],obj[k+'Zh']);
const E=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>'AED '+Number(v).toLocaleString('en-AE',{maximumFractionDigits:2,minimumFractionDigits:0});
/* v95 P6④：订单号短码，与管理端 v88 同口径（HP- + 前 8 位大写）；完整号
   只在订单详情小字与复制按钮里保留，不再在卡片上整串换行霸屏。 */
const shortOrderId=id=>{const m=String(id||'').match(/^HP-([0-9A-Fa-f]{8})/);return m?'HP-'+m[1].toUpperCase():String(id||'')};
const pics='assets/';
const menu=[];
const I={
home:'<path d="M3 10 12 3l9 7v10H4V10"/><path d="M9 20v-7h6v7"/>',
menu:'<path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M17 3c-3 4-3 8 0 10h3V3h-3Zm3 10v8"/>',
book:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/>',
order:'<path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3Z"/><path d="M8 8h8m-8 4h8m-8 4h5"/>',
user:'<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
bag:'<path d="M4 8h16l1 13H3L4 8Z"/><path d="M8 9V6a4 4 0 0 1 8 0v3"/>',
spark:'<path d="M12 2 14.7 9.3 22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7L12 2Z"/>',
back:'<path d="m14 6-6 6 6 6"/>',
plus:'<path d="M12 5v14M5 12h14"/>',
minus:'<path d="M5 12h14"/>',
chevron:'<path d="m6 15 6-6 6 6"/>',
search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
gift:'<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8c-9 0-7-7-3-5l3 5Zm0 0c9 0 7-7 3-5l-3 5Z"/>',
send:'<path d="m3 11 18-7-5 17-5-6-8-4Zm8 4 10-11"/>',
loc:'<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
check:'<path d="m5 12 4 4L19 6"/>',
clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
close:'<path d="m6 6 12 12M18 6 6 18"/>'
};
const icon=k=>'<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">'+(I[k]||I.spark)+'</svg>';
const actionAttrs=action=>'data-action="'+E(JSON.stringify(Array.isArray(action)?action:[action]))+'"';
const btn=(txt,action,kind='primary',wide=false)=>'<button type="button" class="btn '+kind+(wide?' wide':'')+'" '+actionAttrs(action)+'>'+txt+'</button>';
/* 顾客端干净路由：每个视图一个可直达/可分享的路径。子状态视图复用所属
   主视图路径（detail->/menu、login->/account、order->/orders、tea->/reserve、
   sandbox->/checkout），具体子状态仍由 history.state 携带。旧 ?view= 与
   #hp-menu 入口继续兼容（启动时解析、营销活动链接仍在用）。 */
const PAGE_PATHS={home:'/',menu:'/menu',detail:'/menu',reserve:'/reserve',tea:'/reserve',ai:'/qingci',member:'/account',login:'/account',cart:'/cart',checkout:'/checkout',sandbox:'/checkout',orders:'/orders',order:'/orders'};
const PATH_PAGES={'/menu':'menu','/reserve':'reserve','/qingci':'ai','/account':'member','/cart':'cart','/checkout':'checkout','/orders':'orders'};
const pageFromPath=()=>PATH_PAGES[location.pathname.replace(/\/+$/,'')]||null;
function pageUrl(page){
 const url=new URL(location.href);
 url.pathname=PAGE_PATHS[page]||'/';
 url.searchParams.delete('tgWebAppStartParam');
 url.searchParams.delete('view');
 return url.pathname+url.search+url.hash;
}
function pageHref(page){
 return E(pageUrl(page).split('#')[0]);
}
function basketLink(content,kind,label=''){
 return '<a class="'+kind+'" href="'+pageHref('cart')+'" data-basket'+(label?' aria-label="'+E(label)+'"':'')+'>'+content+'</a>';
}
const img=(src,alt='',cls='')=>'<img class="'+cls+'" src="'+pics+src+'" alt="'+E(alt)+'" loading="'+(cls==='hero-pic'?'eager':'lazy')+'">';
let telegramBackBound=false,navigationDepth=0;
const pageState=()=>({hupan:true,depth:navigationDepth,page:S.page,item:S.item,story:S.story,profileReturn:S.profileReturn,order:S.page==='order'?focusedOrder:null});
function scrollPageTop(){appRoot.scrollTop=0;window.scrollTo(0,0)}
function syncTelegramBackButton(){
 try{
  const web=window.Telegram?.WebApp,back=web?.BackButton;
  if(!back||web.isVersionAtLeast?.('6.1')===false)return;
  if(!telegramBackBound){back.onClick(()=>history.back());telegramBackBound=true}
  if(history.state?.page==='home'||!navigationDepth)back.hide();else back.show();
 }catch{}
}
const pageScroll={};
const go=(page,{replace=false,url=null}={})=>{
 const target=url??pageUrl(page);
 const changed=S.page!==page||history.state?.page!==page||history.state?.item!==S.item||(page==='order'&&history.state?.order!==focusedOrder);
 try{pageScroll[S.page]=appRoot.scrollTop||window.scrollY||0}catch{}
 S.page=page;
 if(changed||target!==location.href)try{if(!replace)navigationDepth++;history[replace?'replaceState':'pushState'](pageState(),'',target)}catch{}
 render();
 const restore=pageScroll[page]||0;
 try{appRoot.scrollTop=restore;window.scrollTo(0,restore)}catch{scrollPageTop()}
 trackPage(page);syncTelegramBackButton();if(page==='orders'||page==='order')loadMyActivity()
 /* v103：进账户页/结账页时刷新资料快照，保证预填与 Saved details 是
    服务端最新值（下单后的本地同步之外再加一层服务端对齐）。 */
 if((page==='member'||page==='checkout')&&S.user)loadProfile();
};
window.addEventListener('popstate',event=>{
 if(!event.state?.hupan){
  // 直达干净路由的首个历史条目没有 SPA 状态：按当前路径定位视图，不新推条目。
  const derived=pageFromPath();
  if(derived&&derived!==S.page){
   S.page=derived;render();
   const restore=pageScroll[derived]||0;
   try{appRoot.scrollTop=restore;window.scrollTo(0,restore)}catch{scrollPageTop()}
   syncTelegramBackButton();if(derived==='orders')loadMyActivity();
  }
  return;
 }
 if(!tableCode){
  const url=new URL(location.href);
  if(url.searchParams.has('table')){url.searchParams.delete('table');history.replaceState(event.state,'',url)}
 }
 navigationDepth=event.state.depth||0;
 if(event.state.page==='order')focusedOrder=event.state.order;
 Object.assign(S,{page:event.state.page||'home',item:event.state.item??null,story:event.state.story||'porcelain',profileReturn:event.state.profileReturn||'member'});
 render();
 const restore=pageScroll[S.page]||0;
 try{appRoot.scrollTop=restore;window.scrollTo(0,restore)}catch{scrollPageTop()}
 syncTelegramBackButton();if(S.page==='orders'||S.page==='order')loadMyActivity();
});
const openMenu=(filter='all',navigation)=>{S.filter=filter;S.query='';go('menu',navigation);refreshCatalog()};
// Native activation creates the history entry. Restore the launch fragment in that entry for Telegram's SDK.
function enterLinkedMenu(){
 if(location.hash!==menuHash)return;
 navigationDepth++;
 openMenu('all',{replace:true,url:location.pathname+location.search+launchHash});
}
window.addEventListener('hashchange',enterLinkedMenu);
const language=()=>{
 S.lang=S.lang==='zh'?'en':'zh';set('language',S.lang);
 try{sessionStorage.setItem('hp3-language',S.lang)}catch{}
 render();
};
const qtyTotal=()=>Object.values(S.cart).reduce((a,b)=>a+(b.qty||0),0);
const persist=()=>{try{sessionStorage.setItem('hp-basket',JSON.stringify({scope:basketScope(),owner:basketOwner(),fulfil:S.fulfil,items:Object.fromEntries(cartLines().map(({id,qty})=>[id,{qty}]))}))}catch{};set('member',S.member);set('consent',S.consent)};
let timer;
function toast(msg){const el=document.getElementById('live');el.innerHTML='<div class="toast">'+E(msg)+'</div>';clearTimeout(timer);timer=setTimeout(()=>el.innerHTML='',2100)}
function confirmAction(message,apply){
 if(document.getElementById('action-confirm'))return;
 const dialog=document.createElement('dialog');
 dialog.id='action-confirm';dialog.className='review-dialog action-confirm';dialog.setAttribute('aria-labelledby','action-confirm-label');
 dialog.innerHTML='<div class="review-form"><p id="action-confirm-label">'+E(message)+'</p><div class="row">'+
  '<button type="button" class="btn outline" data-dismiss autofocus>'+T('Keep current','保持当前状态')+'</button>'+
  '<button type="button" class="btn primary" data-accept>'+T('Confirm','确认')+'</button></div></div>';
 const close=()=>dialog.remove();
 dialog.querySelector('[data-dismiss]').addEventListener('click',close);
 dialog.querySelector('[data-accept]').addEventListener('click',()=>{close();apply()});
 dialog.addEventListener('cancel',event=>{event.preventDefault();close()});
 document.body.append(dialog);
 if(typeof dialog.showModal==='function')dialog.showModal();
 else{dialog.setAttribute('open','');dialog.setAttribute('role','dialog');dialog.classList.add('fallback-dialog');dialog.querySelector('[data-dismiss]').focus()}
}
function add(i,n=1,note=''){
 const dish=menu[i];
 if(!dish||working)return;
 if(n>0){
  if(selectionBlocked())return toast(T('Ordering is temporarily unavailable.','暂时无法点餐，请稍后重试。'));
  if(!identityReady&&!manual)return toast(T('Checking your sign-in. Please try again in a moment.','正在确认登录状态，请稍后重试。'));
  if(qtyTotal()+n>80)return toast(T('Maximum 80 items per order','每单最多 80 份'));
  if((S.cart[dish.id]?.qty||0)+n>30)return toast(T('Maximum 30 per dish','每道菜最多 30 份'));
  if(!dish.available||!dish[S.fulfil])return toast(T('Unavailable','暂停售卖'));
  if(dish.stock!=null&&(S.cart[dish.id]?.qty||0)+n>dish.stock)return toast(T('Quantity unavailable','当前数量不足'));
 }
 const line=S.cart[dish.id]||{qty:0,note:''};
 line.qty=Math.max(0,line.qty+n);
 if(note)line.note=note;
 if(line.qty)S.cart[dish.id]=line;else delete S.cart[dish.id];
 persist();
 // On the menu page, update only this dish's stepper, the basket dock, the
 // header badge and the summary — rebuilding the dish list would destroy the
 // photo nodes and make the page flash (Beta 2026-12-30 phone feedback).
 if((S.page==='menu'&&document.getElementById('plates'))||document.querySelector('[data-plate-action="'+dish.id+'"]')){updateDishAction(dish);updateCartChrome()}
 else render();
 if(n>0)toast(T('Added to your basket','已加入购物车'));
}
let availabilitySeq=0,loyalty=null;
const reviewedOrders=new Set();
async function loadLoyalty(){const user=S.user;if(!user)return;try{const current=await commerce('loyalty');if(S.user!==user)return;loyalty=current;if(S.page==='member')render()}catch{}}
const loyaltyLevel=level=>({classic:T('Classic','经典'),silver:T('Silver','银卡'),gold:T('Gold','金卡')})[level]||String(level||'');
async function joinLoyalty(){try{const x=document.getElementById('birthday-month')?.value;loyalty=await commerce('loyalty',{member:!loyalty?.member,birthday_month:x?Number(x):null});render();toast(T('Membership updated','会员状态已更新'))}catch(e){toast(commerceError(e.message))}}
function reviewForm(id){
 const o=S.orders.find(x=>x.id===id);if(!o||document.getElementById('review-dialog'))return;
 const dialog=document.createElement('dialog');dialog.id='review-dialog';dialog.className='review-dialog';
 dialog.innerHTML='<form class="review-form"><button type="button" class="review-close" aria-label="'+T('Close','关闭')+'">×</button><h2>'+T('How was your visit?','这次用餐体验如何？')+'</h2><p class="small">'+T('Your feedback helps the Hu Pan team improve.','你的反馈会帮助湖畔持续改进。')+'</p><fieldset><legend>'+T('Rating','评分')+'</legend><div class="review-stars">'+[1,2,3,4,5].map(n=>'<label><input required type="radio" name="rating" value="'+n+'"><span aria-hidden="true">★</span><em>'+n+'</em></label>').join('')+'</div></fieldset><label>'+T('Comment (optional)','反馈（选填）')+'<textarea name="comment" maxlength="500" placeholder="'+T('Tell us what stood out.','告诉我们最让你印象深刻的地方。')+'"></textarea></label><button class="btn primary wide" type="submit">'+T('Send feedback','提交反馈')+'</button></form>';
 document.body.append(dialog);
 const close=()=>{if(dialog.open)dialog.close();dialog.remove()};
 dialog.querySelector('.review-close').addEventListener('click',close);
 dialog.addEventListener('cancel',event=>{event.preventDefault();close()});
 dialog.querySelector('form').addEventListener('submit',async event=>{
  event.preventDefault();const form=event.currentTarget,submit=form.querySelector('[type=submit]');const data=new FormData(form);submit.disabled=true;
  try{await commerce('review',{order_id:id,rating:Number(data.get('rating')),comment:String(data.get('comment')||'')});reviewedOrders.add(id);close();toast(T('Thank you for your feedback','感谢你的反馈'));await loadMyActivity()}
  catch(e){submit.disabled=false;toast(commerceError(e.message))}
 });
 if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
}
let launchCfg={live:false};
const liveMode=()=>launchCfg.live===true;
const telegramEntry=new URLSearchParams(location.search).get('from')==='tg'||
 telegramParams.has('tgWebAppData')||telegramParams.has('tgWebAppPlatform')||telegramParams.has('tgWebAppVersion')||
 new URLSearchParams(location.search).has('tgWebAppStartParam');
let tgConfig={configured:false},identityReady=false,telegramSignInFailed=false,telegramInitAttempted=false,activeTelegram=null;
/* v95 P1：身份解析首次失败后只自动重试一次（见 resolveIdentity 末尾）。 */
let identityAutoRetried=false;
// 没有 Telegram 的顾客：直接联系餐厅（号码来自品牌资料中的预订热线）。
function contactLinks(){return '<div class="contact-links"><a class="btn outline" href="https://wa.me/971585886266?text=Hello%20HU%20PAN" target="_blank" rel="noopener">'+T('WhatsApp us','WhatsApp 联系')+'</a><a class="btn outline" href="tel:+971585886266">'+T('Call +971 58 588 6266','致电 +971 58 588 6266')+'</a><a class="btn outline" href="tel:+97145761932">'+T('Call +971 4 576 1932','致电 +971 4 576 1932')+'</a></div>'}
async function signedIn({user}){
 if(!user)throw Error('login_failed');
 const previous=S.user;
 if(previous&&String(previous.id)!==String(user.id))resetGuest();
 S.user=user;
 await readTable();restoreBasket(!previous);loadProfile();
 // The user may already have navigated while Telegram was responding.
 if(S.page==='login')go(S.profileReturn||'member',{replace:true});
 else {render();if(S.page==='orders'||S.page==='order')loadMyActivity()}
}
let commerceMeta={sid:null,source:'web',campaign:null},commerceReady=false,orderKey=null,reserveKey=null,activityLoaded=false,activityBusy=false;
function commerceId(){return crypto.randomUUID()}
function commerceError(code){return ({telegram_login_required:T('Open Hu Pan from Telegram and sign in.','请在 Telegram 中打开湖畔并登录。'),stock_or_price_changed:T('Menu or stock changed. Refresh the menu and try again.','菜单或库存已更新，请刷新菜单后重试。'),coupon_unavailable:T('Coupon unavailable or already used.','优惠券不可用或已使用。'),review_unavailable:T('Only completed paid orders can be reviewed once.','仅已付款且完成的正式订单可评价一次。'),invalid_reservation_link:T('Booking link is no longer valid.','关联预约已失效。'),invalid_preorder:T('Preselected dishes changed. Check your basket.','预选菜品已变更，请检查购物车。'),delivery_not_available:T('Delivery payment is not yet available.','外卖支付暂未开放。'),invalid_payment_method:T('Select the correct fulfilment payment method.','请选择正确的支付方式。'),outside_hours:T('Choose a time within opening hours.','请选择营业时间内的时段。'),slot_unavailable:T('This slot or party size is unavailable.','该时段或人数暂不可预约。'),minimum_order:T('Minimum delivery order not met.','未达到起送金额。'),invalid_order:T('Check contact number, quantities, preferred time and trial confirmation.','请检查联系电话、数量、时间及试运营确认。'),invalid_reservation:T('Check your reservation date, time and contact details.','请检查预约日期、时段和联系方式。'),not_cancellable:T('Only pending requests can be cancelled.','仅待审核申请可取消。')})[code]||T('Could not complete the request. Please retry.','请求未完成，请重试。')}
async function fetchTimeout(url,opts={},ms=8000,readResponse=r=>r){
 const ctl=new AbortController();
 let timer;
 // Reject even if the host WebView does not settle an aborted fetch or body read.
 const timeout=new Promise((_,reject)=>{
  timer=setTimeout(()=>{reject(new DOMException('Request timed out','AbortError'));ctl.abort()},ms);
 });
 try{
  return await Promise.race([fetch(url,{...opts,signal:ctl.signal}).then(readResponse),timeout]);
 }finally{clearTimeout(timer)}
}
async function commerce(path,data,ms=data===undefined?8000:15000){
 const opts=data===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)};
 return fetchTimeout('/api/commerce/'+path,opts,ms,async r=>{
  const j=await r.json();
  if(!r.ok){
   if(r.status===401&&S.user){const page=S.page;resetGuest();loginPage(page)}
   throw Error(j.error||'request_failed');
  }
  return j;
 });
}
function trackPage(page){if(!commerceReady)return;const stage={menu:'menu',detail:'menu',cart:'cart',checkout:'checkout',ai:'concierge',reserve:'reserve'}[page];if(stage)commerce('event',{...commerceMeta,event:stage}).catch(()=>{})}
async function loadMyActivity(){
 if(!S.user||activityBusy)return;activityBusy=true;const user=S.user;
 const signature=o=>o?[o.status,o.delivered_at?1:0,o.enRoute?1:0,o.cancel_requested_at?1:0,o.confirmFee?1:0,o.feePending?1:0,o.payment_status||''].join('|'):'';
 const before=S.orders.find(o=>o.id===focusedOrder);
 try{
  const x=await commerce('my');if(S.user!==user)return;
  S.orders=x.orders||[];S.reservations=x.reservations||[];activityLoaded=true;
  const after=S.orders.find(o=>o.id===focusedOrder);
  if(before&&after&&signature(before)!==signature(after)&&['orders','order'].includes(S.page)){
   const labels={submitted:T('Awaiting confirmation','待餐厅确认'),reviewed:T('Confirmed','已确认'),preparing:T('Preparing','备餐中'),ready:T('Ready','已备妥'),completed:T('Completed','已完成'),cancelled:T('Cancelled','已撤销'),rejected:T('Declined','未接受')};
   const label=after.status==='ready'&&after.delivered_at?T('Handed over','已交付'):after.status==='ready'&&after.enRoute?T('On the way','配送中'):labels[after.status];
   if(label)toast(T('Order status: ','订单状态：')+label);
  }
  if(S.page==='orders'||S.page==='order')render()
 }catch(e){if(S.page==='orders'||S.page==='order')toast(commerceError(e.message))}finally{activityBusy=false}
}
function fulfilLabel(v){return ({pickup:T('Pickup','到店自提'),delivery:T('Delivery','配送'),dinein:T('Dine in','到店用餐')})[v]||v}
function captureMeta(start,cid,params){
 let sid;try{sid=sessionStorage.getItem('hp-funnel-id');if(!sid){sid=commerceId();sessionStorage.setItem('hp-funnel-id',sid)}}catch{sid=commerceId()}
 commerceMeta={sid,source:start?'telegram_direct':params.get('from')==='tg'||window.Telegram?.WebApp?.initData?'telegram_bot':params.get('from')==='whatsapp'?'whatsapp':'web',campaign:cid&&/^[0-9a-f-]{36}$/.test(cid)?cid:null};
 commerceReady=true;commerce('event',{...commerceMeta,event:'visit'}).catch(()=>{});trackPage(S.page)
}
/* v103：资料快照的新鲜度标记——loadProfile 成功后记下身份；保存/进页时
   凭它判断快照是否可信（见 saveProfile 与 go 的刷新）。 */
let profileLoadedFor=null;
async function loadProfile(){const user=S.user;loadLoyalty();try{const r=await fetch('/api/commerce/profile');if(!r.ok)return;const j=await r.json();if(S.user!==user)return;profileLoadedFor=String(user.id);S.consent=j.profile.marketing_consent===1;S.preference=j.profile.notes||'';const a=j.profile.address||{};S.contact={name:j.profile.contact_name||'',phone:j.profile.phone||'',area:a.area||'',building:a.building||'',floor:a.floor||'',unit:a.unit||''};
 /* v101：资料晚到时，顾客若已停在结账页且还没碰过联系字段，补渲染一次让预填生效。 */
 if(S.page==='member')render();else if(S.page==='checkout'&&['name','phone','area','building','floor','unit','note','date','time'].every(k=>orderDraft[k]==null))render()}catch{}}
async function saveProfile(){
 /* v103：快照未加载/已过期时先重新拉取并重渲染表单，再读表单值保存——
    避免拿空表单整表覆盖服务端已存资料（服务端另有防抹空兜底）。 */
 if(S.user&&profileLoadedFor!==String(S.user.id))await loadProfile();
 const yes=document.getElementById('guest-optin')?.checked===true,notes=document.getElementById('guest-preference')?.value||'';
 const val=id=>document.getElementById(id)?.value||'';
 const contact={name:val('guest-contact-name'),phone:val('guest-phone'),area:val('guest-addr-area'),building:val('guest-addr-building'),floor:val('guest-addr-floor'),unit:val('guest-addr-unit')};
 try{await commerce('profile',{marketing_consent:yes,notes,contact_name:contact.name,phone:contact.phone,address:{area:contact.area,building:contact.building,floor:contact.floor,unit:contact.unit}});S.consent=yes;S.preference=notes;S.contact=contact;toast(T('Preferences saved','偏好已保存'))}catch(e){toast(commerceError(e.message))}}
function clearProfile(){confirmAction(T('Clear your saved name, phone, address and preference note? Checkout will start blank next time.','清除已保存的姓名、电话、地址与偏好备注？下次结账将重新填写。'),async()=>{try{await commerce('profile',{clear_profile:true});S.contact=null;S.preference='';render();toast(T('Saved details cleared','已保存资料已清除'))}catch(e){toast(commerceError(e.message))}})}
function waitForTelegram(){
 const sdk=document.getElementById('telegram-sdk'),web=window.Telegram?.WebApp;
 if(web||!sdk)return Promise.resolve(web);
 return new Promise(resolve=>{
  const done=()=>{
   clearTimeout(timer);
   sdk.removeEventListener('load',done);sdk.removeEventListener('error',done);
   resolve(window.Telegram?.WebApp);
  };
  const timer=setTimeout(done,3500);
  sdk.addEventListener('load',done);sdk.addEventListener('error',done);
 });
}
function loadTelegramConfig(){
 return fetchTimeout('/api/telegram/config',{},6000,r=>r.json()).then(c=>{
  if(!c||typeof c.configured!=='boolean')return;
  tgConfig=c;
  if(S.page==='login'||S.page==='home')render();
 }).catch(()=>{});
}
function readTelegramSession(){
 return fetchTimeout('/api/telegram/session',{},6000,r=>r.json()).catch(()=>null);
}
async function resolveIdentity(web,session,initial){
 const {initData,user:telegramUser}=telegramLaunch(web);
 try{
  let user=(await session)?.user||null;
  if(initData){
   telegramInitAttempted=true;
   // A shared device can switch Telegram accounts while retaining its cookies.
   const current=telegramUser?.id;
   if(!current||String(current)!==String(user?.id)){
    const login=await fetchTimeout('/api/telegram/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({initData})},8000,r=>{
     if(!r.ok)throw Error('telegram_login_failed');
     return r.json();
    });
    user=login.user;
   }
   if(!user)throw Error('telegram_login_failed');
  }else if(telegramEntry||web?.platform&&web.platform!=='unknown'){throw Error('telegram_unavailable')}
  S.user=user;
 }catch{telegramSignInFailed=telegramEntry||!!initData||!!(web?.platform&&web.platform!=='unknown')}
 try{await readTable()}catch{}
 restoreBasket(true,initial);
 if(S.user)loadProfile();
 identityReady=true;
 if(S.page==='login'&&S.user)go(S.profileReturn||'member',{replace:true});
 else{render();if(S.page==='orders'||S.page==='order')loadMyActivity()}
 /* v95 P1 竞态根因：冷启动时会话读取（/api/telegram/session，6s 超时）或
    initData 登录 POST 任一瞬时失败（慢网、服务端忙、WebView 刚拉起）都会
    走进上面的 catch 把 telegramSignInFailed 置真，但令牌本身并未失效——
    VM 实测 4 次冷开 1 次落青瓷先出登录墙、点一次即静默登录恢复，正是
    这一瞬时失败被当成了终局。修复：首次解析失败且本应能自动登录
    （Telegram 入口或 initData 在场）时，自动重试一次；重试等待与执行
    期间 identityReady 保持 false，青瓷/登录页只显示品牌转圈（qing.js
    的 identityReady 门控）；两次都失败才落登录墙，即登录墙只在令牌
    确已失效时出现。identityAutoRetried 保证不循环重试。 */
 if(!S.user&&telegramSignInFailed&&!identityAutoRetried&&(telegramEntry||initData)){
  identityAutoRetried=true;
  identityReady=false;
  if(S.page==='ai'||S.page==='login')render();
  setTimeout(()=>{if(!S.user)retryTelegramSignIn()},1200);
 }
}
/* v95 P1 修复中发现的连带缺陷：原守卫 `if(!identityReady||S.user)return`
   使自动重试路径（identityReady 已置 false）一进函数就被挡回，重试永不
   执行、页面永久停在转圈。改为独立的防重入标志：手动重试（identityReady
   为 true）与自动重试（false）都可进入，执行期间不重复进入。 */
let identityRetryInFlight=false;
async function retryTelegramSignIn(){
 if(identityRetryInFlight||S.user)return;
 identityRetryInFlight=true;
 identityReady=false;telegramSignInFailed=false;
 render();
 try{
  loadTelegramConfig();
  const session=readTelegramSession();
  const web=window.Telegram?.WebApp||await waitForTelegram();
  await resolveIdentity(web,session,false);
 }finally{identityRetryInFlight=false}
}
function telegramSignInNotice(){
 if(!identityReady)return '<div class="hp-spinbox" role="status" aria-label="Loading"><span class="hp-spinner"></span></div>';
 if(!telegramSignInFailed)return '';
 return '<p role="alert">'+T('Telegram could not sign you in automatically. Retry or use a Hu Pan code.','Telegram 自动登录未完成，请重试或使用湖畔登录码。')+'</p>'+
  btn(T('Retry Telegram sign-in','重试 Telegram 登录'),"retryTelegramSignIn",'outline');
}
function setTelegramLayout(platform){
 if(platform&&platform!=='unknown')document.body.classList.toggle('telegram-apple',platform==='ios'||platform==='macos');
}
function activateTelegram(web){
 if(!web||activeTelegram===web)return;
 activeTelegram=web;
 setTelegramLayout(telegramLaunch(web).platform);
 try{web.ready?.()}catch{}
 try{if(web.initData&&!document.body.classList.contains('telegram-apple'))web.expand?.()}catch{}
 try{web.onEvent?.('viewportChanged',data=>{if(data?.isStateStable&&!keyboardShrunk())kbFocusHeld=false;syncKeyboardViewport()})}catch{}
 syncTelegramBackButton();
 syncKeyboardViewport();
}
function initTelegram(){
 const identity=startTelegram();
 document.getElementById('telegram-sdk')?.addEventListener('load',async()=>{
  const web=window.Telegram?.WebApp;
  activateTelegram(web);
  await identity;
  if(web?.initData&&!telegramInitAttempted&&!S.user)await retryTelegramSignIn();
 },{once:true});
}
async function startTelegram(){
 const params=new URLSearchParams(location.search);
 /* v95 P4 冷开落点确定化：旧口径冷开直接按当前路径落点，但 Telegram
    客户端（桌面端 VM 实测）会按上次 webview 的 URL 恢复打开——上次停在
    青瓷就落青瓷、客户端状态重置后又落首页，同版本 4 次冷开出现 3 次
    青瓷 1 次首页两种落点，顾客无法预期。新口径以 sessionStorage 标记
    区分「冷开」与「会话内重载」：冷开（新 webview 会话）落点只认本次
    入口意图（start_param / campaign / 桌码 / ?view= / #hp-menu），无
    意图一律首页；会话内重载（标记在）才按路径恢复当前视图。关闭小
    程序会销毁 webview 会话存储（桌面与移动端同口径，P5 购物车实测
    亦然），信号可靠；分享链接多带 from/campaign/start 参数，不受
    影响，裸路径直达则归一化回首页——换取落点永远确定。 */
 let coldBoot=false;
 try{coldBoot=!sessionStorage.getItem('hp3-booted');if(coldBoot)sessionStorage.setItem('hp3-booted','1')}catch{}
 const view=(coldBoot?null:pageFromPath())||params.get('view');
 if(location.hash===menuHash||view==='menu')openMenu('all',{replace:true,url:location.pathname+location.search+launchHash});
 else render();
 const depth=navigationDepth;
 loadTelegramConfig();
 const session=readTelegramSession();
 const web=await waitForTelegram();
 activateTelegram(web);
 const start=telegramLaunch(web).start||params.get('tgWebAppStartParam')||'';
 const targets=['home','menu','cart','reserve','ai','member','tea','orders'];
 const campaign=start.match(/^c_([a-f0-9-]{36})_(home|menu|reserve|ai|member|tea)$/);
 const cid=campaign?.[1]||params.get('campaign');
 const dest=targets.includes(view)?view:tableCode?'menu':campaign?.[2]||(targets.includes(start)?start:'home');
 if(tableCode)S.fulfil='dinein';
 if(navigationDepth===depth&&S.page==='home'){
  if(dest==='tea')book('tea');
  else if(dest!=='home')go(dest,{replace:!!pageFromPath()});
  else{
   /* v95 P4：冷开无入口意图却停在子路径（客户端按旧 URL 恢复打开）时，
      把 URL 归一化回首页，避免地址栏与所见视图不一致。 */
   if(coldBoot&&pageFromPath())try{history.replaceState(pageState(),'',pageUrl('home'))}catch{}
   render();
  }
 }
 syncTelegramBackButton();
 try{captureMeta(start,cid,params)}catch{}
 if(cid&&/^[0-9a-f-]{36}$/.test(cid))try{
  const key='hp-visit-'+cid;
  if(!sessionStorage.getItem(key)){sessionStorage.setItem(key,'1');fetch('/api/marketing/visit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:cid})}).catch(()=>{})}
 }catch{}
 await resolveIdentity(web,session,true);
}
function loginPage(returnPage='member'){S.profileReturn=returnPage;go('login')}
function resetGuest(){S.user=null;profileLoadedFor=null;Q=freshQ();S.cart={};table=null;loyalty=null;S.preference="";S.contact=null;S.orders=[];S.reservations=[];activityLoaded=false;S.member=false;S.consent=false;S.bookingDraft={};S.qNote='';focusedOrder=null;reviewedOrders.clear();activityError='';clearOrderDraft();persist()}
async function logout(){try{const r=await fetch(S.user?.kind==='web'?'/api/web/logout':'/api/telegram/logout',{method:'POST'});if(!r.ok)throw Error();resetGuest();go('member')}catch{toast(T('Sign out failed. Try again.','退出失败，请重试。'))}}
const pageHeading=(title,sub='')=>'<div class="titlebar"><div><h1>'+title+'</h1>'+(sub?'<p class="sub">'+sub+'</p>':'')+'</div></div>';
function back(page){return '<button type="button" class="back" '+actionAttrs(['go',page])+'>'+icon('back')+T('Back','返回')+'</button>'}
const stories=[
{id:'porcelain',pic:'real-porcelain.jpg',title:'The art of porcelain',titleZh:'青花之美',lead:'A centuries-old dialogue between China and the world.',leadZh:'一场跨越六百余年的东西方美学对话。',body:'By the mid-14th century, Chinese porcelain painters were using cobalt beneath a transparent glaze. The development of blue-and-white ware reflects cultural exchanges across Asia and the Islamic world. The cobalt blue on ivory-white porcelain became a widely admired expression of Chinese craftsmanship. At Hu Pan, the blue-and-white bone china at your table continues that appreciation of beauty in everyday objects.',bodyZh:'在14世纪中叶，中国陶瓷工匠已用钴料在透明釉下绘出青花纹样。青花瓷的发展，也见证了中国与亚洲及伊斯兰世界之间的文化交流。蓝白相间的器物成为广受欣赏的中华工艺。湖畔餐桌上的青花骨瓷，延续了这份对日常器物之美的讲究。',fact:'14th century',factZh:'14 世纪',factLabel:'Yuan-era blue-and-white porcelain',factLabelZh:'元代青花瓷的历史证据',source:'https://www.metmuseum.org/art/collection/search/42494',sourceName:'The Metropolitan Museum of Art'},
{id:'duck',pic:'real-roast-master.jpg',title:'The craft of Peking duck',titleZh:'古法烤鸭',lead:'Time, heat and the patience of the chef.',leadZh:'时间、火候与匠人的耐心。',body:'Peking duck is a celebration of careful preparation and controlled heat. Traditional Beijing hanging-oven roasting uses fruitwood fire; one published description of Quanjude’s method gives about 45 minutes for roasting alone. Skin preparation, glazing and drying take place before the final roast. In the 2025 Hu Pan opening feature, the restaurant presented duck served in three ways: crisp skin with sugar, duck wrapped in pancakes, and seasoned duck bones.',bodyZh:'北京烤鸭讲究前期准备与对火候的控制。传统北京挂炉烤鸭以果木明火烤制，北京旅游网站介绍的全聚德挂炉工艺，单烤制阶段约需45分钟。烤制之前还有皮肉处理、上色和晾制等环节。湖畔2025年试营业报道介绍了一鸭三吃：鸭皮蘸糖、鸭肉卷饼、鸭架椒盐。',fact:'≈ 45 min',factZh:'约 45 分钟',factLabel:'Published traditional roast time, not Hu Pan’s service time',factLabelZh:'传统挂炉参考烤制时长，非湖畔承诺出餐时长',source:'https://english.visitbeijing.com.cn/article/4JtGFFKRMcx',sourceName:'Visit Beijing'},
{id:'tea',pic:'tea-concept.jpg',title:'The way of tea',titleZh:'一盏中国茶',lead:'Slow down. Share a moment.',leadZh:'以茶待客，慢享相聚。',body:'Tea is often shared as a gesture of welcome in Chinese homes and gatherings. The vessel, the aroma and the act of pouring invite guests to pause and connect. Our afternoon-tea concept brings this spirit to a waterfront table. The menu and serving details will be confirmed by Hu Pan.',bodyZh:'在中国的家庭与聚会中，茶常常代表欢迎与待客的心意。从赏器、闻香到斟茶，每一步都邀请宾客慢下来，彼此交谈。湖畔的下午茶构想，将这份雅趣带到云溪港的水岸。具体菜单及奉茶方式以餐厅最终确认为准。'},
{id:'table',pic:'real-private.jpg',title:'The art of gathering',titleZh:'围桌相聚',lead:'A shared meal brings people closer.',leadZh:'一席佳肴，一份情谊。',body:'A round table invites conversation, sharing and a sense of togetherness. Chinese banquet customs often express care through communal dishes and thoughtful seating. At Hu Pan, private dining and the waterfront setting create a place to celebrate family, friendship and important encounters.',bodyZh:'圆桌让人们围坐交流、分享佳肴，也承载着团聚的寓意。中式宴请常通过共享菜品与周到安排表达对宾客的重视。湖畔的水岸景观与私人包厢，为家人团聚、朋友相逢及重要商务会面提供雅致空间。'},
{id:'japan',pic:'real-japan.jpg',title:'Two culinary traditions',titleZh:'东方双味',lead:'Chinese culinary heritage meets Japanese classics.',leadZh:'中华食艺与经典和食，在湖畔相逢。',body:'Cantonese cuisine values the character of ingredients and finely judged heat. Japanese classics celebrate precision, seasonality and balance. At Hu Pan, these traditions appear side by side while retaining their individual character.',bodyZh:'粤菜重视食材本味与火候的拿捏；经典日料则强调细致技艺、时令与味觉平衡。湖畔让两种东方料理传统相聚，同时尊重各自的独特风味。'},
{id:'dubai',pic:'real-panorama.jpg',title:'Where East meets the world',titleZh:'东方文化，世界相逢',lead:'A waterfront table for every culture.',leadZh:'水岸一席，欢迎来自世界的朋友。',body:'Dubai brings cultures into conversation. Hu Pan’s home on the Creek creates a setting in which Chinese food, beautiful tableware and generous hospitality can be experienced by guests from around the world.',bodyZh:'迪拜是多元文化交汇的城市。湖畔在云溪港水岸，以中华美食、精致器物和真诚待客之道，让来自世界各地的宾客感受东方文化。'}
];
function loginPageHTML(){
 return back(S.profileReturn==='member'?'home':S.profileReturn)+pageHeading(T('Your dining account','您的餐饮账户'))+
 (identityReady?telegramSignInNotice():'')+
 '<div class="panel blank" id="guestCode"><span class="hp-spinner" aria-hidden="true"></span></div>'+
 '<div class="panel blank" id="webLogin"></div>'+
 btn(T('Continue browsing','继续浏览'),['go','home'],'outline',true)+
 '<div class="panel blank"><h2>'+T('No Telegram?','没有 Telegram？')+'</h2>'+contactLinks()+'</div>';
}
function memberOngoing(){
 if(!S.user)return '';
 if(!activityLoaded&&!activityBusy){loadMyActivity();return ''}
 const active=S.orders.filter(o=>!['completed','cancelled','rejected'].includes(o.status));
 const pendingBookings=S.reservations.filter(o=>o.status==='submitted').length;
 if(!active.length&&!pendingBookings)return '';
 return '<div class="panel"><div class="row"><h2>'+T('In progress','进行中')+'</h2>'+btn(T('All orders','全部订单'),['go','orders'],'outline')+'</div>'+
  active.slice(0,3).map(o=>'<p>'+E(fulfilLabel(o.fulfil))+(o.table_id?' · '+T('Table ','桌号 ')+E(o.table_id):'')+' · '+E(shortOrderId(o.id))+' · '+amount(o.total_fils)+'</p>').join('')+
  (pendingBookings?'<p>'+T('Bookings awaiting confirmation: ','待确认预约：')+pendingBookings+'</p>':'')+'</div>';
}
function memberPage(){return pageHeading(T('My Hu Pan','我的湖畔'))+memberOngoing()+(identityReady?(S.user?'<div class="panel row"><div><h3>'+E(S.user.name||S.user.username||T('Guest','宾客'))+'</h3><p class="small">'+(S.user.kind==='web'?T('Web account','网页账户'):T('Verified Telegram account','已验证 Telegram 账号'))+'</p></div><button type="button" class="textbtn" '+actionAttrs('logout')+'>'+T('Sign out','退出登录')+'</button></div>':btn(T('Sign in','登录'),['loginPage','member'],'primary',true)):telegramSignInNotice())+'<div class="member-card"><img class="member-logo" src="/assets/logo-white.png" alt="HU PAN 湖畔"><p>HU PAN 湖畔</p><h2>'+T('Your personal dining experience','专属用餐体验')+'</h2><p>'+(loyalty?.enabled?T('Your membership','您的会员权益'):T('Membership tiers and benefits will be announced by Hu Pan.','会员等级与权益待餐厅正式公布。'))+'</p></div>'+(S.user&&loyalty?.enabled?'<div class="panel"><h2>'+T('Loyalty points','会员积分')+'</h2><p>'+E(loyaltyLevel(loyalty.level))+' · '+Number(loyalty.points||0)+' '+T('points','积分')+'</p><p>'+E(T(loyalty.benefitsEn,loyalty.benefitsZh))+'</p><label>'+T('Birthday month (optional)','生日月份（选填）')+'<input id="birthday-month" type="number" min="1" max="12" value="'+E(loyalty.birthday_month??'')+'"></label>'+btn(loyalty.member?T('Leave membership','退出会员'):T('Join membership','加入会员'),"joinLoyalty",'primary',true)+'</div>':'')+(S.user?'<div class="panel"><h2>'+T('Dining preferences','用餐偏好')+'</h2><p class="small">'+T('Saved from your last pickup or delivery order and filled in automatically at checkout. Edit here or at checkout; clearing starts blank next time.','来自您上次自提/外卖订单，结账时自动带入；可在此或结账时修改，清空后下次重新填写。')+'</p><label>'+T('Contact name','联系人')+'<input id="guest-contact-name" maxlength="120" autocomplete="name" value="'+E(S.contact?.name||'')+'"></label><label>'+T('Contact phone','联系电话')+'<input id="guest-phone" maxlength="40" type="tel" autocomplete="tel" inputmode="tel" value="'+E(S.contact?.phone||'')+'"></label><fieldset class="delivery-fields"><legend>'+T('Default delivery address','默认配送地址')+'</legend><label>'+T('Community','区域或小区')+'<input id="guest-addr-area" maxlength="90" value="'+E(S.contact?.area||'')+'"></label><label>'+T('Building','楼栋')+'<input id="guest-addr-building" maxlength="90" value="'+E(S.contact?.building||'')+'"></label><label>'+T('Floor','楼层')+'<input id="guest-addr-floor" maxlength="90" value="'+E(S.contact?.floor||'')+'"></label><label>'+T('Unit','房号')+'<input id="guest-addr-unit" maxlength="90" value="'+E(S.contact?.unit||'')+'"></label></fieldset><textarea id="guest-preference" maxlength="500" placeholder="'+T('Favourite dishes or tastes','喜爱的菜品或口味')+'">'+E(S.preference||'')+'</textarea><label class="row"><span>'+T('I consent to restaurant marketing. Optional; withdraw anytime.','我自愿订阅营销消息，可随时撤回。')+'</span><input id="guest-optin" type="checkbox" '+(S.consent?'checked':'')+' style="width:auto"></label>'+btn(T('Save preferences','保存偏好'),"saveProfile",'primary',true)+btn(T('Clear saved details','清空已存资料'),"clearProfile",'outline',true)+'</div>':'')+btn(T('My orders and reservations','我的订单与预约'),['go','orders'],'outline',true)+'<a class="btn outline wide" href="https://wa.me/?text='+encodeURIComponent('HU PAN 湖畔 '+location.origin+'/?from=whatsapp')+'" target="_blank" rel="noopener">'+T('Share on WhatsApp','分享到 WhatsApp')+'</a>'}
const nav=[['home','home','Discover','首页'],['menu','menu','Order','点餐'],['reserve','book','Reserve','订位'],['ai','spark','Qingci','青瓷'],['member','user','Me','我的']];
// The navigation stays mounted across menu fetches, sign-in and content updates.
// Links also have real destinations for WebViews which handle taps as native navigation.
const bar=document.getElementById('main-nav');
function isPlainClick(event){return !event.defaultPrevented&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey}
function followTab(event){
 if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 const target=event.currentTarget.dataset.page;
 event.preventDefault();
 if(target==='reserve')book('casual');
 else if(target==='menu')openMenu('all');
 else go(target);
}
function drawNav(page){
 if(bar.lang!==S.lang||!bar.children.length){
  bar.lang=S.lang;
  bar.innerHTML=nav.map(([key,glyph,en,zh])=>'<a href="'+pageHref(key)+'" data-page="'+key+'">'+icon(glyph)+T(en,zh)+'</a>').join('');
  for(const link of bar.children)link.addEventListener('click',followTab);
 }
 const active=['cart','checkout','detail'].includes(page)?'menu':['orders','order'].includes(page)?'member':page;
 for(const link of bar.children){
  const selected=link.dataset.page===active;
  link.classList.toggle('active',selected);
  if(selected)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
 }
}
const appRoot=document.getElementById('app');
function handleBasketNavigation(event){
 if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 event.preventDefault();
 go('cart');
}
function handleMenuRetry(event){
 if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 event.preventDefault();
 if(event.currentTarget.hasAttribute('data-render-retry')){render();return}
 refreshCatalog({force:true});
}
function bindPrimaryNavigation(){
 for(const control of appRoot.querySelectorAll('[data-basket-entry],a[data-basket]')){
  if(control.primaryNavigationBound)continue;
  control.primaryNavigationBound=true;
  control.addEventListener('click',handleBasketNavigation,true);
 }
 for(const control of appRoot.querySelectorAll('[data-menu-retry]')){
  if(control.menuRetryBound)continue;
  control.menuRetryBound=true;
  control.addEventListener('click',handleMenuRetry,true);
 }
}
function renderMenuFailure(main,error){
 const detail=String(error?.message||error||'Unknown render error').slice(0,240);
 const message=T('The menu could not be displayed.','菜单暂时无法显示。');
 const retry='<button type="button" class="btn outline" data-menu-retry data-render-retry>'+T('Try again','重新加载')+'</button>';
 setMarkup(main,pageHeading(T('Menu','湖畔菜单'))+'<div class="panel error-state" role="alert"><p>'+message+'</p><p class="small">'+E(error?.name||'Error')+': '+E(detail)+'</p>'+catalogDiagnostics()+retry+'</div>');
}
let mountedPage,mountedLanguage,videoObserver;
function mountApp(){
 const actions=new Map(Object.entries({
  go,language,loginPage,logout,openMenu,book,channel,menuCategory,toggleMenuBasket,selectDish,add,reduceLine,refreshTable,bindTable,
  applyCoupon,chooseCoupon,removeCoupon,
  go,language,loginPage,logout,openMenu,book,channel,menuCategory,toggleMenuBasket,selectDish,add,reduceLine,refreshTable,bindTable,openBindSheet,bindBarPrimary,resDate,resGuests,resTime,resSeg,clearMenuSearch,
  retryTelegramSignIn,joinLoyalty,saveProfile,clearProfile,loadMyActivity,locateGuest,demo,updateRequest,reviewForm,showOrder,
  chooseQTime,addQingDishes,askPrompt:i=>askQ(prompts()[i]),restartQ:()=>{Q=freshQ();render();scrollPageTop()},
  addFromDetail:i=>add(i,1,document.getElementById('item-note')?.value||''),
  refreshCatalog:()=>refreshCatalog({force:true}),
 }));
 function handleAction(event){
  if(!isPlainClick(event))return;
  const node=event.target;
  const control=(node instanceof Element?node:node.parentElement)?.closest('[data-action],a[data-basket]');
  if(!control||control.disabled)return;
  if(control.hasAttribute('data-basket')){event.preventDefault();go('cart');return}
  const [name,...args]=JSON.parse(control.dataset.action);
  const run=actions.get(name);
  if(run)run(...(name==='locateGuest'?[control]:args));
 }
 appRoot.addEventListener('click',handleAction);
 document.getElementById('menu-basket').addEventListener('click',handleAction);
 appRoot.addEventListener('input',({target})=>{
  if(target.id==='menu-search'){S.query=target.value;renderMenuResults()}
  if(target.id==='bind-table-input')bindTableDraft=target.value;
  if(target.id==='bind-inline-input'){bindTableDraft=target.value;syncBindBarButton()}
  if(target.dataset.lineNote!==undefined)lineNote(Number(target.dataset.lineNote),target.value);
 });
 appRoot.addEventListener('submit',event=>{
  if(event.target.id!=='qing-form')return;
  event.preventDefault();askQ(event.target.elements.query.value);
 });
 appRoot.addEventListener('error',({target})=>{
  if(!(target instanceof HTMLImageElement)||!target.hasAttribute('data-menu-image'))return;
  const card=document.createElement('span');
  card.className='dish-textcard';card.setAttribute('aria-hidden','true');
  const initial=document.createElement('strong'),label=document.createElement('small');
  initial.textContent=target.dataset.cardInitial||'湖';
  label.textContent=target.dataset.cardLabel||'湖畔';
  card.append(initial,label);
  target.replaceWith(card);
 },true);
 appRoot.innerHTML='<div class="shell"><header class="top"></header><p id="network-status" class="notice" role="status" hidden></p><main></main><div class="status-note"></div></div>';
 window.addEventListener('offline',updateNetworkStatus);
 window.addEventListener('online',()=>{updateNetworkStatus();refreshCatalog({force:true})});
 window.addEventListener('pageshow',event=>{if(event.persisted){updateNetworkStatus();refreshCatalog()}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshCatalog()});
 window.visualViewport?.addEventListener('resize',syncKeyboardViewport);
 window.visualViewport?.addEventListener('scroll',syncKeyboardViewport);
 document.addEventListener('focusin',event=>{if(editableField(event.target))kbFocusHeld=true;syncKeyboardViewport();clearTimeout(kbTimer);kbTimer=setTimeout(()=>{syncKeyboardViewport();revealFocusedField('center')},320)});
 document.addEventListener('focusout',()=>{clearTimeout(kbTimer);kbTimer=setTimeout(()=>{if(!focusedField())kbFocusHeld=false;syncKeyboardViewport()},140)});
 drawNav(S.page);
 if(typeof IntersectionObserver==='function')videoObserver=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
   if(!isIntersecting)continue;
   videoObserver.unobserve(target);target.poster=target.dataset.poster;target.src=target.dataset.video;
  }
 },{rootMargin:'240px'});
}
/* Keyboard & viewport sync (Telegram WebView, above all iOS).
   Round 2 (v90) — why v89 failed Beta's iPhone check: v89 gated
   body.kb-open on stableViewportHeight() - visibleViewportHeight() > 80,
   but visibleViewportHeight() read window.visualViewport first, and in
   Telegram's iOS WKWebView the software keyboard never shrinks the
   visual viewport (nor window.innerHeight). The Telegram fallback only
   ran when visualViewport was missing entirely, which never happens on
   iOS — so the diff stayed ~0, kb-open never engaged, --hp-visible-height
   was never set, and the bottom bar kept floating over the keyboard.
   The hide rule itself was fine: body.kb-open #app-controls targets the
   <footer id="app-controls"> that wraps <nav id="main-nav">. The class
   simply never arrived.
   Qingci's composer and the reservation fields share one mechanism:
   both are ordinary in-flow fields inside the single #app scroller
   (telegram-apple body is a grid: #app 1fr + footer auto, footer
   position:static). Neither has a fixed bar of its own; both get
   covered because the grid height stays at the stable (keyboard-free)
   height while iOS pans the visible area up, parking the footer row
   right above the keyboard.
   Round 2 layers three independent signals, any one is enough:
   1) Telegram's native metric first: WebApp.viewportHeight is the real
      visible height and drops when the keyboard opens; the
      viewportChanged handler re-runs the sync, and a stable report of
      full height clears the focus hold (dismissed keyboard restores
      the bar even if the field keeps focus).
   2) Hard focus rule: focusin on any editable field raises
      kbFocusHeld and hides the bottom bar immediately — no height
      threshold is consulted. focusout to a non-field clears it.
   3) While open, --hp-visible-height mirrors the Telegram visible
      height, so the telegram-apple grid (and the #app scroller inside
      it) is exactly as tall as what the user can see, and the focused
      field is scrolled into that area — a second, centred pass runs
      ~320ms after focusin, once the keyboard animation has settled.
   When everything closes, class and variable are removed again, so no
   stale height or hidden nav can linger. */
let kbTimer=0,kbScrollTimer=0,kbFocusHeld=false;
const editableField=el=>!!el&&!!el.matches&&el.matches('input:not([type=checkbox]):not([type=radio]):not([type=hidden]),textarea,select');
function focusedField(){return editableField(document.activeElement)?document.activeElement:null}
function visibleViewportHeight(){
 /* Telegram first (round 2): WebApp.viewportHeight tracks the keyboard;
    visualViewport in the iOS WebView does not. */
 const tgH=window.Telegram?.WebApp?.viewportHeight;
 if(tgH&&tgH>0)return Math.round(tgH);
 const vv=window.visualViewport;
 if(vv&&vv.scale===1)return vv.height;
 return window.innerHeight;
}
function stableViewportHeight(){
 const stable=window.Telegram?.WebApp?.viewportStableHeight;
 if(stable)return stable;
 const vv=window.visualViewport;
 return Math.max(window.innerHeight,vv&&vv.scale===1?Math.round(vv.height+vv.offsetTop):0);
}
function keyboardShrunk(){return stableViewportHeight()-visibleViewportHeight()>80}
function revealFocusedField(block='nearest'){
 clearTimeout(kbScrollTimer);
 kbScrollTimer=setTimeout(()=>{
  const el=focusedField();if(!el)return;
  try{el.scrollIntoView({block})}catch{try{el.scrollIntoView()}catch{}}
 },90);
}
function syncKeyboardViewport(){
 const field=focusedField();
 const shrunk=keyboardShrunk();
 const open=!!field&&(kbFocusHeld||shrunk);
 document.body.classList.toggle('kb-open',open);
 if(document.body.classList.contains('telegram-apple')){
  if(open||shrunk){document.body.style.setProperty('--hp-visible-height',Math.floor(visibleViewportHeight())+'px');if(field)revealFocusedField()}
  else document.body.style.removeProperty('--hp-visible-height');
 }else if(open)revealFocusedField();
}
function updateNetworkStatus(){
 const node=document.getElementById('network-status');
 node.hidden=navigator.onLine!==false;
 node.textContent=node.hidden?'':T('You are offline. Check your connection and try again.','网络已断开，请检查连接后重试。');
}
function setMarkup(node,html){
 if(node.lastMarkup===html)return false;
 node.innerHTML=html;node.lastMarkup=html;return true;
}
const PAGE_TITLES={home:'HU PAN 湖畔 | Dining by the Creek',menu:['Menu · HU PAN','菜单 · HU PAN'],detail:['Menu · HU PAN','菜单 · HU PAN'],cart:['Basket · HU PAN','购物车 · HU PAN'],checkout:['Checkout · HU PAN','结算 · HU PAN'],sandbox:['Checkout · HU PAN','结算 · HU PAN'],reserve:['Reserve · HU PAN','预订 · HU PAN'],tea:['Reserve · HU PAN','预订 · HU PAN'],ai:['Qingci · HU PAN','青瓷 · HU PAN'],member:['My Hu Pan · HU PAN','我的湖畔 · HU PAN'],login:['Sign in · HU PAN','登录 · HU PAN'],orders:['My orders · HU PAN','我的订单 · HU PAN'],order:['Order progress · HU PAN','订单进度 · HU PAN'],story:['Stories · HU PAN','湖畔故事 · HU PAN']};
function render(){
 const page=S.page,lang=S.lang;
 document.documentElement.lang=lang==='zh'?'zh-CN':'en';
 const title=PAGE_TITLES[page];document.title=Array.isArray(title)?T(title[0],title[1]):(title||PAGE_TITLES.home);
 updateNetworkStatus();
 /* Draw the tab bar first: it must survive a failure in any page template
    below (#main-nav:empty is display:none, so a late draw can strand the
    session with no navigation at all). */
 drawNav(page);
 syncKeyboardViewport();
 const header=appRoot.querySelector('header'),main=appRoot.querySelector('main');
 /* v99：页头账户位与内容区同口径等身份判定（identityReady）。此前只看
    S.user，刷新时身份未决（S.user 暂为 null）先渲染「Sign in」，判定完成
    才换成 Member——已登录顾客每次刷新都会闪一下登录入口（v98 复验实测）。
    未决期间渲染同尺寸中性占位（小转圈、无动作），判定后才按结果渲染
    Member / Sign in。 */
 const accountTool=identityReady?
  '<button type="button" class="tool" '+actionAttrs(S.user?['go','member']:['loginPage','member'])+' aria-label="'+(S.user?T('Member','会员'):T('Sign in','登录'))+'">'+icon('user')+'</button>':
  '<button type="button" class="tool" disabled aria-label="'+T('Loading','加载中')+'"><span class="hp-spinner hp-spinner-sm" aria-hidden="true"></span></button>';
 setMarkup(header,'<button type="button" class="brand" '+actionAttrs(['go','home'])+'><img class="brand-logo" src="/assets/logo.png" alt="HU PAN 湖畔"><span class="brand-word"><b>HU PAN</b><small>DUBAI</small></span></button>'+
  '<div class="tools"><button type="button" class="tool lang" '+actionAttrs('language')+' aria-label="Change language">'+T('中文','EN')+'</button>'+
  '<button type="button" class="tool" '+actionAttrs(['go','orders'])+' aria-label="'+T('Orders','订单')+'">'+icon('order')+'</button>'+
  '<button type="button" class="tool" data-basket-entry '+actionAttrs(['go','cart'])+' aria-label="'+T('Basket','购物车')+'">'+icon('bag')+(qtyTotal()?'<em>'+qtyTotal()+'</em>':'')+'</button>'+
  accountTool+'</div>');
 const narrow=['cart','checkout','sandbox','reserve','login','member','ai','orders','order'].includes(page);
 main.className=page==='home'?'':'main'+(narrow?' narrow':'');
 if(page==='menu'){
  const update=mountedPage===page&&mountedLanguage===lang&&main.querySelector('#menu-browser');
  catalogDiagnosticsData.menuRender=update?'updating':'building';
  try{
   if(update)renderMenuPage(main);
   else{setMarkup(main,menuPage());syncMenuCategory()}
   catalogDiagnosticsData.menuRender=catalogReady?'ready':'waiting for catalog';
  }catch(error){
   console.error('Menu render failed',error);
   catalogDiagnosticsData.menuRender=update?'update failed':'build failed';
   renderMenuFailure(main,error);
  }
  if(mountedPage!=='menu')try{videoObserver?.disconnect()}catch(error){console.warn('Video observer cleanup failed',error)}
 }else if(page==='home'&&mountedPage===page&&mountedLanguage===lang){
  setMarkup(main.querySelector('.service-links'),homeServiceLinks());
  setMarkup(main.querySelector('#home-status'),typeof homeStatus==='function'?homeStatus():'');
  setMarkup(main.querySelector('#home-menu-status'),warning());
  setMarkup(main.querySelector('#home-channel'),homeChannel());
 }else{
  const show=({home,story:journalPage,detail:()=>foodPage(S.item),cart:checkout,checkout,reserve:reservePage,orders:ordersPage,order:orderPage,sandbox:demoPage,login:loginPageHTML,member:memberPage,ai}[page]||home);
  if(setMarkup(main,show())){
   bindRequestDraft();
   videoObserver?.disconnect();
   for(const video of main.querySelectorAll('video[data-video]')){
    if(videoObserver)videoObserver.observe(video);else{video.poster=video.dataset.poster;video.src=video.dataset.video}
   }
  }
 }
 mountedPage=page;mountedLanguage=lang;
 renderMenuBasket();
 appRoot.querySelector('.status-note').textContent=!catalogReady||referenceCatalog()?'':liveMode()?T('HU PAN · Pay at the restaurant or on delivery','湖畔 · 到店或货到付款'):T('Trial only · No actual orders or payments','试运营演练 · 不实际出餐或收款');
 bindPrimaryNavigation();
 if(page==='login'&&identityReady){
  const node=document.getElementById('guestCode'),key=JSON.stringify([tgConfig.configured,tgConfig.username,lang]);
  if(node.loginKey!==key){node.loginKey=key;mountLogin(node,tgConfig,false,lang==='zh',signedIn)}
  const webNode=document.getElementById('webLogin');
  if(webNode&&webNode.dataset.webKey!==lang){webNode.dataset.webKey=lang;delete webNode.dataset.webMounted;mountWebLogin(webNode,{zh:lang==='zh',onLogin:signedIn})}
 }
}
