import {permitted,canWrite} from './staff.js';
import {settings} from './launch.js';
import {logAudit,aed} from './audit.js';
import {queueAlert} from './notifications.js';

const ROOT = '/api/operations/settlement';
const dubaiDay = ms => new Date(ms + 4*3600000).toISOString().slice(0,10);
const validDay = d => typeof d === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(d)
  && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;
const fils = n => Number.isSafeInteger(n) && n > 0 && n <= 1000000000;
const text = (v,max=150) => typeof v === 'string' && v.trim().length <= max && !/[\x00-\x1f\x7f]/.test(v) ? v.trim() : '';
const posCode = v => /^[a-z0-9][a-z0-9._/-]{0,47}$/i.test(text(v)) ? text(v).toUpperCase() : '';
const sum = rows => rows.reduce((a,x) => a+x.amount_fils,0);
const own = (x,allowed) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every(k=>allowed.includes(k));

// Per-order amounts are assertions about the displayed POS batches. The trigger
// verifies each against the current order, including its service day and mode.
function parseTicket(x) {
  if (!own(x,['action','mode','service_day','terminal','ticket_no','method','amount_fils',
    'allocations','pos_items','replaces','reason'])) return null;
  const terminal = posCode(x.terminal ?? 'POS'), ticket = posCode(x.ticket_no);
  const items = x.pos_items ?? [], lines = x.allocations;
  if (!terminal || terminal==='LEGACY' || !ticket || !validDay(x.service_day) ||
      !['cash','card','other'].includes(x.method) || !fils(x.amount_fils) ||
      !Array.isArray(lines) || !lines.length || lines.length>100 || !Array.isArray(items) || items.length>100) return null;
  if (lines.some(l=>!own(l,['order_id','amount_fils']) || !text(l.order_id,100) || !fils(l.amount_fils)) ||
      new Set(lines.map(l=>l.order_id)).size!==lines.length ||
      items.some(l=>!own(l,['reason','amount_fils']) || !text(l.reason) || !fils(l.amount_fils))) return null;
  const difference = x.amount_fils-sum(lines)-sum(items);
  if (x.action==='correct' ? (!text(x.replaces,100) || !text(x.reason) || difference!==0)
      : ('replaces' in x || 'reason' in x)) return null;
  return {terminal,ticket,lines,items,difference};
}

/* v53「其他」支付方式需迁移 0022 放宽 method CHECK；生产未迁移前服务端明确拒绝，
   前端据 report.methods 禁用该按钮，现金/刷卡不受影响。结果缓存 60 秒。 */
let otherCache={at:0,value:false};
export async function otherMethodEnabled(db){
 if(Date.now()-otherCache.at<60000)return otherCache.value;
 try{
  const row=await db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='settlement_tickets'").first();
  otherCache={at:Date.now(),value:String(row?.sql||'').includes("'other'")};
 }catch{otherCache={at:Date.now(),value:false}}
 return otherCache.value;
}
export async function collectTicket(db,staff,x,ctx){return write(db,staff,x,ctx,Date.now())}
async function write(db,staff,x,ctx,now) {
  const {bad,json}=ctx;
  const manager=permitted(staff,'refund');
  if (x.action==='refund') {
    if (!manager) return bad('staff_permission_denied',403);
    if (!own(x,['action','mode','ticket_id','reference']) || !text(x.ticket_id,100) || !text(x.reference))
      return bad('invalid_refund');
    // No client amount, order ID, business date or actor is accepted for refunds.
    const day=dubaiDay(now);
    const ticket=await db.prepare('SELECT ticket_no,method,amount_fils,allocations FROM settlement_tickets WHERE id=?').bind(x.ticket_id).first();
    const result=await db.prepare(`INSERT INTO settlement_refunds(ticket_id,service_day,reference,actor,created_at)
      SELECT id,?,?,?,? FROM settlement_tickets WHERE id=? AND mode=? AND superseded=0 AND difference_fils=0
      AND (mode='trial' OR EXISTS (SELECT 1 FROM restaurant_settings WHERE id=1 AND json_extract(body,'$.live')=1))`)
      .bind(day,text(x.reference),staff.id,now,x.ticket_id,x.mode).run();
    if (!result.meta?.changes) return bad('settlement_conflict',409);
    await logAudit({DB:db},{staff,module:'settlement',entityType:'ticket',entityId:x.ticket_id,
     objectLabel:(ticket?ticket.ticket_no+' · ':'')+x.ticket_id,action:'refund',field:'payment_status',
     oldValue:'collected '+(ticket?aed(ticket.amount_fils)+' '+ticket.method:''),
     newValue:'refunded '+(ticket?aed(ticket.amount_fils):''),note:'reference '+text(x.reference)});
    await queueAlert({DB:db},ctx,'ticket',x.ticket_id,'refunded');
    return json({ok:true,status:'refunded',ticket_id:x.ticket_id,service_day:day,settled:false});
  }
  if (!['collect','correct'].includes(x.action)) return bad('invalid_request');
  if (x.action==='correct' && !manager) return bad('staff_permission_denied',403);
  const parsed=parseTicket(x);
  if (!parsed) return bad('invalid_ticket');
  if (x.method==='other' && !await otherMethodEnabled(db)) return bad('other_method_not_enabled',409);
  const {terminal,ticket,items,lines,difference}=parsed;
  const replaced=x.action==='correct'
    ?await db.prepare('SELECT ticket_no,method,amount_fils,difference_fils FROM settlement_tickets WHERE id=?').bind(x.replaces).first():null;
  const id=crypto.randomUUID();
  await db.prepare(`INSERT INTO settlement_tickets
    (id,mode,service_day,terminal,ticket_no,method,amount_fils,allocations,pos_items,difference_fils,actor,created_at,replaces,reason)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id,x.mode,x.service_day,terminal,ticket,x.method,x.amount_fils,JSON.stringify(lines),JSON.stringify(items),
      difference,staff.id,now,x.replaces??null,text(x.reason)).run();
  await logAudit({DB:db},{staff,module:'settlement',entityType:'ticket',entityId:id,
   objectLabel:ticket+' · '+lines.map(l=>l.order_id).join(','),
   action:x.action==='correct'?'correct':'collect',field:'amount',
   oldValue:replaced?aed(replaced.amount_fils)+' '+replaced.method+' diff '+aed(replaced.difference_fils):null,
   newValue:aed(x.amount_fils)+' '+x.method+(difference?' diff '+aed(difference):' balanced'),
   note:(x.action==='correct'?'更正 '+text(x.replaces,100)+'：'+text(x.reason)+' · ':'')+terminal+' '+x.service_day});
  /* v55 通知：差额推老板/店长；收款合并更新各订单原消息；更正合并更新差额消息。 */
  if(difference)await queueAlert({DB:db},ctx,'ticket',id,'difference');
  else{
   if(x.action==='correct')await queueAlert({DB:db},ctx,'ticket',x.replaces,'corrected');
   for(const l of lines)await queueAlert({DB:db},ctx,'order',l.order_id,'collected');
  }
  return json({ok:true,ticket_id:id,mode:x.mode,status:difference?'difference':'balanced',settled:difference===0,difference_fils:difference});
}

function totals() {
  return {count:0,due_fils:0,received_fils:0,refunded_fils:0,net_fils:0,allocated_net_fils:0,
    pos_net_fils:0,difference_fils:0,disputed_fils:0,disputes:0,open_fils:0};
}

function summarize(tickets,orders,day) {
  const total=totals(), channels={cash:totals(),card:totals(),other:totals()};
  for (const t of tickets) {
    for (const s of [total,channels[t.method]]) {
      const sale=t.service_day===day, refund=t.refund_day===day;
      if (sale) {
        s.due_fils+=t.amount_fils-t.difference_fils;
        if (t.difference_fils) {
          s.disputes++;
          s.difference_fils+=t.difference_fils;
          s.disputed_fils+=t.amount_fils;
          continue;
        }
        s.count++;
        s.received_fils+=t.amount_fils;
      }
      if (refund) s.refunded_fils+=t.amount_fils;
      const sign=Number(sale)-Number(refund);
      s.net_fils+=sign*t.amount_fils;
      s.allocated_net_fils+=sign*sum(t.allocations);
      s.pos_net_fils+=sign*sum(t.pos_items);
    }
  }
  // No channel is presumed for an order without a ticket.
  for (const o of orders) if (!o.ticket_id) total.open_fils+=o.total_fils;
  total.due_fils+=total.open_fils;
  return {total,channels,balanced:!total.disputes && !total.open_fils};
}

async function report(db,mode,day,manager) {
  const queries=[
    db.prepare(`SELECT t.*,r.service_day AS refund_day,r.reference AS refund_reference,r.actor AS refund_actor,
      r.created_at AS refunded_at,old.amount_fils AS original_fils,old.difference_fils AS original_difference_fils,
      old.actor AS original_actor,old.created_at AS original_at,old.allocations AS original_allocations,
      old.pos_items AS original_items,old.method AS original_method
      FROM settlement_tickets t LEFT JOIN settlement_refunds r ON r.ticket_id=t.id
      LEFT JOIN settlement_tickets old ON old.id=t.replaces
      WHERE t.mode=? AND t.superseded=0 AND (t.service_day=? OR t.id IN
        (SELECT ticket_id FROM settlement_refunds WHERE service_day=?))
      ORDER BY t.created_at DESC,t.id`).bind(mode,day,day),
    db.prepare(`SELECT o.id,o.fulfil,o.table_id,o.dining_id,o.pos_ref,o.total_fils,o.status,a.ticket_id
      FROM guest_orders o LEFT JOIN settlement_allocations a ON a.order_id=o.id
      LEFT JOIN settlement_tickets t ON t.id=a.ticket_id
      WHERE o.mode=? AND (o.service_day=? OR (nullif(o.service_day,'') IS NULL AND
        coalesce(nullif(o.pickup_date,''),date(o.created_at/1000,'unixepoch','+4 hours'))=?))
      AND o.status IN ('preparing','ready') AND o.payment_status='not_collected' AND o.payment_method<>'usdt'
      AND (a.order_id IS NULL OR t.difference_fils<>0)
      ORDER BY o.table_id,o.created_at,o.id`).bind(mode,day,day)
  ];
  // D1 batch gives the register and the outstanding batches one read snapshot.
  const [sales,open]=db.batch ? await db.batch(queries) : await Promise.all(queries.map(q=>q.all()));
  const tickets=sales.results.map(t=>{
    const {id,terminal,ticket_no,method,service_day,amount_fils,difference_fils,refund_day}=t;
    // Staff IDs, refund evidence and the old revision are for management review.
    const fields=manager?{...t,original_allocations:JSON.parse(t.original_allocations),original_items:JSON.parse(t.original_items)}
      :{id,terminal,ticket_no,method,service_day,amount_fils,difference_fils,refund_day};
    return {...fields,allocations:JSON.parse(t.allocations),pos_items:JSON.parse(t.pos_items),
      status:refund_day?'refunded':difference_fils?'difference':'balanced'};
  });
  const methods=await otherMethodEnabled(db)?['cash','card','other']:['cash','card'];
  return {mode,service_day:day,tickets,orders:open.results,manager,methods,
    ...(manager?summarize(tickets,open.results,day):{})};
}

// One sale row per ticket and one reversal row on its own day. Keep integer
// columns numeric and escape spreadsheet formulas even after leading whitespace.
function csv(data) {
  const {mode,service_day:day,tickets,orders,total,channels}=data;
  const field=v=>{
    if (typeof v==='number') return String(v);
    let s=String(v??'');
    if (/^\s*[=+@-]|^[\t\r\n]/.test(s)) s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  };
  // Keep totals in separate columns so summing the receipts column never
  // double-counts the per-channel or whole-day summaries.
  const amounts=['due_fils','received_fils','refunded_fils','net_fils','difference_fils','pos_net_fils','disputed_fils'];
  const columns=['mode','service_day','type','method','terminal','ticket_no','sale_day',...amounts,
    'actor','timestamp_ms','reference','allocations','pos_items','original',...amounts.map(k=>'summary_'+k)];
  const rows=[columns.join(',')];
  const row=(...values)=>{
    const cells=[mode,day,...values];
    while (cells.length<columns.length) cells.push('');
    rows.push(cells.map(field).join(','));
  };
  for (const [k,s] of Object.entries({all:total,...channels}))
    row('summary',k,...Array(columns.length-amounts.length-4).fill(''),...amounts.map(key=>s[key]));
  for (const t of tickets) {
    const key=[t.method,t.terminal,t.ticket_no,t.service_day], pos=sum(t.pos_items);
    const details=[JSON.stringify(t.allocations),JSON.stringify(t.pos_items)];
    if (t.service_day===day) {
      const paid=t.difference_fils?0:t.amount_fils;
      row(t.difference_fils?'difference':'sale',...key,t.amount_fils-t.difference_fils,paid,0,paid,t.difference_fils,
        paid?pos:0,paid?0:t.amount_fils,t.actor,t.created_at,t.reason,...details,
        t.replaces?JSON.stringify(Object.fromEntries(Object.entries(t).filter(([k])=>k.startsWith('original_')))):'');
    }
    if (t.refund_day===day) row('refund',...key,0,0,t.amount_fils,-t.amount_fils,0,-pos,0,
      t.refund_actor,t.refunded_at,t.refund_reference,...details);
  }
  for (const o of orders) if (!o.ticket_id) row('open','','','',day,o.total_fils,0,0,0,0,0,0,'','',o.pos_ref,o.id);
  return new Response('\uFEFF'+rows.join('\r\n')+'\r\n',{
    headers:{'content-type':'text/csv; charset=utf-8','cache-control':'no-store',
      'content-disposition':`attachment; filename="settlement-${mode}-${day}.csv"`}
  });
}

/* v77 外币实收登记：只登记员工录入的币种/原币金额/汇率/AED 值/小票号，
   系统不自动换算（汇率未定，pricing.fxAutoConvert 恒关）。差额仅在员工同时
   录入 AED 值与应收额时计算。登记日按迪拜当日，与退款记账口径一致。 */
const FX = ROOT+'/fx';
async function fxList(db,mode,day,json) {
  const rows=await db.prepare('SELECT id,ticket_no,currency,amount_minor,rate_micro,aed_fils,expected_fils,difference_fils,actor,note,created_at FROM fx_receipts WHERE mode=? AND service_day=? ORDER BY created_at DESC').bind(mode,day).all();
  return json({mode,service_day:day,receipts:rows.results||[]});
}
async function fxRegister(db,staff,x,ctx,now,live) {
  const {bad,json}=ctx;
  if (!own(x,['action','mode','ticket_no','currency','amount_minor','rate_micro','aed_fils','expected_fils','note'])
      || x.action!=='register' || !['live','trial'].includes(x.mode)) return bad('invalid_fx_receipt');
  if (x.mode==='trial' && live) return bad('settlement_conflict',409);
  if (x.mode==='live' && !live) return bad('live_disabled',409);
  const ticket=posCode(x.ticket_no), currency=typeof x.currency==='string'?x.currency.trim().toUpperCase():'';
  if (!ticket || !/^[A-Z]{3}$/.test(currency) || currency==='AED') return bad('invalid_fx_receipt');
  if (!fils(x.amount_minor)) return bad('invalid_fx_receipt');
  const rate=x.rate_micro??null, aedVal=x.aed_fils??null, expected=x.expected_fils??null;
  if (rate!==null && !(Number.isSafeInteger(rate) && rate>0 && rate<=1000000000000)) return bad('invalid_fx_receipt');
  if ((aedVal!==null && !fils(aedVal)) || (expected!==null && !fils(expected))) return bad('invalid_fx_receipt');
  const difference=(aedVal!==null && expected!==null)?aedVal-expected:null;
  const id=crypto.randomUUID(), day=dubaiDay(now);
  await db.prepare(`INSERT INTO fx_receipts(id,mode,service_day,ticket_no,currency,amount_minor,rate_micro,aed_fils,expected_fils,difference_fils,actor,note,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id,x.mode,day,ticket,currency,x.amount_minor,rate,aedVal,expected,difference,staff.id,text(x.note??''),now).run();
  await logAudit({DB:db},{staff,module:'settlement',entityType:'fx_receipt',entityId:id,
   objectLabel:ticket+' · '+currency,action:'fx_receipt',field:'amount',
   oldValue:null,newValue:currency+' '+(x.amount_minor/100).toFixed(2)+(aedVal!==null?' = AED '+aed(aedVal):''),
   note:day+' '+(difference!==null?'diff '+aed(difference):'no AED value recorded')});
  return json({ok:true,id,service_day:day,difference_fils:difference});
}

export async function settlementApi(r,e,ctx) {
  const {bad,json}=ctx, url=new URL(r.url), path=url.pathname;
  if (!e.DB) return bad('database_unavailable',503);
  if (r.method==='POST' && r.headers.get('origin')!==ctx.SITE) return bad('origin',403);
  const staff=await ctx.staffSession(r,e);
  if (!staff) return bad('staff_login_required',401);
  /* 总控接线（C 契约）：登记收款与退款分离——收款动作（POST 写路径与外币
     登记）可凭独立授予的 cashier_collect 能力进入，不再强制 financial_view；
     financial_view 保持兼容（原有可收银角色不受影响）。读路径（报表/导出/
     外币列表）仍只认 financial_view，退款仍只认 refund（见 write 内）。 */
  const canView=permitted(staff,'financial_view'), canCollect=canView||permitted(staff,'cashier_collect');
  if (!canCollect) return bad('staff_permission_denied',403);
  if (r.method==='GET' && !canView) return bad('staff_permission_denied',403);
  /* v78：老板只看不管——financial_view 只开读路径；收款登记/退款/外币登记等
     一切 POST 写路径另须 canWrite（老板恒 false），店长与被授予 cashier_collect 者不受影响。 */
  if (r.method==='POST' && !canWrite(staff)) return bad('staff_permission_denied',403);
  const manager=permitted(staff,'refund');
  if (path!==ROOT && path!==ROOT+'/export' && path!==FX) return bad('not_found',404);
  if (path===ROOT+'/export' && !manager) return bad('staff_permission_denied',403);
  const live=(await settings(e)).live===true, now=Date.now();
  if (path===FX) {
    if (r.method==='GET') {
      const mode=url.searchParams.get('mode')??(live?'live':'trial');
      const day=url.searchParams.get('day')??dubaiDay(now);
      if (!validDay(day) || !['trial','live'].includes(mode)) return bad('invalid_request');
      return fxList(e.DB,mode,day,json);
    }
    if (r.method!=='POST') return bad('method_not_allowed',405);
    const x=await r.json().catch(()=>null);
    if (!x) return bad('invalid_fx_receipt');
    return fxRegister(e.DB,staff,x,ctx,now,live);
  }
  if (r.method==='GET') {
    const mode=url.searchParams.get('mode')??(live?'live':'trial');
    const day=url.searchParams.get('day')??dubaiDay(now);
    if (!validDay(day) || !['trial','live'].includes(mode)) return bad('invalid_request');
    const data=await report(e.DB,mode,day,manager);
    return path===ROOT?json({...data,live,today:dubaiDay(now)}):csv(data);
  }
  if (r.method!=='POST' || path!==ROOT) return bad('method_not_allowed',405);
  const x=await r.json().catch(()=>null);
  if (!['live','trial'].includes(x?.mode)) return bad('invalid_request');
  if (x.mode==='trial' && live) return bad('settlement_conflict',409);
  if (x.mode==='live' && !live) return bad('live_disabled',409);
  try {
    return await write(e.DB,staff,x,ctx,now);
  } catch (err) {
    if (/constraint|invalid settlement|settlement mode changed|invalid allocation|invalid refund|whole ticket refund/i.test(err.message))
      return bad('settlement_conflict',409);
    throw err;
  }
}

/* v69 财务中心只读聚合：按账本+日期范围复用单日 report() 口径汇总，
   附退款台账与期间 CSV。仅 financial_view 可读，导出与退款明细限老板/店长。 */
const FIN = '/api/operations/finance';
function addTotals(dst,src){for(const k of Object.keys(dst))dst[k]+=Number(src?.[k]||0)}
function finCsv(data){
  const field=v=>{if(typeof v==='number')return String(v);let s=String(v??'');
    if(/^\s*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
  const rows=[['mode','day','type','method','net_fils','received_fils','refunded_fils','difference_fils','open_fils','ticket_no','reference','actor','timestamp_ms'].join(',')];
  for(const d of data.days)rows.push([data.mode,d.day,'summary','',d.total.net_fils,d.total.received_fils,d.total.refunded_fils,d.total.difference_fils,d.total.open_fils,'','','',''].map(field).join(','));
  for(const [k,c] of Object.entries(data.channels))rows.push([data.mode,'','channel',k,c.net_fils,c.received_fils,c.refunded_fils,c.difference_fils,'','','','',''].map(field).join(','));
  for(const x of data.refunds)rows.push([data.mode,x.refund_day,'refund',x.method,0,0,x.amount_fils,0,'',x.ticket_no,x.reference,x.actor,x.refunded_at].map(field).join(','));
  return new Response('\uFEFF'+rows.join('\r\n')+'\r\n',{headers:{'content-type':'text/csv; charset=utf-8','cache-control':'no-store',
    'content-disposition':`attachment; filename="finance-${data.mode}-${data.from}-${data.to}.csv"`}});
}
export async function financeApi(r,e,ctx){
  const {bad,json}=ctx,url=new URL(r.url),path=url.pathname;
  if(!e.DB)return bad('database_unavailable',503);
  const staff=await ctx.staffSession(r,e);
  if(!staff)return bad('staff_login_required',401);
  if(!permitted(staff,'financial_view'))return bad('staff_permission_denied',403);
  const manager=permitted(staff,'refund');
  if(path!==FIN&&path!==FIN+'/export')return bad('not_found',404);
  if(path===FIN+'/export'&&!manager)return bad('staff_permission_denied',403);
  if(r.method!=='GET')return bad('method_not_allowed',405);
  const live=(await settings(e)).live===true,today=dubaiDay(Date.now());
  const mode=url.searchParams.get('mode')??(live?'live':'trial');
  const to=url.searchParams.get('to')??today;
  const from=url.searchParams.get('from')??dubaiDay(Date.parse(today)-6*86400000);
  if(!['trial','live'].includes(mode)||!validDay(from)||!validDay(to)||from>to)return bad('invalid_request');
  const span=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1;
  if(span>62)return bad('range_too_large');
  const days=[],refunds=[],total=totals(),channels={cash:totals(),card:totals(),other:totals()};
  let balanced=true,vatTotal=0;
  for(let i=0;i<span;i++){
    const day=dubaiDay(Date.parse(from)+i*86400000);
    const data=await report(e.DB,mode,day,true);
    /* 当日 VAT 合计（订单快照 vat_fils 之和，口径与 report 的营业日表达式一致）。 */
    const vat=await e.DB.prepare(`SELECT COALESCE(SUM(vat_fils),0) AS vat FROM guest_orders
      WHERE mode=? AND status NOT IN ('cancelled','rejected')
      AND (service_day=? OR (nullif(service_day,'') IS NULL AND
        coalesce(nullif(pickup_date,''),date(created_at/1000,'unixepoch','+4 hours'))=?))`).bind(mode,day,day).first();
    const vatFils=Number(vat?.vat)||0;
    vatTotal+=vatFils;
    days.push({day,total:data.total,balanced:data.balanced,vat_fils:vatFils});
    if(!data.balanced)balanced=false;
    addTotals(total,data.total);
    for(const k of Object.keys(channels))addTotals(channels[k],data.channels[k]);
    if(manager)for(const t of data.tickets)if(t.refund_day===day)
      refunds.push({ticket_no:t.ticket_no,terminal:t.terminal,method:t.method,amount_fils:t.amount_fils,
        refund_day:t.refund_day,reference:t.refund_reference,actor:t.refund_actor,refunded_at:t.refunded_at});
  }
  refunds.sort((a,b)=>b.refunded_at-a.refunded_at);
  /* 期间外币实收登记（明细限老板/店长，与退款台账同级；AED 合计为员工录入值之和）。 */
  const fxRows=await e.DB.prepare('SELECT id,service_day,ticket_no,currency,amount_minor,rate_micro,aed_fils,expected_fils,difference_fils,actor,note,created_at FROM fx_receipts WHERE mode=? AND service_day>=? AND service_day<=? ORDER BY created_at DESC').bind(mode,from,to).all();
  const fxAll=fxRows.results||[];
  const fxAed=fxAll.reduce((s,x)=>s+(Number(x.aed_fils)||0),0);
  const out={mode,from,to,live,today,manager,days,total,channels,balanced,refunds,vat_fils:vatTotal,
    fx_aed_fils:fxAed,fx:manager?fxAll:[]};
  return path===FIN?json(out):finCsv(out);
}
