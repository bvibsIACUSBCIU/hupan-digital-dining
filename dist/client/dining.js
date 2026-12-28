'use strict';
const tableCode=new URLSearchParams(location.search).get('table');
let manual=false,manualId=null,table=null,catalogReady=false,working=false,invoice=null;
const basketScope=()=>[manual?'staff-'+manualId:S.user?.id,table?.id,table?.diningId].join('|');
function restoreBasket(){
 try{
  const saved=JSON.parse(sessionStorage.getItem('hp-basket'));
  S.cart=saved?.scope===basketScope()&&saved.items?saved.items:{};
 }catch{S.cart={}}
}
const dateDubai=(n=0)=>new Date(Date.now()+4*3600000+n*86400000).toISOString().slice(0,10);
const amount=f=>fmt(f/100);
const cartLines=()=>Object.entries(S.cart).map(([id,line])=>({id,qty:line.qty,note:line.note||''}));
const cartTotal=()=>cartLines().reduce((s,l)=>s+(menu.find(d=>d.id===l.id)?.priceFils||0)*l.qty,0);
const warning=()=>!catalogReady?'':launchCfg.paused?'<p class="notice">'+T('Requests are paused. Please contact the restaurant.','新申请已暂停，请联系餐厅。')+'</p>':liveMode()?'':'<p class="notice">'+T('Trial only. No food will be prepared and no payment taken.','试运营演练，不实际出餐或收款。')+'</p>';
async function readTable(){
 if(new URLSearchParams(location.search).get('staff')==='1'&&!tableCode){
  const res=await fetch('/api/staff/me');
  const staff=res.ok?await res.json():null;
  manual=!!staff?.permissions.includes('manage_orders');
  manualId=staff?.staff?.id;
  if(!manual){location.replace('/staff-login');return}
 }
 if(!tableCode)return;
 S.fulfil='dinein';
 try{table=await commerce('table?code='+encodeURIComponent(tableCode))}catch{table=null}
}
function tableInfo(){
 if(S.fulfil!=='dinein')return '';
 return '<div class="notice">'+(table?E(table.area)+' · '+T('Table ','桌号 ')+E(table.id):T('Scan your table’s QR code','请扫桌上二维码'))+
 (!table?.open?' · '+T('Ask staff to open the table','请联系服务员开台')+(table?btn(T('Refresh','刷新'),'readTable().then(render)','outline'):''):'')+'</div>';
}
async function refreshCatalog(){
 try{
  const c=await commerce('catalog');
  if(!Array.isArray(c.items))throw Error();
  launchCfg=c;
  menu.splice(0,menu.length,...c.items.map(d=>({...d,name:d.name||d.nameZh,price:d.priceFils/100,available:d.active&&!d.inquiry&&d.stock!==0})));
  catalogReady=true;
 }catch{catalogReady=false}
 if(['menu','cart','home'].includes(S.page)||!document.querySelector('form')&&['reserve','checkout'].includes(S.page))render();
}
function channel(f){S.fulfil=f;openMenu()}
function chooseChannel(f){S.fulfil=f;S.filter='all';invoice=null;render()}
function channels(){
 return '<div class="modes">'+(manual?['pickup','delivery']:['dinein','pickup','delivery']).map(f=>btn(fulfilLabel(f),"chooseChannel('"+f+"')",S.fulfil===f?'primary':'outline')).join('')+'</div>'+tableInfo();
}
function picture(d){
 const src=d.image?'/api/commerce/product-image?key='+encodeURIComponent(d.image):d.photo;
 return src?`<img loading="lazy" src="${E(src)}" alt="" onerror="this.remove()">`:'';
}
function tags(d){
 const w=d.waitMinutes;
 return [...(d.tags||[]).map(k=>k==='signature'?T('Signature','招牌'):T("Chef’s choice","厨师推荐")),w?w.min+'–'+w.max+T(' min',' 分钟'):''].filter(Boolean).join(' · ');
}
function selectDish(i){S.item=i;go('detail')}
function foodPage(i){
 const d=menu[i];if(!d)return menuPage();
 return back('menu')+`<div class="food-view"><div>${picture(d)}</div><section>
 <small>${E(tags(d))}</small><h1>${E(tm(d,'name'))}</h1><h2>${amount(d.priceFils)}</h2>
 <p>${E(tm(d,'desc'))}</p><p>${E(d.allergens||T('Please tell staff about any allergies or spice preferences.','如有过敏或辣度要求，请告知服务员。'))}</p>
 ${!d.available||!d[S.fulfil]?contactLinks():`<textarea id="item-note" maxlength="300" placeholder="${T('Special requests','做法要求')}"></textarea>${btn(T('Add to basket','加入购物车'),"add("+i+",1,document.getElementById('item-note').value)")}${btn(T('View basket','查看购物车'),"go('cart')",'outline')}`}</section></div>`;
}
function menuResults(){
 const rows=menu.map((d,i)=>({d,i})).filter(({d})=>(d[S.fulfil]||d.inquiry)&&d.active&&
 (S.filter==='all'||d.group===S.filter)&&(d.name+d.nameZh).toLowerCase().includes(S.query.trim().toLowerCase()));
 return rows.map(({d,i})=>`<article class="plate-card">
 <button class="plate-photo" onclick="selectDish(${i})" aria-label="${E(tm(d,'name'))}">${picture(d)}</button>
 <div><small>${E(tags(d))}</small><button class="plate-name" onclick="selectDish(${i})">${E(tm(d,'name'))}</button>
 <div class="plate-bottom"><b>${amount(d.priceFils)}</b>${d.inquiry?btn(T('Ask','询价'),'selectDish('+i+')','outline'):!d.available?T('Sold out','售罄'):`<button class="plus-dish" aria-label="${T('Add ','加入')}${E(tm(d,'name'))}" onclick="add(${i})">${S.cart[d.id]?.qty||''} +</button>`}</div></div></article>`).join('')||'<p>'+T('No matching dishes','没有匹配的菜品')+'</p>';
}
function menuPage(){
 return (manual?'<a href="/operations">← 员工代录 · 返回核单</a>':'')+head(T('Menu','湖畔菜单'),T('Please tell staff about allergies and spice preferences.','过敏原及辣度要求请告知服务员。'))+channels()+warning()+
 (!S.user&&!manual?btn(T('Sign in with Telegram to order','使用 Telegram 登录后点菜'),"loginPage('menu')",'primary',true):'')+
 (!catalogReady?btn(T('Reload menu','重新加载菜单'),'refreshCatalog()'):`
 <div class="lookup"><input type="search" value="${E(S.query)}" placeholder="${T('Search dishes','搜索菜品')}" oninput="S.query=this.value;document.getElementById('plates').innerHTML=menuResults()">
 <select aria-label="${T('Category','分类')}" onchange="S.filter=this.value;render()"><option value="all">${T('All categories','全部分类')}</option>
 ${(launchCfg.categories||[]).map(c=>`<option value="${E(c.id)}" ${S.filter===c.id?'selected':''}>${E(T(c.nameEn||c.name,c.nameZh))}</option>`).join('')}</select></div>
 <div id="plates">${menuResults()}</div>`)+
 (qtyTotal()?`<button class="basket-bar" onclick="go('cart')">${T('Basket','购物车')} · ${qtyTotal()}<b>${amount(cartTotal())} →</b></button>`:'');
}
function cartRows(edit=false){
 return cartLines().map((l,n)=>{
  const i=menu.findIndex(d=>d.id===l.id),d=menu[i];
  return `<div class="basket-row"><div>${E(d?tm(d,'name'):l.id)} × ${l.qty} ${!d?.available||!d[S.fulfil]?T('Unavailable','当前不可用'):''}
  ${edit?`<input maxlength="300" value="${E(l.note)}" placeholder="${T('Dish notes','做法备注')}" oninput="lineNote(${n},this.value)">`:E(l.note)}</div><b>${amount((d?.priceFils||0)*l.qty)}</b>
  ${edit?`<div class="counter"><button onclick="reduceLine(${n})">−</button><button onclick="add(${i})">+</button></div>`:''}</div>`;
 }).join('')+'<h3>'+T('Food subtotal','菜品小计')+' · '+amount(cartTotal())+'</h3>';
}
function lineNote(n,v){S.cart[cartLines()[n].id].note=v;persist()}
function reduceLine(n){const k=cartLines()[n].id;if(--S.cart[k].qty===0)delete S.cart[k];persist();render()}
function validCart(){return catalogReady&&qtyTotal()>0&&cartLines().every(l=>menu.some(d=>d.id===l.id&&d.available&&d[S.fulfil]&&(d.stock==null||l.qty<=d.stock)))}
function cartPage(){
 return head(T('Your basket','本次点菜'))+channels()+(qtyTotal()?cartRows(true):'')+
 btn(T('Continue browsing','继续选菜'),"openMenu()",'outline',true)+
 (validCart()?btn(T('Review order','核对订单'),"go('checkout')",'primary',true):qtyTotal()?'<p>'+T('Remove unavailable dishes or refresh the menu.','请移除不可用菜品或刷新菜单。')+'</p>':'');
}
const signIn=p=>btn(T('Sign in with Telegram','使用 Telegram 登录'),"loginPage('"+p+"')",'primary',true)+contactLinks();
const field=(key,label,type='text',extra='')=>`<label>${label}<input required name="${key}" type="${type}" maxlength="90" ${extra}></label>`;
const contactFields=()=>field('name',T('Name','称呼'))+field('phone',T('Contact phone · unverified','联系电话 · 未验证，仅供联系'),'tel');
const whenField=(offset=0,date=dateDubai(offset))=>field('date',T('Dubai date','迪拜日期'),'date',`value="${E(date)}" min="${dateDubai(offset)}" max="${dateDubai(7)}" ${offset?'onchange="checkAvailability()"':''}`);
const notesField=()=>`<label>${T('Allergies or requests','过敏提示或其他要求')}<textarea name="note" maxlength="800">${E(S.qNote||'')}</textarea></label>`;
const submitButton=label=>`<label class="row"><input type="checkbox" required style="width:auto"> ${liveMode()?T('I agree to the service terms below. Staff will confirm.','我同意下方服务条款，申请须经员工确认。'):T('I understand this is a trial.','我知道这是演练。')}</label><button class="btn primary wide" type="submit">${label}</button>`;
function checkout(){
 if(!S.user&&!manual)return signIn('checkout');
 if(!validCart())return cartPage();
 if(launchCfg.paused)return warning()+contactLinks();
 if(S.fulfil==='delivery'&&liveMode()&&!launchCfg.deliveryLive)return head(T('Delivery is not open','外卖暂未开放'))+contactLinks();
 const delivery=S.fulfil==='delivery',dine=S.fulfil==='dinein';
 return back('cart')+head(fulfilLabel(S.fulfil))+tableInfo()+warning()+cartRows()+
 (dine&&!table?.diningId?contactLinks():`<form class="order-form" onsubmit="sendRequest(event,false)">
 ${manual?'<label>代录来源<select name="source"><option value="phone">电话</option><option value="whatsapp">WhatsApp</option></select></label>':''}
 ${dine?'':contactFields()+whenField()+field('time',T('Requested time · Dubai','期望时间 · 迪拜'),'time')}
 ${delivery?field('area',T('Community','区域或小区'))+field('building',T('Building','楼栋'))+field('floor',T('Floor','楼层'))+field('unit',T('Unit','房号'))+
 '<p>'+T('Delivery fee pending. Staff will check the distance. Confirm the final total in My orders before preparation.','运费待核。员工核实距离后，请在我的订单确认总额，确认后再备餐。')+'</p><select name="pay"><option value="cash">'+T('Cash on delivery','货到付现金')+'</option><option value="card">'+T('Card on delivery','货到刷卡')+'</option></select>':''}
 ${delivery&&!manual&&launchCfg.locationEnabled?btn(T('Optional · use current location for distance only','可选 · 仅用当前位置估算距离'),'locateGuest(this)','outline'):''}
 ${notesField()}${submitButton(T('Submit for staff review','提交给服务员核单'))}</form>`)+
 (delivery&&!manual?btn(T('USDT simulation · no order','USDT 模拟 · 不生成订单'),'demo()','outline',true)+'<div id="demo"></div>':'');
}
function locateGuest(button){
 if(!navigator.geolocation)return toast(T('Staff will check distance','由员工核实距离'));
 button.disabled=true;
 navigator.geolocation.getCurrentPosition(({coords})=>{
  button.form.coords={lat:coords.latitude,lng:coords.longitude};
  button.textContent=T('Location attached for calculation only','已附定位，仅用于算距');
 },()=>{button.disabled=false;toast(T('Staff will check distance','由员工核实距离'))},{timeout:8000});
}
async function demo(confirm=false){
 if(working)return;
 working=true;
 try{
  const x=await commerce(confirm?'demo-confirm':'demo-invoice',confirm?{invoice_id:invoice.id}:{items:cartLines()});
  invoice=x.invoice;
  const node=document.getElementById('demo');
  if(node)node.innerHTML=`<section class="panel"><h2>USDT · ${T('Simulation','模拟')}</h2><p>${amount(invoice.amount_aed_fils)} · ${(invoice.amount_usdt_cents/100).toFixed(2)} USDT</p>
  <p>${T('Fixed demo rate 3.6725 · 15 minutes · No money transferred','固定演示汇率 3.6725 · 有效 15 分钟 · 无资金转移')}</p>
  ${confirm?T('Simulated receipt · No order','已模拟到账 · 未生成订单'):btn(T('Simulate receipt','模拟到账'),'demo(true)')}</section>`;
 }catch{toast(T('Check basket or start a new demo.','请检查购物车或重新开始演示。'))}finally{working=false}
}
let suggestedBooking=null;
function book(occasion='casual',suggestion=null){
 suggestedBooking=suggestion;
 if(suggestion)S.guests=suggestion.guests;
 S.occasion=occasion;S.qNote='';go('reserve');
}
function reservePage(){
 if(!catalogReady)return head(T('Reservations','预订餐桌'))+btn(T('Reload','重新加载'),'refreshCatalog()');
 return head(T('Reservations','预订餐桌'),T('Request 1–7 days ahead. Staff confirmation required.','可提前 1–7 天申请，须经员工确认。'))+warning()+
 (!S.user?signIn('reserve'):`<form class="order-form" id="booking" onsubmit="sendRequest(event,true)">
 ${whenField(1,suggestedBooking?.date)}${field('guests',T('Guests','人数'),'number','min="1" max="30" value="'+S.guests+'" onchange="checkAvailability()"')}
 <label>${T('Dubai time','迪拜时间')}<select name="time" required></select></label>
 ${contactFields()}${notesField()}${qtyTotal()?'<label><input style="width:auto" type="checkbox" name="preorder">'+T('Share basket as preferences only','将购物车作为偏好，不预留库存')+'</label>':''}
 ${submitButton(T('Request a table','提交预约申请'))}</form>${contactLinks()}`);
}
async function checkAvailability(){
 const f=document.getElementById('booking');if(!f)return;
 const seq=++availabilitySeq,select=f.elements.time;
 select.innerHTML='<option value="">…</option>';
 try{
  const x=await commerce('availability?date='+encodeURIComponent(f.elements.date.value)+'&guests='+Number(f.elements.guests.value));
  if(seq!==availabilitySeq||!f.isConnected)return;
  const preferred=suggestedBooking;
  suggestedBooking=null;
  select.innerHTML=x.slots.filter(s=>s.available).map(s=>'<option>'+E(s.time)+'</option>').join('')||'<option value="">'+T('No tables available','暂无可用桌位')+'</option>';
  if(preferred&&preferred.date===f.elements.date.value&&preferred.guests===Number(f.elements.guests.value)){
   if(x.slots.some(s=>s.available&&s.time===preferred.time))select.value=preferred.time;
   else{
    select.prepend(new Option(T('Time changed. Choose again.','该时段已不可选，请重选。'),''));
    select.value='';
   }
  }
 }catch{if(seq===availabilitySeq)select.innerHTML='<option value="">'+T('Please check date and party size','请检查日期和人数')+'</option>'}
}
async function sendRequest(event,booking){
 event.preventDefault();
 if(working)return;
 const form=event.target,x=Object.fromEntries(new FormData(form));
 if(!booking&&!validCart())return toast(T('Check your basket','请核对购物车'));
 working=true;
 const id=booking?'booking':'order';
 const draft={...commerceMeta,...x,items:booking&&!x.preorder?[]:cartLines(),acceptTrial:!liveMode(),acceptLive:liveMode()};
 if(booking)Object.assign(draft,{guests:Number(x.guests),occasion:S.occasion});
 else Object.assign(draft,{fulfil:S.fulfil,pay:x.pay||'cash',expected_total_fils:cartTotal(),code:tableCode,diningId:table?.diningId,address:{...form.coords,area:x.area,building:x.building,floor:x.floor,unit:x.unit}});
 try{
  // Remember only a digest and request key across a lost response/reload.
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({...draft,sid:null}))))).join('-');
  const storage='hp-pending-'+id+'-'+basketScope();
  let prior;try{prior=JSON.parse(sessionStorage.getItem(storage))}catch{}
  draft.key=prior?.hash===hash?prior.key:crypto.randomUUID();
  sessionStorage.setItem(storage,JSON.stringify({hash,key:draft.key}));
  if(manual&&!booking){
   const result=await fetch('/api/operations/manual',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(draft)});
   const j=await result.json();if(!result.ok)throw Error(j.error);
   alert('已代录 · '+j.order.id);S.cart={};persist();sessionStorage.removeItem(storage);location.assign('/operations');return;
  }
  await commerce(booking?'reservations':'orders',draft);
  sessionStorage.removeItem(storage);
  if(!booking){S.cart={};persist()}
  S.qNote='';go('orders');
 }catch(e){
  const messages={intake_changed:T('Service changed. Refresh before retrying.','接单设置已变，请刷新。'),paused:T('Requests paused','暂停接单'),outside_delivery_area:T('Outside delivery area. Contact us.','超出配送范围，请联系餐厅。'),minimum_order:T('Below minimum','未到起送金额')+' '+amount(launchCfg.minDeliveryFils),table_closed:T('Table closed. Ask staff and scan again.','餐次已结束，请联系员工重新扫码。'),outside_hours:T('Choose a future time within service hours.','请选择营业时段内的未来时间，堂食请留意截单时间。'),slot_unavailable:T('Slot unavailable. Choose another.','时段已满，请重选。'),stock_or_price_changed:T('Menu changed. Check your basket again.','价格或库存已变，请重新核对。'),invalid_order:T('Check phone, items and quantity.','请检查电话、菜品及数量。')};
  toast(messages[e.message]||T('Could not confirm. Check My orders before retrying.','未能确认，请先查看我的订单再重试。'));
  if(e.message==='stock_or_price_changed'){go('cart');refreshCatalog()}
 }finally{working=false}
}
async function updateRequest(type,i,accept=false,decline=false){
 const o=(type==='order'?S.orders:S.reservations)[i];
 if(!o||!confirm(accept?T('Confirm ','确认总额 ')+amount(o.total_fils):T('Cancel this request?','确认撤销申请？')))return;
 try{await commerce(accept||decline?'accept-fee':'cancel',{type,id:o.id,status:decline?'decline_fee':'accept_fee',total:o.total_fils})}catch{toast(T('Check the latest status','请查看最新状态'))}
 await loadMyActivity();
}
function ordersPage(){
 if(!S.user)return signIn('orders');
 const state={submitted:T('Pending','待核'),reviewed:T('Reviewed','已核单'),preparing:T('In POS · preparing','已录收银机 · 备餐中'),ready:T('Ready','已备妥'),completed:T('Completed','已完成'),cancelled:T('Cancelled','已撤销'),rejected:T('Declined','未接受')};
 return head(T('My orders & bookings','我的订单与预约'))+btn(T('Refresh','刷新'),'loadMyActivity()','outline')+btn(T('Order more','加菜'),"openMenu()")+
 ['order','reservation'].map(type=>(type==='order'?S.orders:S.reservations).map((o,i)=>`<article class="panel request">
 <small>${o.mode==='live'?'':T('Trial · ','演练 · ')}${o.table_id?T('Table ','桌号 ')+E(o.table_id):''} ${E(o.id)}</small>
 <h3>${o.fulfil?fulfilLabel(o.fulfil):T('Booking','预约')} · ${o.status==='ready'&&o.delivered_at?T('Handed over','已交付'):o.status==='ready'&&o.enRoute?T('On the way','配送中'):o.status==='reviewed'&&!o.fulfil?T('Confirmed','已确认'):state[o.status]}</h3>
 ${E(o.pickup_date||o.date||'')} ${E(o.preferred_time||o.time)}
 <p>${(o.items||o.preorder||[]).map(l=>E(tm(l,'name'))+' × '+l.qty).join(' · ')}</p>
 ${o.fulfil==='delivery'?o.feePending?T('Delivery fee pending · ','运费待核 · '):T('Delivery ','运费 ')+amount(o.fee_fils)+' · ':''}
 <b>${o.fulfil?amount(o.total_fils):o.guests+T(' guests',' 位')}</b>
 ${o.mode==='live'&&o.fulfil?({collected:T(' · Receipt recorded',' · 已登记收款'),refunded:T(' · Refunded',' · 已退款')})[o.payment_status]||'':''}<p>${E(o.staff_note)}</p>
 ${o.status==='submitted'?btn(T('Cancel request','撤销申请'),"updateRequest('"+type+"',"+i+")",'outline'):''}
 ${o.confirmFee&&o.status==='reviewed'?btn(T('Accept total with delivery','同意含运费总额'),"updateRequest('order',"+i+",true)")+btn(T('Decline & cancel','不同意并撤单'),"updateRequest('order',"+i+",false,true)",'outline'):""}</article>`).join('')).join('')+
 (S.orders.length+S.reservations.length?'':activityLoaded?T('No current requests','暂无申请'):'…');
}
// Refresh server state after returning from Telegram, and remove ended table visits.
async function resumeDining(){
 if(document.hidden||working||!S.user)return;
 if(S.page==='orders')await loadMyActivity();
 if(!table?.diningId||!tableCode)return;
 try{
  const active=await commerce('table?code='+encodeURIComponent(tableCode));
  if(active.diningId===table.diningId)return;
 }catch(e){if(!['table_not_found','invalid_table_code'].includes(e.message))return}
 table=null;S.cart={};persist();S.orders=[];go('menu');
 toast(T('Visit ended. Please scan the QR code again.','本轮用餐已结束，请重新扫码。'));
}
document.addEventListener('visibilitychange',resumeDining);
setInterval(resumeDining,20000);
render();
