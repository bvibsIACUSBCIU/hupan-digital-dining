/* v55 Bot 通知重设计（角色化重设计第 4 步）：
   - 只推责任角色：老板 日结/取消审批/差额退款/暂停变更；店长 取消/预约/新单/超时；
     收银 待核/待收款；服务员 待上桌/清台；厨房 备餐/取消停做；营销 发布结果/券日汇总。
     责任角色无人（未绑定或全关）时兜底店长→老板，避免事件丢失。
   - 统一模板：图标+类型+桌号/渠道标题行、分隔线、正文≤5 行、按钮≤3 直达处理页；
     取消申请带「同意/拒绝」回调按钮（老板/店长，服务端复核角色与待审批状态）。
   - 同一订单多阶段合并：后续阶段编辑原消息（editMessageText），不刷屏；
     取消申请/超时/停做等需提醒的事件发新消息并引用原消息。
   - 个人偏好：总开关 + 分类开关 + 语言（中/EN），网页通知区与 Bot /alerts 均可调；
     取消审批对老板/店长必达（不受总开关/分类影响）。
   - 通知不含顾客姓名/电话/地址；厨房通知不含金额。 */
import {permitted,ensureAccessSchema,STATION_DRAFT_MAP} from './staff.js';
import {menu2026} from './catalog.js';
const now=()=>Date.now();
const SEP='━━━━━━━━━━';
const aed=fils=>'AED '+(Number(fils||0)/100).toFixed(2);
const dubaiTime=ms=>new Date(Number(ms)+4*3600000).toISOString().slice(11,16);
const dubaiDay=ms=>new Date(Number(ms)+4*3600000).toISOString().slice(0,10);
const clip=(s,n)=>{s=String(s??'').replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'…':s};

export const NOTIFY_CATEGORIES=['new_order','cancel','reservation','kitchen','service','payment','marketing','ops'];
export const CATEGORY_LABELS={
 new_order:['🆕 新订单','🆕 New orders'],cancel:['🚫 取消审批','🚫 Cancellations'],
 reservation:['📅 预约','📅 Reservations'],kitchen:['🍳 备餐','🍳 Kitchen'],
 service:['🍽️ 上桌/清台','🍽️ Service'],payment:['💰 收款/差额','💰 Payments'],
 marketing:['📣 营销/优惠券','📣 Marketing'],ops:['🛑 暂停/日结/超时','🛑 Ops & daily']};

/* 路由表：roles=新推责任角色；editOnly=只合并更新其已有消息（无则不发，避免刷屏）；
   fresh=必须新消息提醒；must=必达（忽略个人开关）。 */
export const EVENT_ROUTES={
 order:{
  submitted:{roles:['manager','cashier','cashier_waiter'],cat:'new_order',fresh:true},
  overdue:{roles:['manager'],cat:'ops',fresh:true},
  overdue_escalated:{roles:['owner'],cat:'ops',fresh:true},
  reviewed:{roles:['cashier','cashier_waiter'],editOnly:['manager'],cat:'payment'},
  preparing:{roles:['kitchen'],editOnly:['manager','cashier','cashier_waiter'],cat:'kitchen'},
  ready:{roles:['waiter','cashier_waiter'],editOnly:['manager','kitchen'],cat:'service'},
  dispatch:{roles:['waiter','cashier_waiter'],editOnly:['manager','cashier'],cat:'service'},
  deliver:{roles:['cashier','cashier_waiter'],editOnly:['manager','waiter'],cat:'payment'},
  collected:{editOnly:['manager','cashier','cashier_waiter','waiter'],cat:'payment'},
  completed:{editOnly:['manager','cashier','cashier_waiter','waiter','kitchen'],cat:'service'},
  cancelled:{roles:['kitchen'],editOnly:['manager','cashier','cashier_waiter','waiter'],cat:'cancel',fresh:true},
  rejected:{editOnly:['manager','cashier','cashier_waiter'],cat:'cancel'},
  cancel_requested:{roles:['owner','manager'],cat:'cancel',fresh:true,must:true},
  cancel_approved:{roles:['kitchen'],editOnly:['owner','manager','cashier','cashier_waiter','waiter'],cat:'cancel',fresh:true,must:true},
  cancel_rejected:{editOnly:['owner','manager','cashier','cashier_waiter','waiter','kitchen'],cat:'cancel',must:true},
  accept_fee:{roles:['cashier','cashier_waiter'],editOnly:['manager'],cat:'payment'},
  decline_fee:{editOnly:['manager','cashier','cashier_waiter'],cat:'cancel'},
  sandbox_confirmed:{roles:['owner','manager'],cat:'payment',fresh:true}
 },
 reservation:{
  submitted:{roles:['manager'],cat:'reservation',fresh:true},
  overdue:{roles:['manager'],cat:'ops',fresh:true},
  overdue_escalated:{roles:['owner'],cat:'ops',fresh:true},
  reviewed:{editOnly:['manager','waiter','cashier_waiter'],cat:'reservation'},
  completed:{editOnly:['manager'],cat:'reservation'},
  cancelled:{editOnly:['manager','waiter','cashier_waiter'],cat:'reservation'},
  rejected:{editOnly:['manager'],cat:'reservation'},
  cancel_requested:{roles:['owner','manager'],cat:'cancel',fresh:true,must:true},
  cancel_approved:{editOnly:['owner','manager','waiter','cashier_waiter'],cat:'cancel',must:true},
  cancel_rejected:{editOnly:['owner','manager'],cat:'cancel',must:true}
 },
 ticket:{
  difference:{roles:['owner','manager'],cat:'payment',fresh:true},
  refunded:{roles:['owner','manager'],cat:'payment',fresh:true},
  corrected:{editOnly:['owner','manager'],cat:'payment'}
 },
 settings:{paused_changed:{roles:['owner','manager'],cat:'ops',fresh:true}},
 table:{clear_needed:{roles:['waiter','cashier_waiter'],cat:'service',fresh:true},
  cleared:{editOnly:['manager','waiter','cashier_waiter'],cat:'service'}},
 campaign:{
  published:{roles:['marketing'],cat:'marketing',fresh:true},
  publish_failed:{roles:['marketing'],cat:'marketing',fresh:true}
 },
 coupon_day:{summary:{roles:['marketing'],cat:'marketing',fresh:true}},
 settlement_day:{summary:{roles:['owner'],cat:'ops',fresh:true}}
};

/* ---- 偏好存储：operation_staff.prefs_json {lang,off[]}，运行时幂等补列（沿用 cancel_requests 先例） ---- */
const ensured=new WeakSet();
export async function ensureNotifySchema(e){
 if(!e?.DB||ensured.has(e.DB))return;
 const cols=await e.DB.prepare("SELECT name FROM pragma_table_info('operation_staff')").all();
 if(!(cols.results||[]).some(c=>c.name==='prefs_json'))
  await e.DB.prepare("ALTER TABLE operation_staff ADD COLUMN prefs_json TEXT").run();
 ensured.add(e.DB);
}
export function parsePrefs(raw){
 let p={};try{p=JSON.parse(raw||'{}')||{}}catch{}
 return {lang:p.lang==='en'?'en':'zh',
  off:Array.isArray(p.off)?p.off.filter(c=>NOTIFY_CATEGORIES.includes(c)):[]};
}
export async function staffPrefs(e,userId){
 await ensureNotifySchema(e);
 const row=await e.DB.prepare('SELECT subscribed,prefs_json FROM operation_staff WHERE user_id=?').bind(String(userId)).first();
 /* 责任角色默认开启（绑定即接收本职通知），显式关闭才停；取消审批必达另行处理。 */
 return {subscribed:row?row.subscribed===1:true,...parsePrefs(row?.prefs_json)};
}
export async function savePrefs(e,userId,patch){
 const cur=await staffPrefs(e,userId);
 const next={lang:patch.lang==='en'||patch.lang==='zh'?patch.lang:cur.lang,
  off:Array.isArray(patch.off)?patch.off.filter(c=>NOTIFY_CATEGORIES.includes(c)):cur.off};
 const subscribed=typeof patch.subscribed==='boolean'?patch.subscribed:cur.subscribed;
 await e.DB.prepare(`INSERT INTO operation_staff(user_id,subscribed,created_at,prefs_json) VALUES (?,?,?,?)
  ON CONFLICT(user_id) DO UPDATE SET subscribed=excluded.subscribed,prefs_json=excluded.prefs_json`)
  .bind(String(userId),subscribed?1:0,now(),JSON.stringify(next)).run();
 return {subscribed,...next};
}
export async function alertEnabled(e,user){
 if(!permitted(user,'alerts'))return false;
 return (await staffPrefs(e,user.id)).subscribed;
}
const wants=(prefs,route)=>route.must||(prefs.subscribed&&!prefs.off.includes(route.cat));

/* ---- 模板 ---- */
const T={
 zh:{dinein:'堂食',pickup:'自提',delivery:'配送',table:t=>t+'桌',total:'合计',note:'备注',
  stage:'当前阶段',applied:'申请',guests:'位',atRestaurant:'到店付款',unpaid:'待收款',paid:'已收款',
  trial:'试运营',live:'正式',diff:'差额',ticket:'小票',orders:'订单',net:'净收',open:'待收',
  redeemed:'核销',discount:'优惠',paused:'已暂停接单',resumed:'已恢复接单',stopCooking:'请停做',
  clearTable:'请清台',feeConfirm:'顾客已确认运费',simulated:'模拟确认，未收款'},
 en:{dinein:'Dine-in',pickup:'Pickup',delivery:'Delivery',table:t=>'Table '+t,total:'Total',note:'Note',
  stage:'Stage',applied:'Requested',guests:'guests',atRestaurant:'Pay at restaurant',unpaid:'Unpaid',paid:'Paid',
  trial:'Trial',live:'Live',diff:'Difference',ticket:'Ticket',orders:'Orders',net:'Net',open:'Open',
  redeemed:'Redeemed',discount:'Discount',paused:'Ordering paused',resumed:'Ordering resumed',stopCooking:'Stop preparing',
  clearTable:'Clear table',feeConfirm:'Fee confirmed by guest',simulated:'Simulated, not collected'}
};
const TITLES={
 order:{submitted:['🆕 新订单','🆕 New order'],overdue:['📋 待核超时','📋 Review overdue'],
  overdue_escalated:['⏰ 待核超时升级','⏰ Review overdue · escalated'],
  reviewed:['📋 待录 POS','📋 Enter POS'],preparing:['🍳 待备餐','🍳 Preparing'],
  ready:['🔔 已备妥待上桌','🔔 Ready to serve'],dispatch:['🔔 配送中','🔔 On the way'],
  deliver:['🍽️ 已上桌','🍽️ Served'],collected:['💰 已收款','💰 Paid'],
  completed:['🎉 订单完成','🎉 Order completed'],cancelled:['🚫 订单已取消','🚫 Order cancelled'],
  rejected:['↩️ 未接受订单','↩️ Order declined'],cancel_requested:['🚫 取消申请 · 待审批','🚫 Cancellation · approval needed'],
  cancel_approved:['✅ 取消已同意','✅ Cancellation approved'],cancel_rejected:['↩️ 取消已拒绝','↩️ Cancellation declined'],
  accept_fee:['💰 运费已确认','💰 Fee confirmed'],decline_fee:['🚫 顾客拒绝运费 · 已撤单','🚫 Fee declined · cancelled'],
  sandbox_confirmed:['💰 USDT 模拟到账','💰 USDT sandbox confirmed']},
 reservation:{submitted:['📅 新预约','📅 New reservation'],overdue:['📅 预约待核超时','📅 Booking overdue'],
  overdue_escalated:['⏰ 预约待核超时升级','⏰ Booking overdue · escalated'],
  reviewed:['✅ 预约确认','✅ Booking confirmed'],completed:['🎉 预约完成','🎉 Booking completed'],
  cancelled:['🚫 预约已取消','🚫 Booking cancelled'],rejected:['❌ 预约婉拒','❌ Booking declined'],
  cancel_requested:['🚫 预约取消申请 · 待审批','🚫 Booking cancellation · approval needed'],
  cancel_approved:['✅ 预约取消已同意','✅ Booking cancellation approved'],
  cancel_rejected:['↩️ 预约取消已拒绝','↩️ Booking cancellation declined']},
 ticket:{difference:['⚠️ 收款差额','⚠️ Payment difference'],refunded:['💰 已退款','💰 Refunded'],
  corrected:['⚠️ 差额已更正','⚠️ Difference corrected']},
 settings:{paused_changed:['🛑 暂停接单变更','🛑 Ordering pause changed']},
 table:{clear_needed:['🧹 待清台','🧹 Clear table'],cleared:['🧹 已清台','🧹 Table cleared']},
 campaign:{published:['📣 营销已发布','📣 Campaign published'],publish_failed:['📣 营销发布待核查','📣 Publish needs review']},
 coupon_day:{summary:['🎟️ 优惠券核销日汇总','🎟️ Coupon daily summary']},
 settlement_day:{summary:['📊 日结汇总','📊 Daily settlement']}
};
const STAGES={submitted:['待核单','Pending review'],reviewed:['已核单','Reviewed'],preparing:['备餐中','Preparing'],
 ready:['已备妥','Ready'],completed:['已完成','Completed'],cancelled:['已取消','Cancelled'],rejected:['未接受','Declined']};
const BTN={zh:{review:'打开核单',order:'查看订单',table:'查看桌台',approve:'同意取消',decline:'拒绝',
  reservations:'打开预约',settlement:'打开日结',settings:'营业设置',marketing:'营销中心',kitchen:'厨房屏'},
 en:{review:'Review order',order:'View order',table:'Tables',approve:'Approve',decline:'Decline',
  reservations:'Reservations',settlement:'Settlement',settings:'Settings',marketing:'Marketing',kitchen:'Kitchen'}};

function itemsLine(items,lang){
 const list=(Array.isArray(items)?items:[]).map(x=>
  clip(lang==='zh'?(x.nameZh||x.name):(x.name||x.nameZh),24)+' ×'+Number(x.qty||1));
 return clip(list.join(lang==='zh'?' · ':' · '),110);
}
/* 构建一条通知的正文与按钮。data 为事件上下文（订单/预约/小票等行），role 决定是否含金额。 */
export function buildNotice(type,event,data,role,lang,site){
 const L=T[lang]||T.zh,B=BTN[lang]||BTN.zh,li=lang==='en'?1:0;
 const title=(TITLES[type]?.[event]||['🔔 HU PAN','🔔 HU PAN'])[li];
 const noMoney=role==='kitchen';
 let head=title,lines=[],buttons=[];
 const btn=(text,url)=>({text,url});
 if(type==='order'){
  const o=data,channel=o.table_id?L.table(o.table_id):(L[o.fulfil]||o.fulfil);
  head=title+' · '+channel+(o.fulfil==='dinein'&&o.table_id?'':'');
  lines.push(o.id+' · '+dubaiTime(o.created_at)+(o.mode==='trial'?' · '+L.trial:''));
  const items=itemsLine(o.items,lang);if(items)lines.push(items);
  if(!noMoney)lines.push(L.total+' '+aed(o.total_fils)+' · '+(o.payment_status==='collected'?L.paid:
    event==='sandbox_confirmed'?L.simulated:L.unpaid+' · '+L.atRestaurant));
  if(event==='sandbox_confirmed'&&o.sandbox)lines.push(o.sandbox);
  if(event==='cancel_requested'){
   lines.push(L.stage+'：'+(STAGES[o.status]?.[li]||o.status)+' · '+L.applied+' '+dubaiTime(o.cancel_requested_at||now()));
   if(o.cancel_reason)lines.push(L.note+'：'+clip(o.cancel_reason,60));
  }else if(event==='cancel_approved'||event==='cancelled'){
   if(role==='kitchen')lines.push('🛑 '+L.stopCooking);
  }else if(event==='completed'&&o.fulfil==='dinein'&&o.table_id){
   lines.push('🧹 '+L.clearTable+' · '+L.table(o.table_id));
  }else if(event==='accept_fee')lines.push(L.feeConfirm);
  else if(o.notes&&['submitted','preparing'].includes(event))lines.push(L.note+'：'+clip(o.notes,60));
  const orderUrl=site+'/operations?order='+encodeURIComponent(o.id);
  if(event==='cancel_requested'&&['owner','manager'].includes(role)){
   buttons=[[{text:'✅ '+B.approve,callback_data:'hp_cx:a:order:'+o.id},
             {text:'↩️ '+B.decline,callback_data:'hp_cx:r:order:'+o.id}],
            [btn(B.order,orderUrl)]];
  }else if(event==='preparing'&&role==='kitchen')buttons=[[btn(B.kitchen,orderUrl)]];
  else if(o.table_id)buttons=[[btn(event==='submitted'?B.review:B.order,orderUrl),btn(B.table,site+'/tables')]];
  else buttons=[[btn(event==='submitted'?B.review:B.order,orderUrl)]];
 }else if(type==='reservation'){
  const r=data;
  head=title+' · '+r.date+' '+r.time;
  lines.push(r.id+' · '+r.guests+' '+L.guests+(r.table_id?' · '+L.table(r.table_id):'')+(r.mode==='trial'?' · '+L.trial:''));
  if(r.occasion)lines.push(clip(r.occasion,40));
  if(event==='cancel_requested'){
   lines.push(L.stage+'：'+(STAGES[r.status]?.[li]||r.status)+' · '+L.applied+' '+dubaiTime(r.cancel_requested_at||now()));
   if(r.cancel_reason)lines.push(L.note+'：'+clip(r.cancel_reason,60));
  }
  if(event==='cancel_requested'&&['owner','manager'].includes(role)){
   buttons=[[{text:'✅ '+B.approve,callback_data:'hp_cx:a:reservation:'+r.id},
             {text:'↩️ '+B.decline,callback_data:'hp_cx:r:reservation:'+r.id}],
            [btn(B.reservations,site+'/reservations')]];
  }else buttons=[[btn(B.reservations,site+'/reservations')]];
 }else if(type==='ticket'){
  const t=data;
  head=title+' · '+t.service_day;
  lines.push(L.ticket+' '+t.ticket_no+' · '+t.method+' · '+aed(t.amount_fils));
  if(event==='difference')lines.push(L.diff+' '+aed(Math.abs(t.difference_fils))+(t.difference_fils<0?' −':'+'));
  if(t.order_ids?.length)lines.push(clip(t.order_ids.join(' · '),90));
  buttons=[[btn(B.settlement,site+'/settlement')]];
 }else if(type==='settings'){
  lines.push(data.paused?'🛑 '+L.paused:'✅ '+L.resumed);
  lines.push(dubaiDay(now())+' '+dubaiTime(now())+' Dubai');
  buttons=[[btn(B.settings,site+'/launch#settings')]];
 }else if(type==='table'){
  head=title+' · '+L.table(data.id);
  lines.push(dubaiTime(now())+' Dubai');
  buttons=[[btn(B.table,site+'/tables')]];
 }else if(type==='campaign'){
  lines.push(clip(data.title,80));
  if(event==='publish_failed')lines.push(lang==='zh'?'频道送达未确认，请先核查频道再决定是否重发。':'Delivery unconfirmed; check the channel before retrying.');
  buttons=[[btn(B.marketing,site+'/marketing')]];
 }else if(type==='coupon_day'){
  head=title+' · '+data.day;
  lines.push(L.redeemed+' '+data.count+' · '+L.discount+' '+aed(data.discount_fils));
  if(data.codes?.length)lines.push(clip(data.codes.join(' · '),90));
  buttons=[[btn(B.marketing,site+'/marketing')]];
 }else if(type==='settlement_day'){
  head=title+' · '+data.day;
  lines.push(L.orders+' '+data.orders+' · '+L.net+' '+aed(data.net_fils));
  lines.push(L.open+' '+aed(data.open_fils)+(data.differences?' · ⚠️ '+L.diff+' '+data.differences:''));
  buttons=[[btn(B.settlement,site+'/settlement')]];
 }
 const text=[head,SEP,...lines.slice(0,5)].join('\n');
 return {text,reply_markup:{inline_keyboard:buttons.slice(0,3)}};
}

/* 顾客端通知同排版（双语标题、正文关键字段、直达我的订单/预约）。 */
export function guestNotice(kind,event,data,site){
 const title=(TITLES[kind]?.[event]||['🔔 HU PAN','🔔 HU PAN']);
 const lines=[];
 if(kind==='order'){
  const o=data;
  lines.push(o.id+' · '+(o.table_id?'Table '+o.table_id+'桌':o.fulfil)+' · '+o.preferred_time);
  const items=itemsLine(o.items,'zh');if(items)lines.push(items);
  lines.push('合计 Total '+aed(o.total_fils)+(o.confirmFee?' · 请确认运费 / Confirm delivery fee':''));
  if(o.staff_note)lines.push(clip(o.staff_note,90));
  return {text:[title[0]+' / '+title[1].replace(/^\S+\s/,''),SEP,...lines.slice(0,5)].join('\n'),
   reply_markup:{inline_keyboard:[[{text:'我的订单 / My orders',url:site+'/?view=orders'}]]}};
 }
 const r=data;
 lines.push(r.id+' · '+r.date+' '+r.time+' · '+r.guests+' 位 guests'+(r.table_id?' · Table '+r.table_id+'桌':''));
 if(r.staff_note)lines.push(clip(r.staff_note,90));
 return {text:[title[0]+' / '+title[1].replace(/^\S+\s/,''),SEP,...lines.slice(0,5)].join('\n'),
  reply_markup:{inline_keyboard:[[{text:'打开湖畔 / Open Hu Pan',url:site}]]}};
}

/* ---- 事件上下文装载（只取通知所需字段，不含顾客 PII） ---- */
async function loadContext(e,type,id,event,extra){
 if(type==='order'){
  const o=await e.DB.prepare(`SELECT id,fulfil,preferred_time,items_json,total_fils,payment_status,mode,table_id,status,notes,created_at,staff_note FROM guest_orders WHERE id=?`).bind(id).first();
  if(!o)return null;
  o.items=JSON.parse(o.items_json||'[]');
  if(event==='cancel_requested'){
   const c=await e.DB.prepare("SELECT requested_at,reason FROM cancel_requests WHERE entity_type='order' AND entity_id=?").bind(id).first().catch(()=>null);
   o.cancel_requested_at=c?.requested_at;o.cancel_reason=c?.reason||'';
  }
  if(event==='sandbox_confirmed'){
   const inv=await e.DB.prepare("SELECT amount_usdt_cents,receipt FROM sandbox_payments WHERE order_id=? AND state='simulated_confirmed' LIMIT 1").bind(id).first().catch(()=>null);
   if(inv)o.sandbox=(inv.amount_usdt_cents/100).toFixed(2)+' USDT · '+inv.receipt;
  }
  return o;
 }
 if(type==='reservation'){
  const r=await e.DB.prepare('SELECT id,date,time,guests,occasion,mode,status,table_id,staff_note FROM guest_reservations WHERE id=?').bind(id).first();
  if(!r)return null;
  if(event==='cancel_requested'){
   const c=await e.DB.prepare("SELECT requested_at,reason FROM cancel_requests WHERE entity_type='reservation' AND entity_id=?").bind(id).first().catch(()=>null);
   r.cancel_requested_at=c?.requested_at;r.cancel_reason=c?.reason||'';
  }
  return r;
 }
 if(type==='ticket'){
  const t=await e.DB.prepare('SELECT id,ticket_no,method,amount_fils,difference_fils,service_day,allocations FROM settlement_tickets WHERE id=?').bind(id).first();
  if(!t)return null;
  try{t.order_ids=JSON.parse(t.allocations||'[]').map(a=>a.order_id)}catch{t.order_ids=[]}
  return t;
 }
 return extra||{id};
}

/* ---- 厨房档口分发（Agent C / C06）：按 D 档口映射（草案 STATION_DRAFT_MAP + kitchen_station_map 覆盖）
   把订单菜品分类归到档口，只推本档口厨房；未映射分类归「待分配」（station='' 的厨房）。
   过滤后无人可达时回退全部厨房，事件不丢失。厨房只收到本档口任务，不含金额与顾客联系方式。 ---- */
const GROUP_BY_ID=new Map(menu2026.map(p=>[p.id,p.group]));
export async function kitchenStationsFor(e,items){
 const overrides={};
 try{const rows=await e.DB.prepare('SELECT category,station FROM kitchen_station_map').all();
  for(const r of rows.results||[])overrides[r.category]=r.station}catch{}
 const map={...STATION_DRAFT_MAP,...overrides};
 const stations=new Set();let unassigned=false;
 for(const item of Array.isArray(items)?items:[]){
  const station=map[GROUP_BY_ID.get(item?.id)];
  if(station)stations.add(station);else unassigned=true;
 }
 return {stations,unassigned};
}
async function filterKitchenByStation(e,list,data){
 if(!data||!Array.isArray(data.items)||!list.some(r=>r.role==='kitchen'))return list;
 const {stations,unassigned}=await kitchenStationsFor(e,data.items);
 if(!stations.size&&!unassigned)return list;
 const kept=list.filter(r=>r.role!=='kitchen'||stations.has(r.station)||(unassigned&&!r.station));
 return kept.some(r=>r.role==='kitchen')?kept:list;
}

/* ---- 分发 ---- */
async function recipientsFor(e,route,data){
 await ensureNotifySchema(e);
 await ensureAccessSchema(e).catch(()=>{});
 const rows=await e.DB.prepare(`SELECT m.user_id,m.role,s.subscribed,s.prefs_json,p.station FROM staff_members m
  LEFT JOIN operation_staff s ON s.user_id=m.user_id
  LEFT JOIN staff_access_profiles p ON p.user_id=m.user_id WHERE m.enabled=1 LIMIT 100`).all();
 const all=(rows.results||[]).map(r=>({id:String(r.user_id),role:r.role,station:r.station||'',
  prefs:{subscribed:r.subscribed==null?true:r.subscribed===1,...parsePrefs(r.prefs_json)}}));
 const pick=roles=>all.filter(r=>roles.includes(r.role)&&wants(r.prefs,route));
 let fresh=pick(route.roles||[]);
 /* 责任角色无人接收时兜底店长→老板（营销兜底老板），事件不丢失。 */
 if((route.roles||[]).length&&!fresh.length)
  fresh=pick(route.roles.includes('marketing')?['owner']:['manager','owner']);
 fresh=await filterKitchenByStation(e,fresh,data);
 let editOnly=pick(route.editOnly||[]).filter(r=>!fresh.some(f=>f.id===r.id));
 /* 纯合并事件无人接收时兜底店长/老板（其原消息可能来自兜底新推）。 */
 if(!fresh.length&&!editOnly.length&&(route.editOnly||[]).length)
  editOnly=pick(['manager','owner']);
 editOnly=await filterKitchenByStation(e,editOnly,data);
 return {fresh,editOnly};
}

async function deliver(e,ctx,row,type,id,event,route,data,editOnly){
 const ts=now();
 const ins=await e.DB.prepare(`INSERT OR IGNORE INTO staff_notification_log
  (recipient_id,entity_type,entity_id,event_state,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
  .bind(row.id,type,id,event,ts,ts).run();
 if(ins.meta?.changes!==1)return; /* 同事件已处理过，幂等 */
 const claim=await e.DB.prepare(`UPDATE staff_notification_log SET delivery_state='sending',updated_at=?
  WHERE recipient_id=? AND entity_type=? AND entity_id=? AND event_state=? AND delivery_state='pending'`)
  .bind(ts,row.id,type,id,event).run();
 if(claim.meta?.changes!==1)return;
 const finish=async(state,messageId)=>e.DB.prepare(`UPDATE staff_notification_log
  SET delivery_state=?,telegram_message_id=?,updated_at=? WHERE recipient_id=? AND entity_type=? AND entity_id=? AND event_state=?`)
  .bind(state,messageId||null,now(),row.id,type,id,event).run();
 /* 合并：找该接收人对同一实体的上一条已送达消息。 */
 const prior=await e.DB.prepare(`SELECT telegram_message_id FROM staff_notification_log
  WHERE recipient_id=? AND entity_type=? AND entity_id=? AND event_state<>?
   AND delivery_state IN ('sent','edited') AND telegram_message_id IS NOT NULL
  ORDER BY updated_at DESC LIMIT 1`).bind(row.id,type,id,event).first();
 const notice=buildNotice(type,event,data,row.role,row.prefs.lang,ctx.SITE);
 const chatId=Number(row.id);
 try{
  if(prior?.telegram_message_id&&(!route.fresh||editOnly)){
   const edited=await ctx.tg(e,'editMessageText',{chat_id:chatId,message_id:prior.telegram_message_id,
    text:notice.text,reply_markup:notice.reply_markup,link_preview_options:{is_disabled:true}});
   if(edited){await finish('edited',prior.telegram_message_id);return}
   /* 原消息不可编辑（太旧/已删）→ 落到新发并引用。 */
  }
  if(editOnly&&!prior?.telegram_message_id){await finish('skipped',null);return}
  const sent=await ctx.tg(e,'sendMessage',{chat_id:chatId,text:notice.text,
   reply_markup:notice.reply_markup,link_preview_options:{is_disabled:true},
   ...(prior?.telegram_message_id?{reply_parameters:{message_id:prior.telegram_message_id,allow_sending_without_reply:true}}:{})});
  await finish(sent?.message_id?'sent':'unconfirmed',sent?.message_id||null);
 }catch{await finish('unconfirmed',null)}
}

export async function queueAlert(e,ctx,type,id,event,extra){
 const route=EVENT_ROUTES[type]?.[event];
 if(!route||!ctx?.tg||!e?.DB)return;
 try{
  const data=await loadContext(e,type,id,event,extra);
  if(!data)return;
  const {fresh,editOnly}=await recipientsFor(e,route,data);
  const jobs=[...fresh.map(r=>deliver(e,ctx,r,type,id,event,route,data,false)),
              ...editOnly.map(r=>deliver(e,ctx,r,type,id,event,route,data,true))];
  if(jobs.length){const all=Promise.allSettled(jobs);if(ctx.waitUntil)ctx.waitUntil(all);else await all}
 }catch{/* 通知失败绝不阻断下单/状态保存 */}
}

/* ---- 定时：超时升级 + 日结/券核销日汇总（迪拜日，次日 00:05 后发昨日） ---- */
export async function overdueAlerts(e,ctx){
 if(!e.DB||!e.TELEGRAM_BOT_TOKEN)return;
 for(const [type,table] of [['order','guest_orders'],['reservation','guest_reservations']]){
  const {results}=await e.DB.prepare(`SELECT id FROM ${table} AS q WHERE mode='live'
   AND status='submitted' AND created_at<=?
   AND NOT EXISTS(SELECT 1 FROM staff_notification_log n WHERE n.entity_type=?
    AND n.entity_id=q.id AND n.event_state='overdue')
   ORDER BY created_at LIMIT 10`).bind(Date.now()-600000,type).all();
  for(const row of results)await queueAlert(e,ctx,type,row.id,'overdue');
 }
 /* 升级：已发 10 分钟超时提醒、再过 10 分钟仍未核单 → 升级老板（每单只升一次，靠日志去重）。 */
 for(const [type,table] of [['order','guest_orders'],['reservation','guest_reservations']]){
  const {results}=await e.DB.prepare(`SELECT id FROM ${table} AS q WHERE mode='live'
   AND status='submitted' AND created_at<=?
   AND EXISTS(SELECT 1 FROM staff_notification_log n WHERE n.entity_type=?
    AND n.entity_id=q.id AND n.event_state='overdue')
   AND NOT EXISTS(SELECT 1 FROM staff_notification_log n WHERE n.entity_type=?
    AND n.entity_id=q.id AND n.event_state='overdue_escalated')
   ORDER BY created_at LIMIT 10`).bind(Date.now()-1200000,type,type).all();
  for(const row of results)await queueAlert(e,ctx,type,row.id,'overdue_escalated');
 }
 await dailySummaries(e,ctx).catch(()=>{});
}
export async function dailySummaries(e,ctx,day){
 const target=day||dubaiDay(Date.now()-86400000);
 /* 日结：昨日有订单或小票才发，避免空日刷屏；entity_id=日期保证只发一次。 */
 const t=await e.DB.prepare(`SELECT COUNT(*) AS tickets,
   COALESCE(SUM(CASE WHEN difference_fils=0 THEN amount_fils ELSE 0 END),0) AS received,
   COALESCE(SUM(CASE WHEN difference_fils<>0 THEN 1 ELSE 0 END),0) AS differences
  FROM settlement_tickets WHERE mode='live' AND superseded=0 AND service_day=?`).bind(target).first().catch(()=>null);
 const refunds=await e.DB.prepare(`SELECT COALESCE(SUM(t.amount_fils),0) AS amount FROM settlement_refunds r
  JOIN settlement_tickets t ON t.id=r.ticket_id WHERE r.service_day=?`).bind(target).first().catch(()=>null);
 const orders=await e.DB.prepare(`SELECT COUNT(*) AS n,
   COALESCE(SUM(CASE WHEN status IN ('preparing','ready') THEN total_fils ELSE 0 END),0) AS open_fils
  FROM guest_orders WHERE mode='live' AND service_day=? AND status NOT IN ('cancelled','rejected')`)
  .bind(target).first().catch(()=>null);
 if(t&&(t.tickets||orders?.n))
  await queueAlert(e,ctx,'settlement_day',target,'summary',
   {day:target,orders:orders?.n||0,net_fils:(t.received||0)-(refunds?.amount||0),
    open_fils:orders?.open_fils||0,differences:t.differences||0});
 const coupons=await e.DB.prepare(`SELECT COUNT(*) AS n,COALESCE(SUM(discount_fils),0) AS discount,
   GROUP_CONCAT(DISTINCT coupon_code) AS codes FROM guest_orders
  WHERE mode='live' AND service_day=? AND coupon_code IS NOT NULL AND status NOT IN ('cancelled','rejected')`)
  .bind(target).first().catch(()=>null);
 if(coupons?.n)
  await queueAlert(e,ctx,'coupon_day',target,'summary',
   {day:target,count:coupons.n,discount_fils:coupons.discount,codes:String(coupons.codes||'').split(',').filter(Boolean)});
}

/* ---- Bot 偏好面板（/alerts）与回调 ---- */
export function prefsKeyboard(prefs,lang){
 const li=lang==='en'?1:0,rows=[];
 for(let i=0;i<NOTIFY_CATEGORIES.length;i+=2){
  rows.push(NOTIFY_CATEGORIES.slice(i,i+2).map(c=>({
   text:(prefs.off.includes(c)?'⬜ ':'✅ ')+CATEGORY_LABELS[c][li],callback_data:'hp_pref:'+c})));
 }
 rows.push([{text:(prefs.subscribed?'✅ ':'⬜ ')+(lang==='en'?'All alerts':'全部通知'),callback_data:'hp_pref:__all'},
            {text:'🌐 '+(lang==='en'?'中文':'English'),callback_data:'hp_pref:__lang'}]);
 return {inline_keyboard:rows};
}
export function prefsText(role,lang){
 return lang==='en'
  ?'🔔 Alert preferences · role: '+role+'\n'+SEP+'\nOnly events for your role are sent. Cancellation approvals for owner/manager always arrive.'
  :'🔔 通知偏好 · 角色：'+role+'\n'+SEP+'\n只推送你角色负责的事件；老板/店长取消审批必达。点按切换分类与语言。';
}
export async function handlePrefCallback(e,ctx,cb){
 const m=String(cb.data||'').match(/^hp_pref:([a-z_]+)$/);if(!m)return false;
 const member=await e.DB.prepare('SELECT role FROM staff_members WHERE user_id=? AND enabled=1')
  .bind(String(cb.from?.id)).first().catch(()=>null);
 if(!member){await ctx.tg(e,'answerCallbackQuery',{callback_query_id:cb.id,text:'No staff access / 无员工权限'});return true}
 const cur=await staffPrefs(e,cb.from.id),key=m[1];
 let next=cur;
 if(key==='__all')next=await savePrefs(e,cb.from.id,{subscribed:!cur.subscribed});
 else if(key==='__lang')next=await savePrefs(e,cb.from.id,{lang:cur.lang==='en'?'zh':'en'});
 else if(NOTIFY_CATEGORIES.includes(key)){
  const off=cur.off.includes(key)?cur.off.filter(c=>c!==key):[...cur.off,key];
  next=await savePrefs(e,cb.from.id,{off});
 }
 await ctx.tg(e,'answerCallbackQuery',{callback_query_id:cb.id,text:next.lang==='en'?'Saved':'已保存'});
 if(cb.message?.chat?.id&&cb.message?.message_id)
  await ctx.tg(e,'editMessageText',{chat_id:cb.message.chat.id,message_id:cb.message.message_id,
   text:prefsText(member.role,next.lang),reply_markup:prefsKeyboard(next,next.lang)});
 return true;
}
