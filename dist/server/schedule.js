import {quoteItems} from './operations.js';
import {menuCatalog, settings} from './launch.js';
import {permitted} from './staff.js';
import {queueAlert,guestNotice} from './notifications.js';
import {ensureCancelTable,cancelPending} from './service.js';
import {logAudit,logDiff} from './audit.js';
import {ZONE_LABELS} from './seating-data.js';

const DAY = 1440, STAY = 90, ROOT = '/api/operations/schedule';
const clean = (x,n) => typeof x === 'string' ? x.trim().slice(0,n) : '';
const uuid = x => typeof x === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const validTime = x => typeof x === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x);
const validDate = x => typeof x === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(x)
  && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10) === x;
const shift = (date,n) => new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
const minute = t => +t.slice(0,2)*60 + +t.slice(3);
const clock = n => String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const party = n => Number.isInteger(n) && n>=1 && n<=30;
const inWindow = (date,today) => date>today && date<=shift(today,7);
const amount = x => x==null || (Number.isSafeInteger(x) && x>=0);

export function dubaiNow(){
  const local = new Date(Date.now()+4*3600000).toISOString();
  return {date:local.slice(0,10),time:local.slice(11,16)};
}

function normal(date){
  const weekend = [5,6,0].includes(new Date(date).getUTCDay());
  return {date,closed:false,opening:'12:00',cutoff:weekend?'23:45':'22:45',closing:weekend?'00:00':'23:00'};
}
// Minutes relative to the start of the service date. A closing after midnight
// belongs to the preceding opening, even when tomorrow has a different rule.
function bounds(h){
  if(h.closed) return null;
  const open=minute(h.opening);
  const end=t=>minute(t)+(minute(t)<open?DAY:0);
  return {open,cut:end(h.cutoff),close:end(h.closing)};
}
async function calendar(e,date){
  const days=[shift(date,-1),date,shift(date,1)];
  const {results}=await e.DB.prepare('SELECT * FROM schedule_hours WHERE date BETWEEN ? AND ?')
    .bind(days[0],days[2]).all();
  return days.map(d=>{
    const row=results.find(x=>x.date===d);
    return row?{...row,closed:!!row.closed}:normal(d);
  });
}
// Keep the time check valid up to the write, including simultaneous holiday edits.
function unchanged(days){
  return {
    sql:days.map(()=>"COALESCE((SELECT revision FROM schedule_hours WHERE date=?),'')=?").join(' AND '),
    args:days.flatMap(h=>[h.date,h.revision||''])
  };
}
function serviceDay(days,time,duration){
  for(const [i,h] of days.slice(0,2).entries()){
    const b=bounds(h), start=minute(time)+(i===0?DAY:0);
    if(b && start>=b.open && start<b.cut && start+duration<=b.close) return h.date;
  }
  return null;
}
export async function serviceDate(e,date,time){
  if(!validDate(date)||!validTime(time)) return null;
  return serviceDay(await calendar(e,date),time,0);
}
/* 堂食单的所属营业日（v85）：堂食没有「期望时间」——顾客已绑定员工开台的
   餐次，提交时刻只是当前时刻。先按当前时刻精确匹配服务窗口；不在窗口内
   （打烊后、凌晨、开台早于营业开始）时，回落到最近一个已开始营业的营业
   日，使餐次内续点不被自提口径的时间校验拦截。打烊日（closed）不作回落
   目标；两天内没有已开始的营业日时返回 null，维持拦截。 */
export async function currentServiceDay(e){
  const now=dubaiNow();
  const exact=await serviceDate(e,now.date,now.time);
  if(exact)return exact;
  const nowMs=Date.now();
  for(const back of [0,1]){
    const date=shift(now.date,-back),h=(await calendar(e,date))[1],b=bounds(h);
    if(!b)continue;
    if(nowMs>=Date.parse(date+'T00:00:00+04:00')+b.open*60000)return date;
  }
  return null;
}
export async function inService(e,date,time){
  return (await serviceDate(e,date,time))!==null;
}

async function changeHours(e,ctx,user,x){
  const {json,bad}=ctx;
  if(!['owner','manager'].includes(user.role)) return bad('staff_permission_denied',403); /* v80：营业时间归全权账号（老板/店长同级） */
  const {date,opening,cutoff,closing}=x;
  if(!validDate(date)||date<dubaiNow().date) return bad('invalid_date');
  const days=await calendar(e,date);
  if(x.revision!==undefined && x.revision!==(days[1].revision||null)) return bad('conflict',409);
  const next=x.reset===true?normal(date):{date,closed:x.closed===true,opening,cutoff,closing};
  if(!next.closed && ![next.opening,next.cutoff,next.closing].every(validTime)) return bad('invalid_hours');
  const b=bounds(next), before=bounds(days[0]), after=bounds(days[2]);
  if(b && (b.cut<=b.open || b.cut>b.close || before?.close>DAY+b.open || (after && b.close>DAY+after.open)))
    return bad('invalid_hours');
  // Never shorten a shift past an existing confirmation. Recheck inside the write.
  const check=unchanged(days);
  const start="(CASE WHEN date>? THEN 1440 ELSE 0 END + CAST(substr(time,1,2) AS INTEGER)*60 + CAST(substr(time,4,2) AS INTEGER))";
  const guard=`${check.sql} AND NOT EXISTS (
    SELECT 1 FROM guest_reservations WHERE status='reviewed' AND COALESCE(service_day,date)=?
    AND (${start} < ? OR ${start} > ?))`;
  const args=[...check.args,date,date,b?.open??0,date,b?Math.min(b.cut-1,b.close-STAY):-1];
  const ts=Date.now();
  const result=x.reset===true
    ? await e.DB.prepare(`DELETE FROM schedule_hours WHERE date=? AND ${guard}`).bind(date,...args).run()
    : await e.DB.prepare(`INSERT INTO schedule_hours(date,closed,opening,cutoff,closing,revision,updated_by,updated_at)
        SELECT ?,?,?,?,?,?,?,? WHERE ${guard}
        ON CONFLICT(date) DO UPDATE SET closed=excluded.closed,opening=excluded.opening,
        cutoff=excluded.cutoff,closing=excluded.closing,revision=excluded.revision,
        updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
      .bind(date,+next.closed,next.closed?null:opening,next.closed?null:cutoff,next.closed?null:closing,
        crypto.randomUUID(),user.id,ts,...args).run();
  if(!result.meta.changes) return bad('active_booking_conflict',409);
  await event(e,'schedule',date,x.reset===true?'reset':next.closed?'closed':'changed','staff:'+user.id,
    next.closed?'':[next.opening,next.cutoff,next.closing].join(' '),
    {role:user.role,label:user.label,objectLabel:'营业时段 '+date,field:'hours',
     oldValue:days[1].closed?'closed':[days[1].opening,days[1].cutoff,days[1].closing].join(' '),
     newValue:next.closed?'closed':[next.opening,next.cutoff,next.closing].join(' ')});
  return json({ok:true});
}

const tables = async e => (await e.DB.prepare(
  `SELECT t.id,t.area,t.capacity,t.floor,t.zone,t.table_type AS type,t.capacity_min AS capacityMin,
   p.id AS policyId,p.version AS policyVersion,p.minimum_fils AS policyMinimum,p.deposit_fils AS policyDeposit,
   p.forfeiture AS policyForfeiture
   FROM dining_tables t LEFT JOIN seating_policies p ON p.id=t.policy_id
   WHERE t.enabled=1 ORDER BY t.capacity,t.id`).all()).results;
async function availability(e,ctx,url){
  const date=url.searchParams.get('date'), guests=Number(url.searchParams.get('guests'));
  const result=await bookingAvailability(e,date,guests,url.searchParams.get('zone')||null);
  return result?ctx.json({live:result.live,slots:result.slots}):ctx.bad('invalid_request');
}

// Guest-facing summary. Never pass table identifiers, reservations or operator details to chat.
export async function bookingAvailability(e,date,guests,zone=null){
  if(!validDate(date)||!party(guests))return null;
  if(zone!==null&&!(zone in ZONE_LABELS))return null;
  const eligible=inWindow(date,dubaiNow().date);
  const [cfg,days,allSeats]=await Promise.all([settings(e),calendar(e,date),tables(e)]);
  const seats=zone?allSeats.filter(t=>t.zone===zone):allSeats;
  const busy=new Map();
  if(eligible){
    const rows=await e.DB.prepare(`SELECT date,time,table_id FROM guest_reservations
      WHERE mode=? AND date BETWEEN ? AND ? AND status IN ('reviewed','completed') AND table_id IS NOT NULL`)
      .bind(cfg.live?'live':'trial',days[0].date,days[2].date).all();
    for(const row of rows.results){
      if(!busy.has(row.table_id)) busy.set(row.table_id,[]);
      busy.get(row.table_id).push(minute(row.time)+(row.date<date?-DAY:row.date>date?DAY:0));
    }
  }
  // Include disabled times too: the legacy page only disables explicitly false entries.
  const times=new Set();
  for(let n=0;n<DAY;n+=15) times.add(n);
  if(validTime(cfg.opening) && [30,60,90,120].includes(cfg.slotMinutes))
    for(let n=minute(cfg.opening);n<DAY;n+=cfg.slotMinutes) times.add(n);
  const slots=[...times].sort((a,b)=>a-b).map(n=>{
    const time=clock(n);
    const available=eligible && !cfg.paused && !!serviceDay(days,time,STAY) &&
      seats.some(t=>t.capacity>=guests && !busy.get(t.id)?.some(m=>Math.abs(n-m)<STAY));
    /* inHours: 该时刻落在营业窗口内（开市至截单）；顾客端只展示窗口内时段，
       避免 00:00 起整日禁用时段刷屏（设计图 07 只列可订时段）。 */
    return {time,available,inHours:!!serviceDay(days,time,0)};
  });
  return {live:cfg.live,paused:cfg.paused,eligible,slots};
}

export async function publicHours(e,date){
  if(!validDate(date))return null;
  const [,h]=await calendar(e,date);
  if(h.closed)return {closed:true};
  return {closed:false,opening:h.opening,cutoff:h.cutoff,closing:h.closing};
}

const tgEnsured=new WeakSet();
async function ensureReservationTg(e){
 if(!e?.DB||tgEnsured.has(e.DB))return;
 const cols=await e.DB.prepare("SELECT name FROM pragma_table_info('guest_reservations')").all();
 if(!(cols.results||[]).some(c=>c.name==='tg_user_id'))
  await e.DB.prepare("ALTER TABLE guest_reservations ADD COLUMN tg_user_id TEXT").run();
 tgEnsured.add(e.DB);
}
function customer(row){
  const {id,date,time,guests,occasion,status,created_at,updated_at,staff_note,mode,table_id,
    pref_zone,pref_table_id,expand_status,policy_id,policy_version,policy_forfeiture,deposit_fils,minimum_fils}=row;
  return {id,date,time,guests,occasion,status,created_at,updated_at,staff_note,mode,table_id,
    pref_zone:pref_zone??null,pref_table_id:pref_table_id??null,expand_status:expand_status??'none',
    policy_id:policy_id??null,policy_version:policy_version??null,
    /* 订金快照：金额 + 没收口径随确认时政策一并冻结，顾客据此在付款前看到规则。 */
    policy_forfeiture:policy_forfeiture??null,deposit_fils:deposit_fils??null,minimum_fils:minimum_fils??null,
    preorder:JSON.parse(row.preorder_json)};
}
async function event(e,type,id,state,actor,note,extra={}){
  const staffId=typeof actor==='string'&&actor.startsWith('staff:')?actor.slice(6):null;
  await logAudit(e,{actor,role:actor==='guest'?'guest':extra.role||null,label:extra.label||null,
   module:type==='schedule'?'settings':type,entityType:type,entityId:id,objectLabel:extra.objectLabel||id,
   action:state,field:extra.field||'status',oldValue:extra.oldValue??null,newValue:extra.newValue??state,
   source:actor==='guest'?'miniapp':'backend',note});
}
function budgetFils(value){
  if(value==null||value==='') return null;
  if(!['number','string'].includes(typeof value)||!/^\d{1,6}(?:\.\d{1,2})?$/.test(String(value))) return NaN;
  const [whole,part='']=String(value).split('.');
  return Number(whole)*100+Number(part.padEnd(2,'0'));
}

async function submit(e,ctx,user,x,manual){
  const {json,bad}=ctx;
  if(!uuid(x.key)) return bad('invalid_request');
  // Staff entries are never associated with a guest by an unverified phone number.
  const uid=manual?'staff:'+user.id:user.id;
  const lookup=()=>e.DB.prepare('SELECT * FROM guest_reservations WHERE user_id=? AND client_key=?').bind(uid,x.key).first();
  const old=await lookup();
  if(old) return json({reservation:customer(old),reused:true});
  const {date,time,guests,occasion}=x;
  const name=clean(x.name,120), phone=clean(x.phone,40), budget=budgetFils(x.budget);
  if(!name||!/^[+\d ().-]{5,40}$/.test(phone)||phone.replace(/\D/g,'').length<6||
      !validDate(date)||!validTime(time)||!party(guests)||!amount(budget)||budget>10000000||
      !['casual','sunset','business','celebration','tea'].includes(occasion)) return bad('invalid_reservation');
  if(!inWindow(date,dubaiNow().date)) return bad('reservation_window',409);
  if(manual && (!['phone','whatsapp','walk_in','telegram','other'].includes(x.source)||
      !amount(x.minimum_fils)||!amount(x.deposit_fils))) return bad('invalid_reservation');
  // Seating preferences are hints for the reviewer, never a hold: a zone must
  // be a canonical zone and a preferred table must exist and be enabled.
  const prefZone=x.pref_zone==null?null:x.pref_zone;
  if(prefZone!==null&&!(prefZone in ZONE_LABELS)) return bad('invalid_reservation');
  let prefTable=null;
  if(x.pref_table_id!=null){
    if(typeof x.pref_table_id!=='string'||!x.pref_table_id.trim()||x.pref_table_id.trim().length>24)
      return bad('invalid_reservation');
    prefTable=x.pref_table_id.trim();
    const found=await e.DB.prepare('SELECT id FROM dining_tables WHERE enabled=1 AND id=?').bind(prefTable).first();
    if(!found) return bad('invalid_reservation');
  }
  const expand=x.expand===true?'pending':'none';
  const [{cfg,items},days]=await Promise.all([menuCatalog(e),calendar(e,date)]);
  if(cfg.paused)return bad('paused',409);
  const mode=cfg.live?'live':'trial';
  if(manual && x.mode!=null && x.mode!==mode) return bad('conflict',409);
  if(!manual && (cfg.live?x.acceptLive!==true:x.acceptTrial!==true)) return bad('invalid_reservation');
  const service=serviceDay(days,time,STAY);
  if(!service) return bad('slot_unavailable',409);
  const preorder=x.items===undefined||(Array.isArray(x.items)&&!x.items.length)?[]:quoteItems(x.items,items,'dinein');
  if(!preorder) return bad('invalid_preorder',409);
  const source=manual?x.source:['telegram_direct','telegram_bot','whatsapp','web'].includes(x.source)?x.source:'web';
  const sid=!manual&&uuid(x.sid)?x.sid:null, campaign=!manual&&uuid(x.campaign)?x.campaign:null;
  const id='RS-'+crypto.randomUUID().toUpperCase(),ts=Date.now(), check=unchanged(days);
  await ensureReservationTg(e);
  // The form's Telegram field wins when it holds a valid @username; otherwise
  // fall back to the signed-in Telegram account. The TG user id always comes
  // from the verified session, never from the request body.
  const tgRaw=typeof x.telegram_username==='string'?x.telegram_username.trim().replace(/^@+/,''):'';
  const tgUsername=manual?'':(/^[A-Za-z0-9_]{5,32}$/.test(tgRaw)?tgRaw:clean(user.username,64));
  const tgUserId=manual?null:(user.id!=null?String(user.id):null);
  const values=[id,uid,x.key,manual?'':clean(user.name,120),tgUsername,name,phone,
    date,time,guests,occasion,budget,clean(x.note,800),source,campaign,sid,ts,ts,mode,JSON.stringify(preorder),
    manual?user.id:null,manual?x.minimum_fils??null:null,manual?x.deposit_fils??null:null,service,tgUserId,
    prefZone,prefTable,expand];
  const result=await e.DB.prepare(`INSERT INTO guest_reservations(
      id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,date,time,guests,
      occasion,budget_fils,notes,source,campaign,session_id,created_at,updated_at,mode,preorder_json,
      entered_by,minimum_fils,deposit_fils,service_day,tg_user_id,pref_zone,pref_table_id,expand_status)
    SELECT ${values.map(()=>'?').join(',')} WHERE ${check.sql}
      AND (EXISTS(SELECT 1 FROM dining_tables WHERE enabled=1 AND capacity>=?) OR ?='pending')
      AND COALESCE((SELECT json_extract(body,'$.paused') FROM restaurant_settings WHERE id=1),0)=0
      AND COALESCE((SELECT json_extract(body,'$.live') FROM restaurant_settings WHERE id=1),0)=?
    ON CONFLICT(user_id,client_key) DO NOTHING`).bind(...values,...check.args,guests,expand,Number(cfg.live)).run();
  const row=await lookup();
  if(!row) return bad('slot_unavailable',409);
  if(!result.meta.changes) return json({reservation:customer(row),reused:true});
  await event(e,'reservation',id,'submitted',manual?'staff:'+user.id:'guest',source,{role:manual?user.role:'guest',label:manual?user.label:null,objectLabel:id+' · '+date+' '+time,oldValue:null,newValue:'submitted'});
  if(sid) await e.DB.prepare(`INSERT OR IGNORE INTO funnel_sessions(session_id,event,source,campaign,created_at)
    VALUES (?,'reservation_submitted',?,?,?)`).bind(sid,source,campaign,ts).run();
  await queueAlert(e,ctx,'reservation',id,'submitted');
  return json({reservation:customer(row)},201);
}

const transitions={submitted:['reviewed','rejected','cancelled'],reviewed:['completed','cancelled']};
const labels={reviewed:'已确认 / Confirmed',completed:'已完成 / Completed',cancelled:'已撤销 / Cancelled',cancel_approved:'取消申请已同意，预约已取消 / Cancellation approved',cancel_rejected:'取消申请未通过，预约继续保留 / Cancellation declined, booking kept',rejected:'未接受 / Declined'};
export async function changeReservation(e,ctx,user,x){
  const {json,bad}=ctx;
  if(typeof x.id!=='string'||!(Object.hasOwn(labels,x.status)||['cancel_approve','cancel_reject'].includes(x.status))) return bad('invalid_request');
  const row=await e.DB.prepare('SELECT * FROM guest_reservations WHERE id=?').bind(x.id).first();
  if(!row) return bad('invalid_transition',409);
  const pendingCancel=await cancelPending(e,'reservation',row.id);
  if(['cancel_approve','cancel_reject'].includes(x.status)){
    if(!['owner','manager'].includes(user.role)) return bad('staff_permission_denied',403); /* v80：取消审批归全权账号（老板/店长同级） */
    if(!pendingCancel) return bad('no_cancel_request',409);
    const note0=clean(x.note,500),ts0=Date.now(),notice0=row.mode==='live'&&!row.entered_by?'pending':null;
    const r0=await e.DB.prepare('UPDATE guest_reservations SET status=?,staff_note=?,updated_at=?,guest_notice=? WHERE id=? AND status=?')
      .bind(x.status==='cancel_approve'?'cancelled':row.status,note0,ts0,notice0,row.id,row.status).run();
    if(!r0.meta.changes) return bad('conflict',409);
    await e.DB.prepare("DELETE FROM cancel_requests WHERE entity_type='reservation' AND entity_id=?").bind(row.id).run();
    await event(e,'reservation',row.id,x.status,'staff:'+user.id,note0,{role:user.role,label:user.label,objectLabel:row.id+' · '+row.date+' '+row.time,oldValue:row.status,newValue:x.status==='cancel_approve'?'cancelled':row.status});
    await queueAlert(e,ctx,'reservation',row.id,x.status==='cancel_approve'?'cancel_approved':'cancel_rejected');
    if(notice0){/* 同 E-P2-01 口径：非 Telegram 数字 id（桌客合成 id）跳过发送并记 'skipped'，不以 NaN chat_id 误发/误报。 */
      if(!/^[0-9]+$/.test(String(row.user_id??''))){await e.DB.prepare('UPDATE guest_reservations SET guest_notice=? WHERE id=?').bind('skipped',row.id).run()}
      else{let sent=false;try{const n=guestNotice('reservation',x.status==='cancel_approve'?'cancel_approved':'cancel_rejected',{...row,staff_note:note0},ctx.SITE);const m=await ctx.tg(e,'sendMessage',{chat_id:Number(row.user_id),text:n.text,reply_markup:n.reply_markup});sent=!!m?.message_id}catch{}
      await e.DB.prepare('UPDATE guest_reservations SET guest_notice=? WHERE id=?').bind(sent?'sent':'failed',row.id).run();}}
    const cur=await e.DB.prepare('SELECT * FROM guest_reservations WHERE id=?').bind(row.id).first();
    return json({ok:true,reservation:customer(cur)});
  }
  if(pendingCancel) return bad('cancel_pending',409);
  if(!transitions[row.status]?.includes(x.status)) return bad('invalid_transition',409);
  const note=clean(x.note,500), ts=Date.now(), notice=row.mode==='live'&&!row.entered_by?'pending':null;
  if(x.status==='reviewed'){
    const now=dubaiNow(), days=await calendar(e,row.date);
    const service=serviceDay(days,row.time,STAY), check=unchanged(days);
    if(!service || row.date+'T'+row.time<now.date+'T'+now.time || row.date>shift(now.date,7))
      return bad('slot_unavailable',409);
    if(!amount(x.minimum_fils)||!amount(x.deposit_fils)||(x.table_id!=null && typeof x.table_id!=='string'))
      return bad('invalid_request');
    const chosen=x.table_id||null;
    // Expansion (party larger than any single table) is decided by
    // owner/manager only, alongside the review. Approval relaxes the
    // capacity guard solely for the table the reviewer explicitly assigns;
    // it never charges or forfeits a deposit.
    let expandStatus=row.expand_status||'none';
    if(x.expand!==undefined){
      if(!['approved','rejected'].includes(x.expand)||expandStatus!=='pending') return bad('invalid_request');
      if(!['owner','manager'].includes(user.role)) return bad('staff_permission_denied',403); /* v80：扩容审批归全权账号（老板/店长同级） */
      expandStatus=x.expand;
      // Persist the decision on its own first: it must survive even when no
      // seat can be assigned in this same request (e.g. rejection, or the
      // approved table is busy), so the pending flag never gets stuck.
      await e.DB.prepare(`UPDATE guest_reservations SET expand_status=?,updated_at=?
        WHERE id=? AND status='submitted' AND expand_status='pending'`)
        .bind(expandStatus,ts,row.id).run();
    }
    // Policy defaults: staff-entered amounts win, then amounts already on the
    // booking, then the assigned table's active seating policy (snapshotted
    // with its version so later policy edits never rewrite this booking).
    const policy=chosen?await e.DB.prepare(`SELECT p.id,p.version,p.minimum_fils,p.deposit_fils,p.forfeiture
      FROM seating_policies p JOIN dining_tables t ON t.policy_id=p.id WHERE t.id=?`).bind(chosen).first():null;
    const minimum_fils=x.minimum_fils!==undefined?x.minimum_fils:(row.minimum_fils??policy?.minimum_fils??null);
    const deposit_fils=x.deposit_fils!==undefined?x.deposit_fils:(row.deposit_fils??policy?.deposit_fils??null);
    /* 没收口径随政策版本一起快照（v78 定版 non_refundable）；员工手填金额不改口径。 */
    const policy_forfeiture=policy?.forfeiture??row.policy_forfeiture??null;
    const expandOk=expandStatus==='approved'&&chosen?1:0;
    // One SQLite write chooses and locks the smallest suitable free table.
    // Absolute timestamps handle [start,start+90) across adjacent calendar dates.
    const result=await e.DB.prepare(`UPDATE guest_reservations SET status='reviewed',
        table_id=seat.id,service_day=?,minimum_fils=?,deposit_fils=?,staff_note=?,updated_at=?,guest_notice=?,
        expand_status=?,policy_id=?,policy_version=?,policy_forfeiture=?
      FROM (SELECT t.id FROM dining_tables t
        WHERE t.enabled=1 AND (?=1 OR t.capacity>=?) AND (? IS NULL OR t.id=?)
        AND NOT EXISTS (SELECT 1 FROM guest_reservations b
          WHERE b.mode=? AND b.table_id=t.id AND b.status IN ('reviewed','completed')
          AND b.date BETWEEN ? AND ?
          AND abs(unixepoch(b.date||' '||b.time)-unixepoch(?))<?)
        ORDER BY (CASE WHEN ? IS NOT NULL AND t.id=? THEN 0 ELSE 1 END),
          (CASE WHEN ? IS NOT NULL AND t.zone=? THEN 0 ELSE 1 END),
          t.capacity,t.id LIMIT 1) seat
      WHERE guest_reservations.id=? AND status='submitted' AND ${check.sql}`)
      .bind(service,minimum_fils,deposit_fils,note,ts,notice,expandStatus,
        policy?.id??row.policy_id??null,policy?.version??row.policy_version??null,policy_forfeiture,
        expandOk,row.guests,chosen,chosen,row.mode,days[0].date,days[2].date,row.date+' '+row.time,STAY*60,
        row.pref_table_id??null,row.pref_table_id??null,row.pref_zone??null,row.pref_zone??null,
        row.id,...check.args).run();
    if(!result.meta.changes) return bad('slot_unavailable',409);
    if(!chosen){
      // Auto-assigned: snapshot the assigned table's policy for any amount
      // the reviewer left unset.
      const cur=await e.DB.prepare('SELECT table_id,minimum_fils,deposit_fils,policy_forfeiture FROM guest_reservations WHERE id=?').bind(row.id).first();
      if(cur?.table_id&&(cur.minimum_fils==null||cur.deposit_fils==null||cur.policy_forfeiture==null)){
        const pol=await e.DB.prepare(`SELECT p.id,p.version,p.minimum_fils,p.deposit_fils,p.forfeiture
          FROM seating_policies p JOIN dining_tables t ON t.policy_id=p.id WHERE t.id=?`).bind(cur.table_id).first();
        if(pol)await e.DB.prepare(`UPDATE guest_reservations
          SET minimum_fils=coalesce(minimum_fils,?),deposit_fils=coalesce(deposit_fils,?),
          policy_id=?,policy_version=?,policy_forfeiture=coalesce(policy_forfeiture,?) WHERE id=?`)
          .bind(pol.minimum_fils,pol.deposit_fils,pol.id,pol.version,pol.forfeiture,row.id).run();
      }
    }
  }else{
    const result=await e.DB.prepare(`UPDATE guest_reservations SET status=?,staff_note=?,updated_at=?,guest_notice=?
      WHERE id=? AND status=?`).bind(x.status,note,ts,notice,row.id,row.status).run();
    if(!result.meta.changes) return bad('conflict',409);
  }
  await event(e,'reservation',row.id,x.status,'staff:'+user.id,note,{role:user.role,label:user.label,objectLabel:row.id+' · '+row.date+' '+row.time+(x.status==='reviewed'&&x.table_id?' · '+x.table_id+'桌':''),oldValue:row.status,newValue:x.status});
  if(row.mode==='live'||['reviewed','completed'].includes(x.status)) await queueAlert(e,ctx,'reservation',row.id,x.status);
  if(notice){
    /* 同 E-P2-01 口径：非 Telegram 数字 id（桌客合成 id）跳过发送并记 'skipped'。 */
    if(!/^[0-9]+$/.test(String(row.user_id??''))){
      await e.DB.prepare('UPDATE guest_reservations SET guest_notice=? WHERE id=? AND status=?')
        .bind('skipped',row.id,x.status).run();
    }else{
    let sent=false;
    try{
      const n=guestNotice('reservation',x.status,{...row,staff_note:note},ctx.SITE);
      const message=await ctx.tg(e,'sendMessage',{chat_id:Number(row.user_id),text:n.text,reply_markup:n.reply_markup});
      sent=!!message?.message_id;
    }catch{ /* Keep the confirmation, and flag it for telephone follow-up. */ }
    await e.DB.prepare('UPDATE guest_reservations SET guest_notice=? WHERE id=? AND status=?')
      .bind(sent?'sent':'failed',row.id,x.status).run();
    }
  }
  const current=await e.DB.prepare('SELECT * FROM guest_reservations WHERE id=?').bind(row.id).first();
  return json({ok:true,reservation:customer(current)});
}

async function overview(e,ctx,user,url){
  const today=dubaiNow().date, date=url.searchParams.get('date')||today;
  const offset=Number(url.searchParams.get('offset')||0);
  if(!validDate(date)||!Number.isSafeInteger(offset)||offset<0) return ctx.bad('invalid_request');
  const [cfg,seats,days,rows,pending]=await Promise.all([
    settings(e),tables(e),calendar(e,date),
    (await ensureCancelTable(e),e.DB.prepare(`SELECT id,date,time,guests,contact_name,phone,occasion,budget_fils,notes,status,staff_note,
        source,entered_by,mode,preorder_json,table_id,minimum_fils,deposit_fils,guest_notice,
        pref_zone,pref_table_id,expand_status,policy_id,policy_version,policy_forfeiture,
        (SELECT requested_at FROM cancel_requests WHERE entity_type='reservation' AND entity_id=guest_reservations.id) AS cancel_requested_at
      FROM guest_reservations WHERE date=? ORDER BY time,id LIMIT 51 OFFSET ?`).bind(date,offset).all()),
    e.DB.prepare(`SELECT date,count(*) AS count FROM guest_reservations WHERE status='submitted'
      AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`).bind(today,shift(today,7)).all()
  ]);
  const {opening,cutoff,closing,closed,revision}=days[1];
  return ctx.json({today,date,offset,more:rows.results.length>50,pending:pending.results,mode:cfg.live?'live':'trial',
    canEditHours:['owner','manager'].includes(user.role),role:user.role,hours:{opening,cutoff,closing,closed,custom:!!revision,revision:revision||null},
    tables:seats,reservations:rows.results.slice(0,50).map(({preorder_json,...row})=>({...row,preorder:JSON.parse(preorder_json)}))});
}

export async function scheduleApi(r,e,ctx){
  const url=new URL(r.url), p=url.pathname, {bad}=ctx;
  if(!e.DB) return bad('database_unavailable',503);
  if(r.method==='POST' && r.headers.get('origin')!==ctx.SITE) return bad('origin',403);
  if(p==='/api/commerce/availability' && r.method==='GET') return availability(e,ctx,url);
  const staff=p===ROOT||p.startsWith(ROOT+'/');
  if(!staff && p!=='/api/commerce/reservations') return bad('not_found',404);
  const user=staff?await ctx.staffSession(r,e):await ctx.session(r,e);
  if(!user) return bad(staff?'staff_login_required':'telegram_login_required',401);
  if(staff&&!permitted(user,'manage_reservations')) return bad('staff_permission_denied',403);
  if(p===ROOT && r.method==='GET') return overview(e,ctx,user,url);
  if(r.method!=='POST') return bad('not_found',404);
  let x;
  try{
    if(Number(r.headers.get('content-length'))>20000) return bad('invalid_request');
    const body=await r.text();
    if(body.length<=20000) x=JSON.parse(body);
  }catch{ return bad('invalid_request'); }
  if(!x||typeof x!=='object'||Array.isArray(x)) return bad('invalid_request');
  if(!staff || p===ROOT+'/reservations') return submit(e,ctx,user,x,staff);
  if(p===ROOT+'/status') return changeReservation(e,ctx,user,x);
  if(p===ROOT+'/hours') return changeHours(e,ctx,user,x);
  return bad('not_found',404);
}
