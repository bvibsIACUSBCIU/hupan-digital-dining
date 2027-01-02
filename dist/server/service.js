import {menuCatalog,saveGuestContact,readGuestContact} from './launch.js';
import {dubaiNow,serviceDate,currentServiceDay} from './schedule.js';
import {deliveryQuote} from './delivery.js';
import {checkCoupon} from './loyalty.js';
import {queueAlert,guestNotice} from './notifications.js';
import {permitted} from './staff.js';
import {logAudit} from './audit.js';
import {pricingConfig,computeTotals,retotalWithFee,MANUAL_SOURCES,isPlatformSource} from './pricing.js';
import {guestAutoOpen,autoClearIfSettled} from './tables.js';

const text=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const dispatch=o=>JSON.parse(o.dispatch_json||'{}');
const ts=(date,time)=>Date.parse(date+'T'+time+':00+04:00');
const openOrder="(dining_id IS NULL OR EXISTS (SELECT 1 FROM dining_tables t WHERE t.dining_id=guest_orders.dining_id AND t.enabled=1))";
export const visibleOrder=openOrder;
export async function ensureCancelTable(e){await e.DB.prepare("CREATE TABLE IF NOT EXISTS cancel_requests(entity_type TEXT NOT NULL,entity_id TEXT NOT NULL,requested_at INTEGER NOT NULL,reason TEXT,PRIMARY KEY(entity_type,entity_id))").run()}
export async function cancelPending(e,type,id){await ensureCancelTable(e);return e.DB.prepare('SELECT requested_at FROM cancel_requests WHERE entity_type=? AND entity_id=?').bind(type,id).first()}
export function guestOrder(o){
 const {id,status,fulfil,source,preferred_time,subtotal_fils,fee_fils,total_fils,payment_method,payment_status,created_at,updated_at,staff_note,mode,reservation_id,discount_fils,coupon_code,table_id,pickup_date,delivered_at,cancel_requested_at,vat_fils,vat_rate_bps,pricing_version,external_order_id}=o;
 const d=dispatch(o);
 return {id,day_seq:o.day_seq??null,short_no:orderShortNo(o),status,source:source||null,cancel_requested_at:cancel_requested_at||null,fulfil,preferred_time,subtotal_fils,fee_fils,total_fils,vat_fils:vat_fils||0,vat_rate_bps:vat_rate_bps||0,pricing_version:pricing_version||'legacy',external_order_id:external_order_id||null,external_paid:!!o.external_paid,payment_method,payment_status,created_at,updated_at,staff_note,mode,reservation_id,discount_fils,coupon_code,table_id,pickup_date,delivered_at,
 items:JSON.parse(o.items_json),feePending:!!d.pending,confirmFee:!!d.confirmFee,enRoute:!!d.driver&&!delivered_at};
}
/* v102 订单号改版（Beta 定版）：全店唯一一条日流水，不分渠道——每营业日
   从 0001 开始唯一增长，三种渠道共用同一计数器。渠道字母 T=堂食 / W=外卖 /
   P=自提只标渠道；订单号 = <字母><4位当日流水>（例 T0001、W0002、P0003），
   长 ID = HP-YYMMDD-<字母><4位流水>（例 HP-270102-T0001），主显短号即
   <字母><4位流水> 一截（5 位）。计数器按营业日单条 UPSERT+RETURNING
   原子自增，并发不重号；订单最终未落库时流水留空号（只增不减，不回收）。
   运行时兜底：未跑迁移 0051 的老库自动补列/补表。 */
export const ORDER_CHANNEL_LETTER={dinein:'T',delivery:'W',pickup:'P'};
export const orderShortNo=o=>o&&o.day_seq!=null&&ORDER_CHANNEL_LETTER[o.fulfil]?ORDER_CHANNEL_LETTER[o.fulfil]+String(o.day_seq).padStart(4,'0'):null;
const daySeqReady=new WeakSet();
export async function ensureDaySeq(e){
 if(daySeqReady.has(e.DB))return;
 const cols=await e.DB.prepare("SELECT name FROM pragma_table_info('guest_orders')").all();
 if(!(cols.results||[]).some(c=>c.name==='day_seq'))
  await e.DB.prepare('ALTER TABLE guest_orders ADD COLUMN day_seq INTEGER').run();
 await e.DB.prepare('CREATE TABLE IF NOT EXISTS order_day_counters (day TEXT PRIMARY KEY,last_seq INTEGER NOT NULL)').run();
 await e.DB.prepare('CREATE INDEX IF NOT EXISTS idx_guest_orders_day_seq ON guest_orders (service_day, day_seq)').run();
 daySeqReady.add(e.DB);
}
export async function allocateDaySeq(e,day){
 await ensureDaySeq(e);
 const row=await e.DB.prepare('INSERT INTO order_day_counters(day,last_seq) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET last_seq=last_seq+1 RETURNING last_seq').bind(day).first();
 if(row&&Number.isInteger(row.last_seq))return row.last_seq;
 const cur=await e.DB.prepare('SELECT last_seq FROM order_day_counters WHERE day=?').bind(day).first();
 return cur?.last_seq;
}
export const newOrderId=(serviceDay,fulfil,seq)=>'HP-'+serviceDay.slice(2,4)+serviceDay.slice(5,7)+serviceDay.slice(8,10)+'-'+(ORDER_CHANNEL_LETTER[fulfil]||'T')+String(seq).padStart(4,'0');
/* v53 收银一步化：POS 开单号自动生成 日期(MMDD)-桌号/渠道-序号，如 1229-03-01；
   自提 PK、外卖 DL。序号按同营业日同前缀已用开单号最大值+1，冲突时服务端顺延，
   收银员改号留痕（operation_events pos_ref_changed：原自动号→改后号+操作人）。 */
export function posPrefix(o){
 const day=String(o.service_day||o.pickup_date||dubaiNow().date);
 const mmdd=day.slice(5,7)+day.slice(8,10);
 const channel=o.fulfil==='dinein'?String(o.table_id||'00').padStart(2,'0'):o.fulfil==='pickup'?'PK':'DL';
 return mmdd+'-'+channel+'-';
}
export function nextPosRef(o,used){
 const prefix=posPrefix(o);let seq=0;
 for(const ref of used){if(typeof ref==='string'&&ref.startsWith(prefix)){const n=Number.parseInt(ref.slice(prefix.length),10);if(Number.isInteger(n)&&n>seq)seq=n}}
 let candidate;do{seq++;candidate=prefix+String(seq).padStart(2,'0')}while(used.has(candidate));
 return candidate;
}
/* 批量给待核/待录 POS 订单分配建议号，同一批内不重号。existing: Set of "service_day|pos_ref" */
export function assignPosSuggestions(orders,existing){
 const usedByDay=new Map();
 for(const key of existing){const i=key.indexOf('|');const day=key.slice(0,i),ref=key.slice(i+1);
  if(!usedByDay.has(day))usedByDay.set(day,new Set());usedByDay.get(day).add(ref)}
 for(const o of orders){
  if(o.pos_ref||!['submitted','reviewed'].includes(o.status)){o.pos_suggested=null;continue}
  const day=o.service_day||o.pickup_date||'';
  if(!usedByDay.has(day))usedByDay.set(day,new Set());
  const used=usedByDay.get(day);o.pos_suggested=nextPosRef(o,used);used.add(o.pos_suggested);
 }
 return orders;
}
export async function suggestPosRef(e,o){
 const rows=await e.DB.prepare('SELECT pos_ref FROM guest_orders WHERE service_day IS ? AND pos_ref IS NOT NULL').bind(o.service_day??null).all();
 return nextPosRef(o,new Set((rows.results||[]).map(r=>r.pos_ref)));
}
async function tracePosChange(e,o,auto,final,user){
 if(!auto||auto===final)return;
 await logAudit(e,{staff:user,module:'order',entityType:'order',entityId:o.id,
  objectLabel:o.id+(o.table_id?' · '+o.table_id+'桌':''),action:'pos_ref_changed',field:'pos_ref',
  oldValue:auto,newValue:final,note:'POS auto '+auto+' -> '+final+' by staff:'+user.id});
}
async function notify(e,ctx,o,event){
 const map={cancel_approve:'cancel_approved',cancel_reject:'cancel_rejected'};
 event=map[event]||event;
 if(o.mode!=='live'||o.entered_by||!['reviewed','preparing','ready','completed','cancelled','cancel_approved','cancel_rejected','rejected','dispatch','deliver'].includes(event))return;
 const task=async()=>{
  /* E-P2-01：桌客（iPad 共享设备）订单的 user_id 是合成 id（table_guest:<桌>:<餐次>），
     不是 Telegram 数字 id，没有可达的顾客 chat。发送前先校验为纯数字 id：
     非数字一律跳过发送，guest_notice 记中性 'skipped'，不再以 NaN chat_id
     发起必失败的请求、也不误报 'failed'。 */
  const chatId=/^[0-9]+$/.test(String(o.user_id??''))?Number(o.user_id):null;
  if(chatId===null){
   await e.DB.prepare('UPDATE guest_orders SET guest_notice=? WHERE id=? AND updated_at=?').bind('skipped',o.id,o.updated_at).run();
   return;
  }
  let ok=false;
  try{
   const notice=guestNotice('order',event,{...o,items:JSON.parse(o.items_json||'[]'),confirmFee:!!dispatch(o).confirmFee},ctx.SITE);
   const sent=await ctx.tg(e,'sendMessage',{chat_id:chatId,text:notice.text,reply_markup:notice.reply_markup});
   ok=!!sent?.message_id;
  }catch{}
  await e.DB.prepare('UPDATE guest_orders SET guest_notice=? WHERE id=? AND updated_at=?').bind(ok?'sent':'failed',o.id,o.updated_at).run();
 };
 const job=task().catch(()=>{});
 if(ctx.waitUntil)ctx.waitUntil(job);else await job;
}

export async function submit(e,ctx,user,x,helpers,manual){
 const {json,bad}=ctx,{quoteItems,idOk,contact,meta,putFunnel}=helpers;
 if(!x||!idOk(x.key))return bad('invalid_request');
 if(manual&&!permitted(user,'manage_orders'))return bad('staff_permission_denied',403);
 const uid=manual?'staff:'+user.id:user.id;
 const lookup=()=>e.DB.prepare('SELECT * FROM guest_orders WHERE user_id=? AND client_key=? AND '+openOrder).bind(uid,x.key).first();
 const old=await lookup();
 if(old)return json({order:guestOrder(old),reused:true});
 const {cfg,items:available}=await menuCatalog(e),mode=cfg.live?'live':'trial',f=x.fulfil;
 if(cfg.paused)return bad('paused',409);
 if(cfg.live&&f==='delivery'&&!cfg.deliveryApproved)return bad('delivery_not_available',409);
 if(!['pickup','delivery','dinein'].includes(f)||!(cfg.live?x.acceptLive===true:x.acceptTrial===true))return bad('invalid_order');
 /* 渠道代录（员工端）：履约 fulfil 与来源 source 分开记。平台来源必须带平台单号，
    平台已支付单不重计税、不收本店配送费、不走本店收款（见下方 totals 与 record）。 */
 const source=manual?(MANUAL_SOURCES.includes(x.source)?x.source:'phone'):meta(x).source;
 const platform=isPlatformSource(source);
 const externalId=manual?text(x.external_order_id,80):'';
 const externalPaid=platform&&x.external_paid===true;
 if(platform&&!externalId)return bad('external_order_id_required');
 if(externalId){
  const dup=await e.DB.prepare('SELECT * FROM guest_orders WHERE source=? AND external_order_id=?').bind(source,externalId).first();
  if(dup)return json({order:guestOrder(dup),reused:true});
 }
 if(x.pay!=='cash'&&!(f==='delivery'&&x.pay==='card')&&!platform)return bad('invalid_payment_method');
 const dine=f==='dinein',delivery=f==='delivery';
 let c=dine?{name:'',phone:''}:contact(x);
 /* v103 服务端兜底预填：已登录顾客（非代录、非堂食）联系字段缺失/不合法时，
    用已存资料补齐——回头客二次下单不重填也能过校验（v101 验收不通过的修复
    之一）。已存资料也没有合格姓名/电话时维持原判定，不放宽校验本身。 */
 let savedProfile=null;
 if(!manual&&!dine&&!c){
  savedProfile=await readGuestContact(e,uid).catch(()=>null);
  if(savedProfile)c=contact({name:savedProfile.name,phone:savedProfile.phone});
 }
 if(manual&&dine)return bad('table_scan_required',409);
 const lines=quoteItems(x.items,available,f);
 if(!c||!lines)return bad('invalid_order');
 const local=dubaiNow(),day=dine?local.date:x.date,time=dine?local.time:x.time;
 /* v85：堂食不读顾客提交的 date/time，也不得被「期望时间」口径拦截——
    营业日走 currentServiceDay（窗口精确匹配 + 回落最近已开始营业日）；
    自提/配送仍按顾客所选 date/time 走 serviceDate 严格校验。 */
 const serviceDay=dine?await currentServiceDay(e):await serviceDate(e,day,time);
 if(!serviceDay)return bad('outside_hours',409);
 const when=ts(day,time),days=(Date.parse(day)-Date.parse(local.date))/86400000;
 if(!Number.isInteger(days)||days<0||days>7||!Number.isFinite(when)||(!dine&&when<Date.now()))return bad('outside_hours',409);
 let table=null,autoOpen=false;
 if(dine){
  /* v91 扫码自动开桌：先只读核桌码——餐次已存在仍要求 diningId 精确匹配；
     无餐次时先标记，待金额校验全过、真正入账前才自动开台，避免失败的
     提交凭空开台。桌码无效/停用/轮换在此仍拒（table_closed）。 */
  const row=await e.DB.prepare('SELECT id,dining_id FROM dining_tables WHERE code=? AND enabled=1').bind(text(x.code,120)).first();
  if(!row)return bad('table_closed',409);
  if(row.dining_id){
   /* 已开台：未带 diningId 的扫码单凭桌码并入当前餐次；带不匹配的
      diningId 是旧餐次残留，拒。 */
   if(text(x.diningId,80)&&row.dining_id!==text(x.diningId,80))return bad('table_closed',409);
   table={id:row.id,dining_id:row.dining_id};
  }else if(text(x.diningId,80))return bad('table_closed',409);
  else{table={id:row.id,dining_id:null};autoOpen=true}
 }
 let reservationId=null;
 if(x.reservation_id){
  const b=await e.DB.prepare("SELECT id,table_id,date FROM guest_reservations WHERE id=? AND user_id=? AND status='reviewed' AND mode=?").bind(text(x.reservation_id,80),uid,mode).first();
  if(!b||!dine||b.table_id!==table.id||b.date!==day)return bad('invalid_reservation_link',409);
  reservationId=b.id;
 }
 const sub=lines.reduce((s,i)=>s+i.lineFils,0);
 let discount=0,coupon=null;
 if(x.coupon_code){
  const offer=cfg.live&&!manual&&await checkCoupon(e,x.coupon_code,uid,sub);
  if(!offer)return bad('coupon_unavailable',409);
  discount=offer.discount;coupon=offer.code;
 }
 let fee=0,address='',details=null,addrParts=null;
 if(delivery){
  if(!platform&&sub<cfg.minDeliveryFils)return bad('minimum_order',409);
  let a=x.address;
  let parts=['area','building','floor','unit'].map(k=>text(a?.[k],90));
  /* v103：地址缺段时整段回落已存默认地址（与联系字段兜底同一口径）。 */
  if(!parts.every(Boolean)&&!manual){
   if(!savedProfile)savedProfile=await readGuestContact(e,uid).catch(()=>null);
   const pa=savedProfile?.address;
   if(pa&&['area','building','floor','unit'].every(k=>pa[k])){a=pa;parts=['area','building','floor','unit'].map(k=>text(pa[k],90))}
  }
  if(!parts.every(Boolean))return bad('invalid_address');
  const q=deliveryQuote(a,sub,false,cfg.origin);
  if(!q)return bad('outside_delivery_area',409);
  // Only keep the distance and address. The coordinates never enter the database.
  address=parts.join(' · ');fee=q.feeFils??0;
  addrParts={area:parts[0],building:parts[1],floor:parts[2],unit:parts[3]};
  details=JSON.stringify({km:q.km??null,pending:q.feeFils==null});
 }
 /* 平台单：配送费由平台收取，本店不加；运费待核标记对平台单不适用。 */
 if(platform){fee=0;if(details){const d0=JSON.parse(details);d0.pending=false;d0.platform=true;details=JSON.stringify(d0)}}
 /* 金额唯一口径：pricing.computeTotals 产出快照，服务端重算并校验前端期望总额。
    平台已支付单的总额已在平台侧含税结清，本店不再叠加 VAT。 */
 const totals=computeTotals({subtotalFils:sub,discountFils:discount,feeFils:fee},
  externalPaid?{...(await pricingConfig(e)),vatEnabled:false}:await pricingConfig(e));
 if(x.expected_total_fils!==totals.total_fils)return bad('stock_or_price_changed',409);
 if(autoOpen){
  /* 金额/优惠/时段校验全过，此刻才真正开台；开台失败（桌码刚被轮换等）
     整单按 table_closed 拒，绝不写入无餐次的堂食单。 */
  const opened=await guestAutoOpen(e.DB,{code:text(x.code,120),claimedDiningId:text(x.diningId,80),actor:uid});
  if(!opened)return bad('table_closed',409);
  table={id:opened.id,dining_id:opened.diningId};
 }
 const m=meta(x);
 /* v102：先原子分配当日全局流水再拼新长 ID；流水在全部校验通过、真正
    入账前才分配，失败的提交不占号（并发同 key 竞态落败一方会留空号，可接受）。 */
 const daySeq=await allocateDaySeq(e,serviceDay);
 const id=newOrderId(serviceDay,f,daySeq),now=Date.now();
 const record={id,day_seq:daySeq,user_id:uid,client_key:x.key,telegram_name:manual?'':text(user.name,120),telegram_username:manual?'':text(user.username,64),
 contact_name:c.name,phone:c.phone,fulfil:f,address,preferred_time:time,notes:text(x.note,800),items_json:JSON.stringify(lines),subtotal_fils:totals.subtotal_fils,fee_fils:totals.fee_fils,total_fils:totals.total_fils,payment_method:x.pay,
 vat_fils:totals.vat_fils,vat_rate_bps:totals.vat_rate_bps,pricing_version:totals.pricing_version,
 external_order_id:externalId||null,external_paid:externalPaid?1:0,payment_status:externalPaid?'collected':'not_collected',
 source,campaign:m.campaign,session_id:m.sid,created_at:now,updated_at:now,mode,reservation_id:reservationId,discount_fils:discount,coupon_code:coupon,
 dining_id:table?.dining_id??null,table_id:table?.id??null,pickup_date:dine?null:day,dispatch_json:details,service_day:serviceDay,entered_by:manual?user.id:null};
 const keys=Object.keys(record);
 const tableGuard=dine?' AND EXISTS (SELECT 1 FROM dining_tables WHERE code=? AND dining_id=? AND enabled=1)':'';
 const tableArgs=dine?[text(x.code,120),table.dining_id]:[];
 const intakeGuard=` AND COALESCE((SELECT json_extract(body,'$.paused') FROM restaurant_settings WHERE id=1),0)=0
  AND COALESCE((SELECT json_extract(body,'$.live') FROM restaurant_settings WHERE id=1),0)=?
  AND (?=0 OR EXISTS (SELECT 1 FROM restaurant_settings WHERE id=1 AND json_extract(body,'$.deliveryApproved')=1))`;
 try{
  // Check for duplicates before inventory triggers, even for simultaneous retries of the last portion.
  await e.DB.prepare('INSERT INTO guest_orders('+keys.join(',')+') SELECT '+keys.map(()=>'?').join(',')+' WHERE NOT EXISTS (SELECT 1 FROM guest_orders WHERE user_id=? AND client_key=?)'+tableGuard+intakeGuard).bind(...Object.values(record),uid,x.key,...tableArgs,Number(cfg.live),Number(cfg.live&&delivery)).run();
 }catch(err){
  for(const name of ['table_closed','coupon_unavailable','stock_or_price_changed'])if(String(err).includes(name))return bad(name,409);
  /* 并发代录同平台单号：唯一索引兜底，命中后回读既有单按复用返回。 */
  if(externalId&&/UNIQUE/i.test(String(err))){
   const dup=await e.DB.prepare('SELECT * FROM guest_orders WHERE source=? AND external_order_id=?').bind(source,externalId).first();
   if(dup)return json({order:guestOrder(dup),reused:true});
  }
  throw err;
 }
 const o=await lookup();
 if(!o)return bad(dine?'table_closed':'intake_changed',409);
 if(o.id!==id)return json({order:guestOrder(o),reused:true});
 /* v101 顾客资料持久化：自提/外卖新单提交成功后，把本次填写的联系人/电话/
    地址/偏好自动存为该身份的资料，回头客下次结账自动预填（改后提交即更新）。
    代录单（manual，操作身份是员工）与堂食（无联系字段）不写；自提无地址
    字段，不触碰已存地址；保存失败不影响订单本身。 */
 if(!manual&&(f==='pickup'||f==='delivery'))
  await saveGuestContact(e,uid,{name:c.name,phone:c.phone,note:record.notes,address:delivery?addrParts:null}).catch(()=>{});
 if(coupon)await logAudit(e,{actor:manual?'staff:'+user.id:'guest',role:manual?user.role:'guest',
  label:manual?(user.label||null):null,module:'coupon',entityType:'coupon',entityId:coupon,
  objectLabel:coupon+' · '+id,action:'coupon_redeemed',field:'discount_fils',oldValue:null,newValue:discount,
  source:manual?'backend':'miniapp',note:'order '+id});
 await putFunnel(e,m,'order_submitted').catch(()=>{});
 await queueAlert(e,ctx,'order',id,'submitted');
 return json({order:guestOrder(o)},201);
}

export async function changeOrder(e,ctx,user,x,guest=false){
 const {bad,json}=ctx;
 if(!guest&&!permitted(user,'manage_orders')&&!(permitted(user,'kitchen')&&x?.status==='ready'))return bad('staff_permission_denied',403);
 if(!x||typeof x.id!=='string')return bad('invalid_request');
 const o=await e.DB.prepare('SELECT * FROM guest_orders WHERE id=?'+(guest?' AND user_id=? AND '+openOrder:'')).bind(x.id,...(guest?[user.id]:[])).first();
 if(!o)return bad('not_found',404);
 const d=dispatch(o),action=x.status,manager=['owner','manager'].includes(user.role); /* v80：审批/特权动作归全权账号（老板/店长同级） */
 const set={updated_at:Math.max(Date.now(),o.updated_at+1),last_actor:guest?'guest':'staff:'+user.id,last_action:action};
 let autoPrep=null,guestPrep=false; /* v100 核单直达厨房：本次动作是否自动录 POS 进备餐 */
 if(guest){
  /* G16 交叉状态：普通取消申请待审批期间订单冻结（报告 §2.4/§5.4 冻结规则）。
     confirmFee 待确认（reviewed）时允许提交普通取消申请（见 operations.js cancel：
     reviewed 在可申请列表内），申请一经提交即冻结费用动作：审批完成前
     accept_fee / decline_fee 一律冲突拒绝，不得覆盖取消审批状态或费用状态；
     员工/老板处理审批期间同理（审批未决 = cancel_requests 行仍在）。
     无待审批取消时 decline_fee 语义不变：拒绝运费仍走下方直接撤单路径，
     不套用普通取消审批。 */
  if(await cancelPending(e,'order',o.id))return bad('already_cancel_requested',409);
  if(action==='decline_fee'&&o.status==='reviewed'&&d.confirmFee){
   set.status='cancelled';set.dispatch_json=JSON.stringify({...d,confirmFee:false});
  }else{
  if(action!=='accept_fee'||o.status!=='reviewed'||!d.confirmFee||x.total!==o.total_fils)return bad('conflict',409);
  d.confirmFee=false;set.dispatch_json=JSON.stringify(d);
  /* v100：运费确认是外卖进厨房的最后一道门禁——核单早已完成，确认落定后
     由下方收尾段自动生成 POS 号推进备餐（require_pos 触发器要求推进必须
     起于 reviewed+已认领+带 POS 号，故分两段写），不再等员工第二次点击。
     未认领/已有 POS 号时不推进。 */
  if(o.claimed_by&&!o.pos_ref)guestPrep=true;
  }
 }else{
  const pendingCancel=await cancelPending(e,'order',o.id);
  if(['cancel_approve','cancel_reject'].includes(action)){
   if(!manager)return bad('staff_permission_denied',403);
   if(!pendingCancel)return bad('no_cancel_request',409);
   if(action==='cancel_approve'){
    if(o.payment_status==='collected'||await e.DB.prepare("SELECT 1 FROM settlement_order_state WHERE order_id=? AND status<>'refunded'").bind(o.id).first())return bad('refund_required',409);
    set.status='cancelled';
   }
   if(text(x.note,500))set.staff_note=text(x.note,500);
   const r=await e.DB.prepare('UPDATE guest_orders SET '+Object.keys(set).map(k=>k+'=?').join(',')+' WHERE id=? AND status=? AND updated_at=?').bind(...Object.values(set),o.id,o.status,o.updated_at).run();
   if(!r.meta.changes)return bad('conflict',409);
   await e.DB.prepare("DELETE FROM cancel_requests WHERE entity_type='order' AND entity_id=?").bind(o.id).run();
   await queueAlert(e,ctx,'order',o.id,action==='cancel_approve'?'cancel_approved':'cancel_rejected');
   await notify(e,ctx,{...o,...set},action);
   /* v91 第 9 条：审批后若本餐次已全部终态且结清，自动清台回空桌。 */
   if(o.dining_id&&o.table_id)await autoClearIfSettled(e,ctx,o.table_id,o.dining_id).catch(()=>false);
   return json({ok:true});
  }
  if(pendingCancel)return bad('cancel_pending',409);
  const next={submitted:['reviewed','rejected'],reviewed:['preparing','rejected','release'],preparing:['ready','cancelled'],ready:['dispatch','deliver','completed','cancelled']};
  if(!next[o.status]?.includes(action)||o.payment_method==='usdt')return bad('invalid_transition',409);
  if(o.status==='reviewed'&&o.claimed_by!==user.id&&!(manager&&action==='release'))return bad('claimed',409);
  if(['rejected','cancelled'].includes(action)){
   if(o.payment_status==='collected'||await e.DB.prepare("SELECT 1 FROM settlement_order_state WHERE order_id=? AND status<>'refunded'").bind(o.id).first())return bad('refund_required',409);
   if(o.delivered_at&&!await e.DB.prepare("SELECT 1 FROM settlement_order_state WHERE order_id=? AND status='refunded'").bind(o.id).first())return bad('refund_required',409);
   if(!manager&&o.pos_ref)return bad('staff_permission_denied',403);
   if(!text(x.note,500))return bad('reason_required');
  }
  if(action==='release'){
   set.status='submitted';set.claimed_by=null;
   if(o.fulfil==='delivery')set.dispatch_json=JSON.stringify({km:d.km,pending:true});
  }else if(action==='reviewed'){
   set.claimed_by=user.id;
   if(o.fulfil!=='dinein'){
    if(await serviceDate(e,o.pickup_date,x.time)!==o.service_day||ts(o.pickup_date,x.time)<Date.now())return bad('outside_hours',409);
    set.preferred_time=x.time;
   }
   if(o.fulfil==='delivery'&&!isPlatformSource(o.source)){
    const q=deliveryQuote({km:x.km,creek:x.creek===true,city:x.city===true,area:'verified',building:'verified',floor:'verified',unit:'verified'},o.subtotal_fils,true);
    if(q?.feeFils==null)return bad('outside_delivery_area',409);
    /* 总额按订单快照口径重算（VAT 税基不含配送费，vat_fils 保持快照值）。 */
    const rt=retotalWithFee(o,q.feeFils);set.fee_fils=rt.fee_fils;set.total_fils=rt.total_fils;
    set.dispatch_json=JSON.stringify({km:q.km,creek:x.creek===true,city:x.city===true,confirmFee:!o.entered_by&&(d.pending||o.fee_fils!==q.feeFils)});
   }
   /* v100「核单直达厨房」：核单落定后由下方收尾段紧接着走原「录 POS」一步
      （changeOrder preparing）自动进备餐，不再要求第二次点击。先在此算出
      目标 POS 号：收银在核单/一步收款里预填了改号时按改号走（pos_ref/pos_auto
      透传，改动留痕与原录 POS 口径一致）；自动号已被同日其他单占用时顺延。
      外卖待顾客确认运费（confirmFee/pending）时停在 reviewed——门禁保留，
      顾客 accept_fee 后同口径自动推进（见 guest 分支与收尾段）。 */
   const dAfter=set.dispatch_json?JSON.parse(set.dispatch_json):d;
   if(!dAfter.confirmFee&&!dAfter.pending){
    const auto=text(x.pos_auto,80)||await suggestPosRef(e,o);
    let final=text(x.pos_ref,80)||auto;
    if(final===auto){
     const taken=await e.DB.prepare('SELECT 1 FROM guest_orders WHERE service_day IS ? AND pos_ref=? AND id<>?').bind(o.service_day??null,final,o.id).first();
     if(taken)final=await suggestPosRef(e,o);
    }
    autoPrep={auto,final};
   }
  }else if(action==='preparing'){
   /* v100 起核单已自动录 POS 进备餐；本动作保留为存量兜底（v100 前已核单未录
      POS 的旧单）与异常补录，校验口径不变。 */
   if(d.confirmFee||d.pending)return bad('fee_pending',409);
   if(!text(x.pos_ref,80)||x.verified!==true)return bad('pos_required',409);
   set.pos_ref=text(x.pos_ref,80);
   /* 自动号已被同日其他单占用（两名收银同时核单）时顺延到下一个空号，不重号。 */
   if(x.pos_auto&&set.pos_ref===text(x.pos_auto,80)){
    const taken=await e.DB.prepare('SELECT 1 FROM guest_orders WHERE service_day IS ? AND pos_ref=? AND id<>?').bind(o.service_day??null,set.pos_ref,o.id).first();
    if(taken)set.pos_ref=await suggestPosRef(e,o);
   }
  }else if(action==='dispatch'){
   if(o.fulfil!=='delivery'||d.driver||!text(x.driver,80))return bad('invalid_transition',409);
   /* 已配置司机名单时只能分派在册在岗司机（名单为空时维持自由填写）；存规范名。 */
   let driverName=text(x.driver,80);
   const activeDrivers=(await pricingConfig(e)).drivers.filter(d=>d.active);
   if(activeDrivers.length){
    const match=activeDrivers.find(d=>d.name===driverName||d.id===driverName);
    if(!match)return bad('unknown_driver',409);
    driverName=match.name;
   }
   set.dispatch_json=JSON.stringify({...d,driver:driverName,startedAt:set.updated_at});
  }else if(action==='deliver'){
   if(o.delivered_at||(o.fulfil==='delivery'&&(!d.driver||!text(x.proof,100))))return bad('invalid_transition',409);
   if(o.fulfil==='pickup'){
    /* 自提核验防误交餐：完整订单号，或下单手机号后 4 位（同号多单时先经
       /api/operations/pickup-lookup 选单，再逐单核验后 4 位）。 */
    const digits=s=>String(s||'').replace(/\D/g,'');
    const pv=digits(x.phone_verify);
    const byNumber=text(x.orderNumber,60).toUpperCase()===o.id;
    /* v102 短号核验：顾客出示短号（如 P0003，渠道字母须与本单渠道一致；
       只输数字时按本单当日流水比对）与本单当日流水一致即可，范围限
       当前营业日——跨日同号不会误交到隔夜未取的同号单；完整长 ID
       与手机号后 4 位口径不变。 */
    const shortMatch=text(x.orderNumber,60).toUpperCase().replace(/[\s-]/g,'').match(/^([A-Z])?(\d{1,4})$/);
    let byShort=false;
    if(o.day_seq!=null&&shortMatch&&(!shortMatch[1]||shortMatch[1]===ORDER_CHANNEL_LETTER[o.fulfil])&&Number.parseInt(shortMatch[2],10)===o.day_seq){
     const today=await currentServiceDay(e).catch(()=>null)||dubaiNow().date;
     byShort=o.service_day===today;
    }
    const byPhone=pv.length>=4&&digits(o.phone).slice(-4)===pv.slice(-4);
    if(!byNumber&&!byShort&&!byPhone)return bad('order_number_required',409);
   }
   if(o.fulfil==='delivery')set.dispatch_json=JSON.stringify({...d,proof:text(x.proof,100)});
   set.delivered_at=set.updated_at;
  }else if(action==='completed'){
   if(!o.delivered_at)return bad('handover_required',409);
   /* 平台已支付单的款项在平台侧结清，无本店小票，不要求 settlement 已结。 */
   if(!o.external_paid&&!await e.DB.prepare('SELECT 1 FROM settlement_order_state WHERE order_id=? AND settled=1').bind(o.id).first())return bad('payment_required',409);
  }
  if(!['dispatch','deliver','release'].includes(action))set.status=action;
  if(text(x.note,500))set.staff_note=text(x.note,500);
 }
 if(o.mode==='live'&&!guest&&!o.entered_by&&action!=='release')set.guest_notice='pending';
 /* 原子兜底：写入瞬间若已有待审批取消申请（检查后并发提交），同样拒绝，
    防止 accept/decline_fee 与取消申请竞态时覆盖冻结状态。cancel_approve/
    cancel_reject 走上方独立 UPDATE 并提前返回，不经过此处，不受影响。 */
 let result;try{result=await e.DB.prepare('UPDATE guest_orders SET '+Object.keys(set).map(k=>k+'=?').join(',')+' WHERE id=? AND status=? AND updated_at=? AND payment_status=? AND table_id IS ? AND NOT EXISTS (SELECT 1 FROM cancel_requests WHERE entity_type=\'order\' AND entity_id=?)').bind(...Object.values(set),o.id,o.status,o.updated_at,o.payment_status,o.table_id,o.id).run()}catch(err){
  for(const name of ['refund_required','payment_required'])if(String(err).includes(name))return bad(name,409);
  throw err;
 }
 if(!result.meta.changes)return bad('conflict',409);
 if(guest&&o.mode==='live')await queueAlert(e,ctx,'order',o.id,action);
 if(!guest){
  if(action==='preparing')await tracePosChange(e,o,text(x.pos_auto,80),set.pos_ref,user);
  if(o.mode==='live'||action==='completed')await queueAlert(e,ctx,'order',o.id,action);
  if(action==='completed'&&o.fulfil==='dinein'&&o.table_id)await queueAlert(e,ctx,'table',o.table_id+':'+(o.dining_id||o.id),'clear_needed',{id:o.table_id});
  await notify(e,ctx,{...o,...set},action);
 }
 /* v100 收尾推进（核单直达厨房）：上方主更新只到 reviewed，以下才进备餐——
    require_pos 触发器要求进入 preparing 必须 OLD.status='reviewed'、已认领、
    NEW.pos_ref 非空，单条 UPDATE 跨两级会被触发器拦下，故分段写。 */
 if(autoPrep){
  /* 员工核单：紧接着复用原「录 POS」一步（同函数、同校验、同改号留痕与
     preparing 口径的厨房提醒/顾客通知），成功后以其响应（含 pos_ref）作为
     本次核单结果；推进失败不回滚核单，订单停在 reviewed 旧状态，
     员工仍可走原录 POS 入口兜底。 */
  const r2=await changeOrder(e,ctx,user,{type:'order',id:o.id,status:'preparing',pos_ref:autoPrep.final,pos_auto:autoPrep.auto,verified:true});
  if(r2.ok)return r2;
  return json({ok:true,pos_pending:true});
 }
 if(guestPrep){
  /* 顾客确认运费：无员工会话可借，直接一段定向 UPDATE 推进（触发器三条件
     已由 reviewed + claimed_by + 新生成 POS 号满足）；审计行由 service_progress
     触发器以 last_action='preparing'、actor='guest' 记录，紧随 accept_fee 行。 */
  const posRef=await suggestPosRef(e,o);
  const adv=await e.DB.prepare("UPDATE guest_orders SET status='preparing',pos_ref=?,updated_at=?,last_action='preparing',last_actor='guest' WHERE id=? AND status='reviewed' AND pos_ref IS NULL").bind(posRef,Math.max(Date.now(),set.updated_at+1),o.id).run().catch(()=>null);
  if(adv?.meta?.changes){
   if(o.mode==='live'){await queueAlert(e,ctx,'order',o.id,'preparing');await notify(e,ctx,{...o,...set,status:'preparing',pos_ref:posRef},'preparing')}
   return json({ok:true,pos_ref:posRef});
  }
 }
 /* v91 第 9 条：本单进入终态后，若所属餐次已全部终态且已完成单全部结清，
    自动清台回空桌待客（失败不影响订单动作本身，手动清台兜底）。 */
 if(o.dining_id&&o.table_id&&['completed','cancelled','rejected'].includes(set.status||action))
  await autoClearIfSettled(e,ctx,o.table_id,o.dining_id).catch(()=>false);
 return json(action==='preparing'?{ok:true,pos_ref:set.pos_ref}:{ok:true});
}

/* v53「核单并收款」一步（顾客已付款场景）：认领核单 → 自动 POS 号录入备餐 →
   登记收款（金额=应收、小票号默认 POS 号），订单停在备餐中且已结清，
   后续备妥/上桌/完结不再重复收款。任一步失败返回阶段信息，已推进的状态保留，
   再次调用只补收款（preparing/ready 未结清也可直接调用补登记）。
   collectTicket 由 operations.js 注入，避免与 settlement.js 循环引用。 */
export async function reviewCollect(e,ctx,user,x,collectTicket){
 const {bad,json}=ctx;
 if(!permitted(user,'manage_orders')||!permitted(user,'financial_view'))return bad('staff_permission_denied',403);
 if(!x||typeof x.id!=='string'||!['cash','card','other'].includes(x.method))return bad('invalid_request');
 let o=await e.DB.prepare('SELECT * FROM guest_orders WHERE id=?').bind(x.id).first();
 if(!o)return bad('not_found',404);
 if(o.payment_method==='usdt')return bad('invalid_transition',409);
 /* 平台已支付单不得再走本店收款，避免重复收款。 */
 if(o.external_paid)return bad('external_paid',409);
 if(await cancelPending(e,'order',o.id))return bad('cancel_pending',409);
 const settled=await e.DB.prepare('SELECT 1 FROM settlement_order_state WHERE order_id=? AND settled=1').bind(o.id).first();
 if(settled)return json({ok:true,already:true,pos_ref:o.pos_ref,status:o.status,settled:true});
 if(!['submitted','reviewed','preparing','ready'].includes(o.status))return bad('invalid_transition',409);
 const d=dispatch(o);
 if(d.confirmFee||d.pending)return bad('fee_pending',409);
 if(o.status==='submitted'){
  /* 外卖核单需核实距离/运费，不能一步收款；先走正常核单，顾客确认总额后再收款。 */
  if(o.fulfil==='delivery')return bad('delivery_review_required',409);
  /* v100：核单已合并自动录 POS——收银预填的改号随核单一并透传（留痕口径不变）。 */
  const r=await changeOrder(e,ctx,user,{type:'order',id:o.id,status:'reviewed',time:o.preferred_time,pos_ref:text(x.pos_ref,80)||undefined,pos_auto:text(x.pos_auto,80)||undefined});
  if(!r.ok)return r;
  o=await e.DB.prepare('SELECT * FROM guest_orders WHERE id=?').bind(o.id).first();
 }
 if(o.status==='reviewed'){
  const auto=text(x.pos_auto,80)||await suggestPosRef(e,o);
  const posRef=text(x.pos_ref,80)||auto;
  const r=await changeOrder(e,ctx,user,{type:'order',id:o.id,status:'preparing',pos_ref:posRef,pos_auto:auto,verified:true});
  if(!r.ok)return r;
  const body=await r.clone().json().catch(()=>({}));
  o=await e.DB.prepare('SELECT * FROM guest_orders WHERE id=?').bind(o.id).first();
  if(body.pos_ref)o.pos_ref=body.pos_ref;
 }
 const day=o.service_day||o.pickup_date;
 if(!day)return bad('invalid_request');
 const ticketNo=text(x.ticket_no,80)||o.pos_ref;
 const terminal=text(x.terminal,80)||'POS';
 const result=await collectTicket(e.DB,user,{action:'collect',mode:o.mode,service_day:day,terminal,
  ticket_no:ticketNo,method:x.method,amount_fils:o.total_fils,
  allocations:[{order_id:o.id,amount_fils:o.total_fils}]},ctx);
 if(!result.ok){
  const body=await result.clone().json().catch(()=>({}));
  return json({ok:false,error:body.error||'settlement_conflict',stage:'collect',pos_ref:o.pos_ref,status:o.status},result.status);
 }
 const body=await result.json().catch(()=>({}));
 return json({ok:true,pos_ref:o.pos_ref,ticket_id:body.ticket_id||null,status:o.status,settled:body.settled!==false});
}
