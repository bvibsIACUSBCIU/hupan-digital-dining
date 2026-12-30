'use strict';
const $=id=>document.getElementById(id),status=$('launchStatus'),escapeHTML=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const money=v=>'AED '+(Number(v||0)/100).toFixed(2);let role,config,menu=[],ledger=[];
/* B-04：动态文案按统一语言机制 hpI18n 取当前语言单语显示，不再中英并排。 */
const langIsEn=()=>window.hpI18n?.lang==='en';
const catName=c=>langIsEn()?(c.nameEn||c.nameZh):(c.nameZh||c.nameEn);
async function api(p,body){const r=await fetch('/api/operations/launch/'+p,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw Error(j.error||'request_failed');return j}
function inform(msg){status.textContent=msg}
const message=e=>({open_orders:'请先暂停接单，待正式订单处理完毕后再切换演练。',staff_permission_denied:'当前角色无权执行此操作；退款仅限店长或老板。',launch_requirements:'正式模式缺少已核定菜品、桌位、双语条款或餐厅确认。',active_booking_conflict:'存在未来已确认预约，暂不能调整桌位或时段长度。',product_conflict:'菜品或库存已发生变化，请刷新后重新编辑。',settlement_conflict:'订单非正式、金额不一致、已入账或状态不符合。',invalid_settings:'请检查营业时段、桌位与费用。',invalid_import:'请检查 JSON 数组、菜品内容、重复编号和文件大小（最多 1 MB）。',invalid_wait:'请完整填写等待时间范围，最短时间不能超过最长时间。',invalid_product:'请检查编号、中英文名称、售价及数量。',staff_permission_denied:'权限不足。'})[e.message]||(langIsEn()?'Request failed: '+e.message:'操作未完成：'+e.message);
function choosePanel(panel){for(const el of document.querySelectorAll('.launch-panel'))el.hidden=el.id!==panel;for(const el of document.querySelectorAll('[data-panel]'))el.classList.toggle('selected',el.dataset.panel===panel);if(panel==='finance')location.assign('/finance');if(panel==='crm')loadCRM();if(panel==='loyalty')loadLoyalty()}
const productForm=$('productForm'),settingsForm=$('settingsForm'),f=(form,k)=>form.elements[k];
const field=k=>f(productForm,k);
const productText=['id','group','name','nameZh','size','desc','descZh','allergens','craft'];
const channels=['dinein','pickup','delivery'];
const productTags=['signature','chefs_choice'];
let editing=null;
function reviewHint(){
  const price=field('price').value;
  const changed=editing&&Math.round(Number(price)*100)!==editing.priceFils;
  const managerRole=['manager','owner'].includes(role); /* v80：改价核定归全权账号（老板/店长同级） */
  field('approved').disabled=!price||changed&&!managerRole||!managerRole;
  if(changed&&managerRole)field('approved').checked=true;
  if(field('approved').disabled&&!managerRole)field('approved').checked=editing?.approved===true&&!changed;
  const compare=editing&&editing.priceFils!=null&&price
    ?'价格对照：'+money(editing.priceFils)+' → '+money(Math.round(Number(price)*100))+'。':'';
  const pending=editing?.pendingPriceFils;
  const pendingNote=pending!=null?('有待审新价：'+money(pending)+'（现价 '+money(editing.priceFils)+'）。老板/店长把价格填为待审价保存即核定生效；保持现价保存即驳回待审价。'):'';
  $('reviewHint').textContent=!price?'待定价菜品不能上架（定价与上下架分开）。'
    :changed?compare+(managerRole?'老板/店长改价直接生效，保存即按新价对顾客可见。'
      :'改价将提交待审：待审期间该菜继续按现价对顾客可见，核定后才切换新价，驳回则保持现价。')
    :(editing?'当前价 '+money(editing.priceFils)+'，未改价。售罄/恢复只改库存，上下架只改可见性。'+pendingNote:'');
  for(const key of channels){
    field(key).disabled=field('inquiry').checked||role==='kitchen'||role==='marketing';
    if(field('inquiry').checked)field(key).checked=false;
  }
}
field('price').oninput=field('inquiry').onchange=reviewHint;
function editProduct(p){
  editing=p||null;
  productForm.reset();
  $('productNotice').textContent='';
  $('historyPanel').open=false;
  $('historyPanel').hidden=!p?.updatedAt;
  for(const key of productText)if(p)field(key).value=p[key]??'';
  field('id').readOnly=!!p;
  field('price').required=p?.priceFils!==null;
  field('price').value=p?.priceFils==null?'':(p.priceFils/100).toFixed(2);
  field('stock').value=p?.stock??'';
  field('waitMin').value=p?.waitMinutes?.min??'';
  field('waitMax').value=p?.waitMinutes?.max??'';
  for(const key of ['active',...channels,'approved','inquiry'])if(p)field(key).checked=p[key]===true;
  for(const tag of productTags)field(tag).checked=!!p?.tags.includes(tag);
  field('inquiry').disabled=field('size').readOnly=!!p?.id.startsWith('m26-064-');
  const img=$('imagePreview');
  img.onerror=()=>{img.hidden=true};
  img.hidden=!p?.photo;
  if(p?.photo)img.src=p.photo;else img.removeAttribute('src');
  reviewHint();
  for(const el of $('productList').children)el.classList.toggle('selected',el.dataset.id===p?.id);
}
function showProducts(){
  const list=$('productList'),query=$('menuQuery').value.trim().toLowerCase(),group=$('menuGroup').value;
  const filters={pending:p=>!p.approved||p.pendingPriceFils!=null,approved:p=>p.approved,unknown:p=>p.priceFils==null,
    off:p=>!p.active,empty:p=>p.stock===0,inquiry:p=>p.inquiry};
  const match=filters[$('menuFilter').value];
  const scroll=list.scrollTop;
  list.replaceChildren();
  for(const p of menu){
    if(group&&p.group!==group||match&&!match(p)||![p.id,p.name,p.nameZh].join(' ').toLowerCase().includes(query))continue;
    const b=document.createElement('button');
    b.type='button';b.className='kb-doc';b.dataset.id=p.id;
    b.classList.toggle('selected',p.id===editing?.id);
    const price=p.priceFils==null?'待定价':money(p.priceFils);
    const state=!p.active?'下架':p.inquiry?'只询价':p.stock===0?'售罄':p.stock==null?'上架':'余 '+p.stock;
    b.innerHTML=(p.photo?'':'<span class="hp-tag" data-tone="muted">文字卡 · 无图</span> ')
      +'<b>'+escapeHTML(p.nameZh)+'</b><small>'+price+' · 定价:'+(p.approved?'已核定':'待审核')
      +(p.pendingPriceFils!=null?' · 待审新价:'+money(p.pendingPriceFils):'')
      +' · 上下架:'+(p.active?'上架':'下架')+' · 库存:'+(p.stock===0?'售罄':p.stock==null?'不限':'余 '+p.stock)
      +(p.inquiry?' · 只询价':'')+'</small>';
    b.onclick=()=>{editProduct(p);if(matchMedia('(max-width:700px)').matches)productForm.scrollIntoView()};
    list.append(b);
  }
  list.scrollTop=scroll;
  $('menuCount').textContent='显示 '+list.childElementCount+' / '+menu.length+' 项（含规格和做法）';
}
$('menuQuery').oninput=$('menuGroup').onchange=$('menuFilter').onchange=showProducts;
let menuData=null;
function loadMenu(a){
  menuData=a;
  menu=a.products;
  const groups=new Map(a.categories.map(c=>[c.id,catName(c)]));
  for(const p of menu)if(!groups.has(p.group))groups.set(p.group,p.group+'（旧分类）');
  for(const el of [$('menuGroup'),field('group')]){
    const previous=el.value;
    el.replaceChildren();
    if(el===$('menuGroup'))el.add(new Option('全部分类',''));
    for(const [id,name] of groups)el.add(new Option(name,id));
    if(groups.has(previous))el.value=previous;
  }
  showProducts();
  editProduct(menu.find(p=>p.id===editing?.id)||menu[0]);
}
async function loadSettings(){
  const a=await api('settings');
  config=a.settings;
  for(const key of ['paused','deliveryApproved'])f(settingsForm,key).checked=!!config[key];
  f(settingsForm,'latitude').value=config.origin?.lat??'';
  f(settingsForm,'longitude').value=config.origin?.lng??'';
  loadMenu(a);
  for(const key of ['opening','closing','slotMinutes','deliveryArea','policyZh','policyEn'])f(settingsForm,key).value=config[key]??'';f(settingsForm,'fee').value=config.deliveryFeeFils/100;f(settingsForm,'minimum').value=config.minDeliveryFils/100;f(settingsForm,'tables').value=config.tables.map(t=>t.id+','+t.capacity).join('\n');f(settingsForm,'live').checked=config.live;f(settingsForm,'approved').checked=config.approved;inform(config.paused?'已暂停新申请':config.live?'正式接单 · 外卖'+(config.deliveryApproved?'已开放':'未开放'):'试运营中 · 正式经营参数待餐厅核定')}
$('newProduct').onclick=()=>{editProduct();field('id').focus()};
productForm.onsubmit=async e=>{
  e.preventDefault();
  const btn=e.submitter||productForm.querySelector('[type=submit]');
  btn.disabled=true;
  const selected=editing;
  try{
    const x={image:selected?.image||'',expectedUpdatedAt:selected?.updatedAt??null};
    for(const k of productText)x[k]=field(k).value;
    for(const k of ['active',...channels,'approved','inquiry'])x[k]=field(k).checked;
    x.tags=productTags.filter(k=>field(k).checked);
    x.priceFils=field('price').value===''?null:Math.round(Number(field('price').value)*100);
    x.stock=field('stock').value===''?null:Number(field('stock').value);
    const min=Number(field('waitMin').value),max=Number(field('waitMax').value);
    if((min||max)&&(!min||min>max))throw Error('invalid_wait');
    x.waitMinutes=min?{min,max}:null;
    const file=$('productImage').files[0];
    if(file){
      const r=await fetch('/api/operations/launch/image',{method:'POST',headers:{'content-type':file.type},body:file});
      const uploaded=await r.json();
      if(!r.ok)throw Error(uploaded.error);
      x.image=uploaded.key;
    }
    const j=await api('product',x);
    const index=menu.findIndex(p=>p.id===x.id);
    if(index===-1)menu.push(j.product);else menu[index]=j.product;
    showProducts();
    if(editing===selected){
      editProduct(j.product);
      $('productNotice').textContent=j.pricePending?'新价格已提交待审：该菜继续按现价对顾客可见，老板/店长核定后切换新价。':j.priceChanged?'新价格已直接生效。':(langIsEn()?'Product saved':'菜品已保存');
    }
  }catch(err){$('productNotice').textContent=message(err)}
  finally{btn.disabled=false}
};
async function importProducts(printed){
  const notice=$('menuNotice');
  $('importPrinted').disabled=$('importFile').disabled=true;
  try{
    let payload={source:'menu-2026'};
    if(!printed){
      const file=$('menuFile').files[0];
      if(!file||file.size>1000000)throw Error('invalid_import');
      const items=JSON.parse(await file.text());
      if(!Array.isArray(items))throw Error('invalid_import');
      payload={items};
    }
    if(!await hpConfirm('将补录缺失的菜品并刷新菜单。当前未保存的编辑会丢失，继续吗？'))return;
    const result=await api('menu-import',payload);
    notice.textContent='新增 '+result.inserted+' 项，跳过已有编号 '+result.skipped+' 项。';
    loadMenu(await api('settings'));
  }catch(err){notice.textContent=message(err instanceof SyntaxError?Error('invalid_import'):err)}
  finally{$('importPrinted').disabled=$('importFile').disabled=false}
}
$('importPrinted').onclick=()=>importProducts(true);
$('importFile').onclick=()=>importProducts(false);
$('historyPanel').ontoggle=async()=>{
  if(!$('historyPanel').open||!editing)return;
  const out=$('menuHistory'),selected=editing;
  const actions={import:'导入',create:'新增',inventory:'订单库存变动',approve:'核定',unapprove:'撤销核定',price:'改价',edit:'编辑'};
  out.innerHTML=window.hpSpin?.html||'';
  try{
    const {history}=await api('menu-history?id='+encodeURIComponent(selected.id));
    if(editing!==selected)return;
    out.textContent=history.length?'':'暂无记录';
    const value=(k,v)=>v==null?(k==='stock'?'不限':'—'):k==='priceFils'?money(v):typeof v==='object'?JSON.stringify(v):String(v);
    for(const h of history){
      const row=document.createElement('article'),detail=document.createElement('small');
      row.textContent=new Date(h.changedAt).toLocaleString('zh-CN',{timeZone:'Asia/Dubai'})+' · '+h.actor+' · '+actions[h.action];
      const keys=h.before?Object.keys(h.after).filter(k=>JSON.stringify(h.before[k])!==JSON.stringify(h.after[k])):['nameZh','priceFils','approved'];
      detail.textContent=keys.map(k=>k+' '+(h.before?value(k,h.before[k])+' → ':'')+value(k,h.after[k])).join(' · ');
      row.append(detail);out.append(row);
    }
  }catch(err){if(editing===selected)out.textContent=message(err)}
};
settingsForm.onsubmit=async e=>{e.preventDefault();const btn=e.submitter;btn.disabled=true;try{const x={};for(const k of ['opening','closing','deliveryArea','policyZh','policyEn'])x[k]=f(settingsForm,k).value;x.slotMinutes=Number(f(settingsForm,'slotMinutes').value);x.deliveryFeeFils=Math.round(Number(f(settingsForm,'fee').value)*100);x.minDeliveryFils=Math.round(Number(f(settingsForm,'minimum').value)*100);x.tables=f(settingsForm,'tables').value.split('\n').filter(t=>t.trim()).map(t=>{const a=t.split(',');return{id:a[0].trim(),capacity:Number(a[1])}});for(const key of ['paused','deliveryApproved'])x[key]=f(settingsForm,key).checked;
 const lat=f(settingsForm,'latitude').valueAsNumber,lng=f(settingsForm,'longitude').valueAsNumber;
 if(Number.isFinite(lat)!==Number.isFinite(lng))throw Error('invalid_settings');
 x.origin=Number.isFinite(lat)?{lat,lng}:null;
 x.approved=f(settingsForm,'approved').checked;x.live=f(settingsForm,'live').checked;
 if(config&&(x.live!==config.live||x.paused!==config.paused)){
  const scope='正式开关变更范围：新订单/预约将记入'+(x.live?'正式账本':'演练账本')+(x.paused?'，且暂停新申请（已有订单与收银继续）':'，并开放新申请')+'。历史记录不转换。确认保存？';
  if(!await hpConfirm(scope))return;
 }await api('settings',x);await loadSettings();inform(langIsEn()?'Settings saved':'营业配置已保存')}catch(e){inform(message(e))}finally{btn.disabled=false}};
let crmCache=[];
function drawCRM(){
 const q=($('crmQuery')?.value||'').trim().toLowerCase();
 const rows=crmCache.filter(c=>!q||String(c.name||c.user_id).toLowerCase().includes(q));
 $('crmRows').innerHTML=rows.map(c=>'<article><b>'+escapeHTML(c.name||'顾客')+' · '+money(c.spent)+'</b><small>正式订单 '+c.orders+' 单 · 平均实收 '+money(c.orders?c.spent/c.orders:0)+' · '+(c.consent?'已授权营销':'未授权营销（不用于营销）')+(c.last_order?' · 最近 '+new Date(c.last_order).toLocaleDateString('zh-CN',{timeZone:'Asia/Dubai'}):'')+'</small></article>').join('')
  ||'<p>'+(crmCache.length?'筛选无结果。':'暂无正式客户消费记录。')+'</p>';
}
async function loadCRM(){try{const j=await api('crm');crmCache=j.customers||[];drawCRM()}catch(e){inform(message(e))}}
$('crmQuery')?.addEventListener('input',drawCRM);
(async()=>{try{if(window.hpAuth?.cached){$('launchContent').hidden=false;$('launchSpin').hidden=true}const r=await window.hpAuth.verify();if(r.status===401){location.replace('/staff-login?next=launch'+(location.hash?'&hash='+encodeURIComponent(location.hash.slice(1)):''));return}const j=r.body;role=j.staff?.role;const perms=j.permissions||[];
 const managerRole=['manager','owner'].includes(role),ownerView=role==='owner',frontline=['cashier','waiter','cashier_waiter'].includes(role);
 if(!managerRole&&!ownerView&&!frontline&&role!=='kitchen'&&role!=='marketing'){$('launchSpin').hidden=true;inform('该员工角色无权查看此页面。');return}
 $('launchContent').hidden=false;$('launchSpin').hidden=true;
 const visible={products:true,settings:managerRole,finance:managerRole||ownerView||frontline,crm:managerRole||ownerView||frontline,loyalty:managerRole||ownerView||frontline||role==='marketing'}; /* v80：老板/店长同级全权，营业设置两人均可 */
 for(const el of document.querySelectorAll('[data-panel]')){el.hidden=!visible[el.dataset.panel];el.onclick=()=>choosePanel(el.dataset.panel)}
 await loadSettings();
 if(role==='kitchen'||role==='marketing'){
   // 厨房仅售罄/恢复；营销仅查看。服务端同步强制。
   for(const el of productForm.querySelectorAll('input,select,textarea,button'))el.disabled=true;
   if(role==='kitchen'){field('stock').disabled=false;const q=$('quickStock');if(q)q.disabled=false;
     const submit=productForm.querySelector('[type=submit]');if(submit)submit.disabled=false;}
   $('newProduct').hidden=true;$('importPrinted').hidden=true;$('importFile').hidden=true;
 }
 if(!managerRole){$('importPrinted').hidden=true;$('importFile').hidden=true}
 const selected=location.hash.slice(1);
 choosePanel(visible[selected]?selected:'products');
 const names={owner:'老板',manager:'店长',cashier:'收银',waiter:'服务员',cashier_waiter:'收银兼服务员',kitchen:'厨房（仅售罄）',marketing:'营销（菜单查看/发券）'};
 inform('已授权 · '+(names[role]||role)+(managerRole?' · 改价直接生效':frontline?' · 改价提交待审 · 退款仅限店长/老板':''));
}catch(e){inform(message(e))}})();

async function loyaltyRequest(path='',body){const r=await fetch('/api/operations/loyalty'+path,body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw Error(j.error);return j}
async function loadLoyalty(){try{const j=await loyaltyRequest(),x=j.rules,form=$('loyaltyForm');f(form,'points').value=x.pointsPerAed;f(form,'silver').value=x.silverFils/100;f(form,'gold').value=x.goldFils/100;f(form,'benefitsZh').value=x.benefitsZh;f(form,'benefitsEn').value=x.benefitsEn;f(form,'enabled').checked=x.enabled;
 $('loyaltyState').textContent=x.enabled
  ?'积分已正式启用：仅对新完成的已支付会员订单发放，退款自动撤销。关闭前请确认对顾客权益的影响。'
  :'积分当前关闭（默认），不会自动启用；须店长确认规则后手动开启。';form.querySelector('button').disabled=!['manager','owner'].includes(role); /* v80：会员规则保存归全权账号（老板/店长同级） */$('couponForm').hidden=false;const out=$('couponRows');out.replaceChildren();for(const c of j.coupons){const a=document.createElement('article'),b=document.createElement('b'),s=document.createElement('small');b.textContent=c.code+' · '+money(c.discount_fils);s.textContent='最低消费 '+money(c.minimum_fils)+' · '+c.used+'/'+c.max_uses+' · '+(c.enabled?'启用':'停用')+' · '+new Date(c.expires_at).toLocaleString('en-AE',{timeZone:'Asia/Dubai'});a.append(b,s);if(c.enabled&&['manager','owner'].includes(role)){const btn=document.createElement('button');btn.className='tertiary';btn.textContent='停用 / Disable';btn.onclick=async()=>{if(await hpConfirm('确认停用优惠券 '+c.code+'？')){try{await loyaltyRequest('/coupon',{action:'disable',code:c.code});await loadLoyalty()}catch(e){inform(message(e))}}};a.append(btn)}out.append(a)}if(!j.coupons.length)out.textContent='尚无优惠券。';$('reviewSummary').textContent=j.summary.count?j.summary.count+' 条 · 平均 '+Number(j.summary.avg).toFixed(1)+' / 5':'暂无正式评价';$('reviewRows').innerHTML=j.reviews.map(v=>'<article><b>'+escapeHTML(v.telegram_name||v.user_id)+' · '+v.rating+' / 5</b><small>'+escapeHTML(v.order_id)+'</small><p>'+escapeHTML(v.comment)+'</p></article>').join('')}catch(e){inform(message(e))}}
$('loyaltyForm').onsubmit=async e=>{e.preventDefault();const x=Object.fromEntries(new FormData(e.target));try{if(f(e.target,'enabled').checked&&!await hpConfirm('确认正式启用积分？启用后对新完成的已支付会员订单发放积分；顾客结账页已支持优惠码与可用券选择。'))return;await loyaltyRequest('',{enabled:f(e.target,'enabled').checked,pointsPerAed:Number(x.points),silverFils:Math.round(Number(x.silver)*100),goldFils:Math.round(Number(x.gold)*100),benefitsZh:x.benefitsZh,benefitsEn:x.benefitsEn});await loadLoyalty();inform('会员规则已保存')}catch(e){inform(message(e))}};
$('couponForm').onsubmit=async e=>{e.preventDefault();const x=Object.fromEntries(new FormData(e.target));try{await loyaltyRequest('/coupon',{code:x.code,discount_fils:Math.round(Number(x.discount)*100),minimum_fils:Math.round(Number(x.minimum)*100),max_uses:Number(x.uses),expires_at:Date.parse(x.expiry+'+04:00')});e.target.reset();await loadLoyalty();inform('优惠券已创建')}catch(e){inform(message(e))}};

/* v47：当前菜品一键售罄/恢复供应 + 记住菜单筛选，减少进表单改库存的步数。 */
(function(){
 const b=document.createElement('button');b.type='button';b.className='tertiary';b.id='quickStock';
 productForm.append(b);
 const sync=()=>{b.hidden=!editing;b.textContent=editing?.stock===0?'恢复供应（库存不限）':'一键售罄（库存设为 0）'};
 setInterval(sync,700);sync();
 b.onclick=()=>{if(!editing)return;field('stock').value=editing.stock===0?'':'0';productForm.requestSubmit()};
 try{
  const saved=JSON.parse(localStorage.getItem('hpMenuFilter')||'{}');
  if(saved.q)$('menuQuery').value=saved.q;if(saved.f)$('menuFilter').value=saved.f;if(saved.g)$('menuGroup').value=saved.g;
  const save=()=>localStorage.setItem('hpMenuFilter',JSON.stringify({q:$('menuQuery').value,f:$('menuFilter').value,g:$('menuGroup').value}));
  ['menuQuery','menuFilter','menuGroup'].forEach(id=>$(id).addEventListener('input',save));
 }catch{}
})();


/* v58 上架/下架与售罄分开的一键操作；旧锚点在页内切换也生效。 */
(function(){
 const b=document.createElement('button');b.type='button';b.className='tertiary';b.id='quickActive';
 productForm.append(b);
 const sync=()=>{b.hidden=!editing;b.textContent=editing?.active?'下架此菜（顾客不可见，库存不变）':'上架此菜（库存不变）'};
 setInterval(sync,700);sync();
 b.onclick=()=>{if(!editing)return;field('active').checked=!editing.active;productForm.requestSubmit()};
 window.addEventListener('hashchange',()=>{
  const panel=location.hash.slice(1);
  const btn=document.querySelector('[data-panel="'+panel+'"]');
  if(btn&&!btn.hidden)choosePanel(panel);
 });
})();
/* v70 语言切换：静态文案经统一 hpI18n（role-nav）交换并持久化；本页动态文案暂为中文。 */
(()=>{const b=$('lang');if(!b)return;b.textContent=window.hpI18n?.lang==='en'?'中文':'EN';
 b.onclick=()=>{const next=(window.hpI18n?.lang||'zh')==='zh'?'en':'zh';window.hpI18n?.set(next);b.textContent=next==='en'?'中文':'EN'};})();
/* B-04：语言切换后分类下拉按新语言重建（loadMenu 保留当前选中分类）。 */
window.addEventListener('hp-lang-change',()=>{if(menuData)loadMenu(menuData)});
