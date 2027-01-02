import {settings} from './launch.js';
import {submit,guestOrder,visibleOrder,changeOrder,ensureCancelTable,assignPosSuggestions,reviewCollect} from './service.js';
import {collectTicket,otherMethodEnabled} from './settlement.js';
import {scheduleApi,currentServiceDay,dubaiNow} from './schedule.js';
import {alertEnabled,queueAlert,staffPrefs,savePrefs,NOTIFY_CATEGORIES,CATEGORY_LABELS,buildNotice} from './notifications.js';
import {catalog} from './catalog.js';
import {permitted} from './staff.js';
import {logAudit} from './audit.js';
import {pricingConfig,savePricingConfig,sanitizePricing} from './pricing.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idOk=x=>typeof x==='string'&&UUID.test(x);
const str=(x,max)=>typeof x==='string'?x.trim().slice(0,max):'';
const sources=['telegram_direct','telegram_bot','whatsapp','web'];
const events=['visit','menu','cart','checkout','concierge','reserve'];
const now=()=>Date.now();
function meta(x){return {source:sources.includes(x.source)?x.source:'web',campaign:idOk(x.campaign)?x.campaign:null,sid:idOk(x.sid)?x.sid:null}}
function contact(x){const name=str(x.name,120),phone=str(x.phone,40);return name&&/^[+0-9 ()\-.]{5,40}$/.test(phone)&&phone.replace(/\D/g,'').length>=6?{name,phone}:null}
function quoteItems(raw,available=catalog,fulfil=null){if(!Array.isArray(raw)||raw.length===0||raw.length>available.length)return null;let count=0;const seen=new Set(),items=[];for(const x of raw){const product=available.find(p=>p.id===x?.id);if(!product||product.inquiry||!Number.isSafeInteger(product.priceFils)||product.priceFils<=0||product.active===false||(fulfil&&product[fulfil]===false)||(product.stock!==undefined&&product.stock!==null&&x.qty>product.stock)||seen.has(x.id)||!Number.isInteger(x.qty)||x.qty<1||x.qty>30)return null;seen.add(x.id);count+=x.qty;items.push({id:product.id,name:product.name,nameZh:product.nameZh,priceFils:product.priceFils,qty:x.qty,note:str(x.note,300),lineFils:x.qty*product.priceFils})}return count<=80?items:null}
const toOrder=o=>({...o,items:JSON.parse(o.items_json||'[]'),items_json:undefined,client_key:undefined});
const toReservation=r=>({...r,preorder:JSON.parse(r.preorder_json||'[]'),preorder_json:undefined,client_key:undefined});
function customerReservation(r){const {id,date,time,guests,occasion,status,created_at,updated_at,staff_note,mode,table_id,cancel_requested_at}=r;return {id,date,time,guests,occasion,status,cancel_requested_at:cancel_requested_at||null,created_at,updated_at,staff_note,mode,table_id,preorder:JSON.parse(r.preorder_json||'[]')}}
async function body(r){try{if(Number(r.headers.get('content-length')||0)>20000)return null;const x=await r.text();return x.length<20000?JSON.parse(x):null}catch{return null}}
async function putFunnel(e,m,event){if(m.sid)await e.DB.prepare('INSERT OR IGNORE INTO funnel_sessions(session_id,event,source,campaign,created_at) VALUES (?,?,?,?,?)').bind(m.sid,event,m.source,m.campaign,now()).run()}
async function addEvent(e,type,id,status,actor,note,extra={}){
 await logAudit(e,{actor,role:actor==='guest'?'guest':null,module:type,entityType:type,entityId:id,
  objectLabel:id,action:status,field:'status',source:'miniapp',note,...extra});
}
async function auditHistory(e,type,id){const result=await e.DB.prepare('SELECT state,actor,note,created_at FROM operation_events WHERE entity_type=? AND entity_id=? ORDER BY created_at').bind(type,id).all();return result.results||[]}

/* v56 老板/店长驾驶舱：近7日（迪拜日）净收/订单/客单/渠道/热销，仅 manager 返回。 */
async function dashboard(e,live){
 const mode=live?'live':'trial';
 const dayExpr="COALESCE(NULLIF(service_day,''),NULLIF(pickup_date,''),date(created_at/1000,'unixepoch','+4 hours'))";
 const since="date('now','+4 hours','-6 days')";
 const [orders,received,refunded,channels,items]=await Promise.all([
  e.DB.prepare(`SELECT ${dayExpr} AS day,COUNT(*) AS orders,COALESCE(SUM(total_fils),0) AS total_fils FROM guest_orders WHERE mode=? AND status NOT IN ('cancelled','rejected') AND ${dayExpr}>=${since} GROUP BY day`).bind(mode).all(),
  e.DB.prepare(`SELECT service_day AS day,COALESCE(SUM(amount_fils),0) AS fils FROM settlement_tickets WHERE mode=? AND superseded=0 AND difference_fils=0 AND service_day>=${since} GROUP BY service_day`).bind(mode).all(),
  e.DB.prepare(`SELECT r.service_day AS day,COALESCE(SUM(t.amount_fils),0) AS fils FROM settlement_refunds r JOIN settlement_tickets t ON t.id=r.ticket_id WHERE t.mode=? AND r.service_day>=${since} GROUP BY r.service_day`).bind(mode).all(),
  e.DB.prepare(`SELECT fulfil,COUNT(*) AS orders,COALESCE(SUM(total_fils),0) AS total_fils FROM guest_orders WHERE mode=? AND status NOT IN ('cancelled','rejected') AND ${dayExpr}>=${since} GROUP BY fulfil`).bind(mode).all(),
  e.DB.prepare(`SELECT items_json FROM guest_orders WHERE mode=? AND status NOT IN ('cancelled','rejected') AND ${dayExpr}>=${since} ORDER BY created_at DESC LIMIT 2000`).bind(mode).all()
 ]);
 const byDay={};const put=(rows,key)=>{for(const r of rows.results||[]){byDay[r.day]=byDay[r.day]||{day:r.day,orders:0,total_fils:0,net_fils:0};byDay[r.day][key]=Number(r[key==='net_fils'?'fils':key])||0}};
 put(orders,'orders');put(orders,'total_fils');
 for(const r of received.results||[]){byDay[r.day]=byDay[r.day]||{day:r.day,orders:0,total_fils:0,net_fils:0};byDay[r.day].net_fils+=Number(r.fils)||0}
 for(const r of refunded.results||[]){byDay[r.day]=byDay[r.day]||{day:r.day,orders:0,total_fils:0,net_fils:0};byDay[r.day].net_fils-=Number(r.fils)||0}
 const days=[];const today=new Date(Date.now()+4*3600000);
 for(let i=6;i>=0;i--){const d=new Date(today.getTime()-i*86400000).toISOString().slice(0,10);
  const row=byDay[d]||{day:d,orders:0,total_fils:0,net_fils:0};
  row.avg_fils=row.orders?Math.round(row.total_fils/row.orders):0;days.push(row)}
 const top={};
 for(const r of items.results||[]){let lines=[];try{lines=JSON.parse(r.items_json||'[]')}catch{}
  for(const x of lines){const name=x.nameZh||x.name||x.id;if(!name)continue;
   top[name]=top[name]||{name,nameEn:x.name||name,qty:0,fils:0};
   top[name].qty+=Number(x.qty)||0;top[name].fils+=Number(x.lineFils)||0}}
 return {mode,days,channels:(channels.results||[]).map(c=>({fulfil:c.fulfil,orders:Number(c.orders)||0,total_fils:Number(c.total_fils)||0})),
  top:Object.values(top).sort((a,b)=>b.qty-a.qty||b.fils-a.fils).slice(0,8)};
}

export async function operations(r,e,ctx){
 const {json,bad,session,staffSession,tg,SITE}=ctx,p=new URL(r.url).pathname;
 if(!e.DB)return bad('database_unavailable',503);
 if(r.method==='POST'&&r.headers.get('origin')!==SITE)return bad('origin',403);
 if(p==='/api/commerce/event'&&r.method==='POST'){
  const x=await body(r);if(!x||!events.includes(x.event)||!idOk(x.sid))return bad('invalid_event');
  await putFunnel(e,meta(x),x.event);return json({ok:true})
 }
 const isOps=p.startsWith('/api/operations/');
 const user=isOps?await staffSession(r,e):await session(r,e);
 if(!user)return bad(isOps?'staff_login_required':'telegram_login_required',401);
 if(p==='/api/commerce/reservations')return scheduleApi(r,e,ctx);
 if((p==='/api/commerce/orders'||p==='/api/operations/manual')&&r.method==='POST'){
  return submit(e,ctx,user,await body(r),{quoteItems,idOk,contact,meta,putFunnel},isOps)
 }
 if(p==='/api/commerce/accept-fee'&&r.method==='POST')return changeOrder(e,ctx,user,await body(r),true);
 if(p==='/api/commerce/my'&&r.method==='GET'){
  await ensureCancelTable(e);
  const [o,b]=await Promise.all([e.DB.prepare('SELECT guest_orders.*,(SELECT requested_at FROM cancel_requests WHERE entity_type=\'order\' AND entity_id=guest_orders.id) AS cancel_requested_at FROM guest_orders WHERE user_id=? AND ('+visibleOrder+" OR status IN ('completed','cancelled','rejected')) ORDER BY created_at DESC LIMIT 100").bind(user.id).all(),e.DB.prepare("SELECT guest_reservations.*,(SELECT requested_at FROM cancel_requests WHERE entity_type='reservation' AND entity_id=guest_reservations.id) AS cancel_requested_at FROM guest_reservations WHERE user_id=? ORDER BY created_at DESC LIMIT 100").bind(user.id).all()]);
  return json({orders:(o.results||[]).map(guestOrder),reservations:(b.results||[]).map(customerReservation)})
 }
 if(p==='/api/commerce/cancel'&&r.method==='POST'){
  const x=await body(r),type=x?.type,table=type==='order'?'guest_orders':type==='reservation'?'guest_reservations':null;if(!table||typeof x.id!=='string')return bad('invalid_request');
  await ensureCancelTable(e);
  const row=await e.DB.prepare(`SELECT * FROM ${table} WHERE id=? AND user_id=?`).bind(x.id,user.id).first();
  if(!row)return bad('not_found',404);
  /* 预约未确认可直接取消；订单一律申请审批（Beta 规则：顾客不可随便取消，需店长/老板同意）。 */
  if(type==='reservation'&&row.status==='submitted'){
   const result=await e.DB.prepare(`UPDATE ${table} SET status='cancelled',updated_at=? WHERE id=? AND user_id=? AND status='submitted'`).bind(now(),x.id,user.id).run();
   if(!result.meta?.changes)return bad('not_cancellable',409);
   await addEvent(e,type,x.id,'cancelled','guest','Guest cancelled pending reservation',{oldValue:row.status,newValue:'cancelled'});
   await queueAlert(e,ctx,type,x.id,'cancelled');return json({ok:true,cancelled:true})
  }
  /* G16 结论：外卖 reviewed + confirmFee（待顾客确认运费总额）仍可提交普通取消
     申请——状态仍是 reviewed，在可申请列表内，不因待确认运费而禁止；申请写入
     cancel_requests 后即冻结，顾客 accept_fee/decline_fee 由 service.js 拒绝，
     直到店长/老板审批结束。 */
  const cancellable=type==='order'?['submitted','reviewed','preparing','ready'].includes(row.status)&&!row.delivered_at:row.status==='reviewed';
  if(!cancellable)return bad('not_cancellable',409);
  const ins=await e.DB.prepare('INSERT OR IGNORE INTO cancel_requests(entity_type,entity_id,requested_at,reason) VALUES (?,?,?,?)').bind(type,x.id,now(),str(x.reason,300)||null).run();
  if(!ins.meta?.changes)return bad('already_cancel_requested',409);
  await addEvent(e,type,x.id,'cancel_requested','guest','Guest requested cancellation; awaiting manager approval',{oldValue:row.status,newValue:'cancel_requested',note:str(x.reason,300)||'Guest requested cancellation; awaiting manager approval'});
  await queueAlert(e,ctx,type,x.id,'cancel_requested');
  return json({ok:true,pending:true})
 }
 if(!p.startsWith('/api/operations/'))return bad('not_found',404);
 if(!permitted(user,'operations')&&!permitted(user,'kitchen'))return bad('staff_permission_denied',403);
 const kitchen=permitted(user,'kitchen'),canManageOrders=permitted(user,'manage_orders'),canManageReservations=permitted(user,'manage_reservations');
 const mode=p==='/api/operations/overview'?await settings(e):null;
 if(p==='/api/operations/overview'&&r.method==='GET'&&kitchen){
  const offset=Math.max(0,Math.min(100000,Number.parseInt(new URL(r.url).searchParams.get('offset')||'0',10)||0));
  /* 厨房最小状态字段：delivered_at/cancel_requested_at 只为区分已备妥/已交付与冻结停做，
     不下发金额、联系人、地址。 */
  await ensureCancelTable(e);
  const [o,stats]=await Promise.all([e.DB.prepare("SELECT id,day_seq,status,fulfil,table_id,pos_ref,preferred_time,items_json,created_at,updated_at,mode,delivered_at,(SELECT requested_at FROM cancel_requests WHERE entity_type='order' AND entity_id=guest_orders.id) AS cancel_requested_at FROM guest_orders WHERE status IN ('preparing','ready') ORDER BY created_at DESC LIMIT 50 OFFSET ?").bind(offset).all(),e.DB.prepare("SELECT 'orders' AS kind,status,COUNT(*) AS count FROM guest_orders WHERE status IN ('preparing','ready') GROUP BY status").all()]);
  return json({role:user.role,kitchen:true,orders:(o.results||[]).map(x=>{const o=toOrder(x);return{...o,items:o.items.map(({id,name,nameZh,qty,note})=>({id,name,nameZh,qty,note}))}}),reservations:[],stats:stats.results||[],funnel:[],attribution:[],notify:await alertEnabled(e,user),canAlert:true,live:mode.live,paused:mode.paused,offset});
 }
 if(p==='/api/operations/overview'&&r.method==='GET'){
  const offset=Math.max(0,Math.min(100000,Number.parseInt(new URL(r.url).searchParams.get('offset')||'0',10)||0));
  const [,o,b,f,stats,staff,channelStats,usedPos]=await Promise.all([
   await ensureCancelTable(e),e.DB.prepare("SELECT guest_orders.*,campaigns.title AS campaign_title,(SELECT requested_at FROM cancel_requests WHERE entity_type='order' AND entity_id=guest_orders.id) AS cancel_requested_at,EXISTS(SELECT 1 FROM settlement_order_state WHERE order_id=guest_orders.id AND settled=1) AS settled FROM guest_orders LEFT JOIN campaigns ON guest_orders.campaign=campaigns.id ORDER BY guest_orders.status IN ('submitted','reviewed','preparing','ready') DESC,guest_orders.created_at DESC LIMIT 50 OFFSET ?").bind(offset).all(),
   e.DB.prepare("SELECT guest_reservations.*,campaigns.title AS campaign_title,(SELECT requested_at FROM cancel_requests WHERE entity_type='reservation' AND entity_id=guest_reservations.id) AS cancel_requested_at FROM guest_reservations LEFT JOIN campaigns ON guest_reservations.campaign=campaigns.id ORDER BY guest_reservations.created_at DESC LIMIT 50 OFFSET ?").bind(offset).all(),
   e.DB.prepare('SELECT event, COUNT(*) AS count FROM funnel_sessions GROUP BY event').all(),
   e.DB.prepare("SELECT 'orders' AS kind,status,COUNT(*) AS count,COALESCE(SUM(total_fils),0) AS fils FROM guest_orders GROUP BY status UNION ALL SELECT 'reservations',status,COUNT(*),0 FROM guest_reservations GROUP BY status").all(),
   e.DB.prepare('SELECT subscribed FROM operation_staff WHERE user_id=?').bind(user.id).first(),
   e.DB.prepare("SELECT funnel_sessions.source,COALESCE(campaigns.title,'') AS campaign_title,COUNT(CASE WHEN event='visit' THEN 1 END) AS visits,COUNT(CASE WHEN event='order_submitted' THEN 1 END) AS order_requests,COUNT(CASE WHEN event='reservation_submitted' THEN 1 END) AS reservation_requests FROM funnel_sessions LEFT JOIN campaigns ON campaigns.id=funnel_sessions.campaign GROUP BY funnel_sessions.source,campaigns.title ORDER BY visits DESC LIMIT 50").all(),
   e.DB.prepare("SELECT service_day,pos_ref FROM guest_orders WHERE pos_ref IS NOT NULL AND service_day>=date('now','-1 day')").all()
  ]);
  const finance=permitted(user,'financial_view'),manager=['owner','manager'].includes(user.role);
  const orders=(o.results||[]).map(row=>{
   const a=toOrder(row),d=JSON.parse(row.dispatch_json||'{}');
   a.mine=row.claimed_by===user.id;a.claimed=!!row.claimed_by;
   /* service_day 本就在 guest_orders.* 里；settled 只给布尔，方便无财务权限的
      员工也知道该单是否已登记收款，金额与支付方式仍按 finance 下面删。 */
   a.settled=!!row.settled;a.service_day=row.service_day||null;
   a.dispatch=canManageOrders?d:null;
   /* dining_id 仅给可管单员工做同桌合并结账分组（同一次用餐），不含顾客信息。 */
   a.dining_id=canManageOrders?row.dining_id:null;
   for(const k of ['user_id','telegram_name','telegram_username','session_id','claimed_by','entered_by','dispatch_json','last_actor'])delete a[k];
   if(!canManageOrders)for(const k of ['address','phone','contact_name','notes','staff_note','guest_notice'])delete a[k];
   if(!finance)for(const k of ['payment_status','payment_method','coupon_code','discount_fils'])delete a[k];
   return a
  });
  if(canManageOrders)assignPosSuggestions(orders,new Set((usedPos.results||[]).map(r=>(r.service_day||'')+'|'+r.pos_ref)));
  const reservations=canManageReservations?(b.results||[]).map(r=>({...customerReservation(r),contact_name:r.contact_name,phone:r.phone,notes:r.notes,guest_notice:r.guest_notice})):[];
  return json({role:user.role,live:mode.live,paused:mode.paused,canManageOrders,canManageReservations,canSettle:finance,payMethods:await otherMethodEnabled(e.DB)?['cash','card','other']:['cash','card'],canAlert:permitted(user,'alerts'),orders,reservations,funnel:manager?f.results:[],stats:stats.results.map(s=>finance?s:{...s,fils:0}),notify:await alertEnabled(e,user),attribution:manager?channelStats.results:[],dashboard:manager?await dashboard(e,mode.live):null,offset});
 }
 if(p==='/api/operations/history'&&r.method==='GET'){const u=new URL(r.url),id=u.searchParams.get('id'),type=u.searchParams.get('type');if(!['order','reservation'].includes(type)||!id)return bad('invalid_request');if(kitchen){if(type!=='order')return bad('staff_permission_denied',403);const o=await e.DB.prepare("SELECT status FROM guest_orders WHERE id=?").bind(id).first();if(!o||!['preparing','ready'].includes(o.status))return bad('not_found',404);return json({events:(await auditHistory(e,type,id)).map(({state,created_at})=>({state,created_at}))})}if(!canManageOrders)return bad('staff_permission_denied',403); /* v80：事件历史认 manage_orders（老板/店长同权均含） */
 const events=await auditHistory(e,type,id);
 return json({events:['owner','manager'].includes(user.role)?events:events.map(({state,created_at})=>({state,created_at}))})}
 if(p==='/api/operations/review-collect'&&r.method==='POST'){
  return reviewCollect(e,ctx,user,await body(r),collectTicket);
 }
 if(p==='/api/operations/status'&&r.method==='POST'){
  const x=await body(r);
  if(x?.type!=='order')return bad('use_schedule',409);
  return changeOrder(e,ctx,user,x);
 }
 /* v77 自提选单：按手机号找待取自提单（同号多单时员工先选单，再逐单核验后 4 位交餐）。 */
 if(p==='/api/operations/pickup-lookup'&&r.method==='GET'){
  if(!canManageOrders)return bad('staff_permission_denied',403);
  const q=new URL(r.url).searchParams;
  const digits=(q.get('phone')||'').replace(/\D/g,'');
  /* v102：可按当日短号选单（number 参数，如 P0003；只输数字时按当日
     全局流水比对）——范围限当前营业日的未交餐自提单，跨日同号不入选；
     结果带 service_day/pickup_date 供员工区分候选。 */
  const numMatch=(q.get('number')||'').toUpperCase().replace(/[\s-]/g,'').match(/^([A-Z])?(\d{1,4})$/);
  const byNumber=!!numMatch&&(!numMatch[1]||numMatch[1]==='P');
  if(!byNumber&&digits.length<6)return bad('invalid_phone');
  const rows=await e.DB.prepare("SELECT id,day_seq,service_day,contact_name,phone,items_json,total_fils,status,preferred_time,pickup_date,mode FROM guest_orders WHERE fulfil='pickup' AND status IN ('preparing','ready') AND delivered_at IS NULL ORDER BY created_at DESC LIMIT 200").all();
  const today=byNumber?(await currentServiceDay(e).catch(()=>null)||dubaiNow().date):null;
  const hits=(rows.results||[]).filter(o=>{
   if(byNumber)return o.day_seq!=null&&Number.parseInt(numMatch[2],10)===o.day_seq&&o.service_day===today;
   const d=String(o.phone||'').replace(/\D/g,'');return d.endsWith(digits)||digits.endsWith(d)}).slice(0,20)
   .map(o=>({id:o.id,day_seq:o.day_seq??null,short_no:o.day_seq!=null?'P'+String(o.day_seq).padStart(4,'0'):null,service_day:o.service_day||null,contact_name:o.contact_name,phone:o.phone,total_fils:o.total_fils,status:o.status,preferred_time:o.preferred_time,pickup_date:o.pickup_date,mode:o.mode,items:JSON.parse(o.items_json||'[]').map(({name,nameZh,qty})=>({name,nameZh,qty}))}));
  return json({orders:hits});
 }
 /* v77 司机名单配置：存 commerce_settings（pricing.drivers），分派时校验在册在岗。 */
 if(p==='/api/operations/drivers'){
  const cfg=await pricingConfig(e);
  if(r.method==='GET'){
   if(!canManageOrders)return bad('staff_permission_denied',403);
   return json({drivers:cfg.drivers});
  }
  if(r.method==='POST'){
   if(!permitted(user,'settings'))return bad('staff_permission_denied',403);
   const x=await body(r),next=sanitizePricing({drivers:x?.drivers},cfg);
   if(!next)return bad('invalid_drivers');
   await savePricingConfig(e,next);
   await logAudit(e,{staff:user,module:'settings',entityType:'settings',entityId:'pricing',objectLabel:'司机名单',action:'drivers',field:'drivers',oldValue:cfg.drivers.map(d=>d.name).join(','),newValue:next.drivers.map(d=>d.name).join(',')});
   return json({ok:true,drivers:next.drivers});
  }
 }
 /* v77 报价设置：VAT 开关/税率（餐厅已确认 5%、不收服务费；启用属经营决定，
    限 settings 权限）。外币自动换算在汇率确认前明确拒绝开启。 */
 if(p==='/api/operations/pricing'){
  const cfg=await pricingConfig(e);
  if(r.method==='GET'){
   if(!permitted(user,'financial_view')&&!permitted(user,'settings'))return bad('staff_permission_denied',403);
   return json({pricing:cfg});
  }
  if(r.method==='POST'){
   if(!permitted(user,'settings'))return bad('staff_permission_denied',403);
   const x=await body(r);
   if(x?.fxAutoConvert===true)return bad('fx_auto_convert_unavailable',409);
   const next=sanitizePricing(x||{},cfg);
   if(!next)return bad('invalid_pricing');
   await savePricingConfig(e,next);
   await logAudit(e,{staff:user,module:'settings',entityType:'settings',entityId:'pricing',objectLabel:'报价设置',action:'pricing',field:'vat',oldValue:cfg.vatEnabled?String(cfg.vatRateBps):'off',newValue:next.vatEnabled?String(next.vatRateBps):'off'});
   return json({ok:true,pricing:next});
  }
 }
 if(p==='/api/operations/notifications'&&r.method==='GET'){
  if(!permitted(user,'alerts'))return bad('staff_permission_denied',403);
  const result=await e.DB.prepare('SELECT entity_type,entity_id,event_state,delivery_state,created_at,updated_at FROM staff_notification_log WHERE recipient_id=? ORDER BY created_at DESC LIMIT 50').bind(user.id).all();
  const prefs=await staffPrefs(e,user.id);
  return json({notifications:result.results||[],enabled:prefs.subscribed,prefs,
   categories:NOTIFY_CATEGORIES.map(c=>({id:c,zh:CATEGORY_LABELS[c][0],en:CATEGORY_LABELS[c][1]}))})
 }
 if(p==='/api/operations/notify'&&r.method==='POST'){
  if(!permitted(user,'alerts'))return bad('staff_permission_denied',403);
  const x=await body(r);
  if(x?.test===true){const prefs=await staffPrefs(e,user.id);
   const notice=buildNotice('order','submitted',{id:'HP-TEST',fulfil:'dinein',table_id:'03',preferred_time:'14:02',
    items:[{nameZh:'凉拌黄瓜',name:'Cucumber salad',qty:1},{nameZh:'鸡汤小笼包',name:'Chicken soup dumplings',qty:1}],
    total_fils:10800,payment_status:'not_collected',mode:'live',status:'submitted',created_at:now(),notes:prefs.lang==='en'?'Less spicy':'少辣'},
    user.role,prefs.lang,SITE);
   const sent=await tg(e,'sendMessage',{chat_id:Number(user.id),
    text:(prefs.lang==='en'?'🔔 Notification test (sample)\n':'🔔 通知测试（样例）\n')+notice.text,reply_markup:notice.reply_markup});
   return sent?.message_id?json({ok:true}):bad('start_bot_first',409)}
  if(x?.prefs&&typeof x.prefs==='object'){
   const prefs=await savePrefs(e,user.id,{lang:x.prefs.lang,off:x.prefs.off,
    subscribed:typeof x.prefs.subscribed==='boolean'?x.prefs.subscribed:undefined});
   await logAudit(e,{staff:user,module:'staff',entityType:'staff',entityId:user.id,objectLabel:user.label||user.id,
    action:'notify_prefs',field:'prefs',oldValue:null,newValue:prefs.lang+' off:'+(prefs.off.join(',')||'-')});
   return json({ok:true,prefs})}
  if(typeof x?.enabled!=='boolean')return bad('invalid_request');
  if(x.enabled){const sent=await tg(e,'sendMessage',{chat_id:Number(user.id),text:'🔔 HU PAN · 已启用本职通知 / Role alerts enabled.\n━━━━━━━━━━\n只推送你角色负责的事件，可在后台或 /alerts 调整。'});if(!sent)return bad('start_bot_first',409)}
  await savePrefs(e,user.id,{subscribed:x.enabled});
  await logAudit(e,{staff:user,module:'staff',entityType:'staff',entityId:user.id,objectLabel:user.label||user.id,action:x.enabled?'notify_on':'notify_off',field:'subscribed',oldValue:x.enabled?0:1,newValue:x.enabled?1:0});
  return json({ok:true})
 }
 return bad('not_found',404);
}
export {quoteItems};
