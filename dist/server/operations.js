import {checkCoupon} from './loyalty.js';
import {menuCatalog,settings,inHours} from './launch.js';
import {alertEnabled,queueAlert} from './notifications.js';
import {catalog} from './catalog.js';
import {permitted} from './staff.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idOk=x=>typeof x==='string'&&UUID.test(x);
const str=(x,max)=>typeof x==='string'?x.trim().slice(0,max):'';
const methods=['card','cash','usdt'];
const sources=['telegram_direct','telegram_bot','whatsapp','web'];
const occasions=['casual','sunset','business','celebration','tea'];
const events=['visit','menu','cart','checkout','concierge','reserve'];
const now=()=>Date.now();
const validTime=x=>/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(x);
const dubaiDate=()=>new Date(now()+4*3600000).toISOString().slice(0,10);
function validDate(x){return /^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x&&x>=dubaiDate()}
function meta(x){return {source:sources.includes(x.source)?x.source:'web',campaign:idOk(x.campaign)?x.campaign:null,sid:idOk(x.sid)?x.sid:null}}
function contact(x){const name=str(x.name,120),phone=str(x.phone,40);return name&&/^[+0-9 ()\-.]{5,40}$/.test(phone)&&phone.replace(/\D/g,'').length>=6?{name,phone}:null}
function quoteItems(raw,available=catalog,fulfil=null){if(!Array.isArray(raw)||raw.length===0||raw.length>available.length)return null;let count=0;const seen=new Set(),items=[];for(const x of raw){const product=available.find(p=>p.id===x?.id);if(!product||product.active===false||(fulfil&&product[fulfil]===false)||(product.stock!==undefined&&product.stock!==null&&x.qty>product.stock)||seen.has(x.id)||!Number.isInteger(x.qty)||x.qty<1||x.qty>30)return null;seen.add(x.id);count+=x.qty;items.push({id:product.id,name:product.name,nameZh:product.nameZh,priceFils:product.priceFils,qty:x.qty,note:str(x.note,300),lineFils:x.qty*product.priceFils})}return count<=80?items:null}
const toOrder=o=>({...o,items:JSON.parse(o.items_json||'[]'),items_json:undefined,client_key:undefined});
const toReservation=r=>({...r,preorder:JSON.parse(r.preorder_json||'[]'),preorder_json:undefined,client_key:undefined});
function customerOrder(o){const {id,items,status,fulfil,preferred_time,subtotal_fils,fee_fils,total_fils,payment_method,payment_status,created_at,updated_at,staff_note,mode,reservation_id,discount_fils,coupon_code}=toOrder(o);return {id,items,status,fulfil,preferred_time,subtotal_fils,fee_fils,total_fils,payment_method,payment_status,created_at,updated_at,staff_note,mode,reservation_id,discount_fils,coupon_code}}
function customerReservation(r){const {id,date,time,guests,occasion,status,created_at,updated_at,staff_note,mode,table_id}=r;return {id,date,time,guests,occasion,status,created_at,updated_at,staff_note,mode,table_id,preorder:JSON.parse(r.preorder_json||'[]')}}
async function body(r){try{if(Number(r.headers.get('content-length')||0)>20000)return null;const x=await r.text();return x.length<20000?JSON.parse(x):null}catch{return null}}
const states={
 order:{submitted:['reviewed','rejected','cancelled'],reviewed:['preparing','rejected','cancelled'],preparing:['ready','cancelled'],ready:['completed','cancelled'],completed:[],rejected:[],cancelled:[]},
 reservation:{submitted:['reviewed','rejected','cancelled'],reviewed:['completed','cancelled'],completed:[],rejected:[],cancelled:[]}
};
async function putFunnel(e,m,event){if(m.sid)await e.DB.prepare('INSERT OR IGNORE INTO funnel_sessions(session_id,event,source,campaign,created_at) VALUES (?,?,?,?,?)').bind(m.sid,event,m.source,m.campaign,now()).run()}
async function addEvent(e,type,id,status,actor,note){await e.DB.prepare('INSERT INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),type,id,status,actor,note,now()).run()}
async function auditHistory(e,type,id){const result=await e.DB.prepare('SELECT state,actor,note,created_at FROM operation_events WHERE entity_type=? AND entity_id=? ORDER BY created_at').bind(type,id).all();return result.results||[]}
async function guestNotice(e,ctx,o,type,state){try{await ctx.tg(e,'sendMessage',{chat_id:Number(o.user_id),text:'HU PAN 湖畔 · '+(type==='order'?'订单 / Order':'预约 / Reservation')+'\n'+o.id+'\n'+({reviewed:'已确认 / Confirmed',preparing:'备餐中 / Preparing',ready:'已备妥 / Ready',completed:'已完成 / Completed',cancelled:'已撤销 / Cancelled',rejected:'未接受 / Declined'}[state]||state),reply_markup:{inline_keyboard:[[{text:'打开湖畔 / Open Hu Pan',url:ctx.SITE}]]}})}catch{}}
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
 if(p==='/api/commerce/orders'&&r.method==='POST'){
  const x=await body(r);if(!x||!idOk(x.key))return bad('invalid_request');
  const old=await e.DB.prepare('SELECT * FROM guest_orders WHERE user_id=? AND client_key=?').bind(user.id,x.key).first();
  if(old){if(old.status==='submitted')await queueAlert(e,ctx,'order',old.id,'submitted');return json({order:customerOrder(old),reused:true})}
  const {cfg,items:available}=await menuCatalog(e);const mode=cfg.live?'live':'trial',fulfil=x.fulfil,c=contact(x),items=quoteItems(x.items,available,fulfil),m=meta(x),time=str(x.time,5),address=str(x.address,400);
  if(fulfil==='delivery'&&cfg.live)return bad('delivery_not_available',409);
  if((fulfil==='delivery'&&x.pay!=='usdt')||(fulfil!=='delivery'&&x.pay!=='cash'))return bad('invalid_payment_method',400);
  if(cfg.live&&!inHours(cfg,time))return bad('outside_hours',409);
  if(!c||!items||!['pickup','delivery','dinein'].includes(fulfil)||!methods.includes(x.pay)||!validTime(time)||(fulfil==='delivery'&&!address)||(cfg.live?x.acceptLive!==true:x.acceptTrial!==true))return bad('invalid_order');
  let reservationId=null;if(x.reservation_id){const b=await e.DB.prepare('SELECT id,date,time,status,mode FROM guest_reservations WHERE id=? AND user_id=?').bind(str(x.reservation_id,80),user.id).first();if(!b||b.mode!==mode||b.status!=='reviewed'||fulfil!=='dinein'||b.time!==time)return bad('invalid_reservation_link',409);reservationId=b.id;}
  const sub=items.reduce((a,i)=>a+i.lineFils,0),fee=fulfil==='delivery'?cfg.deliveryFeeFils:0,id='HP-'+crypto.randomUUID().toUpperCase(),ts=now();
  let discount=0,couponCode=null;if(x.coupon_code){if(mode!=='live')return bad('coupon_unavailable',409);const c=await checkCoupon(e,x.coupon_code,user.id,sub);if(!c)return bad('coupon_unavailable',409);discount=c.discount;couponCode=c.code;}
  if(cfg.live&&x.expected_total_fils!=null&&x.expected_total_fils!==sub+fee-discount)return bad('stock_or_price_changed',409);
  if(fulfil==='delivery'&&sub<cfg.minDeliveryFils)return bad('minimum_order',409);
  let result;try{result=await e.DB.prepare(`INSERT OR IGNORE INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,source,campaign,session_id,created_at,updated_at,mode,reservation_id,discount_fils,coupon_code) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,user.id,x.key,str(user.name,120),str(user.username,64),c.name,c.phone,fulfil,fulfil==='delivery'?address:'',time,str(x.note,800),JSON.stringify(items),sub,fee,sub+fee-discount,x.pay,m.source,m.campaign,m.sid,ts,ts,mode,reservationId,discount,couponCode).run()}catch(err){if(String(err?.message||err).includes('coupon_unavailable'))return bad('coupon_unavailable',409);if(String(err?.message||err).includes('stock_or_price_changed'))return bad('stock_or_price_changed',409);throw err}
  const o=await e.DB.prepare('SELECT * FROM guest_orders WHERE user_id=? AND client_key=?').bind(user.id,x.key).first();
  if(!o)return bad('save_failed',500);
  if(result.meta?.changes===1){await addEvent(e,'order',o.id,'submitted','guest',mode==='live'?'Order request submitted':'Trial order submitted');await putFunnel(e,m,'order_submitted');}
  await queueAlert(e,ctx,'order',o.id,'submitted');return json({order:customerOrder(o)},201)
 }
 if(p==='/api/commerce/reservations'&&r.method==='POST'){
  const x=await body(r);if(!x||!idOk(x.key))return bad('invalid_request');
  const old=await e.DB.prepare('SELECT * FROM guest_reservations WHERE user_id=? AND client_key=?').bind(user.id,x.key).first();
  if(old){if(old.status==='submitted')await queueAlert(e,ctx,'reservation',old.id,'submitted');return json({reservation:customerReservation(old),reused:true})}
  const {cfg,items:available}=await menuCatalog(e),mode=cfg.live?'live':'trial';
  const c=contact(x),m=meta(x),date=str(x.date,10),time=str(x.time,5),guests=x.guests,budget=x.budget===''||x.budget==null?null:Number(x.budget);
  if(!c||!validDate(date)||!validTime(time)||!Number.isInteger(guests)||guests<1||guests>30||!occasions.includes(x.occasion)||(budget!==null&&(!Number.isFinite(budget)||budget<0||budget>100000))||(cfg.live?x.acceptLive!==true:x.acceptTrial!==true))return bad('invalid_reservation');
  if(cfg.live&&(!inHours(cfg,time,true)||!cfg.tables.some(t=>t.capacity>=guests)||(date+'T'+time)<new Date(Date.now()+4*3600000).toISOString().slice(0,16)))return bad('slot_unavailable',409);
  const preorder=Array.isArray(x.items)&&x.items.length?quoteItems(x.items,available,'dinein'):[];if(!preorder)return bad('invalid_preorder',409);
  const id='RS-'+crypto.randomUUID().toUpperCase(),ts=now();
  const result=await e.DB.prepare(`INSERT OR IGNORE INTO guest_reservations(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,date,time,guests,occasion,budget_fils,notes,source,campaign,session_id,created_at,updated_at,mode,preorder_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,user.id,x.key,str(user.name,120),str(user.username,64),c.name,c.phone,date,time,guests,x.occasion,budget===null?null:Math.round(budget*100),str(x.note,800),m.source,m.campaign,m.sid,ts,ts,mode,JSON.stringify(preorder)).run();
  const o=await e.DB.prepare('SELECT * FROM guest_reservations WHERE user_id=? AND client_key=?').bind(user.id,x.key).first();
  if(!o)return bad('save_failed',500);
  if(result.meta?.changes===1){await addEvent(e,'reservation',o.id,'submitted','guest',mode==='live'?'Reservation request submitted':'Trial reservation submitted');await putFunnel(e,m,'reservation_submitted');}
  await queueAlert(e,ctx,'reservation',o.id,'submitted');return json({reservation:customerReservation(o)},201)
 }
 if(p==='/api/commerce/my'&&r.method==='GET'){
  const [o,b]=await Promise.all([e.DB.prepare('SELECT * FROM guest_orders WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(user.id).all(),e.DB.prepare('SELECT * FROM guest_reservations WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(user.id).all()]);
  return json({orders:(o.results||[]).map(customerOrder),reservations:(b.results||[]).map(customerReservation)})
 }
 if(p==='/api/commerce/cancel'&&r.method==='POST'){
  const x=await body(r),type=x?.type,table=type==='order'?'guest_orders':type==='reservation'?'guest_reservations':null;if(!table||typeof x.id!=='string')return bad('invalid_request');
  const result=await e.DB.prepare(`UPDATE ${table} SET status='cancelled',updated_at=? WHERE id=? AND user_id=? AND status='submitted'`).bind(now(),x.id,user.id).run();
  if(result.meta?.changes!==1)return bad('not_cancellable',409);await addEvent(e,type,x.id,'cancelled','guest','Guest cancelled pending request');return json({ok:true})
 }
 if(!p.startsWith('/api/operations/'))return bad('not_found',404);
 if(!permitted(user,'operations')&&!permitted(user,'kitchen'))return bad('staff_permission_denied',403);
 const kitchen=permitted(user,'kitchen'),canManageOrders=permitted(user,'manage_orders'),canManageReservations=permitted(user,'manage_reservations');
 if(p==='/api/operations/overview'&&r.method==='GET'&&kitchen){
  const offset=Math.max(0,Math.min(100000,Number.parseInt(new URL(r.url).searchParams.get('offset')||'0',10)||0));
  const [o,stats]=await Promise.all([e.DB.prepare("SELECT id,status,fulfil,preferred_time,items_json,notes,created_at,updated_at,mode FROM guest_orders WHERE status IN ('reviewed','preparing','ready') ORDER BY created_at DESC LIMIT 50 OFFSET ?").bind(offset).all(),e.DB.prepare("SELECT 'orders' AS kind,status,COUNT(*) AS count FROM guest_orders WHERE status IN ('reviewed','preparing','ready') GROUP BY status").all()]);
  return json({role:user.role,kitchen:true,orders:(o.results||[]).map(x=>{const o=toOrder(x);return{...o,items:o.items.map(({id,name,nameZh,qty,note})=>({id,name,nameZh,qty,note}))}}),reservations:[],stats:stats.results||[],funnel:[],attribution:[],notify:false,trial:true,offset});
 }
 if(p==='/api/operations/overview'&&r.method==='GET'){
  const offset=Math.max(0,Math.min(100000,Number.parseInt(new URL(r.url).searchParams.get('offset')||'0',10)||0));
  const [o,b,f,stats,staff,channelStats]=await Promise.all([
   e.DB.prepare('SELECT guest_orders.*,campaigns.title AS campaign_title FROM guest_orders LEFT JOIN campaigns ON guest_orders.campaign=campaigns.id ORDER BY guest_orders.created_at DESC LIMIT 50 OFFSET ?').bind(offset).all(),
   e.DB.prepare('SELECT guest_reservations.*,campaigns.title AS campaign_title FROM guest_reservations LEFT JOIN campaigns ON guest_reservations.campaign=campaigns.id ORDER BY guest_reservations.created_at DESC LIMIT 50 OFFSET ?').bind(offset).all(),
   e.DB.prepare('SELECT event, COUNT(*) AS count FROM funnel_sessions GROUP BY event').all(),
   e.DB.prepare("SELECT 'orders' AS kind,status,COUNT(*) AS count,COALESCE(SUM(total_fils),0) AS fils FROM guest_orders GROUP BY status UNION ALL SELECT 'reservations',status,COUNT(*),0 FROM guest_reservations GROUP BY status").all(),
   e.DB.prepare('SELECT subscribed FROM operation_staff WHERE user_id=?').bind(user.id).first(),
   e.DB.prepare("SELECT funnel_sessions.source,COALESCE(campaigns.title,'') AS campaign_title,COUNT(CASE WHEN event='visit' THEN 1 END) AS visits,COUNT(CASE WHEN event='order_submitted' THEN 1 END) AS order_requests,COUNT(CASE WHEN event='reservation_submitted' THEN 1 END) AS reservation_requests FROM funnel_sessions LEFT JOIN campaigns ON campaigns.id=funnel_sessions.campaign GROUP BY funnel_sessions.source,campaigns.title ORDER BY visits DESC LIMIT 50").all()
  ]);
  return json({role:user.role,canManageOrders,canManageReservations,canAlert:permitted(user,'alerts'),orders:(o.results||[]).map(toOrder),reservations:(b.results||[]).map(toReservation),funnel:f.results||[],stats:stats.results||[],notify:await alertEnabled(e,user),attribution:channelStats.results||[],trial:true,offset});
 }
 if(p==='/api/operations/history'&&r.method==='GET'){const u=new URL(r.url),id=u.searchParams.get('id'),type=u.searchParams.get('type');if(!['order','reservation'].includes(type)||!id)return bad('invalid_request');if(kitchen){if(type!=='order')return bad('staff_permission_denied',403);const o=await e.DB.prepare("SELECT status FROM guest_orders WHERE id=?").bind(id).first();if(!o||!['reviewed','preparing','ready'].includes(o.status))return bad('not_found',404);return json({events:(await auditHistory(e,type,id)).map(({state,created_at})=>({state,created_at}))})}return json({events:await auditHistory(e,type,id)})}
 if(p==='/api/operations/status'&&r.method==='POST'){
  const x=await body(r),type=x?.type,table=type==='order'?'guest_orders':type==='reservation'?'guest_reservations':null;
  if(!table||typeof x.id!=='string'||!Object.keys(states[type]).includes(x.status))return bad('invalid_request');
  if(kitchen){if(type!=='order'||!['preparing','ready'].includes(x.status))return bad('staff_permission_denied',403)}else if(type==='order'&&!canManageOrders||type==='reservation'&&!canManageReservations)return bad('staff_permission_denied',403);
  const o=await e.DB.prepare(`SELECT * FROM ${table} WHERE id=?`).bind(x.id).first();
  if(!o||!states[type][o.status]?.includes(x.status))return bad('invalid_transition',409);
  if(o.mode==='live'&&type==='order'&&x.status==='completed'&&o.payment_status!=='collected')return bad('payment_required',409);
  if(o.mode==='live'&&type==='order'&&['cancelled','rejected'].includes(x.status)&&o.payment_status==='collected')return bad('refund_required',409);
  const note=kitchen?'':str(x.note,500);
  if(o.mode==='live'&&type==='reservation'&&x.status==='reviewed'){const cfg=await settings(e);if(!inHours(cfg,o.time,true)||(o.date+'T'+o.time)<new Date(Date.now()+4*3600000).toISOString().slice(0,16))return bad('slot_unavailable',409);const tables=cfg.tables.filter(t=>t.capacity>=o.guests).sort((a,b)=>a.capacity-b.capacity);let assigned=false;for(const t of tables){try{const a=await e.DB.prepare("UPDATE guest_reservations SET status='reviewed',table_id=?,staff_note=?,updated_at=? WHERE id=? AND status='submitted'").bind(t.id,note,now(),o.id).run();if(a.meta?.changes===1){assigned=true;break}}catch{}}if(!assigned)return bad('slot_unavailable',409);await addEvent(e,type,o.id,'reviewed','staff:'+user.id,note);await queueAlert(e,ctx,type,o.id,'reviewed');await guestNotice(e,ctx,o,type,'reviewed');return json({ok:true})}
  const result=await e.DB.prepare(`UPDATE ${table} SET status=?,staff_note=?,updated_at=? WHERE id=? AND status=?`).bind(x.status,note,now(),x.id,o.status).run();
  if(result.meta?.changes!==1)return bad('conflict',409);await addEvent(e,type,x.id,x.status,'staff:'+user.id,note);
  if(o.mode==='live'||x.status==='completed'||type==='reservation'&&x.status==='reviewed')await queueAlert(e,ctx,type,x.id,x.status);
  if(o.mode==='live')await guestNotice(e,ctx,o,type,x.status);
  return json({ok:true})
 }
 if(p==='/api/operations/notifications'&&r.method==='GET'){
  if(!permitted(user,'alerts'))return bad('staff_permission_denied',403);
  const result=await e.DB.prepare('SELECT entity_type,entity_id,event_state,delivery_state,created_at,updated_at FROM staff_notification_log WHERE recipient_id=? ORDER BY created_at DESC LIMIT 50').bind(user.id).all();
  return json({notifications:result.results||[],enabled:await alertEnabled(e,user)})
 }
 if(p==='/api/operations/notify'&&r.method==='POST'){
  if(!permitted(user,'alerts'))return bad('staff_permission_denied',403);
  const x=await body(r);if(x?.test===true){const sent=await tg(e,'sendMessage',{chat_id:Number(user.id),text:'HU PAN 湖畔 · 通知测试 / Notification test\n你的员工通知连接正常。 / Your staff notification connection is working.',reply_markup:{inline_keyboard:[[{text:'经营后台 · Operations',url:SITE+'/operations'}]]}});return sent?.message_id?json({ok:true}):bad('start_bot_first',409)}
  if(typeof x?.enabled!=='boolean')return bad('invalid_request');
  if(x.enabled){const sent=await tg(e,'sendMessage',{chat_id:Number(user.id),text:'HU PAN · 已启用试运营接单提醒 / Trial order alerts enabled. No customer details will be shared in this chat.'});if(!sent)return bad('start_bot_first',409)}
  await e.DB.prepare('INSERT INTO operation_staff(user_id,subscribed,created_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET subscribed=excluded.subscribed').bind(user.id,x.enabled?1:0,now()).run();return json({ok:true})
 }
 return bad('not_found',404);
}
export {quoteItems};
