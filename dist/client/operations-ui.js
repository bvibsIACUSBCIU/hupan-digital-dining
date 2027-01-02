'use strict';
const $=id=>document.getElementById(id);let lang='zh',data=null,tab='order',offset=0,loading=false,staffPermissions=[],queue='';
let selectedId=null,detailResult=null,lastUpdatedAt=null,detailRelease=null,detailOpen=false;const t=(zh,en)=>lang==='zh'?zh:en;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* 页面内弹窗（confirm-modal.js，须在 operations.html 里排在本文件之前加载）：
   原生 confirm/prompt 在自动化浏览器会被静默取消，一律不用。 */
const hpConfirm=(m,o)=>window.hpConfirm(m,o),hpPrompt=(m,o)=>window.hpPrompt(m,o),hpAlert=(m,o)=>window.hpAlert(m,o);
/* 与服务端 settlement.js 的 posCode 一致：字母数字开头，可含 - _ . /，最长 48。 */
const POS_CODE='[A-Za-z0-9][A-Za-z0-9._/-]{0,47}',posCodeOk=v=>new RegExp('^'+POS_CODE+'$').test(String(v||'').trim());
const dubaiToday=()=>new Date(Date.now()+4*3600000).toISOString().slice(0,10);
const labels={sandbox_confirmed:['USDT 模拟到账','USDT sandbox confirmed'],submitted:['待审核','Pending review'],reviewed:['已审核','Reviewed'],preparing:['备餐中','Preparing'],ready:['已备妥','Ready'],completed:['已完成','Completed'],rejected:['已拒绝','Declined'],cancelled:['已撤销','Cancelled'],cancel_requested:['顾客申请取消','Cancel requested'],cancel_approved:['取消已同意','Cancel approved'],cancel_rejected:['取消已拒绝','Cancel declined'],overdue:['待核超时','Overdue'],deliver:['已上桌','Served'],dispatch:['配送中','On the way'],collected:['已收款','Paid'],accept_fee:['运费已确认','Fee confirmed'],decline_fee:['拒绝运费撤单','Fee declined'],difference:['收款差额','Difference'],refunded:['已退款','Refunded'],corrected:['差额更正','Corrected'],paused_changed:['暂停变更','Pause changed'],clear_needed:['待清台','Clear table'],cleared:['已清台','Cleared'],published:['营销已发布','Published'],publish_failed:['发布待核查','Publish review'],summary:['日汇总','Daily summary']};
const label=k=>labels[k]?.[lang==='zh'?0:1]||k;
const method=k=>({card:t('银行卡偏好','Card preference'),cash:t('到店支付偏好','At restaurant preference'),usdt:t('USDT 偏好（不收款）','USDT preference (no collection)')})[k]||k;
const fulfil=k=>({pickup:t('自提','Pickup'),delivery:t('配送','Delivery'),dinein:t('到店用餐','Dine in')})[k]||k;
const source=k=>({telegram_direct:t('Telegram 直达链接','Telegram direct link'),telegram_bot:t('Telegram 机器人','Telegram bot'),whatsapp:t('WhatsApp 分享','WhatsApp share'),web:t('网页','Web')})[k]||k;
const occasion=k=>({casual:t('日常用餐','Dining'),sunset:t('日落晚餐','Sunset'),business:t('商务宴请','Business'),celebration:t('庆祝活动','Celebration'),tea:t('下午茶','Afternoon tea')})[k]||k;
const money=x=>'AED '+(Number(x||0)/100).toLocaleString('en-AE',{minimumFractionDigits:2,maximumFractionDigits:2});
/* v88：队列卡片与最新订单只显示短码（HP- + 前 8 位），全号保留在 title/aria 与详情面板，避免整串 UUID 霸屏换行。 */
const shortId=id=>{const m=String(id||'').match(/^HP-([0-9A-Fa-f]{8})/);return m?'HP-'+m[1].toUpperCase():String(id||'')};
/* v102：新单主显短号（渠道字母 + 当日全局 4 位流水，如 T0001）；历史单无
   day_seq 时回落 v88 旧短码。全号只留 title/详情小字，不再打头展示。 */
const CHANNEL_NO={dinein:'T',delivery:'W',pickup:'P'};
const shortNo=o=>o&&o.day_seq!=null&&CHANNEL_NO[o.fulfil]?CHANNEL_NO[o.fulfil]+String(o.day_seq).padStart(4,'0'):null;
const orderNo=o=>shortNo(o)||shortId(o&&o.id);
/* v104：核单弹窗运费与服务端 deliveryQuote 同口径——云溪港菜品小计满
   300、市内（含云溪港）满 500 才免运，否则 ≤15km 50、>15km 100 AED。
   弹窗提示只按本单实际算出的运费说话，未达门槛必须写明门槛。 */
const reviewFeeQuote=(subtotalFils,zone,km)=>{
 const creek=zone==='creek',city=zone==='city'||creek;
 const free=(creek&&subtotalFils>=30000)||(city&&subtotalFils>=50000);
 return {free,fee:free?0:km<=15?5000:10000};
};
const date=x=>new Intl.DateTimeFormat(lang==='zh'?'zh-CN':'en-AE',{timeZone:'Asia/Dubai',dateStyle:'medium',timeStyle:'short'}).format(new Date(x));
const allowed={submitted:['reviewed','rejected','cancelled'],reviewed:['preparing','completed','rejected','cancelled'],preparing:['ready','cancelled'],ready:['completed','cancelled'],completed:[],rejected:[],cancelled:[]};
function toast(x){$('toast').textContent=x;$('toast').hidden=false;clearTimeout(window.timer);window.timer=setTimeout(()=>$('toast').hidden=true,4000)}
function reason(k){return ({staff_login_required:t('请从独立员工登录入口验证。','Sign in through the staff portal.'),staff_permission_denied:t('当前员工角色无权使用此功能。','This staff role does not have permission.'),channel_admin_required:t('您没有湖畔频道发布管理员权限。','You do not have Hu Pan channel posting administration permission.'),start_bot_first:t('请先给湖畔机器人发送 /start，再开启通知。','Send /start to Hu Pan Bot before enabling alerts.'),payment_required:t('请先登记真实到店收款。','Record actual in-person payment first.'),refund_required:t('先登记已完成的退款。','Record actual refund first.'),slot_unavailable:t('该时段无符合人数的空桌。','No suitable table available.'),invalid_transition:t('状态已更新或无法进行此操作。请刷新。','This state changed or transition is unavailable. Refresh.')})[k]||t('请求未完成，请刷新重试。','Request incomplete. Refresh and try again.')}
/* v84：fetch 加 10 秒超时——无超时时一次挂死请求会把 refresh 的 loading 锁永久占住，后续轮询全部静默失效。 */
async function api(path,body){const ctl=new AbortController();const timer=setTimeout(()=>ctl.abort(),10000);try{const r=await fetch('/api/operations/'+path,{...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),signal:ctl.signal});const j=await r.json();if(!r.ok)throw Error(j.error||'request_failed');return j}finally{clearTimeout(timer)}}
function showOwnerView(){
 const owner=window.kbOwner===true,knowledge=owner&&location.hash==='#knowledge';
 $('ownerMenu').hidden=!window.kbManager;$('kbPanel').hidden=!knowledge;$('operationsOverview').hidden=knowledge||window.kbDraftOnly===true;
 /* 当前项唯一高亮由岗位外壳（role-nav）统一管理，旧菜单不再自带 aria-current。 */
 if(knowledge)window.kbLoad?.();
}
window.addEventListener('hashchange',showOwnerView);
async function init(){try{
 /* v81：共享会话引导——命中缓存先展开工作区骨架，校验走 hpAuth.verify() 全页唯一请求。 */
 if(window.hpAuth?.cached){$('authSkeleton').hidden=true;$('locked').hidden=true;$('studio').hidden=false}
 const res=await window.hpAuth.verify(),r=res,j=res.body;if(r.status===401){const q=new URLSearchParams({next:'operations'});
   const ord=new URLSearchParams(location.search).get('order');if(ord)q.set('order',ord);
   if(location.hash)q.set('hash',location.hash.slice(1));
   location.replace('/staff-login?'+q);return}if(!r.ok)throw Error(j.error);const staff=j.staff;$('authSkeleton').hidden=true;
 staffPermissions=j.permissions||[];
 if(staff.role==='marketing'&&location.hash!=='#knowledge'){location.replace('/marketing');return}
 $('launchNavLink').hidden=false;window.kbManager=['manager','owner'].includes(staff.role); /* v80：知识发布/管理归全权账号（老板/店长同级） */
 window.kbOwner=window.kbManager||staff.role==='marketing'||staff.role==='owner';window.kbReadOnly=false;window.kbDraftOnly=staff.role==='marketing';
 window.kbCanPublish=window.kbManager;showOwnerView();
 if(window.kbDraftOnly){$('workspaceTitle').textContent=t('营销工作台 · 青瓷知识草稿','Marketing · Knowledge drafts');
  $('locked').hidden=true;$('studio').hidden=false;$('logout').hidden=false;
  $('status').textContent=t('已授权 · 营销可保存草稿，发布需店长','Authorized · Drafts only; publishing needs the manager');return}
 $('marketingNav').hidden=!staffPermissions.includes('marketing');$('staffNav').hidden=!staffPermissions.includes('staff');$('logout').hidden=false;
 const deepOrder=new URLSearchParams(location.search).get('order');if(deepOrder)$('search').value=deepOrder;
 if(!deepOrder&&staff.role==='cashier_waiter'){try{const ctx=JSON.parse(sessionStorage.getItem('hpOpsCtx')||'null');
  if(ctx){if(ctx.queue)queue=ctx.queue;if(ctx.search)$('search').value=ctx.search;if(ctx.selectedId)selectedId=ctx.selectedId}}catch{}}
 await refresh(true);$('locked').hidden=true;$('studio').hidden=false;
 if(deepOrder){const hit=(data.orders||[]).find(o=>o.id===deepOrder);
  if(hit)selectOrder(hit.id,{focus:false});
  else toast(t('深链订单不在本页（每页 50 单），已按单号筛选本页；可翻页或回 Bot 链接重进。','Linked order is not on this page (50 per page); filtered this page by ID.'))}
 $('status').textContent=t('已授权 · '+(staff.label||staff.name)+' · 迪拜时间','Authorized · '+(staff.label||staff.name)+' · Dubai time');
 /* v84：轮询只受 hidden 约束；回前台（visibilitychange/pageshow/focus）立即补刷，不等下一个 15 秒 tick。 */
 setInterval(()=>{if(!document.hidden)refresh().catch(()=>{})},15000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh().catch(()=>{})});
 window.addEventListener('pageshow',()=>{if(!document.hidden)refresh().catch(()=>{})});
 window.addEventListener('focus',()=>{if(!document.hidden)refresh().catch(()=>{})});
 }catch(e){$('authSkeleton').hidden=true;$('studio').hidden=true;$('locked').hidden=false;$('status').textContent=t('需要员工授权','Staff authorization required');$('reason').textContent=reason(e.message)}}
/* v84：拉取与渲染守卫拆分——原 15 秒轮询守卫过严（details 展开/弹窗/任意焦点/hidden 任一即静默跳过且无补刷），
   新单常迟迟不出现。现：tick 只受 hidden 与 loading 约束无条件拉数；员工正在文本输入时只跳过列表重绘，
   计数与角标（队列 chip、待核数、当班提醒）照常更新；details 与 select 焦点不再拦截。 */
const typingActive=()=>{const a=document.activeElement;return !!a&&(a.tagName==='TEXTAREA'||(a.tagName==='INPUT'&&!['checkbox','radio','button','submit','file'].includes(a.type)))};
async function refresh(first=false){if(loading)return;loading=true;try{data=await api('overview?offset='+offset);lastUpdatedAt=Date.now();
 if(!first&&typingActive()){drawQueues();if(['owner','manager'].includes(data.role))drawMetrics();try{hpEnhance()}catch{}paintQueueState()}
 else{draw();paintQueueState()}}catch(e){if(first)throw e;paintQueueState(e)}finally{loading=false}}
/* 刷新失败保留快照并标时间；关键写操作前仍由服务端复核。 */
function paintQueueState(error){
 let box=$('queueState');
 if(!box){box=document.createElement('div');box.id='queueState';($('queueLayout')||$('list')).before(box)}
 if(!error){box.innerHTML='';return}
 const when=lastUpdatedAt?new Intl.DateTimeFormat(lang==='zh'?'zh-CN':'en-AE',{timeZone:'Asia/Dubai',timeStyle:'short'}).format(new Date(lastUpdatedAt)):'—';
 box.innerHTML=(window.hpShell?hpShell.stateHtml(navigator.onLine?'error':'offline',
   navigator.onLine?t('刷新失败，显示上次快照','Refresh failed · showing snapshot'):t('离线，显示上次快照','Offline · showing snapshot'),
   t('快照时间（迪拜）','Snapshot (Dubai) ')+when+' · '+reason(error.message),
   '<button type="button" class="tertiary" data-queue-retry>'+t('重试刷新','Retry')+'</button>')
  :'<p role="alert">'+esc(reason(error.message))+'</p>');
 box.querySelector('[data-queue-retry]')?.addEventListener('click',()=>refresh());
}
function drawMetrics(){const os=data.stats.filter(x=>x.kind==='orders'),bs=data.stats.filter(x=>x.kind==='reservations');const sum=(a,k)=>a.reduce((n,x)=>n+Number(x[k]||0),0);$('ordersCount').textContent=sum(os,'count');$('pendingCount').textContent=sum(os.filter(x=>x.status==='submitted'),'count');$('reservationCount').textContent=sum(bs,'count');$('quotedTotal').textContent=(sum(os.filter(x=>!['cancelled','rejected'].includes(x.status)),'fils')/100).toLocaleString('en-AE');$('notify').checked=data.notify;
 const f=Object.fromEntries(data.funnel.map(x=>[x.event,Number(x.count)])),base=f.visit||0;const steps=[['visit',t('访问','Visit')],['menu',t('浏览菜单','Menu')],['cart',t('查看购物车','Cart')],['checkout',t('进入结算','Checkout')],['order_submitted',t('提交订单','Order request')],['concierge',t('青瓷管家','Concierge')],['reserve',t('进入预约','Reservation')],['reservation_submitted',t('提交预约','Reservation request')]];
 $('funnel').innerHTML=steps.map(([k,n])=>'<div class="funnelrow"><span>'+esc(n)+'</span><div class="funnelbar"><span style="width:'+Math.min(100,base?100*(f[k]||0)/base:0)+'%"></span></div><b>'+Number(f[k]||0)+'</b></div>').join('')
  +'<p class="hp-scope">'+t('各阶段为去重浏览器会话，分母不一致时分项看计数，不拼成严格漏斗；与交易/净收分开，不宣称因果。','Distinct browser sessions per stage; denominators differ, so read counts per item, not as a strict funnel. Separate from transactions/net; no causal claim.')+'</p>';
 $('conversion').textContent=base?t('订单申请会话 ÷ 访问会话 ','Order-request sessions ÷ visit sessions ')+((f.order_submitted||0)/base*100).toFixed(1)+'%':t('暂无访问数据','No visit data')
}

/* v56 经营数据图表：纯 CSS 条形，数据来自 overview.dashboard（仅老板/店长）。 */
function drawDashboard(){
 const panel=$('dashboardPanel');if(!panel)return;
 const d=data.dashboard;panel.hidden=!d;if(!d)return;
 const days=d.days||[],today=days[days.length-1]||{orders:0,total_fils:0,net_fils:0,avg_fils:0};
 const range=days.length?days[0].day+' – '+days[days.length-1].day:'';
 $('dashboardMode').textContent=(d.mode==='live'?t('正式营业数据','Live data'):t('演练数据，不计真实收款','Trial data'))+' · '+t('迪拜日 ','Dubai days ')+range+' · AED';
 const hasData=days.some(x=>x.orders||x.net_fils);
 if(!hasData){$('dashboard').innerHTML='<div class="empty-guide"><p>'+t('近7日还没有订单数据。顾客下单并登记收款后，这里会显示净收趋势、渠道占比和热销菜。','No orders in the last 7 days yet. Trends, channel mix and top dishes appear after orders and payments.')+'</p><p><a class="tertiary" href="/?staff=1&view=menu">'+t('代录一单试试','Create a manual order')+'</a> <a class="tertiary" href="/tables">'+t('查看桌台','View tables')+'</a></p></div>';return}
 const maxNet=Math.max(1,...days.map(x=>Math.abs(x.net_fils)));
 const bars=days.map(x=>'<div class="dash-day"><span>'+esc(x.day.slice(5))+(x===today?t(' 今日',' today'):'')+'</span><div class="dash-bar"><span style="width:'+Math.round(100*Math.abs(x.net_fils)/maxNet)+'%;'+(x.net_fils<0?'background:#9f3522':'')+'"></span></div><b>'+money(x.net_fils)+'</b><small>'+t('订单数 ','Orders ')+x.orders+' · '+t('平均每单 ','Avg per order ')+money(x.avg_fils)+'</small></div>').join('');
 const totalCh=(d.channels||[]).reduce((n,c)=>n+c.orders,0);
 const chName={dinein:t('堂食','Dine-in'),pickup:t('自提','Pickup'),delivery:t('外卖','Delivery')};
 const channels=totalCh?(d.channels||[]).map(c=>'<div class="dash-day"><span>'+esc(chName[c.fulfil]||c.fulfil)+'</span><div class="dash-bar ch"><span style="width:'+Math.round(100*c.orders/totalCh)+'%"></span></div><b>'+c.orders+t(' 单','')+' · '+Math.round(100*c.orders/totalCh)+'%</b><small>'+money(c.total_fils)+'</small></div>').join('')
  :'<p class="empty">'+t('暂无渠道数据','No channel data')+'</p>';
 const top=(d.top||[]).length?'<ol class="dash-top">'+d.top.map(x=>'<li><span>'+esc(lang==='zh'?x.name:x.nameEn)+'</span><b>× '+x.qty+'</b><small>'+money(x.fils)+'</small></li>').join('')+'</ol>'
  :'<p class="empty">'+t('暂无热销数据，下单后自动统计。','No top dishes yet.')+'</p>';
 $('dashboard').innerHTML='<div class="dash-kpis">'
  +'<article><small>'+t('今日净收','Net today')+'</small><strong>'+money(today.net_fils)+'</strong></article>'
  +'<article><small>'+t('今日订单数（非已结单）','Orders today (not settled count)')+'</small><strong>'+today.orders+'</strong></article>'
  +'<article><small>'+t('今日平均每单','Avg per order today')+'</small><strong>'+money(today.avg_fils)+'</strong></article>'
  +'<article><small>'+t('近7日净收','Net 7 days')+'</small><strong>'+money(days.reduce((n,x)=>n+x.net_fils,0))+'</strong></article></div>'
  +'<p class="hp-scope">'+t('口径：每日净收 = 当日有效无差额小票 − 当日登记退款；订单数不含已取消/已拒绝，不是已结单数；平均订单金额 = 订单金额 ÷ 订单数。范围 '+range+'（迪拜日），单位 AED。','Basis: daily net = valid balanced receipts − refunds recorded that day; order count excludes cancelled/declined and is not a settled count; avg order = order amount ÷ orders. Range '+range+' (Dubai), AED.')+'</p>'
  +'<h3>'+t('每日净收（近7日）','Daily net receipts (7 days)')+'</h3>'+bars
  +'<h3>'+t('七日渠道（按订单数）','7-day channels (by orders)')+'</h3>'+channels
  +'<h3>'+t('热销菜 Top（近7日）','Top dishes (7 days)')+'</h3>'+top;
}

function row(label,value){return '<div><small>'+esc(label)+'</small><span>'+esc(value||'—')+'</span></div>'}
function drawAttribution(){const a=data.attribution||[];$('attribution').innerHTML=a.length?a.map(x=>'<div class="attribution-row"><strong>'+esc(source(x.source))+(x.campaign_title?' · '+esc(x.campaign_title):'')+'</strong><span>'+t('访问','Visits')+' '+Number(x.visits)+' · '+t('订单申请','Order requests')+' '+Number(x.order_requests)+' · '+t('预约申请','Reservations')+' '+Number(x.reservation_requests)+'</span></div>').join(''):'<p class="small">'+t('暂无归因数据','No attribution data')+'</p>'}
const progress={
 submitted:['待认领','Pending'],reviewed:['已认领','Claimed'],preparing:['已录收银机 · 备餐中','In POS · Preparing'],ready:['备妥','Ready'],
 dispatch:['配送中','On the way'],deliver:['已交付','Handed over'],completed:['已完成','Completed'],cancelled:['已撤销','Cancelled'],rejected:['未接受','Declined'],
 release:['退回待核','Release'],accept_fee:['顾客已确认运费','Fee accepted']
};
const word=k=>progress[k]?.[lang==='zh'?0:1]||k;
/* 合单只合已录 POS 的同餐次批次：待核/冻结/已结/不同餐次一律不混收。 */
function sameTableGroup(o){
 return (data.orders||[]).filter(x=>x.dining_id&&x.dining_id===o.dining_id&&!x.settled&&x.pos_ref
  &&['preparing','ready'].includes(x.status)&&!x.cancel_requested_at);
}
function mergeExcluded(o,group){
 const ids=new Set(group.map(x=>x.id));
 return (data.orders||[]).filter(x=>x.id!==o.id&&!ids.has(x.id)&&o.table_id&&x.table_id===o.table_id
  &&!['completed','cancelled','rejected'].includes(x.status)).map(x=>{
  const why=x.cancel_requested_at?t('顾客申请取消 · 已冻结','Cancel requested · frozen')
   :x.settled?t('已登记收款','Already recorded')
   :x.dining_id!==o.dining_id?t('同桌不同餐次','Same table, different sitting')
   :!x.pos_ref?t('待核/未录 POS','Pending review / no POS entry')
   :t('状态不合单','Not mergeable in this state');
  return {order:x,why};
 });
}
const payMethodList=()=>data?.payMethods||['cash','card'];
function payMethodsHtml(selected){
 const defs=[['cash','现金','Cash','1'],['card','刷卡','Card','2'],['other','其他','Other','3']];
 /* 支付方式只展示服务端 payMethods 启用的，不固定展示「其他」。 */
 return '<div class="paymethods" role="group" aria-label="'+t('支付方式','Paid by')+'">'+defs.filter(([k])=>payMethodList().includes(k)).map(([k,zh,en,key])=>
  '<button type="button" data-method="'+k+'" aria-pressed="'+(selected===k)+'">'+t(zh,en)+'<small>'+key+'</small></button>'
 ).join('')+'</div>';
}
function wirePayMethods(form,initial){
 let method=payMethodList().includes(initial)?initial:'cash';
 const paint=()=>form.querySelectorAll('[data-method]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.method===method)));
 form.querySelectorAll('[data-method]').forEach(b=>b.onclick=()=>{method=b.dataset.method;paint()});
 form.addEventListener('keydown',e=>{
  if(e.isComposing||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)||document.activeElement?.isContentEditable)return;
  const k={'1':'cash','2':'card','3':'other'}[e.key];
  if(k&&payMethodList().includes(k)){e.preventDefault();method=k;paint()}
 });
 paint();
 return ()=>method;
}
const lastPayMethod=()=>{try{const m=localStorage.getItem('hpMethod');return payMethodList().includes(m)?m:'cash'}catch{return 'cash'}};
const rememberPayMethod=m=>{try{localStorage.setItem('hpMethod',m)}catch{}};
function actions(o){
 if(data.kitchen){
  if(o.cancel_requested_at)return '<div class="opactions"><span class="hp-tag" data-tone="danger">'+t('已冻结 · 顾客申请取消，停做等待店长/老板审批，不可继续备妥','Frozen · cancellation requested; stop and await manager decision')+'</span></div>';
  return o.status==='preparing'?'<div class="opactions"><button class="primary" data-act="ready" data-id="'+esc(o.id)+'">'+t('整单备妥','Mark whole order ready')+'</button></div>'
   :'<div class="opactions"><span class="hp-tag" data-tone="ok">'+(o.delivered_at?t('已备妥 · 已交付','Ready · handed over'):t('已备妥 · 待上桌/交付','Ready · awaiting handover'))+'</span></div>';
 }
 if(!data.canManageOrders||o.payment_method==='usdt')return '';
 const b=(action,zh,en)=>`<button class="tertiary" data-act="${action}" data-id="${esc(o.id)}">${t(zh,en)}</button>`;
 let html='';
 if(o.cancel_requested_at){
  return '<div class="opactions"><strong>'+t('⚠ 顾客已申请取消，流程已冻结','⚠ Cancellation requested · frozen')+'</strong>'
   +(['manager','owner'].includes(data.role)?b('cancel_approve','同意取消','Approve cancellation')+b('cancel_reject','拒绝取消','Decline cancellation'):t('等待老板/店长审批','Awaiting owner/manager approval'))+'</div>';
 }
 const canSettle=data.canSettle??staffPermissions.includes('financial_view');
 if(o.status==='submitted')html=b('reviewed','认领并核单','Claim & review')
  +(canSettle&&o.fulfil!=='delivery'&&!o.settled?b('review_collect','核单并收款','Review & collect'):'')
  +b('rejected','拒绝','Decline');
 else if(o.status==='reviewed'){
  if(o.mine)html=(o.dispatch?.confirmFee?'<span class="hp-tag" data-tone="warn">'+t('外卖等待顾客确认含运费总额，确认前不能录 POS/收款/发车','Delivery awaiting guest confirmation of total incl. fee; no POS entry, payment or dispatch yet')+'</span>'
    :b('preparing','核单确认 POS 号','Confirm POS no.')+(canSettle&&!o.settled?b('review_collect','核单并收款','Review & collect'):''))+b('rejected','拒绝并说明','Decline');
  else html=t('其他同事已认领','Claimed by a colleague');
  if(o.mine||['manager','owner'].includes(data.role))html+=b('release','释放认领','Release');
 }
 else if(o.status==='preparing')html=b('ready','收银机反馈已备妥','Mark ready per POS')
  +(canSettle&&!o.settled?b('collect_only','登记收款','Record payment'):'');
 else if(o.status==='ready'){
  if(o.delivered_at)html=o.settled?b('completed','已登记收款 · 确认完结','Settled · Complete'):b('completed','登记收款并完结','Record payment & complete');
  else if(o.fulfil==='delivery'&&!o.dispatch?.driver)html=b('dispatch','登记司机并发车','Dispatch');
  else html=b('deliver',({pickup:'核验订单号交餐',delivery:'登记签收',dinein:'确认本单上桌'})[o.fulfil],o.fulfil==='dinein'?'Confirm this order served':'Confirm handover')
   +(canSettle&&!o.settled?b('collect_only','登记收款','Record payment'):'');
 }
 /* 同桌多单合并结账一键：同一次用餐（dining_id）≥2 单未结清且已录 POS。 */
 if(canSettle&&o.fulfil==='dinein'&&o.dining_id&&!o.settled&&['preparing','ready'].includes(o.status)){
  const group=sameTableGroup(o);
  if(group.length>1)html+=b('merge_collect','同桌合并结账（'+group.length+' 单 · '+money(group.reduce((n,x)=>n+x.total_fils,0))+'）',
   'Merge table checkout ('+group.length+' · '+money(group.reduce((n,x)=>n+x.total_fils,0))+')');
 }
 if(o.pos_ref&&['preparing','ready'].includes(o.status)&&['manager','owner'].includes(data.role))html+=b('cancelled','已在收银机撤销','Cancelled in POS');
 return '<div class="opactions">'+html+'</div>';
}
function orderQueue(o){
 if(o.cancel_requested_at)return 'cancel';
 if(o.status==='submitted')return 'submitted';
 if(o.status==='reviewed')return o.dispatch?.confirmFee?'guest':'pos';
 if(o.status==='preparing')return 'preparing';
 if(o.status==='ready')return o.delivered_at?'settle':'ready';
 return '';
}
function drawQueues(){
 const queues={cancel:t('待取消审批','Cancel approval'),submitted:t('待核','Review'),guest:t('待客确认','Guest approval'),pos:t('待录 POS','POS entry'),
  preparing:data.kitchen?t('等待/备餐中','Waiting / preparing'):t('备餐中','Preparing'),ready:data.kitchen?t('已备妥','Ready'):t('待交付','Handover'),settle:t('待完结','Complete')};
 const canCancel=['owner','manager'].includes(data.role);
 const options=data.kitchen?['preparing','ready']:Object.keys(queues).filter(k=>k!=='cancel'||canCancel);
 $('queues').innerHTML=Object.entries({'':t('全部','All'),...Object.fromEntries(options.map(k=>[k,queues[k]]))}).map(([k,label])=>{
  const count=data.orders.filter(o=>(!data.kitchen||o.pos_ref)&&(!k||(data.kitchen?o.status===k:orderQueue(o)===k))).length;
  return `<button type="button" class="tertiary" data-queue="${k}" aria-pressed="${queue===k}" title="${t('本页计数（每页 50 单）','This page only (50 per page)')}">${label} · ${t('本页 ','page ')}${count}</button>`;
 }).join('');
}

/* v56 空状态引导：按队列给下一步入口。 */
function emptyGuide(){
 const hints={cancel:t('没有待审批的取消申请，很好。','No cancellation approvals waiting.'),
  submitted:t('暂无待核新单。新订单到达会推 Bot 通知，也可先代录。','No orders to review. New orders alert via bot; or create one manually.'),
  guest:t('暂无待客确认订单。','Nothing awaiting guest approval.'),
  pos:t('暂无待录 POS 的订单。','No orders awaiting POS entry.'),
  preparing:t('厨房暂无备餐中的订单。','Kitchen queue is clear.'),
  ready:t('暂无待交付订单。','Nothing awaiting handover.'),
  settle:t('暂无待完结订单。','Nothing awaiting completion.')};
 const msg=hints[queue]||t('当前筛选下暂无记录，可清除筛选或查看全部队列。','No records under this filter. Clear it or view all queues.');
 const actions='<button type="button" class="tertiary" data-empty-clear>'+t('查看全部','View all')+'</button>'
  +(data.canManageOrders?'<a class="tertiary" href="/?staff=1&view=menu">'+t('代录订单','Manual order')+'</a><a class="tertiary" href="/tables">'+t('桌台地图','Table map')+'</a>':'');
 return window.hpShell?hpShell.stateHtml('empty',t('暂无待办','Nothing waiting'),msg,actions)
  :'<div class="empty-guide"><p>'+msg+'</p><p>'+actions+'</p></div>';
}

function tagTone(o,late){
 if(o.cancel_requested_at||late)return 'danger';
 if(o.status==='submitted'||(o.status==='reviewed'&&o.dispatch?.confirmFee))return 'warn';
 if(o.status==='ready'&&o.delivered_at&&o.settled)return 'ok';
 if(['completed'].includes(o.status))return 'ok';
 if(['cancelled','rejected'].includes(o.status))return 'muted';
 return 'info';
}
function waitText(o){
 const mins=Math.max(0,Math.round((Date.now()-o.created_at)/60000));
 return mins<1?t('刚刚','just now'):mins+t(' 分钟前',' min ago');
}
function ensureDetailLayout(){
 let layout=$('queueLayout');
 if(layout)return layout;
 layout=document.createElement('div');layout.id='queueLayout';layout.className='hp-queue-layout';
 const list=$('list');list.before(layout);layout.append(list);
 const aside=document.createElement('aside');aside.id='orderDetail';aside.hidden=true;
 aside.setAttribute('aria-label',t('订单详情','Order detail'));
 layout.append(aside);
 aside.addEventListener('click',handleOrderClick);
 aside.addEventListener('toggle',handleHistoryToggle,true);
 return layout;
}
function selectOrder(id,opts={}){
 selectedId=id;detailOpen=true;detailResult=opts.keepResult?detailResult:null;
 ensureDetailLayout();renderDetail();
 document.querySelectorAll('#list .entry-card').forEach(c=>c.setAttribute('aria-selected',String(c.dataset.orderId===id)));
 if(window.matchMedia('(max-width:860px)').matches&&opts.open!==false){
  document.body.classList.add('hp-detail-open');
  if(!detailRelease)detailRelease=window.hpShell?.pushLayer(closeDetail);
 }
 if(opts.focus!==false)$('orderDetail')?.querySelector('[data-detail-back],.detail-actions button')?.focus({preventScroll:true});
}
function closeDetail(){
 /* v59 验收修复：返回队列必须真正隐藏详情层（手机全屏/电脑抽屉），
    否则详情仍覆盖队列；刷新/切队列不得把已关闭的详情重新打开。 */
 detailOpen=false;
 const aside=document.getElementById('orderDetail');if(aside)aside.hidden=true;
 document.getElementById('queueLayout')?.classList.remove('hp-detail-on');
 document.body.classList.remove('hp-detail-open');
 const release=detailRelease;detailRelease=null;release?.();
 const card=document.querySelector('#list [data-order-id="'+CSS.escape(selectedId||'')+'"] .entry-select');
 card?.focus({preventScroll:true});
 card?.scrollIntoView({block:'nearest'});
}
function detailResultHtml(){
 if(!detailResult)return '';
 return '<div class="hp-result" data-tone="'+(detailResult.tone||'ok')+'" role="status"><strong>'+esc(detailResult.title)+'</strong>'
  +(detailResult.message?'<span>'+esc(detailResult.message)+'</span>':'')
  +'<div class="hp-state-actions"><button type="button" class="tertiary" data-detail-next>'+t('处理下一笔（同队列）','Next in this queue')+'</button>'
  +'<button type="button" class="tertiary" data-detail-back>'+t('返回队列','Back to queue')+'</button></div></div>';
}
function renderDetail(){
 const layout=ensureDetailLayout();
 const aside=layout.querySelector('#orderDetail');
 const o=(data?.orders||[]).find(x=>x.id===selectedId);
 if(!detailOpen){aside.hidden=true;layout.classList.remove('hp-detail-on');return}
 if(!o&&!detailResult){aside.hidden=true;aside.innerHTML='';layout.classList.remove('hp-detail-on');return}
 aside.hidden=false;layout.classList.add('hp-detail-on');
 if(!o){
  aside.innerHTML='<div class="detail-head"><h3>'+t('处理结果','Result')+'</h3>'
   +'<button type="button" class="tertiary" data-detail-back>'+t('返回队列','Back')+'</button></div>'+detailResultHtml();
  return;
 }
 const state=o.status==='ready'?(o.delivered_at?'deliver':o.dispatch?.driver?'dispatch':'ready'):o.status;
 const late=o.status==='submitted'&&Date.now()-o.created_at>600000;
 const group=(o.fulfil==='dinein'&&o.dining_id)?sameTableGroup(o):[];
 const excluded=group.length>1?mergeExcluded(o,group):[];
 aside.innerHTML='<div class="detail-head"><div><h3 title="'+esc(o.id)+'">'+esc(o.table_id||fulfil(o.fulfil))+' · '+esc(orderNo(o))+'</h3>'
  +'<small>'+esc(date(o.created_at))+' · '+esc(waitText(o))+' · '+(o.mode==='live'?t('正式','Live'):t('演练','Trial'))+' · '+esc(o.id)+'</small></div>'
  +'<span class="hp-tag" data-tone="'+tagTone(o,late)+'">'+(o.cancel_requested_at?t('待取消审批 · ','Cancel approval · '):'')+esc(word(state))+'</span></div>'
  +detailResultHtml()
  +(o.fulfil==='delivery'&&o.status==='reviewed'&&o.dispatch?.confirmFee
    ?'<p class="hp-excluded">'+t('外卖未确认：等待顾客确认含运费总额。确认前不能录 POS、收款或发车；金额以服务端为准。','Delivery unconfirmed: awaiting guest approval of the total incl. fee. No POS entry, payment or dispatch before that.')+'</p>':'')
  +(data.kitchen?'<p class="note">'+t('厨房仅显示已录 POS 批次与菜品，不展示金额、联系人或地址；整单备妥后点「整单备妥」。冻结单停做等待审批。','Kitchen sees POS batches and dishes only — no amounts, contacts or addresses. Mark the whole order ready when done; frozen orders stop pending approval.')+'</p>':'')
  +'<div class="detailgrid">'+row('POS',o.pos_ref||(o.pos_suggested?o.pos_suggested+' · '+t('自动生成待确认','auto · to confirm'):''))+row(t('时间','Time'),[o.pickup_date,o.preferred_time].filter(Boolean).join(' '))
  +(data.kitchen?'':row(t('金额','Amount'),money(o.total_fils))+(o.status==='ready'&&o.delivered_at?row(t('收款登记','Payment record'),o.settled?t('已登记，可完结','Recorded · ready to complete'):t('尚未登记收款','Not recorded yet')):'')+(o.contact_name?row(t('联系人','Contact'),o.contact_name+' '+o.phone):'')
    +(o.address?row(t('配送地址','Address'),o.address)+row(t('运费','Delivery fee'),o.dispatch?.pending?t('待核','Pending'):money(o.fee_fils)):'')
    +(o.dispatch?.driver?row(t('司机','Driver'),o.dispatch.driver):'')+(o.notes?row(t('备注及过敏提示','Notes and allergies'),o.notes):'')
    +(o.staff_note?row(t('员工备注','Staff notes'),o.staff_note):'')+(o.guest_notice==='failed'?row('Telegram',t('通知失败，请电话联系','Failed · call guest')):''))
  +'</div>'
  +o.items.map(x=>'<div class="lineitem"><span>'+esc(lang==='zh'?x.nameZh:x.name)+' <b>'+esc(x.note)+'</b></span><b>× '+x.qty+'</b></div>').join('')
  +(excluded.length?'<div class="hp-excluded"><strong>'+t('同桌未纳入合单（不混收）','Same table, not merged')+'</strong><ul>'
    +excluded.map(({order:x,why})=>'<li>'+esc(orderNo(x))+' · '+esc(why)+' · '+money(x.total_fils)+'</li>').join('')+'</ul></div>':'')
  +'<div class="detail-actions">'+actions(o)
  +'<div class="opactions"><button type="button" class="tertiary" data-detail-back>'+t('返回队列（同位置）','Back to queue')+'</button></div></div>'
  +(data.canManageOrders?'<details data-id="'+esc(o.id)+'"><summary>'+t('处理记录','History')+'</summary><div data-history></div></details>':'');
}
function drawList(){
 if(!data)return;
 ensureDetailLayout();
 const scrollY=window.scrollY,active=document.activeElement;
 const activeKey=active?.dataset?.act?active.dataset.act+':'+active.dataset.id
  :active?.dataset?.queue!=null?'queue:'+active.dataset.queue:null;
 const q=$('search').value.toLowerCase().trim(),st=$('statusFilter').value,pay=$('paymentFilter').value;
 const list=data.orders.filter(o=>(!data.kitchen||o.pos_ref)&&(!queue||orderQueue(o)===queue)&&(!q||[o.id,o.contact_name,o.phone,o.table_id,o.pos_ref].some(v=>String(v||'').toLowerCase().includes(q)))&&(!st||o.status===st)&&(!pay||o.payment_method===pay));
 /* 店长/老板：取消审批置顶且等待最久优先；厨房：等待最久优先；其余自己认领优先。 */
 if(data.kitchen)list.sort((a,b)=>(a.status==='preparing'?0:1)-(b.status==='preparing'?0:1)||a.created_at-b.created_at);
 else if(['owner','manager'].includes(data.role))list.sort((a,b)=>Number(!!b.cancel_requested_at)-Number(!!a.cancel_requested_at)
  ||(a.cancel_requested_at&&b.cancel_requested_at?a.cancel_requested_at-b.cancel_requested_at:0)
  ||Number(!!b.mine)-Number(!!a.mine));
 else list.sort((a,b)=>Number(!!b.mine)-Number(!!a.mine));
 drawQueues();
 /* v88：卡片模板抽出复用（主队列与终态折叠区共用同一卡片，保证样式一致）。 */
 const cardHtml=o=>{
  const state=o.status==='ready'?(o.delivered_at?'deliver':o.dispatch?.driver?'dispatch':'ready'):o.status;
  const late=o.status==='submitted'&&Date.now()-o.created_at>600000;
  const qty=o.items.reduce((n,x)=>n+x.qty,0);
  const cancelMins=o.cancel_requested_at?Math.max(0,Math.round((Date.now()-o.cancel_requested_at)/60000)):null;
  return `<article class="entry-card" data-order-id="${esc(o.id)}" aria-selected="${selectedId===o.id}">
   <button type="button" class="entry-select" data-select="${esc(o.id)}" aria-label="${esc(t('查看订单 ','View order ')+o.id)}">
    <span><strong title="${esc(o.id)}">${esc(o.table_id||fulfil(o.fulfil))} · ${esc(orderNo(o))}</strong>
    <small>${esc(date(o.created_at))} · ${esc(waitText(o))} · ${o.mode==='live'?t('正式','Live'):t('演练','Trial')}${o.mine?' · '+t('我认领','Mine'):''}</small></span>
    <span class="hp-tag" data-tone="${tagTone(o,late)}">${o.cancel_requested_at?t('待取消审批 · 已等 ','Cancel approval · waiting ')+cancelMins+t(' 分钟',' min')+(cancelMins>=10?t(' · 超时',' · overdue'):'')+' · ':late?t('已等候 10 分钟 · ','10 min wait · '):''}${esc(word(state))}</span>
   </button>
   <div class="entry-meta"><span>${esc(fulfil(o.fulfil))} · ${qty} ${t('件','items')}</span>
    ${o.pos_ref?'<span>POS <b>'+esc(o.pos_ref)+'</b></span>':''}
    ${data.kitchen?'':'<span class="hp-amount"><b>'+money(o.total_fils)+'</b></span>'}
    ${o.fulfil==='delivery'&&o.dispatch?.confirmFee?'<span class="hp-tag" data-tone="warn">'+t('等待顾客确认运费','Awaiting fee approval')+'</span>':''}
   </div>
   ${data.kitchen?o.items.map(x=>`<div class="lineitem"><span>${esc(lang==='zh'?x.nameZh:x.name)}${x.note?'<span class="hp-note">'+esc(x.note)+'</span>':''}</span><b>× ${x.qty}</b></div>`).join('')
    +(o.status==='preparing'&&!o.cancel_requested_at?'<label class="hp-kds-select"><input type="checkbox" data-kds-select="'+esc(o.id)+'"'+(hpKdsChecked.has(o.id)?' checked':'')+'> '+t('选入批量整单备妥','Select for bulk ready')+'</label>':'')
    +actions(o):''}
  </article>`;
 };
 /* v88 追加（契约条目 8）：终态单（已完成/已撤销/已拒绝）默认移出主队列，
    放到列表下方折叠区（默认收起、带本页计数、展开后卡片与主队列一致）。
    口径：仅在「全部」队列且状态筛选未明确选终态时分流；状态筛选明确选
    已完成/已撤销/已拒绝时按筛选原样显示在主队列；队列筛选计数与原来
    一致（本页计数，含终态），不受分流影响；厨房 KDS 不分流（原本只看备餐/备妥）。 */
 const isTerm=o=>['completed','cancelled','rejected'].includes(o.status);
 const splitDone=!data.kitchen&&!queue&&!isTerm({status:st});
 const mainList=splitDone?list.filter(o=>!isTerm(o)):list;
 const doneList=splitDone?list.filter(isTerm):[];
 $('list').innerHTML=(mainList.map(cardHtml).join('')||emptyGuide())
  +(doneList.length?`<details class="hp-done-fold" id="doneFold"${doneFoldOpen?' open':''}><summary>${t('已完成 / 已处理','Completed / handled')} · ${t('本页 ','page ')}${doneList.length} ${t('单','orders')}</summary><div class="hp-done-cards">${doneList.map(cardHtml).join('')}</div></details>`:'');
 const foldEl=$('doneFold');if(foldEl)foldEl.addEventListener('toggle',()=>{doneFoldOpen=foldEl.open});
 if(data.kitchen&&list.length){
  const cards=[...$('list').children];
  const prep=list.filter(o=>o.status==='preparing'),ready=list.filter(o=>o.status==='ready');
  /* v68 KDS 专用分列看板：桌面左右双列（备餐中 | 已备妥），手机单列堆叠；大字卡片沿用 .hp-kds 样式。 */
  const group=(title,rows)=>'<section class="hp-kds-col"><h3 class="hp-kds-group">'+title+' <span class="hp-tag" data-tone="warn">'+rows.length+'</span></h3>'
   +(rows.length?'<div class="hp-kds-grid"></div>':'<p class="note hp-kds-empty">'+t('暂无','None')+'</p>')+'</section>';
  $('list').innerHTML='<div class="hp-kds-board">'
   +group(t('等待 / 备餐中（等待最久优先）','Waiting / preparing (longest first)'),prep)
   +group(t('已备妥','Ready'),ready)+'</div>';
  const grids=$('list').querySelectorAll('.hp-kds-grid');
  let gi=0;
  if(prep.length){prep.forEach(o=>{const c=cards.find(x=>x.dataset.orderId===o.id);if(c)grids[gi].append(c)});gi++}
  if(ready.length){ready.forEach(o=>{const c=cards.find(x=>x.dataset.orderId===o.id);if(c)grids[gi].append(c)})}
  $('list').classList.add('hp-kds');
 }else $('list').classList.remove('hp-kds');
 const total=data.stats.filter(x=>x.kind==='orders').reduce((n,x)=>n+Number(x.count),0);
 $('pageNum').textContent=t('本页 ','Page ')+(Math.floor(offset/50)+1)+' / '+Math.max(1,Math.ceil(total/50))
  +' · '+t('本页 ','this page ')+list.length+(doneList.length?' · '+t('主队列 ','queue ')+mainList.length+' · '+t('折叠区 ','folded ')+doneList.length:'')+' · '+t('全部订单 ','all orders ')+total;
 $('prev').disabled=offset===0;$('next').disabled=offset+50>=total;
 renderDetail();
 /* 操作/刷新后保留筛选、滚动与焦点，不跳单。 */
 if(Math.abs(window.scrollY-scrollY)>2&&!document.body.classList.contains('hp-detail-open'))window.scrollTo(0,scrollY);
 if(activeKey&&document.activeElement!==active){
  const [kind,key]=[activeKey.slice(0,activeKey.indexOf(':')),activeKey.slice(activeKey.indexOf(':')+1)];
  const target=kind==='queue'?document.querySelector('[data-queue="'+CSS.escape(key)+'"]')
   :document.querySelector('[data-act="'+CSS.escape(kind)+'"][data-id="'+CSS.escape(key)+'"]');
  target?.focus({preventScroll:true});
 }
}
function draw(){
 $('serviceMode').textContent=data.paused?t('暂停接单','Paused'):data.live?t('正式营业','Live service'):t('演练','Trial');
 if(data.kitchen){
  const sf=$('statusFilter');
  if(sf&&!sf.dataset.kitchenTrimmed){sf.dataset.kitchenTrimmed='1';
   [...sf.options].forEach(o=>{if(!['','preparing','ready','completed','cancelled'].includes(o.value))o.remove()});
  }
  const banner=document.querySelector('.trialBanner span');
  if(banner)banner.textContent=t('备餐以已录 POS 批次为准；整单备妥后点「整单备妥」。冻结单停做，等待店长/老板审批。','Cook POS-entered batches only. Mark the whole order ready when done; frozen orders wait for manager approval.');
 }
 const manager=['owner','manager'].includes(data.role);$('notify').checked=data.notify;
 const title=({owner:t('Hupan 经营后台','Hupan Admin'),manager:t('Hupan 经营后台','Hupan Admin'),cashier:t('收银台','Cashier desk'),waiter:t('服务员 · 订单与上桌','Waiter · Orders & serving'),cashier_waiter:t('收银兼服务员 · 双模式','Cashier & waiter · Dual mode'),kitchen:t('厨房 KDS 出餐屏','Kitchen KDS')})[data.role];
 if(title)$('workspaceTitle').textContent=title;
 $('queueScope').textContent=data.kitchen?t('本页已录 POS 批次（每页 50 单）· 计数为本页','POS batches on this page (50 per page) · counts are this page')
  :t('队列计数为本页（每页 50 单），不代表全店；自己认领的订单优先','Queue counts cover this page only (50 per page), not the whole store; my claimed orders first')
  +(lastUpdatedAt?' · '+t('更新于 ','updated ')+new Intl.DateTimeFormat(lang==='zh'?'zh-CN':'en-AE',{timeZone:'Asia/Dubai',timeStyle:'short'}).format(new Date(lastUpdatedAt)):'');
 $('opmetrics').hidden=!manager;drawDashboard();$('funnelPanel').hidden=!manager;$('notifySection').hidden=!data.canAlert;if(data.canAlert)loadNotifyPrefs();
 $('resTab').hidden=!data.canManageReservations;$('sandboxPanel').hidden=true;$('qingPanel').hidden=!manager;
 $('paymentFilter').hidden=data.kitchen||data.role==='waiter';
 $('search').placeholder=t('扫码/输入桌号、POS 号、订单号后回车定位','Scan or type table / POS / order ID, Enter to locate');
 $('serviceNav').innerHTML=(data.canManageOrders?`<a href="/tables">${t('桌台地图','Table map')}</a><a href="/?staff=1&view=menu">${t('代录订单','Manual order')}</a>`:'')+(staffPermissions.includes('manage_reservations')?'<a href="/reservations">'+t('预约','Bookings')+'</a>':'')+(staffPermissions.includes('financial_view')?'<a href="/settlement">'+t('收银与日结','Settlement')+'</a>':'')+(staffPermissions.includes('menu')?'<a href="/launch#products">'+t('菜单售罄/改价','Menu & sold out')+'</a>':'')+(data.kitchen?'<a href="/launch#products">'+t('售罄标记','Mark sold out')+'</a><span>'+t('备餐以已录 POS 批次为准，备妥后点「备妥」','Cook POS-entered batches; tap Mark ready when done')+'</span>':'');
 drawList();
 drawCockpit();drawDualMode();
 if(data.role==='owner'){const ov=$('operationsOverview'),m=$('opmetrics'),c=$('hpCockpit');if(m&&c&&m.previousElementSibling!==c)c.after(m)}
 if(manager){drawMetrics();drawAttribution();loadQingMetrics();api('settlement').then(j=>{$('actualTotal').textContent=j.mode==='live'?money(j.total.net_fils):'—'}).catch(()=>{})}
}

/* v58 Hupan 经营后台（老板/店长）：当日净收、异常、待办、桌态置顶，点待办进对应筛选。
   指标口径见方案第三节；本页计数明确标注，不冒充全店。 */
let hpTablesCache=null,hpTablesAt=0;
async function hpTables(){
 if(hpTablesCache&&Date.now()-hpTablesAt<30000)return hpTablesCache;
 try{const j=await api('tables');hpTablesCache=j.tables||[];hpTablesAt=Date.now()}catch{hpTablesCache=null}
 return hpTablesCache;
}
function drawCockpit(){
 const manager=['owner','manager'].includes(data.role);
 let box=$('hpCockpit');
 if(!manager){box?.remove();return}
 if(!box){box=document.createElement('section');box.id='hpCockpit';box.className='hp-cockpit';
  box.setAttribute('aria-label',t('经营数据','Business data'));
  $('operationsOverview').prepend(box)}
 const d=data.dashboard,days=d?.days||[],today=days[days.length-1]||{day:dubaiToday(),orders:0,net_fils:0,avg_fils:0};
 const counts={};for(const o of data.orders||[]){const q=orderQueue(o);if(q)counts[q]=(counts[q]||0)+1}
 const cancelOldest=(data.orders||[]).filter(o=>o.cancel_requested_at).sort((a,b)=>a.cancel_requested_at-b.cancel_requested_at)[0];
 const cancelWait=cancelOldest?Math.max(0,Math.round((Date.now()-cancelOldest.cancel_requested_at)/60000)):null;
 const overdue=(data.orders||[]).filter(o=>o.status==='submitted'&&Date.now()-o.created_at>600000).length;
 const resPending=(data.stats||[]).filter(x=>x.kind==='reservations'&&x.status==='submitted').reduce((n,x)=>n+Number(x.count||0),0);
 const todo=(q,zh,en,n,when,tone)=>'<button type="button" class="hp-todo-row" data-cockpit-queue="'+q+'"'+(tone?' data-tone="'+tone+'"':'')+'><span>'+t(zh,en)+'</span><b>'+n+'</b>'+(when?'<span class="hp-todo-when">'+when+'</span>':'')+'</button>';
 const latest=(data.orders||[]).slice(0,5).map(o=>'<button type="button" class="hp-latest-row" data-cockpit-order="'+esc(o.id)+'"><span class="hp-latest-id" title="'+esc(o.id)+'">'+esc(orderNo(o))+'</span><span class="hp-tag">'+esc(word(o.status))+'</span><b>'+money(o.total_fils)+'</b></button>').join('')
  ||'<p class="hp-scope">'+t('暂无订单','No orders yet')+'</p>';
 box.innerHTML='<div class="hp-kpis">'
  +'<article class="hp-kpi" data-hero="true"><small>'+t('今日净收','Net today')+' · AED</small><strong>'+money(today.net_fils)+'</strong><p>'+esc(today.day)+' · '+t('有效无差额小票 − 当日登记退款','Balanced receipts − refunds recorded today')+'</p></article>'
  +'<article class="hp-kpi"><small>'+t('今日订单','Orders today')+'</small><strong>'+today.orders+'</strong><p>'+t('不含已取消/已拒绝，不是已结单数','Excludes cancelled/declined; not a settled count')+'</p></article>'
  +'<article class="hp-kpi"><small>'+t('平均每单','Avg per order')+'</small><strong>'+money(today.avg_fils)+'</strong><p>'+t('按订单金额 ÷ 订单数','Order amount ÷ orders')+'</p></article>'
  +'<a class="hp-kpi" href="/tables" style="text-decoration:none"><small>'+t('在用桌台','Tables in use')+'</small><strong data-cockpit-tables>—</strong><p data-cockpit-tables-note>—</p></a>'
  +'</div>'
  +'<div class="hp-cockpit-cols"><div class="hp-cockpit-main"><h3>'+t('最新订单','Latest orders')+'</h3>'+latest+'</div>'
  +'<div class="hp-todo-list"><h3>'+t('异常与待办（本页计数，每页 50 单）','Exceptions & to-dos (this page, 50 orders)')+'</h3>'
  +todo('cancel','待取消审批','Cancel approvals',counts.cancel||0,cancelWait!=null?t('最久已等 ','longest ')+cancelWait+t(' 分钟',' min')+(cancelWait>=10?t(' · 超时',' · overdue'):''):'',(counts.cancel||0)?'danger':'')
  +todo('submitted','订单待核','Orders to review',counts.submitted||0,overdue?t('其中超时 ','overdue ')+overdue:'')
  +todo('guest','待客确认运费','Awaiting guest fee approval',counts.guest||0,'')
  +todo('pos','待录 POS','Awaiting POS entry',counts.pos||0,'')
  +todo('ready','待交付/上桌','Awaiting handover',counts.ready||0,'')
  +todo('settle','待完结','Awaiting completion',counts.settle||0,'')
  +'<a class="hp-todo-row" href="/reservations"><span>'+t('预约待确认','Reservations pending')+'</span><b>'+resPending+'</b><span class="hp-todo-when">'+t('全量计数','all')+'</span></a>'
  +'</div>'
  +'</div>'
  +'<p class="hp-scope">'+t('经营指标范围 '+(days[0]?.day||today.day)+' – '+today.day+'（迪拜日）；趋势与七日渠道见下方经营数据。','Metrics range '+(days[0]?.day||today.day)+' – '+today.day+' (Dubai); trend and 7-day channels in the Business data panel below.')+'</p>';
 box.querySelectorAll('[data-cockpit-order]').forEach(b=>b.onclick=()=>{
  selectedId=b.dataset.cockpitOrder;detailResult=null;drawList();
  $('list').scrollIntoView({behavior:'smooth',block:'start'});
 });
 box.querySelectorAll('[data-cockpit-queue]').forEach(b=>b.onclick=()=>{
  queue=b.dataset.cockpitQueue;$('statusFilter').value='';saveOpsContext();drawList();
  $('queues').scrollIntoView({behavior:'smooth',block:'start'});
  $('queues').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
 });
 hpTables().then(rows=>{
  const el=box.querySelector('[data-cockpit-tables]'),note=box.querySelector('[data-cockpit-tables-note]');
  if(!el)return;
  if(!rows){el.textContent='—';note.textContent=t('桌态暂不可用，点开桌台页核对','Tables unavailable; open tables page');return}
  const open=rows.filter(r=>r.diningId).length,empty=rows.filter(r=>r.enabled&&!r.diningId).length;
  const serve=rows.filter(r=>r.ready>0).length,clear=rows.filter(r=>r.diningId&&(r.orders||0)>0&&!r.pending).length;
  el.textContent=open+' / '+rows.length;
  note.textContent=t('在用 '+open+' · 空桌 '+empty+' · 待上桌 '+serve+' 桌 · 待清台 '+clear,'Occupied '+open+' · empty '+empty+' · to serve '+serve+' · to clear '+clear);
 });
}
/* v58 兼岗双模式：手动切换保留两边上下文；刷新不抢焦点、不强切（自动分流仅登录时）。 */
function saveOpsContext(){
 try{sessionStorage.setItem('hpOpsCtx',JSON.stringify({queue,search:$('search').value,selectedId}))}catch{}
}
function drawDualMode(){
 let bar=$('hpDualMode');
 if(data.role!=='cashier_waiter'){bar?.remove();return}
 if(!bar){bar=document.createElement('nav');bar.id='hpDualMode';bar.className='hp-mode-switch';
  bar.setAttribute('aria-label',t('兼岗双模式','Dual mode'));
  $('operationsOverview').prepend(bar)}
 bar.innerHTML='<span aria-current="true">'+t('收银台模式','Cashier mode')+'</span>'
  +'<a href="/tables" data-dual-tables>'+t('桌台模式','Tables mode')+'</a>'
  +'<span class="hp-scope">'+t('切换保留本页队列/搜索；回来不强切','Switching keeps queue/search here')+'</span>';
 bar.querySelector('[data-dual-tables]').onclick=()=>saveOpsContext();
}

function statusError(error){
 return ({
  fee_pending:t('请等待顾客确认运费。','Wait for the guest to approve the delivery amount.'),
  claimed:t('已被其他员工认领，请关闭并刷新。','Another teammate has claimed this order. Close and refresh.'),
  order_number_required:t('订单号不匹配。','Order ID does not match.'),
  outside_hours:t('请核对日期和核准时间。','Check the date and approved time.'),
  outside_delivery_area:t('请核对配送距离（上限 20 公里）。','Check the delivery distance (20 km maximum).'),
  payment_required:t('请先核对小票并结平。','Reconcile the receipt first.'),
  pos_required:t('请核对原 POS 开单号。','Check the original POS reference.'),
  conflict:t('订单状态已更新，请关闭并刷新。','The order changed. Close and refresh.'),cancel_pending:t('顾客已申请取消，须先由店长/老板审批。','Cancellation requested; manager must decide first.'),no_cancel_request:t('该单没有待审批的取消申请，请刷新。','No pending cancellation request. Refresh.')
 })[error.message]||reason(error.message);
}
/* 操作成功后留在原队列/筛选/滚动位置，明确显示结果；下一笔由员工点选，禁止跳单误触。 */
async function followQueue(id,action,result){
 await refresh();
 const cur=data?.orders?.find(x=>x.id===id);
 selectedId=id;detailOpen=true;
 detailResult=result||{title:t('已处理 · ','Done · ')+id,
  message:cur?t('当前状态：','Now: ')+word(cur.status==='ready'?(cur.delivered_at?'deliver':'ready'):cur.status)
   +' · '+t('已更新原行与本页计数，筛选与位置保留。','Row and page counts updated; filter and position kept.')
   :t('该单已离开本页列表；结果如上，点「处理下一笔」继续同队列。','This order left this page; use Next to continue in the same queue.')};
 if(window.matchMedia('(max-width:860px)').matches){document.body.classList.add('hp-detail-open');
  if(!detailRelease)detailRelease=window.hpShell?.pushLayer(closeDetail)}
 drawList();
}
async function offerClearTable(o){
 if(o.fulfil!=='dinein'||!o.table_id)return;
 const remaining=(data?.orders||[]).filter(x=>x.id!==o.id&&x.table_id===o.table_id&&!['completed','cancelled','rejected'].includes(x.status));
 if(remaining.length)return;
 const choice=await hpAlert(t('订单已完结。'+o.table_id+' 桌在当前列表已无其他未完成订单，是否清台？','Order completed. Table '+o.table_id+' has no other open orders on this page. Clear the table?'),
  {actions:[{label:t('清台','Clear table'),value:'clear',primary:true},{label:t('暂不清台','Not now'),value:'later'}]});
 if(choice!=='clear')return;
 try{
  const j=await api('tables'),table=(j.tables||[]).find(x=>x.id===o.table_id);
  if(!table)throw Error('table_not_found');
  if(!table.diningId){toast(t(o.table_id+' 桌已是空桌','Table '+o.table_id+' is already clear'));return}
  await api('tables/clear',{id:o.table_id,version:table.version});
  toast(t('已清台 · '+o.table_id,'Table cleared · '+o.table_id));
  await refresh();
 }catch(e){
  const go=await hpAlert(t('清台未成功（该桌可能还有未完成订单，或桌台状态已变化）。请去桌台页核对后手动清台。','Could not clear the table (it may still have open orders, or its state changed). Check and clear it on the tables page.'),
   {actions:[{label:t('去桌台页','Open tables'),value:'go',primary:true},{label:t('知道了','OK'),value:'ok'}]});
  if(go==='go')location.assign('/tables');
 }
}
async function afterComplete(o){
 toast(t('已完成 · '+o.id,'Completed · '+o.id));
 await followQueue(o.id,'completed',{title:t('已完结 · ','Completed · ')+o.id,message:t('收款与完结结果已确认；清台与收款分开确认，不绑成不可撤回动作。','Payment and completion confirmed; table clearing is confirmed separately.')});
 await offerClearTable(o);
}
const completeOrder=o=>api('status',{type:'order',id:o.id,status:'completed'});
function settleError(e){
 return ({
  settlement_conflict:t('登记失败：小票号可能已被用过，或该批已有差异票需更正，或订单状态/账本已变化。请核对小票号后重试；若已由同事登记，再次提交将直接完结。','Recording failed: the receipt number may already be used, this batch may have a discrepancy ticket to correct, or the order/ledger changed. Check the receipt number and retry; if a colleague already recorded it, submitting again will complete the order.'),
  invalid_ticket:t('登记失败：机台/小票号格式或金额不正确。机台和小票号须字母数字开头，可含 - _ . /，最长 48 位。','Recording failed: check terminal/receipt format and amount. Start with a letter or digit; - _ . / allowed; max 48.'),
  staff_permission_denied:t('登记失败：当前账号没有财务登记权限，请收银同事登记。','Recording failed: this account has no finance permission. Ask the cashier to record it.'),
  live_disabled:t('登记失败：正式账本尚未开启，请核对营业状态。','Recording failed: the live ledger is not open yet. Check service status.'),
  difference:t('登记后仍有差额、未结平，暂不能完结，请去收银页核对。','A difference remains after recording, so the order cannot complete yet. Check it on the settlement page.'),
  other_method_not_enabled:t('「其他」支付待数据库迁移启用，请选现金/刷卡。','Other method pending DB migration; choose cash/card.'),
  payment_required:t('收款登记后仍未结平，暂不能完结，请去收银页核对。','Payment is still not balanced after recording. Check it on the settlement page.')
 })[e.message]||statusError(e);
}
async function openSettleComplete(o){
 const canSettle=data.canSettle??staffPermissions.includes('financial_view');
 if(o.settled){
  if(!await hpConfirm(t('该单已登记收款。确认完结订单 '+o.id+'？','Payment already recorded. Complete order '+o.id+'?'),{confirmText:t('确认完结','Complete')}))return;
  try{await completeOrder(o);await afterComplete(o)}catch(e){toast(statusError(e));await refresh()}
  return;
 }
 if(!canSettle){
  /* 先试直接完结：可能同事刚登记过，只是本页标记还没刷新。 */
  try{await completeOrder(o);await afterComplete(o);return}
  catch(e){if(e.message!=='payment_required'){toast(statusError(e));await refresh();return}}
  const go=await hpAlert(t('订单 '+o.id+' 尚未登记收款，暂不能完结。\n当前账号没有财务登记权限，请收银同事在收银页登记（已预选本批），登记后再回来完结。','Order '+o.id+' has no recorded payment yet and cannot complete.\nThis account has no finance permission; ask the cashier to record it on the settlement page (this batch is preselected), then complete it here.'),
   {actions:[{label:t('去收银页登记','Open settlement'),value:'go',primary:true},{label:t('取消','Cancel'),value:'cancel'}]});
  if(go==='go')location.assign('/settlement?order='+encodeURIComponent(o.id));
  else await refresh();
  return;
 }
 openSettleForm(o);
}
/* v53 收款预填：金额=应收、支付方式默认上次/现金大按钮（数字键 1/2/3）、
   小票号默认 POS 号、回车确认。orders 多单时为同桌合并结账（一张小票多分配）。 */
function openSettleForm(o,opts={}){
 const orders=opts.orders||[o],completeAfter=opts.complete!==false&&orders.length===1;
 const completeAll=opts.completeAll===true;
 const day=o.service_day||o.pickup_date||dubaiToday();
 const total=orders.reduce((n,x)=>n+Number(x.total_fils||0),0);
 const ticketDefault=posCodeOk(o.pos_ref)?String(o.pos_ref).trim():'';
 const title=orders.length>1?t('同桌合并结账','Merge table checkout'):completeAfter?t('登记收款并完结','Record payment & complete'):t('登记收款','Record payment');
 const dialog=document.createElement('dialog');
 dialog.className='hp-modal';dialog.setAttribute('aria-label',title);
 dialog.innerHTML=`<form novalidate>
  <h2>${title}</h2>
  <p class="hp-modal-msg">${esc(o.table_id||fulfil(o.fulfil))} · ${orders.map(x=>esc(orderNo(x))).join(' + ')}${o.pos_ref?' · POS '+esc(o.pos_ref):''}</p>
  ${orders.length>1?'<ul>'+orders.map(x=>'<li>'+esc(orderNo(x))+' · '+esc(word(x.status))+' · POS '+esc(x.pos_ref||'—')+' · '+money(x.total_fils)+'</li>').join('')+'</ul>'
   +'<p class="hp-modal-hint">'+t('合单只合已录 POS 的同餐次批次；待核、冻结、已结与同桌不同餐次不混收。单笔快捷核单与合单登记分开。','Merge covers POS-entered batches of one sitting only; pending, frozen, settled and other sittings are excluded. Single-order quick collect stays separate.')+'</p>'
   +(mergeExcluded(o,orders).length?'<div class="hp-excluded"><strong>'+t('未纳入合单','Not merged')+'</strong><ul>'
     +mergeExcluded(o,orders).map(({order:x,why})=>'<li>'+esc(orderNo(x))+' · '+esc(why)+'</li>').join('')+'</ul></div>':''):''}
  <p class="hp-modal-hint">${t('金额已按应收预填，小票号默认 POS 号；选支付方式后回车确认。差额请去收银页登记差异。','Amount prefilled as due; receipt defaults to POS no. Pick a method and press Enter. Record discrepancies on the settlement page.')}
  ${o.mode==='live'?t('正式账本','Live ledger'):t('演练账本','Training ledger')} · ${esc(day)}</p>
  ${payMethodsHtml(lastPayMethod())}
  <label>${t('金额 · AED（应收）','Amount · AED (due)')}<input name="amount" readonly value="${(total/100).toFixed(2)}"></label>
  <label>${t('机台','Terminal')}<input name="terminal" required maxlength="48" value="POS" pattern="${POS_CODE}"></label>
  <label>${t('小票号','Receipt no.')}<input name="ticket_no" required maxlength="48" autocomplete="off" value="${esc(ticketDefault)}" pattern="${POS_CODE}" placeholder="${dubaiToday().replaceAll('-','')}-01"></label>
  <p class="hp-modal-error" role="alert" hidden><span data-error-text></span> <a href="/settlement?order=${encodeURIComponent(o.id)}">${t('去收银页登记','Record on settlement page')}</a></p>
  <div class="hp-modal-actions"><button type="button" data-close>${t('取消','Cancel')}</button><button type="submit" class="hp-primary">${title}</button></div>
 </form>`;
 document.body.append(dialog);
 const form=dialog.querySelector('form'),cancel=form.querySelector('[data-close]'),submit=form.querySelector('[type=submit]'),errorBox=form.querySelector('[role=alert]');
 const getMethod=wirePayMethods(form,lastPayMethod());
 let busy=false;
 const showError=(message,withLink=true)=>{
  errorBox.querySelector('[data-error-text]').textContent=message;
  errorBox.querySelector('a').hidden=!withLink;errorBox.hidden=false;
  errorBox.scrollIntoView({block:'nearest'});
 };
 const setBusy=value=>{busy=value;form.querySelectorAll('input,button').forEach(el=>{if(el.name!=='amount')el.disabled=value});
  submit.textContent=value?t('处理中…','Working…'):title};
 cancel.onclick=()=>dialog.close();
 dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault()});
 let recorded=false;
 dialog.addEventListener('close',()=>{dialog.remove()});
 form.onsubmit=async event=>{
  event.preventDefault();if(busy)return;
  if(recorded){ /* 收款已登记、完结失败：只补完结，不重复登记收款。 */
   setBusy(true);
   try{for(const x of orders)if(x.delivered_at)await completeOrder(x);
    dialog.close();await afterComplete(o)}
   catch(e){showError(t('完结仍未成功：','Completion still failed: ')+statusError(e),true);setBusy(false);
    submit.textContent=t('只补完结（不重复收款）','Retry completion only')}
   return;
  }
  const fields=new FormData(form),method=getMethod(),terminal=String(fields.get('terminal')||'').trim(),ticketNo=String(fields.get('ticket_no')||'').trim();
  if(!posCodeOk(terminal)||!posCodeOk(ticketNo)){showError(t('机台和小票号须字母数字开头，可含 - _ . /，最长 48 位。','Terminal and receipt must start with a letter or digit; - _ . / allowed; max 48.'),false);return}
  errorBox.hidden=true;setBusy(true);
  try{
   if(completeAfter){try{await completeOrder(o);dialog.close();await afterComplete(o);return}
    catch(e){if(e.message!=='payment_required')throw Object.assign(e,{stage:'complete'})}}
   let result;
   try{result=await api('settlement',{action:'collect',mode:o.mode||(data.live?'live':'trial'),service_day:day,
     allocations:orders.map(x=>({order_id:x.id,amount_fils:x.total_fils})),amount_fils:total,method,terminal,ticket_no:ticketNo});
   }catch(settleErr){throw Object.assign(settleErr,{stage:'settle'})}
   if(result&&(result.settled===false||result.status==='difference'))throw Object.assign(Error('difference'),{stage:'settle'});
   rememberPayMethod(method);orders.forEach(x=>x.settled=true);
   dialog.close();
   if(completeAfter||completeAll){
    const failed=[];
    for(const x of orders)if(x.delivered_at)await completeOrder(x).catch(()=>failed.push(x.id));
    if(failed.length){recorded=true;setBusy(false);
     submit.textContent=t('只补完结（不重复收款）','Retry completion only');
     showError(t('收款已登记，但完结失败：','Payment recorded, completion failed: ')+failed.join(', ')
      +t('。请只补完结，不要重复登记收款。','. Retry completion only; do not record payment again.'),true);return}
    await afterComplete(o);
   }else{toast(t('已登记收款 · ','Payment recorded · ')+money(total));
    await followQueue(o.id,'preparing',{title:t('已登记收款 · ','Payment recorded · ')+money(total),
     message:orders.map(x=>x.id).join(' + ')+' · '+t('小票 ','receipt ')+ticketNo})}
  }catch(e){showError(e.stage==='settle'?settleError(e):statusError(e),e.stage!=='complete');setBusy(false)}
 };
 const releaseLayer=window.hpShell?.pushLayer(()=>{if(!busy)dialog.close()});
 dialog.addEventListener('close',()=>releaseLayer?.(),{once:true});
 dialog.showModal();submit.focus();
}
/* v53「核单并收款」一步：自动 POS 号预填（可改，改动留痕）、金额=应收、
   大按钮选支付方式、小票号默认 POS 号，回车一次完成核单+录 POS+收款。 */
function openReviewCollect(o){
 const auto=o.pos_ref||o.pos_suggested||'';
 const dialog=document.createElement('dialog');
 dialog.className='hp-modal';dialog.setAttribute('aria-label',t('核单并收款','Review & collect'));
 dialog.innerHTML=`<form novalidate>
  <h2>${t('核单并收款','Review & collect')}</h2>
  <p class="hp-modal-msg" title="${esc(o.id)}">${esc(o.table_id||fulfil(o.fulfil))} · ${esc(orderNo(o))} · ${money(o.total_fils)}</p>
  <p>${o.items.map(item=>esc(lang==='zh'?item.nameZh:item.name)+' × '+item.qty).join(' · ')}</p>
  <p class="hp-modal-hint">${t('顾客已付款时一步完成：核单 + POS 开单 + 收款登记。POS 号已自动生成，与收银机一致直接回车；不一致改号（留痕）。','For already-paid guests: review + POS entry + payment in one step. POS no. is auto-generated; press Enter if it matches the till, edit if not (traced).')}</p>
  ${payMethodsHtml(lastPayMethod())}
  <label>${t('POS 开单号（自动生成）','POS no. (auto)')}<input name="pos_ref" required maxlength="48" autocomplete="off" value="${esc(auto)}" pattern="${POS_CODE}"></label>
  <label>${t('金额 · AED（应收）','Amount · AED (due)')}<input name="amount" readonly value="${(Number(o.total_fils||0)/100).toFixed(2)}"></label>
  <label>${t('小票号（默认 POS 号）','Receipt no. (defaults to POS)')}<input name="ticket_no" required maxlength="48" autocomplete="off" value="${esc(auto)}" pattern="${POS_CODE}"></label>
  <p class="hp-modal-error" role="alert" hidden><span data-error-text></span></p>
  <div class="hp-modal-actions"><button type="button" data-close>${t('取消','Cancel')}</button><button type="submit" class="hp-primary">${t('核单并收款','Review & collect')}</button></div>
 </form>`;
 document.body.append(dialog);
 const form=dialog.querySelector('form'),cancel=form.querySelector('[data-close]'),submit=form.querySelector('[type=submit]'),errorBox=form.querySelector('[role=alert]');
 const getMethod=wirePayMethods(form,lastPayMethod());
 const posInput=form.querySelector('[name=pos_ref]'),ticketInput=form.querySelector('[name=ticket_no]');
 ticketInput.addEventListener('input',()=>{if(ticketInput.value!==posInput.value)ticketInput.dataset.manual='1'});
 posInput.addEventListener('input',()=>{if(ticketInput.dataset.manual!=='1'){ticketInput.value=posInput.value;ticketInput.dataset.synced='1'}});
 let busy=false;
 const setBusy=v=>{busy=v;form.querySelectorAll('input,button').forEach(el=>{if(el.name!=='amount')el.disabled=v});
  submit.textContent=v?t('处理中…','Working…'):t('核单并收款','Review & collect')};
 cancel.onclick=()=>dialog.close();
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
 dialog.addEventListener('close',()=>dialog.remove());
 form.onsubmit=async event=>{
  event.preventDefault();if(busy)return;
  const posRef=posInput.value.trim(),ticketNo=ticketInput.value.trim();
  if(!posCodeOk(posRef)||!posCodeOk(ticketNo)){
   errorBox.querySelector('[data-error-text]').textContent=t('POS 号/小票号格式：字母数字开头，可含 - _ . /，最长 48 位。','POS/receipt format: start with a letter or digit; - _ . / allowed; max 48.');
   errorBox.hidden=false;return}
  errorBox.hidden=true;setBusy(true);
  try{
   const r=await api('review-collect',{id:o.id,method:getMethod(),pos_ref:posRef,pos_auto:auto,ticket_no:ticketNo,terminal:'POS'});
   rememberPayMethod(getMethod());dialog.close();
   toast(t('已核单并收款 · POS ','Reviewed & collected · POS ')+(r.pos_ref||posRef)+' · '+money(o.total_fils));
   await followQueue(o.id,'preparing',{title:t('已核单并收款 · ','Reviewed & collected · ')+o.id,
    message:'POS '+(r.pos_ref||posRef)+' · '+money(o.total_fils)+' · '+t('小票 ','receipt ')+ticketNo});
  }catch(e){
   const msg={fee_pending:t('运费待顾客确认，不能一步收款。','Delivery fee pending guest approval.'),claimed:t('已被其他同事认领。','Claimed by a colleague.'),cancel_pending:t('顾客已申请取消，须先审批。','Cancellation pending approval.'),delivery_review_required:t('外卖需先核单核价。','Delivery needs review first.'),other_method_not_enabled:t('「其他」支付待数据库迁移启用，请选现金/刷卡。','Other method pending DB migration; choose cash/card.')}[e.message]||settleError(e);
   errorBox.querySelector('[data-error-text]').textContent=msg;errorBox.hidden=false;setBusy(false);
   if(e.message==='settlement_conflict'){
    await refresh().catch(()=>{});
    const cur=data?.orders?.find(x=>x.id===o.id);
    if(cur?.pos_ref&&['preparing','ready'].includes(cur.status)&&!cur.settled){
     errorBox.querySelector('[data-error-text]').textContent=t('可能已录 POS（'+cur.pos_ref+'），只补登记收款，不要重复核单。','POS may already be entered ('+cur.pos_ref+'); record payment only, do not review again.');
     const btn=document.createElement('button');btn.type='button';btn.textContent=t('只补登记收款','Record payment only');
     btn.onclick=()=>{dialog.close();openSettleForm(cur,{complete:false})};
     errorBox.append(document.createElement('br'),btn);
    }
   }
  }
 };
 const releaseLayer=window.hpShell?.pushLayer(()=>{if(!busy)dialog.close()});
 dialog.addEventListener('close',()=>releaseLayer?.(),{once:true});
 dialog.showModal();submit.focus();
}
function openOrderAction(o,status){
 const dialog=$('orderAction'),form=dialog.querySelector('form');
 const review=status==='reviewed',delivery=o.fulfil==='delivery';
 const label=review?t('确认并核单','Confirm and review'):t('确认已核对并录入 POS','Confirm verified POS entry');
 form.innerHTML=`<h2 id="actionTitle">${review?t('核单与核价','Review order'):t('登记原 POS','Record original POS entry')}</h2>
 <p class="action-ref" title="${esc(o.id)}">${esc(o.table_id||fulfil(o.fulfil))} · ${esc(orderNo(o))}</p>
 <p>${o.items.map(item=>esc(lang==='zh'?item.nameZh:item.name)+' × '+item.qty+(item.note?' · '+esc(item.note):'')).join('<br>')}</p>
 ${review&&o.notes?'<p>'+esc(o.notes)+'</p>':''}
 ${review&&o.fulfil!=='dinein'?`<label>${t('核准时间 · 迪拜','Approved time · Dubai')} · ${esc(o.pickup_date)}
 <input name="time" type="time" required value="${esc(o.preferred_time)}"></label>`:''}
 ${review&&delivery?`<p>${esc(o.address)} · ${t('菜品小计','Food subtotal')} ${money(o.subtotal_fils)}</p>
 ${o.dispatch?.km==null?'':`<p>${t('顾客定位估算','Guest location estimate')} · ${esc(o.dispatch.km)} km</p>`}
 <label>${t('实际核实距离（公里）','Verified distance (km)')}<input name="km" type="number" min="0" max="20" step="any" required></label>
 <label>${t('员工核实的配送区域','Verified delivery zone')}<select name="zone" required>
 <option value="">${t('请选择','Choose a zone')}</option><option value="creek">${t('迪拜云溪港','Dubai Creek Harbour')}</option>
 <option value="city">${t('迪拜市内其他区域','Other Dubai city area')}</option><option value="other">${t('其他可配送区域','Other eligible area')}</option></select></label>
 <p class="small" data-fee-hint></p>
 <p>${t('核价后须等待顾客同意总额，同意后直接传达厨房备餐。','Wait for guest approval of the total; once approved it goes straight to the kitchen.')}</p>`:''}
 ${review?`<p>${t('提交即确认已与顾客核对菜品、规格、过敏和时间。有变更请拒绝原申请，请顾客重新提交。','Submitting confirms the items, specifications, allergies and time. Decline changes and ask the guest to resubmit.')}${o.pos_suggested?' '+t('核单后直接传达厨房备餐，POS 开单号自动生成：','On review the order goes straight to the kitchen; POS no. auto-generated: ')+esc(o.pos_suggested):' '+t('核单后直接传达厨房备餐，POS 开单号自动生成。','On review the order goes straight to the kitchen; the POS no. is auto-generated.')}</p>`:
 `<p>${t('请先在原 POS 查重，并确认本批已手工录入。','Check the original POS for duplicates and verify that this batch has been entered.')}</p>
 <label>${t('POS 开单号（自动生成）','POS no. (auto-generated)')}<input name="pos_ref" maxlength="48" required pattern="${POS_CODE}" value="${esc(o.pos_suggested||'')}" title="${t('字母数字开头，可含 - _ . /，最长 48 位','Start with a letter or digit; - _ . / allowed; max 48')}"></label>
 <p class="small">${t('系统按日期-桌号/渠道-序号自动生成，与收银机一致直接回车确认；不一致才改，改动留痕（原自动号→改后号+操作人）。','Auto-generated as date-table/channel-sequence. Press Enter if it matches the till; edits are traced (auto no. → edited no. + operator).')}</p>`}
 <p role="alert" class="action-error"></p>
 <div class="opactions"><button type="button" class="tertiary" data-close>${t('取消','Cancel')}</button><button type="submit" class="primary">${label}</button></div>`;
 const cancel=form.querySelector('[data-close]'),submit=form.querySelector('[type=submit]');
 if(review&&delivery){
  const kmInput=form.querySelector('[name=km]'),zoneSelect=form.querySelector('[name=zone]'),feeHint=form.querySelector('[data-fee-hint]');
  /* v104：弹窗运费提示按服务端 deliveryQuote 同口径现算本单运费——云溪港
     菜品小计满 300、市内（含云溪港）满 500 才免运；只有本单实际运费为 0
     才显示「免运费」，未达门槛写明门槛，避免区域本身被误读为无条件免运。 */
  const updateFeeHint=()=>{
   const zone=zoneSelect.value,km=Number(kmInput.value);
   if(!zone||!kmInput.value||!Number.isFinite(km)||km<0||km>20){feeHint.textContent=t('填写距离并选择区域后显示本单运费。','Enter the distance and zone to see this order’s delivery fee.');return}
   const {free,fee}=reviewFeeQuote(o.subtotal_fils,zone,km);
   const total=money((o.total_fils||0)+fee),feeText=t('本单运费 ','Delivery fee ')+money(fee)+' · '+t('总额 ','Total ')+total;
   feeHint.textContent=free?t('本单免运费','Free delivery for this order')+' · '+t('总额 ','Total ')+total
    :zone==='creek'?t('迪拜云溪港：满 AED 300 免运费，本单未达门槛','Dubai Creek Harbour: free delivery over AED 300 — this order is below the threshold')+' · '+feeText
    :zone==='city'?t('迪拜市内：满 AED 500 免运费，本单未达门槛','Dubai city: free delivery over AED 500 — this order is below the threshold')+' · '+feeText
    :feeText;
  };
  kmInput.addEventListener('input',updateFeeHint);zoneSelect.addEventListener('change',updateFeeHint);updateFeeHint();
 }
 let succeeded=false;
 cancel.onclick=()=>dialog.close();
 dialog.oncancel=event=>{if(submit.disabled)event.preventDefault()};
 form.onsubmit=async event=>{
  event.preventDefault();
  if(submit.disabled)return;
  const fields=new FormData(form),x={type:'order',id:o.id,status};
  if(review&&o.fulfil!=='dinein')x.time=fields.get('time');
  if(review&&delivery){
   const zone=fields.get('zone');x.km=Number(fields.get('km'));x.creek=zone==='creek';x.city=zone==='city'||x.creek;
  }
  if(!review){
   x.pos_ref=String(fields.get('pos_ref')).trim();x.pos_auto=o.pos_suggested||'';
   if(!x.pos_ref){form.querySelector('[role=alert]').textContent=t('请输入原 POS 开单号。','Enter the original POS reference.');return}
   if(!posCodeOk(x.pos_ref)){form.querySelector('[role=alert]').textContent=t('开单号格式不正确：字母数字开头，可含 - _ . /，最长 48 位，如 20261229-03。','POS reference format: start with a letter or digit, - _ . / allowed, max 48, e.g. 20261229-03.');return}
   x.verified=true;
  }
  submit.disabled=cancel.disabled=true;
  submit.textContent=t('提交中…','Submitting…');
  try{
   const res=await api('status',x);
   if(res?.pos_ref)toast('POS '+res.pos_ref);
   succeeded=true;dialog.close();toast(t('已记录','Recorded'));
   /* v100：核单后跟随到备餐中 / 待客确认（外卖运费；顾客确认后自动进备餐）。 */
   await followQueue(o.id,status);
  }
  catch(error){form.querySelector('[role=alert]').textContent=statusError(error)}
  finally{submit.disabled=cancel.disabled=false;submit.textContent=label}
 };
 const releaseLayer=window.hpShell?.pushLayer(()=>{if(!submit.disabled)dialog.close()});
 dialog.onclose=()=>{releaseLayer?.();form.replaceChildren();if(!succeeded)refresh()};
 dialog.showModal();
 dialog.querySelector('input,select')?.focus({preventScroll:true});
}
async function handleOrderClick(e){
 if(e.target.closest('[data-detail-back]')){closeDetail();return}
 if(e.target.closest('[data-detail-next]')){
  const next=(data.orders||[]).find(o=>o.id!==selectedId&&(!queue||orderQueue(o)===queue)&&(!data.kitchen||o.pos_ref));
  if(next)selectOrder(next.id);else{detailResult=null;closeDetail();toast(t('同队列本页已无下一笔','No next order in this queue on this page'));drawList()}
  return;
 }
 const sel=e.target.closest('[data-select]');
 if(sel&&!e.target.closest('[data-act]')){selectOrder(sel.dataset.select);return}
 const b=e.target.closest('[data-act]');if(!b)return;
 const status=b.dataset.act,id=b.dataset.id,o=data.orders.find(x=>x.id===id);
 if(!o)return;
 if(status==='reviewed'||status==='preparing'){openOrderAction(o,status);return}
 if(status==='review_collect'){openReviewCollect(o);return}
 if(status==='collect_only'){openSettleForm(o,{complete:false});return}
 if(status==='merge_collect'){const group=sameTableGroup(o);openSettleForm(o,{orders:group,complete:false,completeAll:group.every(x=>x.delivered_at)});return}
 if(status==='completed'){await openSettleComplete(o);return}
 const x={type:'order',id,status};
 const ref=(o.table_id?o.table_id+' · ':'')+id;
 if(status==='release'){
  if(!await hpConfirm(ref+'\n'+t('请先核对收银机，确认本批尚未录入。已录入请补登，禁止释放后重复录入。','Check POS first. Release only if this batch has not been entered; record it instead of releasing to avoid duplicate entry.'),{confirmText:t('确认释放','Release'),danger:true}))return;
 }else{
  if(['rejected','cancelled'].includes(status)){
   x.note=await hpPrompt(ref,{label:t('原因（顾客可见）','Reason visible to guest'),placeholder:t('如：今日售罄，请重新下单','e.g. Sold out today, please reorder'),required:true,confirmText:t('下一步','Next')});
   if(!x.note)return;
  }
  if(['cancel_approve','cancel_reject'].includes(status)){
   x.note=await hpPrompt(ref,{label:t('留言（顾客可见，可选）','Message to guest (optional)'),placeholder:status==='cancel_reject'?t('如：已备餐，无法取消','e.g. Already preparing'):t('如：已为您取消','e.g. Cancelled for you'),confirmText:t('下一步','Next')})||'';
  }
  if(status==='dispatch'){
   x.driver=await hpPrompt(ref,{label:t('司机编号','Driver ID'),required:true,confirmText:t('下一步','Next')});
   if(!x.driver)return;
  }
  if(status==='deliver'&&o.fulfil==='delivery'){
   x.proof=await hpPrompt(ref,{label:t('签收凭据编号','Delivery confirmation reference'),required:true,confirmText:t('下一步','Next')});
   if(!x.proof)return;
  }
  if(status==='deliver'&&o.fulfil==='pickup'){
   x.orderNumber=await hpPrompt(ref,{label:t('输入顾客出示的订单号（短号如 P0003，或完整订单号）','Enter order no. shown by guest (short no. e.g. P0003, or full ID)'),required:true,confirmText:t('下一步','Next')});
   if(!x.orderNumber)return;
  }
  if(!await hpConfirm(ref+'\n'+b.textContent.trim()+'?',{confirmText:t('确认','Confirm'),danger:['rejected','cancelled','cancel_approve'].includes(status)}))return;
 }
 b.disabled=true;
 try{
  await api('status',x);
  toast(t('已记录','Recorded'));
  await followQueue(id,status);
 }
 catch(err){toast(statusError(err));await refresh()}
 finally{b.disabled=false}
}
$('list').onclick=handleOrderClick;
$('ordersTab').onclick=()=>{tab='order';offset=0;$('ordersTab').classList.add('selected');$('resTab').classList.remove('selected');$('paymentFilter').hidden=false;refresh()};
$('resTab').onclick=()=>location.assign('/reservations');
$('queues').onclick=event=>{const b=event.target.closest('[data-queue]');if(!b)return;queue=b.dataset.queue;$('statusFilter').value='';saveOpsContext();drawList();$('queues').querySelector('[aria-pressed=true]')?.focus()};
$('statusFilter').addEventListener('change',()=>{queue='';drawList()});
['search','statusFilter','paymentFilter'].forEach(id=>$(id).addEventListener('input',drawList));
/* v53 键盘流：搜索框扫码/输订单号·桌号·POS 号后回车定位到单并聚焦主操作。 */
$('search').addEventListener('keydown',e=>{
 if(e.key!=='Enter')return;e.preventDefault();
 const q=$('search').value.trim().toLowerCase();if(!q||!data)return;
 const hit=(data.orders||[]).find(o=>[o.id,o.table_id,o.pos_ref,o.pos_suggested].some(v=>String(v||'').toLowerCase()===q))
  ||(data.orders||[]).find(o=>[o.id,o.table_id,o.pos_ref,o.pos_suggested,o.phone].some(v=>String(v||'').toLowerCase().includes(q)));
 if(!hit){toast(t('未找到匹配订单（当前页）','No matching order on this page'));return}
 if(['completed','cancelled','rejected'].includes(hit.status))doneFoldOpen=true;/* 终态单在折叠区，定位前先展开 */
 queue='';$('statusFilter').value='';drawList();selectOrder(hit.id,{focus:false});
 const card=document.querySelector('[data-order-id="'+CSS.escape(hit.id)+'"]');
 if(card){card.classList.add('hp-located');card.scrollIntoView({behavior:'smooth',block:'center'});
  setTimeout(()=>card.classList.remove('hp-located'),4000)}
 $('orderDetail')?.querySelector('.detail-actions button')?.focus({preventScroll:true});
});
$('prev').onclick=()=>{offset=Math.max(0,offset-50);refresh()};$('next').onclick=()=>{offset+=50;refresh()};$('refresh').onclick=()=>refresh();
let sandboxOffset=0,sandboxLoading=false;
async function loadSandboxLedger(){
 if(sandboxLoading||!data||data.kitchen)return;sandboxLoading=true;
 try{
  const x=await api('sandbox-payments?offset='+sandboxOffset),sum=x.summary||{},state=k=>({pending:t('等待模拟确认','Pending simulation'),expired:t('已过期','Expired'),simulated_confirmed:t('模拟到账','Simulated confirmed')})[k]||k;
  $('sandboxSummary').innerHTML='<p><strong>'+t('模拟确认：','Simulated confirmations: ')+Number(sum.confirmed||0)+'</strong> · '+(Number(sum.confirmed_cents||0)/100).toFixed(2)+' USDT '+t('（测试）','(test)')+'</p>';
  $('sandboxLedger').innerHTML=x.payments.length?x.payments.map(p=>'<div class="entry"><div><strong>'+esc(p.id)+'</strong><small>'+esc(p.order_id)+' · '+esc(date(p.created_at))+'</small><small>'+esc(p.receipt||'')+'</small></div><div><b>'+(p.amount_usdt_cents/100).toFixed(2)+' USDT</b><small>'+esc(state(p.state))+' · '+money(p.amount_aed_fils)+'</small><small>'+t('实际未收款','No actual funds')+'</small></div></div>').join(''):'<p class="empty">'+t('尚无测试支付流水。','No sandbox invoices yet.')+'</p>';
  $('sandboxPage').textContent=(Math.floor(sandboxOffset/50)+1)+' / '+Math.max(1,Math.ceil(Number(sum.count||0)/50));$('sandboxPrev').disabled=sandboxOffset===0;$('sandboxNext').disabled=sandboxOffset+50>=Number(sum.count||0)
 }catch(e){$('sandboxLedger').textContent=reason(e.message)}finally{sandboxLoading=false}
}
$('sandboxRefresh').onclick=loadSandboxLedger;$('sandboxPrev').onclick=()=>{sandboxOffset=Math.max(0,sandboxOffset-50);loadSandboxLedger()};$('sandboxNext').onclick=()=>{sandboxOffset+=50;loadSandboxLedger()};
function notificationStatus(s){return ({pending:t('待发送','Pending'),sending:t('发送中','Sending'),sent:t('Telegram 已接收','Accepted by Telegram'),edited:t('已合并更新原消息','Merged into earlier message'),unconfirmed:t('未确认送达','Delivery unconfirmed'),skipped:t('已跳过','Skipped')})[s]||s}
async function loadNotifications(){
 const list=$('notificationLog');try{const res=await api('notifications');list.innerHTML=res.notifications.length?res.notifications.map(x=>{
  const href=x.entity_type==='order'?'/operations?order='+encodeURIComponent(x.entity_id)
   :x.entity_type==='reservation'?'/reservations':x.entity_type==='table'?'/tables'
   :x.entity_type==='campaign'?'/marketing':x.entity_type==='settlement_day'||x.entity_type==='ticket'?'/settlement':'';
  return '<div class="attribution-row"><span>'+esc(({order:t('订单','Order'),reservation:t('预约','Reservation'),ticket:t('小票','Ticket'),settings:t('营业','Settings'),table:t('桌台','Table'),campaign:t('营销','Campaign'),coupon_day:t('优惠券','Coupons'),settlement_day:t('日结','Daily')})[x.entity_type]||x.entity_type)+' · '+esc(label(x.event_state))+'<br><small>'+esc(x.entity_id)+'</small>'+(href?' <a href="'+href+'">'+t('定位对象','Locate')+'</a>':'')+'</span><span>'+esc(notificationStatus(x.delivery_state))+' · '+esc(date(x.created_at))+'</span></div>'}).join('')+'<p class="note">'+t('记录只说明发送结果；对象可能已被同事处理或过期，定位后以页面现状为准。','Log shows delivery only; the object may already be handled or expired — the page state wins.')+'</p>':'<p class="note">'+t('暂无通知记录。','No notification records yet.')+'</p>'}catch(e){list.textContent=reason(e.message)}
}
$('notifyTest').onclick=async()=>{const b=$('notifyTest');b.disabled=true;try{await api('notify',{test:true});toast(t('Telegram API 已确认测试提醒已发送，请查看机器人私聊。','Telegram accepted the test alert. Check your private bot chat.'))}catch(e){toast(reason(e.message))}finally{b.disabled=false}};
$('notificationDetails').addEventListener('toggle',()=>{if($('notificationDetails').open)loadNotifications()});
$('notify').onchange=async e=>{const el=e.target;el.disabled=true;try{await api('notify',{enabled:el.checked});toast(t('通知偏好已保存','Alert preference saved'))}catch(e){el.checked=!el.checked;toast(reason(e.message))}finally{el.disabled=false}};
/* v55 通知偏好：分类开关 + 语言（与 Bot /alerts 同一份 prefs）。 */
let notifyPrefs=null,notifyCats=[];
async function loadNotifyPrefs(){
 const box=$('notifyPrefs');if(!box||notifyPrefs)return;
 try{const res=await api('notifications');notifyPrefs=res.prefs;notifyCats=res.categories||[];drawNotifyPrefs()}catch{}
}
function drawNotifyPrefs(){
 const box=$('notifyPrefs');if(!box||!notifyPrefs)return;
 box.innerHTML='<label>'+t('通知语言','Alert language')+' <select id="notifyLang"><option value="zh"'+(notifyPrefs.lang==='zh'?' selected':'')+'>中文</option><option value="en"'+(notifyPrefs.lang==='en'?' selected':'')+'>English</option></select></label>'
  +'<label><input type="checkbox" id="notifySound"'+(localStorage.getItem('hpSound')==='1'?' checked':'')+'> '+t('本机新单声音提醒','New-order sound on this device')+'</label>'
  +notifyCats.map(c=>c.id==='cancel'
    ?'<label><input type="checkbox" data-notify-cat="cancel" checked disabled> '+esc(lang==='zh'?c.zh:c.en)+' · '+t('必达通知，不可关闭（老板/店长取消审批）','Must-deliver, cannot be turned off (cancel approvals)')+'</label>'
    :'<label><input type="checkbox" data-notify-cat="'+esc(c.id)+'"'+(notifyPrefs.off.includes(c.id)?'':' checked')+'> '+esc(lang==='zh'?c.zh:c.en)+'</label>').join('')
  +'<p class="note">'+t('分类偏好与 Bot /alerts 同步；必达通知忽略普通开关。点下方发送记录可定位对象；若对象已处理或过期，页面会说明现状，不会重复操作。','Categories sync with bot /alerts; must-deliver alerts ignore ordinary switches. Tap a log entry to locate its object; handled/expired items show their current state.')+'</p>';
 $('notifySound').onchange=e=>{localStorage.setItem('hpSound',e.target.checked?'1':'0');if(e.target.checked)hpBeep();hpEnhance()};
 $('notifyLang').onchange=async e=>{notifyPrefs.lang=e.target.value;await saveNotifyPrefs()};
 box.querySelectorAll('[data-notify-cat]').forEach(el=>el.onchange=async()=>{
  notifyPrefs.off=notifyCats.filter(c=>c.id!=='cancel'&&!box.querySelector('[data-notify-cat="'+c.id+'"]').checked).map(c=>c.id);
  await saveNotifyPrefs()});
}
async function saveNotifyPrefs(){
 try{const r=await api('notify',{prefs:{lang:notifyPrefs.lang,off:notifyPrefs.off}});notifyPrefs=r.prefs;toast(t('通知偏好已保存','Alert preference saved'))}
 catch(e){toast(reason(e.message));notifyPrefs=null;loadNotifyPrefs()}
}
$('list').addEventListener('click',e=>{if(e.target.closest('[data-empty-clear]')){queue='';$('search').value='';$('statusFilter').value='';$('paymentFilter').value='';drawList()}});
async function handleHistoryToggle(e){const d=e.target;if(d.tagName!=='DETAILS'||!d.open)return;const out=d.querySelector('[data-history]');try{const j=await api('history?id='+encodeURIComponent(d.dataset.id)+'&type='+tab);out.innerHTML=(j.events||[]).map(x=>'<div>'+esc(date(x.created_at))+' · '+esc(word(x.state))+' · '+esc(String(x.actor||'').startsWith('staff')?t('餐厅','Staff'):t('顾客','Guest'))+' '+esc(x.note||'')+'</div>').join('')||t('暂无记录','No history')}catch{out.textContent=t('处理记录暂不可用','History unavailable')}}
$('list').addEventListener('toggle',handleHistoryToggle,true);
$('lang').onclick=()=>{lang=lang==='zh'?'en':'zh';document.documentElement.lang=lang;$('lang').textContent=lang==='zh'?'EN':'中文';document.querySelectorAll('[data-zh]').forEach(el=>el.textContent=el.dataset[lang]);$('search').placeholder=t('搜索当前页单号、姓名、手机号','Search current page');if(window.kbOwner)window.kbRender?.();if(data)draw();else $('reason').textContent=t('请从 Telegram 发送 /admin','Send /admin in Telegram')};
$('logout').onclick=async()=>{await fetch('/api/staff/logout',{method:'POST'});window.hpAuth?.clear();location.replace('/staff-login')};
init();

let qingLoading=false;
async function loadQingMetrics(){if(qingLoading||!data||data.kitchen)return;qingLoading=true;try{const x=await api('qing-usage'),s=x.summary||{};const metric=(zh,en,n)=>row(t(zh,en),n==null?t('未知','Unknown'):String(n));$('qingMetrics').innerHTML=metric('今日模型请求','Model requests today',s.calls)+metric('今日剩余次数','Calls remaining',x.remaining)+metric('服务宾客','Guests',s.guests)+metric('成功回应','Successful replies',s.successful)+metric('失败请求','Failed requests',s.failed)+metric('已报告输入 Token','Reported input tokens',s.reported?s.input_tokens:null)+metric('已报告输出 Token','Reported output tokens',s.reported?s.output_tokens:null)+metric('已报告总 Token','Reported total tokens',s.reported?s.total_tokens:null)+row(t('模型成本','Model cost'),t('未知（供应商未返回价格）','Unknown (no provider pricing)'))+metric('返回用量的请求','Calls reporting usage',s.reported)+metric('AI 咨询后正式订单','Live orders after AI chat',x.assisted?.orders)+metric('AI 咨询后预约','Bookings after AI chat',x.bookings?.requests)+row(t('AI 咨询关联净实收','AI-associated collected revenue'),money(x.assisted?.revenue));$('qingNote').textContent=(x.near_limit?t('今日模型额度已使用至少 80%，请关注余量。','At least 80% of daily calls used. '):'')+(x.configured?t('已配置模型接口','Model endpoint configured'):t('模型待配置','Model not configured'))+' · '+x.day+' · '+t('每日总请求上限 ','Daily total request cap ')+x.daily_global_limit+' · '+t('单客户上限 ','Per guest cap ')+x.daily_user_limit+' · '+t('数据来源：今日（迪拜日）青瓷请求记录；仅统计供应商返回用量，未返回显示未知，成本未知。AI 关联指下单前24小时成功咨询，与订单/净收仅为关联，不宣称因果。','Source: today (Dubai) Qingci request log; provider-reported usage only, unreported shows unknown, cost unknown. Association means successful AI chat within 24h before order — not causal.')}catch(e){$('qingNote').textContent=reason(e.message)}finally{qingLoading=false}}
$('qingRefresh').onclick=loadQingMetrics;

/* v47 管理体验：待办汇总一屏、导航/标题徽标、新单声音提醒、批量推进、快捷键、记住队列。
   原则：减少点击与跨页，状态一眼可见；批量操作仍逐单走服务端校验。 */
let hpPrevSubmitted=null;const hpKdsChecked=new Set();let doneFoldOpen=false;
function hpBeep(){try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return;const ctx=hpBeep.ctx||(hpBeep.ctx=new C());const o=ctx.createOscillator(),g=ctx.createGain();o.frequency.value=880;g.gain.setValueAtTime(.12,ctx.currentTime);g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.35);o.connect(g).connect(ctx.destination);o.start();o.stop(ctx.currentTime+.4)}catch{}}
async function hpBulk(status,orders,label){
 if(!orders.length)return;
 const refs=orders.map(o=>(o.table_id||fulfil(o.fulfil))+' · '+o.id).join('\n');
 if(!await hpConfirm(t('批量','Bulk ')+label+' '+orders.length+t(' 单（整单粒度）？\n',' orders (whole-order)?\n')+refs,{confirmText:t('确认批量','Confirm bulk')}))return;
 const ok=[],failed=[];
 for(const o of orders){try{await api('status',{type:'order',id:o.id,status});ok.push(o.id)}catch{failed.push(o.id)}}
 await refresh();
 detailResult={tone:failed.length?'danger':'ok',
  title:t('批量','Bulk ')+label+t('结果：成功 ',' result: ')+ok.length+t(' 单，失败 ',' ok, ')+failed.length+t(' 单',' failed'),
  message:(ok.length?t('成功：','OK: ')+ok.join(', '):'')+(failed.length?'\n'+t('失败（状态可能已变化，请逐单核对）：','Failed (state may have changed; check each): ')+failed.join(', '):'')};
 selectedId=ok[0]||failed[0]||selectedId;detailOpen=true;drawList();
 toast(detailResult.title);
}
function hpEnhance(){
 if(!data||data.kitchen&&false)return;
 const counts={};for(const o of data.orders||[]){const q=orderQueue(o);if(q)counts[q]=(counts[q]||0)+1}
 const submitted=counts.submitted||0;
 document.title=(submitted?'('+submitted+') ':'')+'HU PAN · '+t('经营运营中心','Operations');
 if(hpPrevSubmitted!=null&&submitted>hpPrevSubmitted){toast(t('有新订单待核 · 共 ','New order to review · ')+submitted);if(localStorage.getItem('hpSound')==='1')hpBeep()}
 hpPrevSubmitted=submitted;
 let bar=$('hpTodo');
 if(!bar){bar=document.createElement('div');bar.id='hpTodo';bar.className='hp-todo';$('queues').before(bar)}
 const oldest=(data.orders||[]).filter(o=>o.status==='submitted').sort((a,b)=>a.created_at-b.created_at)[0];
 const wait=oldest?Math.max(0,Math.round((Date.now()-oldest.created_at)/60000)):null;
 const item=(q,zh,en)=>'<button type="button" class="tertiary'+((counts[q]||0)?' hp-hot':'')+'" data-hp-queue="'+q+'">'+t(zh,en)+' <b>'+(counts[q]||0)+'</b></button>';
 bar.innerHTML='<strong>'+t('当班提醒（本页）','Shift alerts (this page)')+'</strong>'
  +(counts.cancel?'<button type="button" class="tertiary hp-hot" data-hp-queue="cancel">'+t('待取消审批 ','Cancel approvals ')+counts.cancel+'</button>':'')
  +(wait!=null?'<span class="'+(wait>=10?'alert':'')+'">'+t('最久待核等待 ','Longest review wait ')+wait+t(' 分钟',' min')+'</span>':'<span>'+t('暂无待核新单','No new orders waiting')+'</span>')
  +'<button type="button" class="tertiary" id="hpSound">'+(localStorage.getItem('hpSound')==='1'?t('新单声音：开','New-order sound: on'):t('新单声音：关','New-order sound: off'))+'</button>'
  +'<span class="small">'+t('快捷键：/ 搜索 · 1-6 队列 · R 刷新','Keys: / search · 1-6 queues · R refresh')+'</span>';
  +(wait!=null?'<span class="'+(wait>=10?'alert':'')+'">'+t('最久等待 ','Longest wait ')+wait+t(' 分钟',' min')+'</span>':'<span>'+t('暂无待核新单','No new orders waiting')+'</span>')
  +'<button type="button" class="tertiary" id="hpSound">'+(localStorage.getItem('hpSound')==='1'?t('新单声音：开','New-order sound: on'):t('新单声音：关','New-order sound: off'))+'</button>'
  +'<span class="small">'+t('快捷键：/ 搜索 · 1-6 队列 · R 刷新','Keys: / search · 1-6 queues · R refresh')+'</span>';
 bar.querySelectorAll('[data-hp-queue]').forEach(b=>b.onclick=()=>{queue=b.dataset.hpQueue;$('statusFilter').value='';sessionStorage.setItem('hpQueue',queue);drawList()});
 bar.querySelector('#hpSound').onclick=()=>{const on=localStorage.getItem('hpSound')==='1';localStorage.setItem('hpSound',on?'0':'1');if(!on)hpBeep();hpEnhance()};
 let bulk=$('hpBulk');
 if(!bulk){bulk=document.createElement('div');bulk.id='hpBulk';bulk.className='hp-todo';($('queueLayout')||$('list')).before(bulk)}
 const prep=(data.orders||[]).filter(o=>o.status==='preparing'&&(!data.kitchen||o.pos_ref)&&!o.cancel_requested_at);
 const kdsSelected=data.kitchen?prep.filter(o=>hpKdsChecked.has(o.id)):[];
 const serve=data.kitchen?[]:(data.orders||[]).filter(o=>o.status==='ready'&&!o.delivered_at&&o.fulfil==='dinein'&&!o.cancel_requested_at);
 bulk.innerHTML=(data.kitchen?'<a class="tertiary" href="/launch#products">'+t('菜品售罄 / 恢复（就近）','Mark sold out / restore')+'</a>':'')
  +(kdsSelected.length?'<button type="button" class="tertiary" id="hpBulkSelected">'+t('批量整单备妥已选 ','Bulk ready selected ')+kdsSelected.length+t(' 单','')+'</button>':'')
  +(prep.length?'<button type="button" class="tertiary" id="hpBulkReady">'+t('批量整单备妥（本页 ','Bulk mark whole orders ready (this page ')+prep.length+'）</button>':'')
  +(serve.length?'<button type="button" class="tertiary" id="hpBulkServe">'+t('批量确认本单上桌（本页 ','Bulk confirm served (this page ')+serve.length+'）</button>':'');
 if(prep.length)bulk.querySelector('#hpBulkReady').onclick=()=>hpBulk('ready',prep,t('整单备妥','mark ready'));
 if(kdsSelected.length)bulk.querySelector('#hpBulkSelected').onclick=()=>hpBulk('ready',kdsSelected,t('整单备妥','mark ready'));
 if(serve.length)bulk.querySelector('#hpBulkServe').onclick=()=>hpBulk('deliver',serve,t('确认本单上桌','confirm served'));
 bulk.hidden=!data.kitchen&&!prep.length&&!serve.length;
}
const hpDraw0=draw;draw=function(){hpDraw0();try{hpEnhance()}catch{}};
document.addEventListener('keydown',e=>{
 if(window.hpShell?hpShell.shortcutBlocked(e)
   :(e.metaKey||e.ctrlKey||e.altKey||e.isComposing||document.querySelector('dialog[open]')
     ||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)||document.activeElement?.isContentEditable))return;
 if(e.key==='/'){e.preventDefault();$('search')?.focus();return}
 const queues=['submitted','guest','pos','preparing','ready','settle'];
 if(/^[1-6]$/.test(e.key)){queue=queues[Number(e.key)-1];$('statusFilter').value='';sessionStorage.setItem('hpQueue',queue);drawList()}
 else if(e.key.toLowerCase()==='r')refresh();
});
/* v84：队列筛选改 sessionStorage——原 localStorage 跨会话持久化，上一班留下的筛选会让下一班进页看不到待核单；
   待核计数（drawMetrics 的 pendingCount、当班提醒 counts）本就独立于当前筛选计算，不受 queue 影响。 */
try{const saved=sessionStorage.getItem('hpQueue');if(saved)queue=saved}catch{}


/* v58 KDS 批量选择变化时刷新批量栏（成功/失败在 hpBulk 结果中区分）。 */
document.addEventListener('change',e=>{if(e.target.matches?.('[data-kds-select]')){e.target.checked?hpKdsChecked.add(e.target.dataset.kdsSelect):hpKdsChecked.delete(e.target.dataset.kdsSelect);try{hpEnhance()}catch{}}});
