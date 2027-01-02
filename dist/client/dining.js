'use strict';
const catalogDiagnosticsData=document.documentElement.dataset;
catalogDiagnosticsData.diningVersion='v'+(catalogDiagnosticsData.release||'?');
let tableCode=new URLSearchParams(location.search).get('table');
/* v105 缺陷1 根因（诊断定案）：入口此前只认 ?table= 与 TG startapp t_ 令牌，
   短链形态 /?t=<32位桌码> 从未被解析——用 ?t= 打开时 tableCode 恒为 null，
   与登录状态无关（并非登录跳转丢参，而是入口解析环节缺失；?table= 的 SPA
   登录链路经审计不丢参：pageUrl 保留 search、signedIn/resolveIdentity
   落定后均 readTable）。命中短链时归一化为 ?table= 写回地址栏，后续既有
   链路统一承接，未登录→登录→回点餐页照常绑桌。 */
if(!tableCode){
 const short=new URLSearchParams(location.search).get('t');
 if(short&&/^[0-9a-f]{32}$/i.test(short.trim())){
  tableCode=short.trim().toLowerCase();
  try{const url=new URL(location.href);url.searchParams.delete('t');url.searchParams.set('table',tableCode);history.replaceState(history.state,'',url)}catch{}
 }
}
// Telegram deep link: t.me/<bot>?startapp=t_<32-hex code> (a bare code also works).
if(!tableCode){
 const start=telegramLaunch().start||new URLSearchParams(location.search).get('tgWebAppStartParam')||'';
 const match=String(start).match(/^(?:t_)?([0-9a-f]{32})$/i);
 if(match)tableCode=match[1].toLowerCase();
}
/* v105 缺陷1 兜底：入口桌码暂存 sessionStorage。同标签会话内的全页跳转
   （如在小程序里改点 Bot 菜单按钮、以不带桌码的 URL 整页重载）会丢查询
   参数；会话未冷启动（hp3-booted 已置位=同一会话的后续装载）且地址栏无
   桌码时用暂存恢复并写回 ?table=。冷开不恢复；离桌（switchService）、
   本桌结束（endTable）、桌码查无（bindTable）时清除，暂存 2 小时过期。 */
const ENTRY_TABLE_KEY='hp-entry-table';
function stashEntryTable(code){try{if(code)sessionStorage.setItem(ENTRY_TABLE_KEY,JSON.stringify({code,at:Date.now()}))}catch{}}
function clearEntryTable(){try{sessionStorage.removeItem(ENTRY_TABLE_KEY)}catch{}}
if(tableCode)stashEntryTable(tableCode);
else{
 try{
  const saved=JSON.parse(sessionStorage.getItem(ENTRY_TABLE_KEY)||'null');
  if(saved?.code&&/^[0-9a-f]{32}$/.test(saved.code)&&Date.now()-saved.at<2*3600000&&sessionStorage.getItem('hp3-booted')){
   tableCode=saved.code;
   const url=new URL(location.href);url.searchParams.set('table',tableCode);history.replaceState(history.state,'',url);
  }
 }catch{}
}
let bindTableDraft='';
let manual=false,manualId=null,table=null,tableLoading=false,tableEnded=false;
/* v98 缺陷2：查桌在途请求与最近一次查桌失败类型。readTable 并发调用并入
   同一请求；bindTable 靠 tableLoadError 区分「桌码无效」（not_found/
   invalid）与「瞬时失败」（网络/服务端），后者不得误报桌码无效。 */
let tableLoad=null,tableLoadError=null;
let catalogReady=false,catalogLoading=false,catalogError=false,catalogRequest=null,working=false,invoice=null;
let catalogFetchedAt=0,catalogSlow=false;
let catalogSource='none';
const referenceCatalog=()=>catalogSource.startsWith('printed-');
const catalogUrl='/api/commerce/catalog';
let orderDraft={},orderError='',focusedOrder=null;
let couponState=null,couponList=null,couponMsg='';
const basketOwner=()=>manual?'staff-'+manualId:String(S.user?.id??'');
const basketScope=()=>[basketOwner(),S.fulfil,table?.open?tableCode:null,table?.open?table.diningId:null].join('|');
function restoreBasket(allowGuest=false,initial=false){
 try{
  const saved=JSON.parse(sessionStorage.getItem('hp-basket'));
  const sameOwner=saved?.owner===basketOwner(), guest=allowGuest&&saved?.owner===''&&!manual&&!tableCode;
  if(initial&&!tableCode&&(sameOwner||guest)&&Object.keys(saved.items||{}).length&&['pickup','delivery'].includes(saved.fulfil))S.fulfil=saved.fulfil;
  const previousDinein=table?.diningId&&saved?.scope===[S.user?.id,table.id,table.diningId].join('|');
  const unassignedDinein=(sameOwner||allowGuest&&saved?.owner===''&&!manual)&&S.fulfil==='dinein'&&saved?.scope===[saved.owner,'dinein','',''].join('|');
  if(guest&&saved.fulfil===S.fulfil&&qtyTotal()){persist();return}
  S.cart=saved?.scope===basketScope()||previousDinein||unassignedDinein||(guest&&saved.fulfil===S.fulfil)?saved.items||{}:{};
  if(unassignedDinein||!sameOwner&&guest)persist();
 }catch{S.cart={}}
}
function clearOrderDraft(){orderDraft={};orderError='';invoice=null;couponState=null;couponMsg=''}
const dateDubai=(n=0)=>new Date(Date.now()+4*3600000+n*86400000).toISOString().slice(0,10);
const amount=f=>fmt(f/100);
const cartLines=()=>Object.entries(S.cart).map(([id,line])=>({id,qty:line.qty,note:line.note||''}));
const cartTotal=()=>cartLines().reduce((s,l)=>s+(menu.find(d=>d.id===l.id)?.priceFils||0)*l.qty,0);
/* v78 VAT（Beta 2026-12-31 启用）：顾客侧期望总额必须与服务端 pricing.computeTotals
   完全同口径——税基=小计-优惠（不含配送费）、税率取 publicCatalog 透出的
   vatRateBps、half-up 舍入（floor((base*bps+5000)/10000)）。配送费在提交时
   服务端恒为待核（fee=0），故期望总额不含配送费；员工核费后按快照税率重算。
   服务端未启用 VAT（vatEnabled=false）时 vatFilsFor 恒 0，页面不显示 VAT 行。 */
const vatFilsFor=base=>{const b=Math.max(0,Math.round(base)||0);return launchCfg.vatEnabled?Math.floor((b*(launchCfg.vatRateBps||0)+5000)/10000):0};
/* v86 配送费预估（Beta 2026-12-31 拍板）：配送结账页按顾客自选的区域与
   距离档位即时预估运费与含运费预估总额，页面明示「预估，以餐厅确认为准」。
   费率与服务端 deliveryQuote 的员工核定口径逐项一致：区域为云溪港且菜品
   小计满 300 AED 免运；市内（云溪港/市内其他区域，配送范围 20km 内）满
   500 AED 免运；否则 ≤15km 为 50 AED、15–20km 为 100 AED。预估基数为
   优惠前菜品小计（与服务端核单 quote 的 subtotal 口径一致）。
   预估仅作展示：提交时服务端仍按运费待核入账（expected_total 不含运费），
   员工按实际距离核定后经顾客同意/不同意环节确认最终总额，原流程不变。 */
const deliveryEstimateFils=(subtotalFils,zone,band)=>{
 const free=(zone==='creek'&&subtotalFils>=30000)||(zone!=='other'&&subtotalFils>=50000);
 return free?0:band==='gt15'?10000:5000;
};
function deliveryEstimateBox(d){
 const zone=d.est_zone||'city',band=d.est_band||'le15',est=deliveryEstimateFils(cartTotal(),zone,band);
 const opt=(name,value,label)=>'<option value="'+value+'" '+((name==='est_zone'?zone:band)===value?'selected':'')+'>'+label+'</option>';
 return '<fieldset class="delivery-fields estimate-fields"><legend>'+T('Delivery fee estimate · restaurant confirmation prevails','运费预估 · 以餐厅确认为准')+'</legend>'+
 '<label>'+T('Delivery area','配送区域')+'<select name="est_zone">'+
 opt('est_zone','creek',T('Dubai Creek Harbour','迪拜云溪港'))+
 opt('est_zone','city',T('Other Dubai city area','迪拜市内其他区域'))+
 opt('est_zone','other',T('Other eligible area','其他可配送区域'))+'</select></label>'+
 '<label>'+T('Distance','距离档位')+'<select name="est_band">'+
 opt('est_band','le15',T('Within 15 km','15 公里内'))+
 opt('est_band','gt15',T('15–20 km','15–20 公里'))+'</select></label>'+
 '<div class="row"><span>'+T('Estimated delivery fee','预估运费')+'</span><strong>'+(est?amount(est):T('Free delivery','免运费'))+'</strong></div>'+
 '<div class="row"><span>'+T('Estimated total incl. delivery','预估总额（含运费）')+'</span><strong>'+amount(payableFils()+est)+'</strong></div>'+
 '<p class="small">'+T('Estimate only. The restaurant verifies the actual distance when confirming your order, and you confirm the final total before preparation.','此为预估：餐厅确认时按实际距离核定，最终总额经您同意后才开始备餐。')+'</p></fieldset>';
}
const payableFils=()=>{const base=cartTotal()-couponDiscount();return base+vatFilsFor(base)};
const vatLabel=()=>'VAT '+((launchCfg.vatRateBps||0)/100)+'%';
const warning=()=>!catalogReady||referenceCatalog()?'':launchCfg.paused?'<p class="notice">'+T('Requests are paused. Please contact the restaurant.','新申请已暂停，请联系餐厅。')+'</p>':liveMode()?'':'<p class="notice">'+T('Trial only. No food will be prepared and no payment taken.','试运营演练，不实际出餐或收款。')+'</p>';
async function readTable(){
 /* 已有查桌在途时并入同一请求：并发调用方（身份解析、登录、绑桌）都等
    同一次查桌落定，避免后到者读到未落定的中间状态。 */
 if(tableLoad)return tableLoad;
 tableLoad=loadTable();
 try{await tableLoad}finally{tableLoad=null}
}
async function loadTable(){
 if(new URLSearchParams(location.search).get('staff')==='1'&&!tableCode){
  const staff=await fetchTimeout('/api/staff/me',{},8000,r=>r.ok?r.json():null);
  manual=!!staff?.permissions.includes('manage_orders');
  manualId=staff?.staff?.id;
  if(!manual){location.replace('/staff-login');return}
  if(S.fulfil==='dinein')S.fulfil='pickup';
 }
 if(!tableCode||tableLoading)return;
 const code=tableCode,previous=table?.diningId;
 tableLoading=true;tableLoadError=null;
 try{
  const current=await commerce('table?code='+encodeURIComponent(code));
  if(code!==tableCode)return;
  if(previous&&current.diningId!==previous){endTable();return}
 if(!tableEnded){
   table=current;
   if(!previous&&table.open&&qtyTotal())persist();
  }
 }catch(e){
  if(code===tableCode)tableLoadError=e?.message||'request_failed';
  if(code===tableCode&&(!previous||['table_not_found','invalid_table_code'].includes(e.message))){
  if(previous)endTable();else table=null;
  }
 }
 finally{tableLoading=false}
}
function endTable(){
 tableEnded=true;
 table=null;
 clearEntryTable();
 S.cart={};
 clearOrderDraft();
 persist();
}
function tableInfo(){
 if(S.fulfil!=='dinein')return '';
 if(!tableCode)return '<div class="notice table-context bind-bar" role="status"><span>'+T('Browse first — bind your table before submitting.','可先选菜，提交前绑定桌台。')+'</span>'+
  '<div class="bind-inline"><input id="bind-inline-input" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="'+T('Enter or paste the table code','输入或粘贴桌码')+'" aria-label="'+T('Table code','桌码')+'" value="'+E(bindTableDraft)+'">'+
  '<button type="button" class="btn primary bind-bar-btn" data-bind-bar-btn '+actionAttrs('bindBarPrimary')+'>'+E(bindBarLabel())+'</button></div>'+
  '<button type="button" class="bind-more" '+actionAttrs('openBindSheet')+'>'+T('More ways to bind','更多绑定方式')+'</button></div>';
 const state=tableLoading||!identityReady?'<span class="hp-spinner hp-spinner-sm" aria-hidden="true"></span>':
  tableEnded?T('This visit has ended. Ask staff for the current QR code.','本轮用餐已结束，请向服务员获取当前桌码。'):
  !table?T('Table code unavailable. Ask staff or refresh.','桌码暂不可用，请联系服务员或刷新。'):
  !table.open?T('Table bound — ready to order','已绑定桌号，可直接下单'):
  T('Table bound','已绑定桌号');
 return '<div class="notice table-context" role="status"><strong>'+fulfilLabel('dinein')+
  (table?' · '+T('Table ','桌号 ')+E(table.id):'')+'</strong><span>'+state+'</span>'+
  (tableCode&&!tableEnded&&!tableLoading&&!table?.open?btn(T('Refresh table','刷新桌台'),"refreshTable",'outline'):'')+
  (table?.open?'<span class="table-change-note">'+T('To change tables, please ask staff.','更换桌台请联系服务员。')+'</span>':'')+'</div>';
}
/* v95 P6⑤：菜品详情页顶部不再整卡渲染绑桌卡——未绑时整卡（输入框+按钮+
   更多方式）占首屏约 1/4（VM 实测），把菜品图挤下去。详情页只保留一行
   条：未绑时一句话 +「绑定桌台」按钮（点开绑桌弹层，输码/扫码功能不减），
   已绑时一句话显示桌号与状态。菜单页与结算页仍用完整 tableInfo()。 */
function tableInfoCompact(){
 if(S.fulfil!=='dinein')return '';
 if(!tableCode)return '<div class="notice table-context bind-strip" role="status"><span>'+T('Dine in — bind your table before submitting.','到店用餐 · 提交前绑定桌台即可。')+'</span>'+btn(T('Bind table','绑定桌台'),'openBindSheet','outline')+'</div>';
 const state=tableLoading||!identityReady?'<span class="hp-spinner hp-spinner-sm" aria-hidden="true"></span>':
  tableEnded?T('This visit has ended. Ask staff for the current QR code.','本轮用餐已结束，请向服务员获取当前桌码。'):
  !table?T('Table code unavailable. Ask staff or refresh.','桌码暂不可用，请联系服务员或刷新。'):
  !table.open?T('Table bound — ready to order','已绑定桌号，可直接下单'):
  T('Table bound','已绑定桌号');
 return '<div class="notice table-context bind-strip" role="status"><strong>'+fulfilLabel('dinein')+
  (table?' · '+T('Table ','桌号 ')+E(table.id):'')+'</strong><span>'+state+'</span></div>';
}
let bindSheetOpen=false;
/* v95 P3：绑桌错误改为弹层内常驻内联错误行（此前只有一闪而过的 toast，
   toast 消失后弹层静默、顾客不知发生了什么）。错误保留到下一次输入、
   绑桌成功或关闭弹层为止。 */
let bindError='';
function setBindError(message){
 bindError=message;
 if(bindSheetOpen)renderBindSheet();
}
function openBindSheet(){bindSheetOpen=true;renderBindSheet()}
function closeBindSheet(){bindSheetOpen=false;bindError='';const sheet=document.getElementById('bind-sheet');if(sheet)sheet.remove();document.body.classList.remove('sheet-locked')}
function renderBindSheet(){
 const oldSheet=document.getElementById('bind-sheet');if(oldSheet)oldSheet.remove();document.body.classList.remove('sheet-locked');
 if(!bindSheetOpen)return;
 const sheet=document.createElement('div');
 sheet.id='bind-sheet';sheet.className='bind-sheet';sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');sheet.setAttribute('aria-label',T('Bind table','绑定桌台'));
 const count=qtyTotal();
 sheet.innerHTML='<div class="bind-sheet-card"><div class="sheet-grip" aria-hidden="true"></div>'+
  '<div class="row"><h2>'+T('Bind table','绑定桌台')+'</h2><button type="button" class="sheet-close" data-bind-close aria-label="'+T('Close','关闭')+'">'+icon('close')+'</button></div>'+
  (count?'<p class="small">'+T('Your '+count+' selected dish(es) will be kept.','已选的 '+count+' 份菜品会为你保留。')+'</p>':'')+
  '<button type="button" class="btn primary wide" data-bind-scan>'+T('Scan the table QR code','扫描桌上二维码')+'</button>'+
  '<p class="bind-or">'+T('or use the table code','或使用桌码')+'</p>'+
  '<div class="bind-table"><input id="bind-table-input" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="'+
  T('Paste your table QR link or enter the table code','粘贴桌码链接或输入桌码')+'" aria-label="'+
  T('Table code','桌码')+'" value="'+E(bindTableDraft)+'"><button type="button" class="btn outline" data-bind-paste>'+T('Paste','粘贴')+'</button></div>'+
  (bindError?'<p class="bind-error" role="alert">'+E(bindError)+'</p>':'')+
  /* v95 P3 连带修复：弹层在 #app 之外（挂在 body 上），旧按钮走 data-action
     委托（只挂在 #app 上）永远点不响——输完码点「绑定桌台」毫无反应，
     连 toast 都没有。改直连监听，与扫码/粘贴同口径。 */
  '<button type="button" class="btn primary wide" data-bind-submit>'+T('Bind table','绑定桌台')+'</button>'+
  '<p class="small">'+T('A table number alone cannot bind. If you have trouble, please ask staff.','仅输入桌号无法绑定。如遇问题，请联系服务员。')+'</p></div>';
 document.body.append(sheet);document.body.classList.add('sheet-locked');
 sheet.addEventListener('click',event=>{if(event.target===sheet)closeBindSheet()});
 sheet.querySelector('[data-bind-close]').addEventListener('click',closeBindSheet);
 sheet.querySelector('[data-bind-paste]').addEventListener('click',async()=>{
  try{const text=await navigator.clipboard.readText();const input=sheet.querySelector('#bind-table-input');input.value=text;bindTableDraft=text;input.focus()}catch{toast(T('Paste is unavailable. Long-press the field to paste.','无法自动读取剪贴板，请长按输入框粘贴。'))}
 });
 sheet.querySelector('[data-bind-scan]').addEventListener('click',()=>{
  scanTableQr(text=>{const input=sheet.querySelector('#bind-table-input');if(input){input.value=text;bindTableDraft=text}bindTable(text)});
 });
 sheet.querySelector('[data-bind-submit]').addEventListener('click',()=>bindTable());
 sheet.querySelector('#bind-table-input').addEventListener('input',event=>{
  bindTableDraft=event.target.value;
  /* v95 P3：错误保留到下一次输入——一输入就清掉错误行。 */
  if(bindError){bindError='';sheet.querySelector('.bind-error')?.remove()}
 });
 sheet.querySelector('#bind-table-input').focus();
}
// Only a full 32-hex table code binds a table; a table number alone is guessable.
/* v105 缺陷2：解析与弹层文案对齐——完整链接两种形态（?table= 与短链 ?t=）、
   t_ 令牌、裸码均可识别；此前 ?t= 链接粘贴进来三条规则全落空、报「未识别」，
   与文案「粘贴桌码链接」矛盾。桌号（如 T11）仍拒绝（下方既有错误文案说明）。 */
function parseTableCodeInput(raw){
 let text=String(raw||'').trim();
 try{text=decodeURIComponent(text)}catch{}
 const match=text.match(/[?&]table=([0-9a-f]{32})(?:[&#\s]|$)/i)||
  text.match(/[?&]t=([0-9a-f]{32})(?:[&#\s]|$)/i)||
  text.match(/(?:^|[^0-9a-z])t_([0-9a-f]{32})(?:$|[^0-9a-z])/i)||
  text.match(/^([0-9a-f]{32})$/i);
 return match?match[1].toLowerCase():null;
}
// The bind bar's single button: with text in the field it binds; empty it scans.
function bindBarLabel(){return bindTableDraft.trim()?T('Bind','绑定'):T('Scan table QR','扫桌码')}
function syncBindBarButton(){
 const button=document.querySelector('[data-bind-bar-btn]');
 if(button)button.textContent=bindBarLabel();
}
function scanTableQr(onText){
 const web=window.Telegram?.WebApp;
 if(web?.showScanQrPopup){
  try{web.showScanQrPopup({text:T('Scan the table QR code','扫描桌上二维码')},text=>{if(onText)onText(String(text||''));return true});return}
  catch{/* fall through to the unavailable notice */}
 }
 toast(T('Scanning is unavailable here. Enter or paste the table code instead.','当前环境不支持扫码，请直接输入或粘贴桌码。'));
}
function bindBarPrimary(){
 const input=document.getElementById('bind-inline-input');
 const raw=(input?.value??bindTableDraft).trim();
 if(!raw){
  scanTableQr(text=>{bindTableDraft=text;const field=document.getElementById('bind-inline-input');if(field)field.value=text;syncBindBarButton();bindTable(text)});
  return;
 }
 bindTable(raw);
}
async function bindTable(raw){
 const code=parseTableCodeInput(raw??document.getElementById('bind-table-input')?.value??document.getElementById('bind-inline-input')?.value??bindTableDraft);
 if(!code){
  const message=T('Table code not recognised. Paste the QR link or the full code — a table number alone cannot bind.','未识别桌码。请粘贴桌码链接或输入完整桌码，仅输入桌号无法绑定。');
  setBindError(message);
  return toast(message);
 }
 tableCode=code;table=null;tableEnded=false;S.fulfil='dinein';
 try{
  const url=new URL(location.href);url.searchParams.set('table',code);history.replaceState(history.state,'',url);
 }catch{}
 /* v98 缺陷2 根因修复：旧顺序先 render() 后 readTable()，渲染时 tableLoading
    还是 false、table 为 null，tableInfo 直接落进「桌码暂不可用」分支，假
    横幅停留整个首次查桌时长（慢网下即验收所见「首次必现误报」）。改为先
    启动查桌（同步置 tableLoading=true）再渲染，与 refreshTable 同口径，
    等待期只显示转圈。 */
 const request=readTable();render();await request;
 if(!table){
  /* 瞬时失败（网络/服务端异常）≠桌码无效：保留桌码，横幅如实显示暂不可用
     并带「刷新桌台」，不清除桌码、不误报无效。 */
  if(tableLoadError&&!['table_not_found','invalid_table_code'].includes(tableLoadError)){
   render();
   return toast(T('Could not confirm your table just now. Tap “Refresh table” to retry.','暂时无法确认桌台，请点「刷新桌台」重试。'));
  }
  tableCode=null;
  clearEntryTable();
  try{
   const url=new URL(location.href);url.searchParams.delete('table');history.replaceState(history.state,'',url);
  }catch{}
  render();
  const message=T('That table code is invalid, expired, or unreachable. Check it, retry, or ask staff.','桌码无效、已失效或网络异常，请核对后重试或联系服务员。');
  setBindError(message);
  return toast(message);
 }
 bindTableDraft='';bindError='';
 stashEntryTable(code);
 restoreBasket();
 closeBindSheet();
 render();
 toast(T('Bound to table ','已绑定桌号 ')+table.id);
}
async function refreshTable(){
 const request=readTable();render();await request;render();
}
function selectionBlocked(){
 return !catalogReady||catalogLoading||launchCfg.paused||
  (S.fulfil==='delivery'&&liveMode()&&!launchCfg.deliveryLive);
}
function orderingBlocked(){
 /* v91 扫码自动开桌：已绑定有效桌码但尚未开台，不再拦截下单——提交时
    服务端自动开台；未绑定（table 为空）、本桌已结束或桌态加载中仍拦。 */
 return referenceCatalog()||selectionBlocked()||S.fulfil==='dinein'&&(!table||tableEnded||tableLoading);
}
function deliveryClosed(){
 return catalogReady&&liveMode()&&!launchCfg.deliveryLive;
}
function serviceNotice(){
 return warning()+(S.fulfil==='delivery'&&deliveryClosed()?'<p class="notice" role="status">'+T('Delivery is not open. You can choose pickup instead.','外卖暂未开放，可选择到店自提。')+'</p>':'');
}
function catalogDiagnostics(){
 const {release,appVersion,diningVersion,bootstrap,menuRender,catalogResult}=catalogDiagnosticsData;
 return '<p class="small catalog-request-result">'+E(`HTML v${release||'?'} · app ${appVersion||'?'} · dining ${diningVersion} · bootstrap ${bootstrap||'not read'} · render ${menuRender||'not started'} · GET ${catalogUrl} · ${catalogResult||'Not requested'}`)+'</p>';
}
function catalogNotice(){
 const retry=()=>S.page==='menu'?'<button type="button" class="btn outline" data-menu-retry>'+T('Try again','重新加载')+'</button>':btn(T('Try again','重新加载'),'refreshCatalog','outline');
 if(!catalogReady){
  if(catalogError)return '<div class="panel error-state" role="alert"><p>'+T('Menu could not be loaded.','菜单暂时无法加载。')+'</p>'+catalogDiagnostics()+retry()+contactLinks()+'</div>';
  /* v83：加载中只用品牌转圈承接，不再出文字占位（慢网诊断仍在错误态呈现）。 */
  return '<div class="panel blank loading-state" role="status" aria-label="Loading"><span class="hp-spinner"></span></div>';
 }
 if(referenceCatalog())return '<div class="notice" role="status">'+
  T('Showing the printed menu. Prices and availability are for reference. You can save dishes to your basket while we check today’s menu.','当前显示纸质菜单，价格和供应仅供参考。确认今日菜单期间可先把菜品加入购物车。')+
  (catalogError?'<p>'+T('Today’s menu could not be confirmed. Retry to submit a request.','暂未确认今日菜单，请重试后再提交。')+'</p>'+catalogDiagnostics()+retry():catalogSlow?catalogDiagnostics():'')+'</div>';
 if(catalogSource==='saved'||catalogSlow||catalogError)return '<div class="notice" role="status">'+
  T('Showing the saved menu. Prices and availability are checked when you submit.','当前显示已缓存的菜单，提交时会核对价格和库存。')+(catalogError?catalogDiagnostics()+retry():'')+'</div>';
 return '';
}
function applyCatalog(c,source){
 if(!Array.isArray(c?.items))throw Error('catalog_shape_invalid');
 const categories=Array.isArray(c.categories)?c.categories.filter(category=>category&&typeof category==='object'&&typeof category.id==='string').map(category=>({...category,
  name:typeof category.name==='string'?category.name:'',
  nameEn:typeof category.nameEn==='string'?category.nameEn:'',
  nameZh:typeof category.nameZh==='string'?category.nameZh:''
 })):[];
 const items=[];
 for(const dish of c.items){
  if(!dish||typeof dish!=='object'||Array.isArray(dish)||typeof dish.id!=='string'||!dish.id||!Number.isSafeInteger(dish.priceFils)||dish.priceFils<0)continue;
  const wait=dish.waitMinutes;
  items.push({...dish,
   name:typeof dish.name==='string'?dish.name:typeof dish.nameZh==='string'?dish.nameZh:'',
   nameZh:typeof dish.nameZh==='string'?dish.nameZh:'',
   desc:typeof dish.desc==='string'?dish.desc:'',
   descZh:typeof dish.descZh==='string'?dish.descZh:'',
   allergens:typeof dish.allergens==='string'?dish.allergens:'',
   image:typeof dish.image==='string'?dish.image:'',
   photo:typeof dish.photo==='string'?dish.photo:'',
   group:typeof dish.group==='string'?dish.group:'',
   tags:Array.isArray(dish.tags)?dish.tags.filter(tag=>typeof tag==='string'):[],
   waitMinutes:wait&&typeof wait==='object'&&Number.isFinite(wait.min)&&Number.isFinite(wait.max)?{min:wait.min,max:wait.max}:null,
   active:dish.active===true,
   inquiry:dish.inquiry===true,
   dinein:dish.dinein===true,
   pickup:dish.pickup===true,
   delivery:dish.delivery===true,
   price:dish.priceFils/100,
   available:dish.active===true&&!dish.inquiry&&dish.stock!==0
  });
 }
 if(c.items.length&&!items.length)throw Error('catalog_items_invalid');
 if(c.live!==launchCfg.live||c.policyEn!==launchCfg.policyEn||c.policyZh!==launchCfg.policyZh){delete orderDraft.terms;delete S.bookingDraft.terms}
 catalogSource=source;
 launchCfg={...c,categories,items};
 menu.splice(0,menu.length,...items);
 catalogReady=true;catalogError=false;
}
function refreshCatalog({force=false}={}){
 if(catalogRequest)return catalogRequest;
 if(!force&&catalogReady&&!catalogError&&Date.now()-catalogFetchedAt<90000)return Promise.resolve();
 catalogRequest=loadCatalog().finally(()=>{catalogRequest=null});
 return catalogRequest;
}
function catalogSnapshot(){
 let newest=null;
 for(const storage of ['localStorage','sessionStorage'])try{
  const entry=JSON.parse(window[storage].getItem('hp-catalog'));
  const age=Date.now()-entry?.at;
  if(Array.isArray(entry?.data?.items)&&age>=0&&age<86400000&&(!newest||entry.at>newest.at))newest=entry;
 }catch{}
 return newest;
}
function saveCatalog(c){
 const snapshot=JSON.stringify({at:Date.now(),data:c});
 for(const storage of ['localStorage','sessionStorage'])try{window[storage].setItem('hp-catalog',snapshot);break}catch{}
}
const menuImage=d=>d.image?'/api/commerce/product-image?key='+encodeURIComponent(d.image):d.photo;
let menuImagesWarmed=false;
function warmMenuImages(){
 if(menuImagesWarmed||navigator.onLine===false||navigator.connection?.saveData||navigator.connection?.effectiveType?.includes('2g'))return;
 menuImagesWarmed=true;
 const warm=()=>{
  if(S.page==='menu'||S.page==='detail')return;
  for(const src of menu.filter(d=>d.active&&d[S.fulfil]).map(menuImage).filter(p=>p?.startsWith('/assets/menu/')).slice(0,3)){
   const photo=new Image();photo.fetchPriority='low';photo.src=src;
  }
 };
 if(typeof requestIdleCallback==='function')requestIdleCallback(warm);else setTimeout(warm,1600);
}
async function loadCatalog(){
 const update=()=>{if(['menu','cart','checkout','home','reserve','detail'].includes(S.page))render()};
 catalogLoading=!catalogReady;catalogError=false;catalogSlow=false;
 catalogDiagnosticsData.catalogResult='In progress';
 let updated=false;
 const slowTimer=setTimeout(()=>{catalogSlow=true;update()},3500);
 try{
  update();
  if(navigator.onLine===false){catalogDiagnosticsData.catalogResult='OFFLINE · Request was not sent';return}
  for(let attempt=0;attempt<3;attempt++){
   let responseResult='No HTTP response received';
   try{
    const c=await fetchTimeout(catalogUrl+'?_='+Date.now(),{cache:'no-store',credentials:'omit'},5000,r=>{
     const requestId=r.headers.get('x-request-id');
     responseResult='HTTP '+r.status+(requestId?' · '+requestId.slice(0,64):'');
     if(!r.ok)throw Error('Catalog request rejected');
     return r.json();
    });
    applyCatalog(c,'api');
    updated=true;catalogDiagnosticsData.catalogResult=responseResult;catalogFetchedAt=Date.now();saveCatalog(c);warmMenuImages();
    return;
   }catch(error){
    const reason=error?.name==='AbortError'?'Timed out after 5 s':/^catalog_(shape|items)_invalid$/.test(error?.message)?error.message:String(error?.name||'Error');
    catalogDiagnosticsData.catalogResult='Attempt '+(attempt+1)+'/3 · '+responseResult+' · '+reason;
    if(attempt<2)await new Promise(resolve=>setTimeout(resolve,600*(attempt+1)));
   }
  }
 }finally{
  if(!updated&&catalogDiagnosticsData.catalogResult==='In progress')catalogDiagnosticsData.catalogResult='Catalog refresh ended unexpectedly';
  clearTimeout(slowTimer);catalogLoading=false;catalogSlow=false;catalogError=!updated;update();
 }
}
function channel(fulfil){
 if(working)return toast(T('Wait for the current request to finish.','请等待当前申请处理完成。'));
 if(fulfil===S.fulfil)return openMenu();
 if(!identityReady&&!manual){
  openMenu();return toast(T('Checking sign-in. Select the service again in a moment.','正在确认登录状态，请稍后选择点餐方式。'));
 }
 if(tableCode||qtyTotal()){
  const message=tableCode?T('Leave this table and start a new order? The current basket will be cleared.','离开当前桌台并新开一单？本次已选菜品将清空。'):
   T('Start a new order in this service? The current basket will be cleared.','切换点餐方式并新开一单？本次已选菜品将清空。');
  return confirmAction(message,()=>switchService(fulfil));
 }
 switchService(fulfil);
}
function switchService(fulfil){
 if(tableCode)try{
  const url=new URL(location.href);url.searchParams.delete('table');history.replaceState(history.state,'',url);
 }catch{}
 tableCode=null;table=null;tableEnded=false;clearEntryTable();
 S.fulfil=fulfil;S.cart={};clearOrderDraft();persist();
 openMenu();
}
function serviceButton(fulfil){
 const glyph={dinein:'menu',pickup:'bag',delivery:'send'}[fulfil]||'menu';
 const name=icon(glyph)+' '+fulfilLabel(fulfil)+(fulfil==='delivery'&&deliveryClosed()?T(' · Closed',' · 暂未开放'):'');
 return btn(name,['channel',fulfil],S.fulfil===fulfil?'primary':'outline');
}
function channels(){
 const choices=(manual?['pickup','delivery']:['dinein','pickup','delivery']).map(serviceButton).join('');
 return tableCode?tableInfo()+'<details class="new-order"><summary>'+T('Leave table and start a new order','离开桌台并新开一单')+'</summary><div class="modes">'+serviceButton('pickup')+serviceButton('delivery')+'</div></details>':
  '<div class="modes">'+choices+'</div>'+tableInfo();
}
function dishCardLabel(d){
 const category=(launchCfg.categories||[]).find(c=>c.id===d.group);
 const name=category?T(category.nameEn||category.name,category.nameZh):'';
 return name?name+' · '+T('Hu Pan','湖畔'):T('Hu Pan','湖畔');
}
function dishTextCard(d){
 const initial=[...String(tm(d,'name')||T('Hu','湖'))][0]||T('Hu','湖');
 return '<span class="dish-textcard" aria-hidden="true"><strong>'+E(initial)+'</strong><small>'+E(dishCardLabel(d))+'</small></span>';
}
function picture(d){
 const src=menuImage(d);
 if(!src)return dishTextCard(d);
 const initial=[...String(tm(d,'name')||T('Hu','湖'))][0]||T('Hu','湖');
 return `<img loading="lazy" decoding="async" src="${E(src)}" alt="${E(tm(d,'name'))}" data-menu-image data-card-initial="${E(initial)}" data-card-label="${E(dishCardLabel(d))}">`;
}
function tags(d){
 const w=d.waitMinutes;
 return [...(d.tags||[]).map(k=>k==='signature'?T('Signature','招牌'):T("Chef’s choice","厨师推荐")),w?w.min+'–'+w.max+T(' min',' 分钟'):''].filter(Boolean).join(' · ');
}
function selectDish(i){if(menu[i]){S.item=menu[i].id;go('detail')}}
function foodPage(id){
 const i=menu.findIndex(d=>d.id===id),d=menu[i];
 if(!d)return back('menu')+pageHeading(T('Dish unavailable','菜品暂不可用'))+catalogNotice();
 return back('menu')+serviceNotice()+catalogNotice()+tableInfoCompact()+`<div class="food-view"><div>${picture(d)}</div><section>
 <small>${E(tags(d))}</small><h1>${E(tm(d,'name'))}</h1><h2>${amount(d.priceFils)}</h2>
 <p>${E(tm(d,'desc'))}</p><p>${E(d.allergens||T('Please tell staff about any allergies or spice preferences.','如有过敏或辣度要求，请告知服务员。'))}</p>
 ${!d.available||!d[S.fulfil]||selectionBlocked()?contactLinks():`<textarea id="item-note" maxlength="300" placeholder="${T('Special requests','做法要求')}"></textarea>${btn(T('Add to basket','加入购物车'),['addFromDetail',i])}${basketLink(T('View basket','查看购物车'),'btn outline')}`}</section></div>`;
}
function dishActionHtml(d){
 const i=menu.findIndex(x=>x.id===d.id),qty=Number(S.cart[d.id]?.qty)||0;
 return qty?`<div class="plate-stepper"><button type="button" class="step-minus" aria-label="${T('Remove one','减少一份')}" ${actionAttrs(['add',i,-1])}>${icon('minus')}</button><span data-plate-qty="${E(d.id)}">${qty}</span><button type="button" class="step-plus" aria-label="${T('Add one','增加一份')}" ${actionAttrs(['add',i])}>${icon('plus')}</button></div>`
  :`<button type="button" class="plus-dish" aria-label="${T('Add ','加入')}${E(tm(d,'name'))}" ${actionAttrs(['add',i])}>${icon('plus')}</button>`;
}
// Incremental cart updates: swap only the dish's own stepper slot so its photo
// node (and every other row) survives — no list rebuild, no image flash.
function updateDishAction(d){
 for(const slot of document.querySelectorAll('[data-plate-action="'+d.id+'"]'))slot.innerHTML=dishActionHtml(d);
}
function updateCartChrome(){
 const entry=document.querySelector('[data-basket-entry]');
 if(entry){
  let badge=entry.querySelector('em'),count=qtyTotal();
  if(count&&!badge){badge=document.createElement('em');entry.append(badge)}
  if(count)badge.textContent=count;else badge?.remove();
 }
 renderMenuBasket();
 const summary=document.getElementById('menu-summary');
 if(summary)setMarkup(summary,menuSummary());
}
function dishRow(d,i){
 const stepper=`<span class="plate-action" data-plate-action="${E(d.id)}">${dishActionHtml(d)}</span>`;
 return `<article class="plate-row" data-dish-id="${E(d.id)}">
 <button type="button" class="plate-photo" ${actionAttrs(['selectDish',i])} aria-label="${E(tm(d,'name'))}">${picture(d)}</button>
 <div class="plate-main"><button type="button" class="plate-name" ${actionAttrs(['selectDish',i])}>${E(tm(d,'name'))}</button>
 <small>${E(tm(d,'desc')||tags(d))}</small>
 <div class="plate-bottom"><b>${amount(d.priceFils)}</b>${d.inquiry?btn(T('Ask','询价'),['selectDish',i],'outline'):!d.available?'<span class="sold-out">'+T('Sold out','售罄')+'</span>':selectionBlocked()?'':stepper}</div></div></article>`;
}
function menuResults(){
 const query=S.query.trim().toLowerCase();
 const rows=menu.map((d,i)=>({d,i})).filter(({d})=>(d[S.fulfil]||d.inquiry)&&d.active&&
 (d.name+d.nameZh).toLowerCase().includes(query));
 if(!rows.length)return '<p class="menu-empty">'+T('No matching dishes. ','没有匹配的菜品。')+(query?btn(T('Clear search','清空搜索'),'clearMenuSearch','outline'):'')+'</p>';
 if(query)return rows.map(({d,i})=>dishRow(d,i)).join('');
 const categories=[...launchCfg.categories];
 const rank=c=>menuCategoryOrder.get(c.id)??menuCategoryOrder.size;
 categories.sort((a,b)=>rank(a)-rank(b));
 const byGroup=new Map();
 for(const row of rows){const list=byGroup.get(row.d.group)||[];list.push(row);byGroup.set(row.d.group,list)}
 return categories.filter(c=>byGroup.has(c.id)).map(c=>
  '<section class="menu-group" id="menu-group-'+E(c.id)+'" data-menu-group="'+E(c.id)+'"><h2>'+E(T(c.nameEn||c.name,c.nameZh)||c.id)+'</h2>'+byGroup.get(c.id).map(({d,i})=>dishRow(d,i)).join('')+'</section>'
 ).join('')+[...byGroup.keys()].filter(id=>!categories.some(c=>c.id===id)).map(id=>'<section class="menu-group" id="menu-group-'+E(id)+'" data-menu-group="'+E(id)+'">'+byGroup.get(id).map(({d,i})=>dishRow(d,i)).join('')+'</section>').join('');
}
function clearMenuSearch(){S.query='';const input=document.getElementById('menu-search');if(input)input.value='';renderMenuResults()}
const menuCategoryOrder=new Map([
 'cold-appetizers','cantonese-soups','dim-sum',
 'sashimi','nigiri-sushi','rolls-gunkan','tempura-specialties',
 'cantonese-roasts','live-seafood','crab-shellfish','fresh-fish','wok-specialties','vegetables',
 'rice-noodles','noodles','desserts','signature-drinks','fresh-refreshing','tea-refreshments',
].map((id,index)=>[id,index]));
function syncMenuCategory(){
 for(const button of document.querySelectorAll('#menu-categories button')){
  const selected=button.dataset.category===S.filter;
  button.setAttribute('aria-pressed',String(selected));
  if(selected){
   const bar=button.parentElement;
   if(!bar)continue;
   // Bring the active chip/rail item into view inside its own bar only —
   // never scroll the page itself from here (the scroll-spy calls this).
   if(bar.scrollWidth>bar.clientWidth)bar.scrollTo({left:button.offsetLeft-bar.clientWidth/2+button.clientWidth/2,behavior:'smooth'});
   else if(bar.scrollHeight>bar.clientHeight)bar.scrollTo({top:button.offsetTop-bar.clientHeight/2+button.clientHeight/2,behavior:'smooth'});
  }
 }
}
function menuCategory(id){
 S.filter=id;
 syncMenuCategory();
 if(id==='all'){scrollPageTop();return}
 const el=document.getElementById('menu-group-'+id);
 if(el)el.scrollIntoView({block:'start',behavior:'smooth'});
}
// Scroll-spy: as the dish list scrolls, highlight the chip of the group in view.
let menuSpyQueued=false;
function menuSpy(){
 if(S.page!=='menu'||S.query)return;
 const groups=document.querySelectorAll('#plates .menu-group[data-menu-group]');
 if(!groups.length)return;
 let current='all';
 for(const group of groups){
  if(group.getBoundingClientRect().top<=150)current=group.dataset.menuGroup;
  else break;
 }
 if(current!==S.filter){S.filter=current;syncMenuCategory()}
}
function queueMenuSpy(){
 if(menuSpyQueued)return;
 menuSpyQueued=true;
 requestAnimationFrame(()=>{menuSpyQueued=false;menuSpy()});
}
addEventListener('scroll',queueMenuSpy,{passive:true});
document.getElementById('app')?.addEventListener('scroll',queueMenuSpy,{passive:true});
function categoryButton(id,label){
 return `<button type="button" class="menu-category" data-category="${E(id)}" ${actionAttrs(['menuCategory',id])}>${E(label)}</button>`;
}
function menuIntro(){
 return (manual?'<a href="/operations">← 员工代录 · 返回核单</a>':'')+
  pageHeading(T('Menu','湖畔菜单'),T('Please tell staff about allergies and spice preferences.','过敏原及辣度要求请告知服务员。'))+channels()+serviceNotice()+catalogNotice()+
  (!S.user&&!manual&&table?.open&&identityReady?signIn('menu'):'');
}
function menuCategories(){
 const categories=[...launchCfg.categories];
 const rank=category=>menuCategoryOrder.get(category.id)??menuCategoryOrder.size;
 categories.sort((a,b)=>rank(a)-rank(b));
 return categoryButton('all',T('All','全部'))+
  categories.map(c=>categoryButton(c.id,T(c.nameEn||c.name,c.nameZh)||c.id)).join('');
}
function menuPage(){
 const search=T('Search dishes','搜索菜品');
 return `<div id="menu-intro">${menuIntro()}</div><div id="menu-browser"${catalogReady?'':' hidden'}>
 <div class="menu-tools"><div class="lookup"><input type="search" id="menu-search" aria-label="${search}" placeholder="${search}" value="${E(S.query)}" autocomplete="off"></div></div>
 <div class="menu-layout"><div id="menu-categories" role="group" aria-label="${T('Category','分类')}">${catalogReady?menuCategories():''}</div>
 <div id="plates" aria-live="polite">${catalogReady?menuResults():''}</div>
 <aside id="menu-summary" aria-label="${T('My order list','我的餐单')}">${menuSummary()}</aside></div></div>`;
}
function menuSummary(){
 const count=qtyTotal();
 if(!count)return '<div class="summary-card"><h2>'+T('My order list','我的餐单')+'</h2><p class="small">'+T('Nothing selected yet. Tap + to add dishes.','还没有选菜，点 + 加入菜品。')+'</p></div>';
 return '<div class="summary-card"><h2>'+T('My order list','我的餐单')+' · '+count+'</h2>'+
  cartLines().map(line=>{const d=menu.find(x=>x.id===line.id);return d?'<div class="summary-row"><span>'+E(tm(d,'name'))+' × '+line.qty+'</span><b>'+amount(d.priceFils*line.qty)+'</b></div>':''}).join('')+
  '<div class="summary-row total"><span>'+T('Food subtotal','菜品小计')+'</span><b>'+amount(cartTotal())+'</b></div>'+
  basketLink(T('Go to checkout','去结算'),'btn primary wide')+'</div>';
}
function renderMenuPage(main){
 setMarkup(main.querySelector('#menu-intro'),menuIntro());
 main.querySelector('#menu-browser').hidden=!catalogReady;
 if(!catalogReady)return;
 const search=main.querySelector('#menu-search');
 if(search.value!==S.query)search.value=S.query;
 setMarkup(main.querySelector('#menu-categories'),menuCategories());
 syncMenuCategory();
 renderMenuResults();
 const summary=main.querySelector('#menu-summary');
 if(summary)setMarkup(summary,menuSummary());
}
function renderMenuResults(){
 setMarkup(document.getElementById('plates'),menuResults());
}
function cartRows(compact=false){
 return cartLines().map((line,n)=>{
  const i=menu.findIndex(d=>d.id===line.id),dish=menu[i];
  const unavailable=!dish?.available||!dish[S.fulfil]||(dish.stock!=null&&line.qty>dish.stock);
  return `<div class="basket-row">${dish?'<span class="basket-thumb">'+picture(dish)+'</span>':''}<div><strong>${E(dish?tm(dish,'name'):T('Unavailable dish','已下架菜品'))} × ${line.qty}</strong>
  ${unavailable?'<small>'+T('Quantity or dish unavailable','菜品或所选数量不可用')+'</small>':''}
  ${compact?'':`<input maxlength="300" aria-label="${T('Dish notes','做法备注')}" value="${E(line.note)}" placeholder="${T('Dish notes','做法备注')}" data-line-note="${n}" ${working?'disabled':''}>`}</div>
  <b>${dish?amount(dish.priceFils*line.qty):'—'}</b>
  <div class="counter"><button type="button" aria-label="${T('Remove one','减少一份')}" ${actionAttrs(['reduceLine',n])}>${icon('minus')}</button><button type="button" aria-label="${T('Add one','增加一份')}" ${actionAttrs(['add',i])} ${unavailable||selectionBlocked()?'disabled':''}>${icon('plus')}</button></div></div>`;
 }).join('')+(compact?'':'<h3>'+T('Food subtotal','菜品小计')+' · '+amount(cartTotal())+'</h3>');
}
let basketExpanded=false;
function toggleMenuBasket(){basketExpanded=!basketExpanded;renderMenuBasket()}
function renderMenuBasket(){
 const dock=document.getElementById('menu-basket'),count=qtyTotal();
 dock.hidden=S.page!=='menu'||!count||!catalogReady;
 document.body.classList.toggle('menu-has-basket',!dock.hidden);
 if(dock.hidden){basketExpanded=false;return}
 const list=dock.querySelector('#menu-basket-items'),bar=dock.querySelector('.menu-basket-bar');
 list.hidden=!basketExpanded;
 if(basketExpanded)setMarkup(list,cartRows(true));
 const items=T(count+(count===1?' item':' items'),count+' 份');
 setMarkup(bar,`<button type="button" class="menu-basket-toggle" aria-expanded="${basketExpanded}" aria-controls="menu-basket-items" ${actionAttrs('toggleMenuBasket')}>${icon('bag')}<span><span>${items}</span><strong>${amount(cartTotal())}</strong></span>${icon('chevron')}</button>${basketLink(T('Checkout','结算'),'btn primary menu-checkout')}`);
}
function lineNote(n,v){const k=cartLines()[n]?.id;if(k)S.cart[k].note=v}
function reduceLine(n){
 const k=cartLines()[n]?.id;if(working||!k)return;
 if(--S.cart[k].qty===0)delete S.cart[k];
 persist();
 if(S.page==='menu'&&document.getElementById('plates')){const dish=menu.find(d=>d.id===k);if(dish)updateDishAction(dish);updateCartChrome()}
 else render();
}
function validCart(){return catalogReady&&qtyTotal()>0&&cartLines().every(l=>menu.some(d=>d.id===l.id&&d.available&&d[S.fulfil]&&(d.stock==null||l.qty<=d.stock)))}
const signIn=p=>btn(T('Sign in with Telegram','使用 Telegram 登录'),['loginPage',p],'primary',true)+contactLinks();
const field=(key,label,type='text',extra='',value='')=>`<label>${label}<input required name="${key}" type="${type}" value="${E(value)}" maxlength="90" ${extra}></label>`;
const contactFields=draft=>field('name',T('Name','称呼'),'text','autocomplete="name"',draft.name??(manual?'':String(S.user?.name||'').slice(0,90)))+
 field('phone',T('Contact phone · unverified','联系电话 · 未验证，仅供联系'),'tel','autocomplete="tel" inputmode="tel"',draft.phone);
const whenField=(offset=0,date=dateDubai(offset))=>field('date',T('Dubai date','迪拜日期'),'date',`min="${dateDubai(offset)}" max="${dateDubai(7)}" lang="${S.lang==='zh'?'zh-CN':'en-GB'}"`,date)+
 '<p class="small date-display" data-date-display>'+E(fmtDateDisplay(date))+'</p>';
/* v95 P6③：原生 date 控件的显示格式跟随浏览器界面语言而非页面语言
   （VM 实测英文环境显示美式 12/31/2026，中文顾客读感差）。控件本身加
   lang 提示（部分浏览器会据此本地化），并在字段下方常驻一行按界面
   语言格式化的日期——中文「2026年12月31日」/ 英文「31 Dec 2026」，
   选值变化时由 bindRequestDraft 的 input 监听同步刷新，保证读到的
   日期永远与界面语言一致。 */
const fmtDateDisplay=value=>{
 if(!value)return '';
 const day=new Date(value+'T12:00:00Z');
 if(Number.isNaN(day.getTime()))return '';
 return S.lang==='zh'?day.toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric',timeZone:'Asia/Dubai'}):day.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Dubai'});
};
const notesField=draft=>`<label>${T('Allergies or requests (optional)','过敏提示或其他要求（选填）')}<textarea name="note" maxlength="800">${E(draft.note??S.qNote??'')}</textarea></label>`;
function submitButton(label,draft){
 const policy=T(launchCfg.policyEn,launchCfg.policyZh);
 return (liveMode()&&policy?'<details class="checkout-terms"><summary>'+T('Restaurant terms & privacy','餐厅服务与隐私条款')+'</summary><p>'+E(policy)+'</p></details>':'')+
 `<label class="row term-check"><input type="checkbox" name="terms" required ${draft.terms?'checked':''}> ${liveMode()?T('I agree to the service terms. The restaurant will confirm my request.','我同意服务条款，申请须经餐厅确认。'):T('I understand this is a trial.','我知道这是演练。')}</label><button class="btn primary wide" type="submit" ${working?'disabled':''}>${working?T('Sending…','提交中…'):label}</button>`;
}
function couponDiscount(){return couponState&&couponState.subtotal===cartTotal()?couponState.discount_fils:0}
/* 结算页费用明细（v78）：小计 / 优惠 / VAT / 配送费 / 应付总额分行展示，
   与服务端快照同口径。配送费提交时待餐厅确认，单列说明不并入应付总额。 */
function totalsBlock(){
 const sub=cartTotal(),disc=couponDiscount(),vat=vatFilsFor(sub-disc),delivery=S.fulfil==='delivery';
 const row=(label,value)=>'<div class="summary-row"><span>'+label+'</span><b>'+value+'</b></div>';
 return '<section class="panel totals-block"><h3>'+T('Payment summary','费用明细')+'</h3>'+
  row(T('Food subtotal','菜品小计'),amount(sub))+
  (disc?row(T('Discount','优惠'),'−'+amount(disc)):'')+
  (launchCfg.vatEnabled?row(vatLabel(),amount(vat)):'')+
  row(T('Delivery fee','配送费'),delivery?T('To be confirmed by the restaurant','待餐厅确认'):amount(0))+
  '<div class="summary-row total"><span>'+T('Total payable','应付总额')+'</span><b>'+amount(sub-disc+vat)+'</b></div>'+
  (delivery?'<p class="small">'+T('The delivery fee is added once the restaurant confirms the final total.','配送费将在餐厅确认最终总额后另行加上。')+'</p>':'')+
  '</section>';
}
async function applyCoupon(codeArg){
 const input=document.querySelector('#checkout-form [name="coupon"]');
 const code=(typeof codeArg==='string'?codeArg:input?.value||'').trim().toUpperCase();
 if(!code||working)return;
 try{
  const z=await commerce('coupon',{code,subtotal_fils:cartTotal()});
  couponState={code,discount_fils:z.discount_fils,subtotal:cartTotal()};couponMsg='';
 }catch(e){couponState=null;couponMsg=commerceError(e.message)}
 render();
}
function chooseCoupon(code){applyCoupon(code)}
function removeCoupon(){couponState=null;couponMsg='';render()}
async function loadCoupons(){
 if(couponList!==null||!S.user)return;couponList=[];
 try{const z=await commerce('coupons',{subtotal_fils:cartTotal()});couponList=z.coupons||[]}catch{couponList=[]}
 if(S.page==='checkout')render();
}
function couponBox(d){
 loadCoupons();
 const sub=cartTotal(),applied=couponState&&couponState.subtotal===sub?couponState:null;
 const stale=couponState&&couponState.subtotal!==sub;
 const list=(couponList||[]).filter(c=>c.applicable&&(!applied||c.code!==applied.code));
 return `<div class="coupon-box"><label>${T('Coupon code','优惠券码')}<input name="coupon" type="text" maxlength="32" autocomplete="off" autocapitalize="characters" value="${E(applied?applied.code:(d.coupon||''))}" placeholder="TEST-10"></label>
 ${applied?'<p class="coupon-ok">'+T('Coupon applied','已使用优惠券')+' '+E(applied.code)+' · −'+amount(applied.discount_fils)+'</p><p class="coupon-total">'+T('Payable after coupon','优惠后应付')+(launchCfg.vatEnabled?T(' (incl. VAT)','（含 VAT）'):'')+' <strong>'+amount(sub-applied.discount_fils+vatFilsFor(sub-applied.discount_fils))+'</strong></p>'+btn(T('Remove coupon','移除优惠券'),'removeCoupon','outline')
 :stale?'<p class="coupon-err">'+T('Basket changed. Apply the coupon again.','购物车已变化，请重新使用优惠券。')+'</p>':''}
 ${couponMsg?'<p class="coupon-err">'+E(couponMsg)+'</p>':''}
 ${applied?'':btn(T('Apply coupon','使用优惠券'),'applyCoupon','outline')}
 ${list.length?'<div class="coupon-list"><span>'+T('Available coupons','可用优惠券')+'</span>'+list.map(c=>'<button type="button" class="coupon-chip" '+actionAttrs(['chooseCoupon',c.code])+'>'+E(c.code)+' · −'+amount(Math.min(c.discount_fils,Math.max(sub-1,0)))+'</button>').join('')+'</div>':''}
 </div>`;
}
/* v101 期望时间默认值：现有字段不支持「尽快」，默认给最近的可选时间——
   迪拜当前时间 +45 分钟、向上取整到 5 分钟，再钳到默认营业窗（12:00 起、
   22:45 截单，与服务端 serviceDate 默认日历同口径）；超出截单顺延次日
   12:00。只是预填，顾客可改，服务端仍按实际营业日历校验。 */
function defaultRequestTime(){
 const now=new Date(Date.now()+4*3600000);
 let mins=now.getUTCHours()*60+now.getUTCMinutes()+45;
 mins=Math.ceil(mins/5)*5;
 let date=dateDubai(0);
 if(mins<12*60)mins=12*60;
 if(mins>=22*60+45){date=dateDubai(1);mins=12*60}
 return {date,time:String(Math.floor(mins/60)).padStart(2,'0')+':'+String(mins%60).padStart(2,'0')};
}
/* v101 资料预填：已登录顾客把服务端已存资料（loadProfile 载入的 S.contact /
   S.preference）带入结账草稿——只填草稿里还没碰过的字段，顾客改动永远优先；
   期望日期/时间从未填过时给默认值。目标体验：回头客点外卖只需点菜 → 进
   结账 → 勾条款 → 提交。未登录/代录不预填。 */
function seedCheckoutDraft(d){
 if(manual||!S.user)return;
 const cp=S.contact||{};
 for(const k of ['name','phone','area','building','floor','unit'])if(d[k]==null&&cp[k])d[k]=cp[k];
 if(d.note==null&&S.preference)d.note=S.preference;
 if(d.time==null){const t=defaultRequestTime();d.time=t.time;if(d.date==null)d.date=t.date}
}
function checkout(){
 const delivery=S.fulfil==='delivery',dine=S.fulfil==='dinein',d=orderDraft;
 const intro=pageHeading(T('Confirm order','确认订单'),fulfilLabel(S.fulfil))+tableInfo()+serviceNotice()+catalogNotice()+
 btn(T('Continue choosing dishes','继续选菜'),['go','menu'],'outline')+
 (qtyTotal()&&catalogReady?'<section class="panel">'+cartRows()+'</section>':catalogReady&&!qtyTotal()&&(identityReady||manual)?'<p>'+T('Your basket is empty.','购物车为空。')+'</p>':'')+
 (qtyTotal()&&catalogReady&&!referenceCatalog()?totalsBlock():'')+
 '<p class="notice order-error" role="alert" tabindex="-1" '+(orderError?'':'hidden')+'>'+E(orderError)+'</p>';
 /* v98 观察项3：身份未决（含购物车尚未恢复）时先出转圈，不先报空购物车；
    门禁前移到空车早返回之前，与 reserve 页同口径。 */
 if(!identityReady&&!manual)return intro+telegramSignInNotice();
 if(!qtyTotal()||referenceCatalog())return intro;
 const login=!S.user&&!manual?telegramSignInNotice()+'<p>'+T('Sign in to submit. Your basket will be here when you return.','登录后即可提交，已选菜品会保留。')+'</p>'+signIn('cart'):'';
 if(!catalogReady||catalogLoading)return intro+login;
 if(S.fulfil==='dinein'&&!tableCode)return intro+'<p>'+T('Bind your table to submit. Your selected dishes will be kept.','提交前请先绑定桌台，已选菜品会保留。')+'</p>'+btn(T('Bind table','绑定桌台'),'openBindSheet')+login;
 if(orderingBlocked())return intro+(login||contactLinks());
 if(!validCart())return intro+'<p>'+T('Adjust or remove unavailable dishes.','请调整数量或移除不可用菜品。')+'</p>'+login;
 seedCheckoutDraft(d);
 const fee=delivery?`<div class="notice"><strong>${T('Delivery fee and final total pending','运费与最终总额待核')}</strong>
  <p>${T('The restaurant will confirm your delivery details and send the final amount for your approval before preparation.','餐厅确认配送信息后会发出最终总额，您同意后才开始备餐。')}</p>
  <p>${T('Delivery up to 20 km. Minimum food subtotal ','配送上限 20 公里。起送金额 ')}${amount(launchCfg.minDeliveryFils||0)}.</p>
  ${launchCfg.deliveryArea?'<p>'+E(launchCfg.deliveryArea)+'</p>':''}</div>`:'';
 if(login||delivery&&cartTotal()<launchCfg.minDeliveryFils)return intro+fee+login;
 return intro+fee+`<form class="order-form" id="checkout-form">
 ${manual?`<label>代录来源<select name="source"><option value="phone">电话</option><option value="whatsapp" ${d.source==='whatsapp'?'selected':''}>WhatsApp</option></select></label>`:''}
 ${dine?'':contactFields(d)+whenField(0,d.date)+field('time',T('Requested time · Dubai (restaurant confirms)','期望时间 · 迪拜（由餐厅确认）'),'time','',d.time)}
 ${delivery?`<fieldset class="delivery-fields"><legend>${T('Delivery address','配送地址')}</legend>
 ${field('area',T('Community','区域或小区'),'text','',d.area)}${field('building',T('Building','楼栋'),'text','',d.building)}
 ${field('floor',T('Floor','楼层'),'text','',d.floor)}${field('unit',T('Unit','房号'),'text','',d.unit)}</fieldset>
 <label>${T('Payment preference','付款偏好')}<select name="pay"><option value="cash">${T('Cash on delivery','货到付现金')}</option><option value="card" ${d.pay==='card'?'selected':''}>${T('Card on delivery','货到刷卡')}</option></select></label>`:''}
 ${delivery&&!manual&&launchCfg.locationEnabled?btn(d.coords?T('Location attached for calculation only','已附定位，仅用于算距'):T('Optional · use current location for distance only','可选 · 仅用当前位置估算距离'),'locateGuest','outline'):''}
 ${delivery?deliveryEstimateBox(d):''}
 ${!manual&&liveMode()?couponBox(d):''}
 ${dine?'<div class="row pay-row"><span>'+T('Payment','付款方式')+'</span><strong>'+T('Pay at the restaurant','到店付款')+'</strong></div>':''}
 ${notesField(d)}${submitButton(T('Submit for restaurant confirmation','提交给餐厅确认'),d)}</form>`;
}
function bindRequestDraft(){
 const order=document.getElementById('checkout-form'),booking=document.getElementById('booking');
 const form=order||booking;
 if(!form)return;
 const draft=order?orderDraft:S.bookingDraft;
 form.addEventListener('submit',event=>sendRequest(event,!!booking));
 form.addEventListener('input',event=>{
  const field=event.target;
  if(!field.name)return;
  draft[field.name]=field.type==='checkbox'?field.checked:field.value;
  if(booking&&['date','guests'].includes(field.name))draft.time='';
  if(order&&['est_zone','est_band'].includes(field.name))render();
  /* v95 P6③：日期选值变化时同步下方格式化日期行。 */
  if(order&&field.name==='date'){const hint=form.querySelector('[data-date-display]');if(hint)hint.textContent=fmtDateDisplay(field.value)}
 });
 if(booking){
  for(const name of ['date','guests'])form.elements[name].addEventListener('change',()=>checkAvailability());
  checkAvailability();updateResSummary();
 }
}
function demoPage(){
 return back('home')+pageHeading(T('USDT simulation','USDT 模拟'),T('No order or actual payment','不生成订单，不发生真实付款'))+
  (!S.user?signIn('sandbox'):S.fulfil==='delivery'&&!referenceCatalog()&&validCart()?
   btn(T('Create a demo invoice','生成模拟账单'),"demo")+'<div id="demo"></div>':
   btn(T('Choose delivery items','选择配送菜品'),['channel','delivery'],'outline'));
}
function locateGuest(button){
 if(!navigator.geolocation)return toast(T('The restaurant will confirm the distance','由餐厅确认距离'));
 button.disabled=true;
 navigator.geolocation.getCurrentPosition(({coords})=>{
  if(button.form?.id!=='checkout-form'||!button.isConnected)return;
  orderDraft.coords={lat:coords.latitude,lng:coords.longitude};
  button.textContent=T('Location attached for calculation only','已附定位，仅用于算距');
 },()=>{button.disabled=false;toast(T('The restaurant will confirm the distance','由餐厅确认距离'))},{timeout:8000});
}
async function demo(confirm=false){
 if(working||referenceCatalog())return;
 working=true;
 try{
  const x=await commerce(confirm?'demo-confirm':'demo-invoice',confirm?{invoice_id:invoice.id}:{items:cartLines()});
  invoice=x.invoice;
  const node=document.getElementById('demo');
  if(node)node.innerHTML=`<section class="panel"><h2>USDT · ${T('Simulation','模拟')}</h2><p>${amount(invoice.amount_aed_fils)} · ${(invoice.amount_usdt_cents/100).toFixed(2)} USDT</p>
  <p>${T('Fixed demo rate 3.6725 · 15 minutes · No money transferred','固定演示汇率 3.6725 · 有效 15 分钟 · 无资金转移')}</p>
  ${confirm?T('Simulated receipt · No order','已模拟到账 · 未生成订单'):btn(T('Simulate receipt','模拟到账'),['demo',true])}</section>`;
 }catch{toast(T('Check basket or start a new demo.','请检查购物车或重新开始演示。'))}finally{working=false}
}
function book(occasion='casual',suggestion=null){
 if(working)return;
 if(suggestion)Object.assign(S.bookingDraft,suggestion);
 S.occasion=occasion;S.qNote='';go('reserve');
}
function tgIdentity(){
 const u=window.Telegram?.WebApp?.initDataUnsafe?.user||{};
 return {username:typeof u.username==='string'?u.username:(S.user?.username||''),
  name:[u.first_name,u.last_name].filter(Boolean).join(' ')||(S.user?.name||''),
  id:u.id??S.user?.id??null};
}
function reserveWhen(d){
 const selectedDate=d.date||dateDubai(1),guests=Number(d.guests??S.guests)||2;
 const chips=Array.from({length:7},(_,i)=>{
  const offset=i+1,value=dateDubai(offset),day=new Date(value+'T12:00:00Z');
  const week=offset===1?T('Tomorrow','明天'):day.toLocaleDateString(S.lang==='zh'?'zh-CN':'en-GB',{weekday:'short',timeZone:'Asia/Dubai'});
  const md=day.toLocaleDateString(S.lang==='zh'?'zh-CN':'en-GB',{month:'numeric',day:'numeric',timeZone:'Asia/Dubai'});
  return '<button type="button" class="res-chip'+(value===selectedDate?' active':'')+'" data-res-date="'+value+'" '+actionAttrs(['resDate',value])+'><span>'+E(week)+'</span><b>'+E(md)+'</b></button>';
 }).join('');
 return '<section class="res-card"><div class="res-when">'+
 '<div class="res-sec-head"><span class="res-label">'+T('Dining date','用餐日期')+'</span><span class="res-side">'+T('Dubai time','迪拜时间')+'</span></div><div class="res-dates">'+chips+'</div>'+
 '<input type="hidden" name="date" value="'+E(selectedDate)+'">'+
 '<div class="res-div"></div>'+
 '<div class="res-guests"><span class="res-label">'+T('Guests','用餐人数')+'</span><span class="res-stepper"><button type="button" aria-label="'+T('Fewer guests','减少人数')+'" '+actionAttrs(['resGuests',-1])+'>−</button><b data-res-guests-label>'+guests+' '+T('guests','位')+'</b><button type="button" aria-label="'+T('More guests','增加人数')+'" '+actionAttrs(['resGuests',1])+'>+</button></span></div>'+
 '<input type="hidden" name="guests" value="'+guests+'">'+
 '<div class="res-div"></div>'+
 /* 总控接线：偏好区域（可选）——服务端 B 已接受 pref_zone 并校验为规范分区，
    这里只给顾客一个可选下拉；不选不提交该字段，选了也只是给审核员的提示，不锁桌。 */
 '<div class="res-guests"><span class="res-label">'+T('Area preference (optional)','偏好区域（可选）')+'</span><select name="pref_zone" class="res-zone-select">'+
 '<option value="">'+T('No preference','无偏好')+'</option>'+
 [['GF_HALL','GF Hall','一楼大厅'],['GF_JAPANESE_COUNTER','GF Japanese Counter','一楼日料吧台'],['GF_TERRACE','GF Terrace','一楼露台'],['FF_HALL','FF Hall','二楼大厅'],['FF_BAR_COUNTER','FF Bar Counter','二楼吧台'],['FF_PRIVATE_ROOM','Private Rooms','二楼包厢'],['FF_TERRACE','FF Terrace','二楼露台']].map(z=>'<option value="'+z[0]+'"'+(d.pref_zone===z[0]?' selected':'')+'>'+T(z[1],z[2])+'</option>').join('')+
 '</select></div>'+
 '<div class="res-div"></div>'+
 '<div class="res-sec-head"><span class="res-label">'+T('Available times','可订时段')+'</span><span class="res-seg" role="group" aria-label="'+T('Meal period','餐市')+'"><button type="button" data-res-seg="lunch" '+actionAttrs(['resSeg','lunch'])+'>'+T('Lunch','午餐')+'</button><button type="button" class="active" data-res-seg="dinner" '+actionAttrs(['resSeg','dinner'])+'>'+T('Dinner','晚餐')+'</button></span></div>'+
 '<div class="res-times" id="res-time-chips"><span class="muted">'+T('Choose date and guests first','先选择日期与人数')+'</span></div>'+
 '<select name="time" class="res-time-select" required aria-hidden="true" tabindex="-1"><option value="">'+T('Choose date and guests first','先选择日期与人数')+'</option></select></div></section>';
}
function resForm(){return document.getElementById('booking')}
function resDispatch(input){input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))}
function resDate(value){
 const form=resForm();if(!form)return;const input=form.elements.date;
 for(const chip of form.querySelectorAll('[data-res-date]'))chip.classList.toggle('active',chip.dataset.resDate===value);
 input.value=value;resDispatch(input);updateResSummary();
}
function resGuests(delta){
 const form=resForm();if(!form)return;const input=form.elements.guests;
 const next=Math.min(30,Math.max(1,(Number(input.value)||2)+Number(delta)));
 input.value=next;const label=form.querySelector('[data-res-guests-label]');if(label)label.textContent=next+' '+T('guests','位');
 resDispatch(input);updateResSummary();
}
function resTime(value){
 const form=resForm();if(!form)return;const select=form.elements.time;if(!select)return;
 select.value=value;for(const chip of form.querySelectorAll('[data-res-time]'))chip.classList.toggle('active',chip.dataset.resTime===value);
 select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));updateResSummary();
}
function renderTimeChips(form,times,selected){
 const host=form.querySelector('#res-time-chips');if(!host)return;
 /* 只展示营业窗口内时段（服务端 inHours）；旧响应无此字段时不过滤。窗口内订满的仍以禁用态展示。 */
 const shown=times.filter(slot=>slot.inHours!==false);
 if(!shown.length){host.innerHTML='<span class="muted">'+T('No bookable times for this selection. Try another date or contact us.','该日期暂无可订时段，可换一天或联系餐厅。')+'</span>';updateResSummary();return}
 const chip=slot=>slot.available
  ?'<button type="button" class="res-time'+(slot.time===selected?' active':'')+'" data-res-time="'+slot.time+'" '+actionAttrs(['resTime',slot.time])+'>'+slot.time+'</button>'
  :'<button type="button" class="res-time full" disabled aria-disabled="true">'+slot.time+'</button>';
 /* 午/晚市分组：17:00 为界（Beta 2026-12-30 拍板），两市均可订；按设计图 07 用午餐/晚餐分段开关切换分组，时段仍只取营业窗口内。 */
 const lunch=shown.filter(slot=>slot.time<'17:00'),dinner=shown.filter(slot=>slot.time>='17:00');
 const group=(period,rows)=>rows.length?'<div class="res-group" data-period="'+period+'"><div class="res-times-row">'+rows.map(chip).join('')+'</div></div>':'';
 host.innerHTML=group('lunch',lunch)+group('dinner',dinner);
 resSeg(selected?(selected<'17:00'?'lunch':'dinner'):(dinner.length?'dinner':'lunch'));
 updateResSummary();
}
/* 设计图 07：午餐/晚餐分段开关，一次只显示一个餐市的时段网格。 */
function resSeg(period){
 const form=resForm();if(!form)return;
 for(const b of form.querySelectorAll('[data-res-seg]'))b.classList.toggle('active',b.dataset.resSeg===period);
 for(const g of form.querySelectorAll('.res-group'))g.hidden=g.dataset.period!==period;
}
/* 设计图 07：底部固定栏左侧摘要（日期 时间 / 人数 · 迪拜时间）随选择实时更新。 */
function updateResSummary(){
 const form=resForm();if(!form)return;
 const sum=form.querySelector('[data-res-summary]'),sub=form.querySelector('[data-res-summary-sub]');if(!sum||!sub)return;
 const dv=form.elements.date?.value||'',tv=form.elements.time?.value||'',gv=form.elements.guests?.value||'2';
 let dl=dv;
 if(dv){const day=new Date(dv+'T12:00:00Z');dl=day.toLocaleDateString(S.lang==='zh'?'zh-CN':'en-GB',{month:'long',day:'numeric',timeZone:'Asia/Dubai'})}
 sum.textContent=dl+(tv?'  '+tv:'');
 sub.textContent=gv+' '+T('guests','位')+' · '+T('Dubai time','迪拜时间')+(tv?'':' · '+T('pick a time','待选时段'));
}
function reservePage(){
 const d=S.bookingDraft;
 const tg=tgIdentity();
 const tgAuto=tg.username?'@'+tg.username.replace(/^@+/,''):'';
 const tgField=field('telegram_username',T('Telegram account (@username)','Telegram 账户（@用户名）'),'text','autocomplete="off" autocapitalize="none" spellcheck="false"',d.telegram_username??tgAuto)+
  (!tg.username&&tg.name?'<p class="small">'+T('No Telegram username on your account ('+E(tg.name)+'). You can type your @username here.','你的 Telegram 账户（'+E(tg.name)+'）未设置用户名，可在此手动填写 @用户名。')+'</p>':'');
 const policy=T(launchCfg.policyEn,launchCfg.policyZh);
 const termsBlock=(liveMode()&&policy?'<details class="checkout-terms"><summary>'+T('Restaurant terms & privacy','餐厅服务与隐私条款')+'</summary><p>'+E(policy)+'</p></details>':'')+
 '<label class="row term-check"><input type="checkbox" name="terms" required '+(d.terms?'checked':'')+'> '+(liveMode()?T('I have read and agree to the Restaurant Service & Privacy Terms.','我已阅读并同意《餐厅服务与隐私条款》'):T('I understand this is a trial.','我知道这是演练。'))+'</label>'+
 '<p class="res-note">'+T('Your booking takes effect once the restaurant confirms it.','餐厅确认后订位才会生效。')+'</p>';
 return '<div class="titlebar res-titlebar"><div><h1>'+T('Reservations','预订餐桌')+'</h1><p class="sub">'+T('Request 1–7 days ahead. Restaurant confirmation required.','可提前 1–7 天申请，须经餐厅确认。')+'</p></div><button type="button" class="textbtn res-mine" '+actionAttrs(['go','orders'])+'>'+T('My bookings','我的订位')+' ›</button></div>'+warning()+catalogNotice()+
 (!catalogReady?'':referenceCatalog()||launchCfg.paused?contactLinks():!identityReady?telegramSignInNotice():!S.user?telegramSignInNotice()+signIn('reserve'):`<form class="order-form res-form" id="booking">
 ${reserveWhen(d)}
 <section class="res-card res-contact">${contactFields(d)}${tgField}${notesField(d)}</section>${qtyTotal()?'<label><input style="width:auto" type="checkbox" name="preorder" '+(d.preorder?'checked':'')+'>'+T('Share basket as preferences only','将购物车作为偏好，不预留库存')+'</label>':''}
 ${termsBlock}
 <div class="res-submit-bar"><div class="res-summary"><b data-res-summary></b><span data-res-summary-sub></span></div><button class="btn primary res-submit" type="submit" ${working?'disabled':''}>${working?T('Sending…','提交中…'):T('Request a table','提交订位申请')}</button></div></form>${contactLinks()}`);
}
async function checkAvailability(){
 const f=document.getElementById('booking');if(!f)return;
 const seq=++availabilitySeq,select=f.elements.time;
 const date=f.elements.date.value,guests=f.elements.guests.value,preferred=S.bookingDraft.time;
 select.innerHTML='<option value="">…</option>';
 try{
  const x=await commerce('availability?date='+encodeURIComponent(date)+'&guests='+Number(guests));
  if(seq!==availabilitySeq||!f.isConnected||date!==f.elements.date.value||guests!==f.elements.guests.value)return;
  const times=x.slots.filter(s=>s.available).map(s=>s.time);
  const placeholder=!times.length?T('No tables available','暂无可用桌位'):
   preferred&&!times.includes(preferred)?T('Time changed. Choose again.','该时段已不可选，请重选。'):T('Choose an available time','请选择可用时段');
  select.replaceChildren(new Option(placeholder,''),...times.map(time=>new Option(time,time)));
  if(times.includes(preferred))select.value=preferred;
  renderTimeChips(f,x.slots,select.value);
 }catch{if(seq===availabilitySeq&&f.isConnected)select.replaceChildren(new Option(T('Check date and party size, then try again','请核对日期和人数后重试'),''))}
}
function requestError(form,message,booking){
 if(!booking)orderError=message;
 let error=booking?form.querySelector('[role="alert"]'):document.querySelector('.order-error');
 if(!error&&booking){
  error=document.createElement('p');error.className='notice order-error';error.setAttribute('role','alert');error.tabIndex=-1;
  form.prepend(error);
 }
 if(error){error.textContent=message;error.hidden=false;error.focus()}
}
async function sendRequest(event,booking){
 event.preventDefault();
 if(working||(!S.user&&!manual))return;
 const form=event.currentTarget,x=Object.fromEntries(new FormData(form));
 const {terms,...fields}=x;
 if(!terms||!catalogReady||referenceCatalog()||catalogLoading||launchCfg.paused)return;
 if(!booking&&(orderingBlocked()||!validCart()))return;
 if(x.phone&&(!/^[+0-9 ().-]{5,40}$/.test(x.phone.trim())||x.phone.replace(/\D/g,'').length<6)){
  requestError(form,T('Enter a phone number with at least six digits.','联系电话至少需要 6 位数字。'),booking);
  form.elements.phone.focus();return;
 }
 working=true;
 const submit=form.querySelector('[type="submit"]'),label=submit.textContent;
 submit.disabled=true;submit.textContent=T('Sending…','提交中…');
 const user=S.user,scope=basketScope(),id=booking?'booking':'order';
 const draft={...commerceMeta,...fields,items:booking&&!x.preorder?[]:cartLines(),acceptTrial:!liveMode(),acceptLive:liveMode()};
 if(booking){Object.assign(draft,{guests:Number(x.guests),occasion:S.occasion});if(!draft.pref_zone)delete draft.pref_zone}
 else Object.assign(draft,{fulfil:S.fulfil,pay:x.pay||'cash',expected_total_fils:payableFils(),...(manual?{}:{coupon_code:couponDiscount()?couponState.code:undefined}),code:tableCode,diningId:table?.diningId,address:{...orderDraft.coords,area:x.area,building:x.building,floor:x.floor,unit:x.unit}});
 /* v86：运费预估的区域/档位只是顾客端展示输入，不进提交载荷（服务端仍按待核口径入账）。 */
 delete draft.est_zone;delete draft.est_band;
 try{
  // Remember only a digest and request key across a lost response/reload.
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({...draft,sid:null}))))).join('-');
  const storage='hp-pending-'+id+'-'+scope;
  let prior;try{prior=JSON.parse(sessionStorage.getItem(storage))}catch{}
  draft.key=prior?.hash===hash?prior.key:crypto.randomUUID();
  sessionStorage.setItem(storage,JSON.stringify({hash,key:draft.key}));
  if(manual&&!booking){
   const response=await fetch('/api/operations/manual',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(draft)});
   const j=await response.json();if(!response.ok)throw Error(j.error);
   toast('已代录 · '+j.order.id);S.cart={};persist();sessionStorage.removeItem(storage);setTimeout(()=>location.assign('/operations'),1000);return;
  }
  const result=await commerce(booking?'reservations':'orders',draft);
  sessionStorage.removeItem(storage);
  if(user!==S.user||scope!==basketScope())return;
  S.qNote='';
  if(booking){S.bookingDraft={};go('orders',{replace:true});return}
  S.cart={};clearOrderDraft();couponList=null;persist();
  /* v103：下单成功即把本次联系字段同步进本地资料快照——同一会话内二次
     结账与账户页立即预填，不再等下一次 loadProfile（v101 真实页面验收
     不通过的根因之一：快照只在登录/启动时加载，下单后不刷新）。自提单
     没有地址字段，本地快照的已存地址保持不动，与服务端保存口径一致。 */
  if(!manual&&(S.fulfil==='pickup'||S.fulfil==='delivery')){
   const prev=S.contact||{},dv=S.fulfil==='delivery';
   S.contact={name:x.name||'',phone:x.phone||'',
    area:dv?(x.area||''):prev.area||'',building:dv?(x.building||''):prev.building||'',
    floor:dv?(x.floor||''):prev.floor||'',unit:dv?(x.unit||''):prev.unit||''};
   if(x.note)S.preference=x.note;
  }
  /* v91：本单触发了自动开桌时刷新桌态，拿到新餐次 diningId，后续加单
     与购物车作用域都并入同一餐次。 */
  if(S.fulfil==='dinein'&&table&&!table.open)await readTable();
  const order=result.order;
  S.orders=[order,...S.orders.filter(entry=>entry.id!==order.id)];
  showOrder(order.id,true);
 }catch(e){
  if(user!==S.user||scope!==basketScope())return;
  const messages={
   intake_changed:T('Service settings changed. Review the refreshed terms before submitting again.','接单设置已更新，请核对刷新后的条款再提交。'),
   paused:T('Requests paused. Please contact the restaurant.','暂停接单，请联系餐厅。'),
   delivery_not_available:T('Delivery is not open.','外卖暂未开放。'),
   invalid_address:T('Check the community, building, floor and unit.','请核对小区、楼栋、楼层和房号。'),
   outside_delivery_area:T('Outside the delivery area. Please contact the restaurant.','超出配送范围，请联系餐厅。'),
   minimum_order:T('Minimum food subtotal ','起送金额 ')+amount(launchCfg.minDeliveryFils),
   table_closed:T('This visit has ended. Please ask staff for the current QR code.','本次用餐已结束，请向服务员获取当前桌码。'),
   outside_hours:T('Choose a future time within service hours.','请选择营业时段内的未来时间。'),
   slot_unavailable:T('This time is full. Choose another.','该时段已满，请重选。'),
   stock_or_price_changed:T('Menu changed. Check the refreshed prices and quantities before submitting again.','菜单已更新，请重新核对价格、数量及可售状态后再提交。'),
   invalid_order:T('Check the contact details and dish quantities.','请检查联系信息和菜品数量。'),
   invalid_reservation:T('Check the date, time and contact details.','请检查日期、时段和联系信息。')
  };
  if(e.message==='table_closed'){endTable();orderError=messages.table_closed;render();return}
  requestError(form,messages[e.message]||T('Submission could not be confirmed. Check My orders, then retry with the same details.','暂无法确认是否提交成功。请先查我的订单，再用相同资料重试。'),booking);
  if(['stock_or_price_changed','intake_changed','paused','delivery_not_available'].includes(e.message)){
   if(e.message==='stock_or_price_changed')delete orderDraft.terms;
   await refreshCatalog();
  }
  if(booking&&e.message==='slot_unavailable')checkAvailability();
 }finally{
  working=false;
  if(submit.isConnected){submit.disabled=false;submit.textContent=label}
  else if(['checkout','cart','reserve'].includes(S.page)){
   const current=document.querySelector('#checkout-form [type="submit"],#booking [type="submit"]');
   if(current){current.disabled=false;current.textContent=S.page==='reserve'?T('Request a table','提交预约申请'):T('Submit for restaurant confirmation','提交给餐厅确认')}
  }
 }
}
let updatingRequest=false,activityError='';
function updateRequest(type,i,accept=false,decline=false){
 const o=(type==='order'?S.orders:S.reservations)[i];
 if(!o||updatingRequest)return;
 if(o.cancel_requested_at)return toast(T('Cancellation is awaiting approval. No other changes are possible right now.','取消申请审批中，暂时不能做其他变更。'));
 const change=()=>applyRequestChange(o,type,accept,decline);
 if(accept)change();
 else if(decline)confirmAction(T('Decline the delivery total? This order will be cancelled right away.','拒绝配送总额？本单将直接撤销，不会进入取消审批。'),change);
 else confirmAction(type==='reservation'&&o.status==='submitted'?T('Cancel this booking request?','确认取消预约申请？'):T('Request cancellation? The restaurant manager must approve it; your order stays active until then.','申请取消？需店长/老板同意后才会取消，审批前订单继续有效。'),change);
}
async function applyRequestChange(o,type,accept,decline){
 if(updatingRequest)return;
 const button=document.activeElement;
 if(button instanceof HTMLButtonElement)button.disabled=true;
 updatingRequest=true;activityError='';
 try{await commerce(accept||decline?'accept-fee':'cancel',{type,id:o.id,status:decline?'decline_fee':'accept_fee',total:o.total_fils})}
 catch{activityError=T('The change could not be confirmed. Check the latest status or amount.','暂无法确认操作结果，请核对最新状态或金额。')}
 finally{updatingRequest=false;await loadMyActivity();if(button.isConnected)button.disabled=false}
}
function showOrder(id,replace=false){focusedOrder=id;go('order',{replace})}
function requestCard(o,i,type,detail){
 const state={submitted:T('Awaiting confirmation','待餐厅确认'),reviewed:T('Confirmed','已确认'),preparing:T('Preparing','备餐中'),ready:T('Ready','已备妥'),completed:T('Completed','已完成'),cancelled:T('Cancelled','已撤销'),rejected:T('Declined','未接受')};
 const delivery=o.fulfil==='delivery';
 const status=o.status==='ready'&&o.delivered_at?T('Handed over','已交付'):o.status==='ready'&&o.enRoute?T('On the way','配送中'):
  o.status==='reviewed'&&!o.fulfil?T('Confirmed','已确认'):
  o.status==='reviewed'&&o.confirmFee?T('Awaiting your approval','等待您确认总额'):state[o.status];
 const acceptsFee=o.confirmFee&&o.status==='reviewed';
 return `<article class="panel request">
 <h3>${o.fulfil?fulfilLabel(o.fulfil):T('Booking','预约')}</h3>
 ${status?'<p class="status-banner status-'+E(o.status)+'"><strong>'+E(status)+'</strong></p>':''}
 <p class="order-number">${o.mode==='live'?'':T('Trial · ','演练 · ')}${o.table_id?T('Table ','桌号 ')+E(o.table_id)+' · ':''}<span title="${E(o.id)}">${E(o.short_no||shortOrderId(o.id))}</span> <button type="button" class="copy-id" data-copy-id="${E(o.short_no||o.id)}" aria-label="${T('Copy order number','复制订单号')}">⧉</button></p>
 ${detail&&o.fulfil?'<p class="small">'+T('Full order no. ','完整订单号 ')+E(o.id)+'</p>':''}
 ${detail&&o.status==='submitted'?'<p>'+T('Request received. The restaurant will confirm before preparation.','申请已提交，餐厅确认后才会处理。')+'</p>':''}
 <p>${E(o.pickup_date||o.date||'')} ${E(o.preferred_time||o.time)}</p>
 <p>${(o.items||o.preorder||[]).map(l=>E(tm(l,'name'))+' × '+l.qty).join(' · ')}</p>
 ${delivery?`<p>${T('Food subtotal','菜品小计')} · ${amount(o.subtotal_fils)}</p>
 <p>${o.feePending?T('Delivery fee and final total pending','运费与最终总额待核'):T('Delivery fee','运费')+' · '+amount(o.fee_fils)}</p>
 <p>${o.payment_method==='card'?T('Card on delivery','货到刷卡'):T('Cash on delivery','货到付现金')}</p>`:''}
 ${o.fulfil&&o.discount_fils?'<p>'+T('Discount','优惠')+' · −'+amount(o.discount_fils)+'</p>':''}
 ${o.fulfil&&o.vat_fils?'<p>'+T('VAT','VAT')+' · '+amount(o.vat_fils)+'</p>':''}
 ${o.fulfil?(o.feePending?'':'<b>'+T('Total','总额')+' · '+amount(o.total_fils)+'</b>'):'<b>'+Number(o.guests)+T(' guests',' 位')+'</b>'}
 ${!o.fulfil&&o.deposit_fils>0?'<p>'+T('Deposit','订金')+' · '+amount(o.deposit_fils)+(o.policy_forfeiture==='non_refundable'?'<br>'+T('Once paid, the deposit cannot be cancelled and is non-refundable if you cancel or do not show up.','订金一经支付不可取消；如您取消或未到店，订金不予退还。'):'')+'</p>':''}
 ${o.mode==='live'&&o.fulfil?({collected:T(' · Receipt recorded',' · 已登记收款'),refunded:T(' · Refunded',' · 已退款')})[o.payment_status]||'':''}
 ${o.staff_note?'<p>'+E(o.staff_note)+'</p>':''}
 ${o.cancel_requested_at?'<p class="status-banner" role="status"><strong>'+T('Cancellation requested · awaiting manager approval','已申请取消 · 等待店长/老板确认')+'</strong></p>'+(detail?'<div class="cancel-pending"><p>'+T('Your order is paused while the restaurant reviews the request. If it is not approved, the order resumes its previous step. The result will arrive by Telegram.','订单处理已暂停，等待餐厅审批。若未通过，订单将恢复到申请前状态。审批结果会通过 Telegram 通知你。')+'</p>'+(o.cancel_requested_at?'<p class="small">'+T('Requested ','申请时间 ')+E(new Date(Number(o.cancel_requested_at)).toLocaleString(S.lang==='zh'?'zh-CN':'en-GB',{timeZone:'Asia/Dubai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}))+'</p>':'')+contactLinks()+'</div>':''):
   (type==='order'&&['submitted','reviewed','preparing','ready'].includes(o.status)&&!o.delivered_at)?btn(T('Request cancellation','申请取消'),['updateRequest',type,i],'outline'):
   (type==='reservation'&&o.status==='submitted')?btn(T('Cancel booking','取消预约'),['updateRequest',type,i],'outline'):
   (type==='reservation'&&o.status==='reviewed')?btn(T('Request cancellation','申请取消预约'),['updateRequest',type,i],'outline'):''}
 ${acceptsFee&&!o.cancel_requested_at?btn(T('Accept ','同意 ')+amount(o.total_fils)+T(' & start preparation',' 并开始备餐'),['updateRequest','order',i,true])+
  btn(T('Decline & cancel','不同意并撤单'),['updateRequest','order',i,false,true],'outline'):''}
 ${o.fulfil&&o.mode==='live'&&o.status==='completed'&&o.payment_status==='collected'&&!reviewedOrders.has(o.id)?btn(T('Leave feedback','评价'),['reviewForm',o.id],'outline'):''}
 ${o.fulfil&&!detail?btn(T('View order','查看订单'),['showOrder',o.id],'outline'):''}</article>`;
}
function orderTimeline(o){
 if(o.fulfil&&o.cancel_requested_at)return '';
 const steps=[['submitted',T('Submitted','已提交')],['reviewed',T('Confirmed','已确认')],['preparing',T('Preparing','备餐中')],
  [o.fulfil==='dinein'?'served':o.fulfil==='pickup'?'pickup':'delivery',o.fulfil==='dinein'?T('Served','已上桌'):o.fulfil==='pickup'?T('Picked up','已取餐'):T('Delivered','已送达')]];
 const rank={submitted:0,reviewed:1,preparing:2,ready:3,completed:4};
 let current=rank[o.status]??0;
 if(o.status==='ready'&&!o.delivered_at)current=2.5;
 if(['cancelled','rejected'].includes(o.status))return '';
 return '<ol class="order-steps">'+steps.map(([key,label],idx)=>{
  const state=o.status==='completed'||idx<Math.floor(current)?'done':idx===Math.floor(current)?'current':'todo';
  return '<li class="step-'+state+'"><span class="step-dot">'+(state==='done'?'✓':idx+1)+'</span><span>'+label+'</span></li>';
 }).join('')+'</ol>';
}
function orderPage(){
 /* v98 观察项3（v95 P1 同类）：身份未决时先出转圈，不先闪登录按钮。 */
 if(!S.user)return identityReady?signIn('orders'):back('orders')+pageHeading(T('Order status','订单进度'))+telegramSignInNotice();
 const i=S.orders.findIndex(o=>o.id===focusedOrder),o=S.orders[i];
 return back('orders')+pageHeading(T('Order status','订单进度'))+
  '<p class="small auto-refresh-note">'+T('Status refreshes automatically every 10 seconds.','状态每 10 秒自动刷新。')+'</p>'+
  (activityError?'<p role="alert">'+activityError+'</p>':'')+
  (o?orderTimeline(o)+requestCard(o,i,'order',true):'<p>'+T('Order not found.','未找到该订单。')+'</p>')+
  btn(T('Refresh status','刷新状态'),"loadMyActivity",'outline')+btn(T('Choose more dishes','继续选菜'),"openMenu");
}
const needsAction=o=>!!o.cancel_requested_at||!!(o.confirmFee&&o.status==='reviewed');
const isTerminal=o=>['completed','cancelled','rejected'].includes(o.status);
function ordersPage(){
 /* v98 观察项3（v95 P1 同类）：身份未决时先出转圈，不先闪登录按钮。 */
 if(!S.user)return identityReady?signIn('orders'):pageHeading(T('My orders & bookings','我的订单与预约'))+telegramSignInNotice();
 const orderRows=S.orders.map((o,i)=>({o,i,type:'order'})),reservationRows=S.reservations.map((o,i)=>({o,i,type:'reservation'}));
 const rank=r=>needsAction(r.o)?0:!isTerminal(r.o)?1:2;
 const rows=[...orderRows,...reservationRows].sort((a,b)=>rank(a)-rank(b));
 return pageHeading(T('My orders & bookings','我的订单与预约'))+
  '<p class="small auto-refresh-note">'+T('Status refreshes automatically every 10 seconds.','状态每 10 秒自动刷新。')+'</p>'+
  btn(T('Refresh','刷新'),"loadMyActivity",'outline')+btn(T('Order more','加菜'),"openMenu")+
  (activityError?'<p role="alert">'+activityError+'</p>':'')+
  rows.map(r=>requestCard(r.o,r.i,r.type,false)).join('')+
  (rows.length?'':activityLoaded?T('No current requests','暂无申请'):'…');
}
// Recheck the bound visit without carrying the basket into a new one.
async function resumeDining(){
 if(document.hidden||working||!S.user)return;
 const previous=table?.diningId;
 if(previous&&tableCode){
  await readTable();
  if(tableEnded){
   // Keep finished orders viewable under My orders after the table is cleared.
   await loadMyActivity();
   toast(T('This visit has ended. Past orders stay under My orders.','本轮用餐已结束，历史订单可在「我的订单」查看。'));
   go('menu');return;
  }
 }
 if(S.page==='orders'||S.page==='order')await loadMyActivity();
}
document.addEventListener('visibilitychange',resumeDining);
setInterval(resumeDining,10000);
setTelegramLayout(telegramLaunch().platform);
if(tableCode)S.fulfil='dinein';
try{history.replaceState(pageState(),'')}catch{}
mountApp();
function loadInitialCatalog(){
 const node=document.getElementById('catalog-bootstrap');
 const source=node?.dataset.source;
 let catalog;
 catalogDiagnosticsData.bootstrap=node?'invalid-source':'missing';
 if(['database','printed-timeout','printed-unavailable'].includes(source)){
  try{catalog=JSON.parse(node.textContent)}catch{catalogDiagnosticsData.bootstrap=source+'/invalid-json'}
  if(catalog!==undefined)try{
   applyCatalog(catalog,source);
   catalogDiagnosticsData.bootstrap=source+'/applied ('+menu.length+')';
  }catch{catalogDiagnosticsData.bootstrap=source+'/invalid-catalog'}
 }
 if(catalogSource==='database'){
  catalogFetchedAt=Date.now();
  catalogDiagnosticsData.catalogResult='Not needed: embedded catalog applied';
  saveCatalog(catalog);
 }else try{
  const saved=catalogSnapshot();
  if(saved)applyCatalog(saved.data,'saved');
 }catch{console.warn('Saved catalog could not be restored')}
 if(catalogReady)warmMenuImages();
}
loadInitialCatalog();
initTelegram();
refreshCatalog();

document.addEventListener('click',event=>{
 const button=event.target instanceof Element?event.target.closest('[data-copy-id]'):null;
 if(!button)return;
 const id=button.dataset.copyId;
 if(navigator.clipboard?.writeText)navigator.clipboard.writeText(id).then(()=>toast(T('Order number copied','订单号已复制'))).catch(()=>toast(id));
 else toast(id);
});
