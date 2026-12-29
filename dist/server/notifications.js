import {permitted} from './staff.js';
const now=()=>Date.now();
const payment={card:'银行卡 / Card',cash:'到店支付 / At restaurant',usdt:'USDT 偏好 / USDT preference'};
const fulfil={pickup:'到店自提 / Pickup',delivery:'配送 / Delivery',dinein:'堂食 / Dine in'};
const occasions={casual:'日常用餐 / Dining',sunset:'日落晚餐 / Sunset',business:'商务 / Business',celebration:'庆祝 / Celebration',tea:'下午茶 / Tea'};
const eventNames={order:{overdue:'待核超过 10 分钟 / Waiting 10 minutes',accept_fee:'运费已确认 / Fee accepted',decline_fee:'顾客拒绝运费，已撤单 / Fee declined, cancelled',reviewed:'已确认 / Confirmed',preparing:'备餐中 / Preparing',ready:'已备妥 / Ready',cancelled:'已撤销 / Cancelled',rejected:'未接受 / Declined',submitted:'新订单申请 / New order request',cancel_requested:'顾客申请取消订单 · 待店长/老板审批 / Cancellation requested · manager approval needed',cancel_approved:'取消申请已同意 / Cancellation approved',cancel_rejected:'取消申请已拒绝 / Cancellation declined',completed:'订单演练完成 / Order trial completed',sandbox_confirmed:'USDT 模拟到账 / Sandbox payment confirmed'},reservation:{overdue:'预约待核超过 10 分钟 / Booking waiting 10 minutes',cancelled:'预约撤销 / Cancelled',rejected:'预约未接受 / Declined',submitted:'新预约申请 / New reservation request',cancel_requested:'顾客申请取消预约 · 待店长/老板审批 / Booking cancellation requested',cancel_approved:'预约取消已同意 / Booking cancellation approved',cancel_rejected:'预约取消已拒绝 / Booking cancellation declined',reviewed:'预约演练已审核 / Reservation trial reviewed',completed:'预约演练完成 / Reservation trial completed'}};
const amount=fils=>'AED '+(Number(fils||0)/100).toFixed(2);
export async function alertEnabled(e,user){
 const p=await e.DB.prepare('SELECT subscribed FROM operation_staff WHERE user_id=?').bind(user.id).first();
 return permitted(user,'alerts')&&(p?p.subscribed===1:user.role==='owner')
}
export async function recipientRows(e){
 const x=await e.DB.prepare(`SELECT m.user_id,m.role FROM staff_members m LEFT JOIN operation_staff s ON s.user_id=m.user_id WHERE m.enabled=1 AND m.role IN ('owner','manager','cashier','cashier_waiter','waiter') AND COALESCE(s.subscribed,CASE WHEN m.role='owner' THEN 1 ELSE 0 END)=1 ORDER BY CASE WHEN m.role='owner' THEN 0 ELSE 1 END LIMIT 50`).all();
 return x.results||[];
}
async function message(e,type,id,event){
 const title=eventNames[type]?.[event];if(!title)return null;
 if(type==='order'){
  const o=await e.DB.prepare('SELECT id,fulfil,preferred_time,items_json,total_fils,payment_method,payment_status,mode,table_id,status FROM guest_orders WHERE id=?').bind(id).first();if(!o)return null;
  const invoice=event==='sandbox_confirmed'?await e.DB.prepare("SELECT amount_usdt_cents,receipt FROM sandbox_payments WHERE order_id=? AND state='simulated_confirmed' LIMIT 1").bind(id).first():null;
  const items=JSON.parse(o.items_json||'[]').map(x=>String(x.nameZh||x.name)+' × '+Number(x.qty)).join('、');
  if(o.mode==='live')return 'HU PAN 湖畔 · 正式 / LIVE\n'+(event==='completed'?'订单完成 / Order completed':title)+'\n'+o.id+'\n'+items+'\n'+(o.table_id?'桌 '+o.table_id+' · ':'')+(fulfil[o.fulfil]||o.fulfil)+' · '+o.preferred_time+' · 阶段 '+o.status+'\n'+amount(o.total_fils)+' · '+o.payment_status;
  return 'HU PAN 湖畔\n'+title+'\n\n单号 / ID: '+o.id+'\n菜品 / Items: '+items+'\n履约 / Fulfilment: '+(fulfil[o.fulfil]||o.fulfil)+'\n期望时间（迪拜）/ Dubai time: '+o.preferred_time+'\n示例金额 / Estimated: '+amount(o.total_fils)+'\n支付偏好 / Preference: '+(payment[o.payment_method]||o.payment_method)+'\n支付状态 / Payment: 未收款 · Not collected'+(invoice?'\n模拟确认 / Simulated: '+(invoice.amount_usdt_cents/100).toFixed(2)+' USDT\n测试流水 / Test receipt: '+invoice.receipt:'')+'\n\n试运营流程，不代表真实付款或备餐。'
 }
 const r=await e.DB.prepare('SELECT id,date,time,guests,occasion,mode FROM guest_reservations WHERE id=?').bind(id).first();if(!r)return null;
 if(r.mode==='live')return 'HU PAN 湖畔 · 正式 / LIVE\n'+(event==='reviewed'?'预约确认 / Booking confirmed':event==='completed'?'预约完成 / Booking completed':title)+'\n'+r.id+'\n'+r.date+' '+r.time+' · '+r.guests+' guests';
 return 'HU PAN 湖畔\n'+title+'\n\n预约单号 / ID: '+r.id+'\n日期 / Date: '+r.date+'\n时段（迪拜）/ Dubai time: '+r.time+'\n人数 / Guests: '+r.guests+'\n场景 / Occasion: '+(occasions[r.occasion]||r.occasion)+'\n\n试运营预约，不代表餐厅实际确认。';
}
async function deliver(e,ctx,recipient,type,id,event,body){
 const current=await e.DB.prepare('SELECT role AS role,enabled FROM staff_members WHERE user_id=?').bind(recipient).first();
 if(!current||current.enabled!==1||!await alertEnabled(e,{id:recipient,role:current.role})){
  await e.DB.prepare("UPDATE staff_notification_log SET delivery_state='skipped',updated_at=? WHERE recipient_id=? AND entity_type=? AND entity_id=? AND event_state=? AND delivery_state='pending'").bind(now(),recipient,type,id,event).run();return
 }
 const c=await e.DB.prepare("UPDATE staff_notification_log SET delivery_state='sending',updated_at=? WHERE recipient_id=? AND entity_type=? AND entity_id=? AND event_state=? AND delivery_state='pending'").bind(now(),recipient,type,id,event).run();
 if(c.meta?.changes!==1)return;
 let sent=null;try{sent=await ctx.tg(e,'sendMessage',{chat_id:Number(recipient),text:current.role==='waiter'?('HU PAN · '+(event==='completed'?'已完成 / Completed':event==='reviewed'?'已核实 / Reviewed':eventNames[type][event])+'\n'+id):body,reply_markup:{inline_keyboard:[[{text:'查看完整详情 · Operations',url:ctx.SITE+'/operations'}]]},link_preview_options:{is_disabled:true}})}catch{}
 await e.DB.prepare("UPDATE staff_notification_log SET delivery_state=?,telegram_message_id=?,updated_at=? WHERE recipient_id=? AND entity_type=? AND entity_id=? AND event_state=?").bind(sent?.message_id?'sent':'unconfirmed',sent?.message_id||null,now(),recipient,type,id,event).run()
}
export async function queueAlert(e,ctx,type,id,event){
 if(!eventNames[type]?.[event])return;
 try{
  const body=await message(e,type,id,event);if(!body)return;
  const recipients=(await recipientRows(e)).filter(r=>!['overdue','cancel_requested'].includes(event)||['owner','manager'].includes(r.role)),ts=now(),jobs=[];
  for(const row of recipients){
   await e.DB.prepare("INSERT OR IGNORE INTO staff_notification_log(recipient_id,entity_type,entity_id,event_state,created_at,updated_at) VALUES (?,?,?,?,?,?)").bind(row.user_id,type,id,event,ts,ts).run();
   jobs.push(deliver(e,ctx,row.user_id,type,id,event,body))
  }
  if(jobs.length){const all=Promise.allSettled(jobs);if(ctx.waitUntil)ctx.waitUntil(all);else await all}
 }catch{/* Notification failure must never prevent saving an order. */}
}

// A slow notification may be retried on the next run. The recipient/event
// unique key prevents duplicates. Never escalate an exercise to real staff.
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
}
