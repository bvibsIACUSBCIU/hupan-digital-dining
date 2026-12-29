import {permitted} from './staff.js';
import {queueAlert} from './notifications.js';
import {logAudit} from './audit.js';
const now=()=>Date.now();
const rate='3.6725 AED/USDT · fixed simulation, not a live market quote';
function view(x){if(!x)return null;const {id,order_id,amount_aed_fils,amount_usdt_cents,quote_basis,state,receipt,created_at,expires_at,confirmed_at}=x;return {id,order_id,amount_aed_fils,amount_usdt_cents,quote_basis,state:state==='pending'&&expires_at<=now()?'expired':state,receipt,created_at,expires_at,confirmed_at,test_only:true,actual_collected_fils:0}}
function validId(id){return typeof id==='string'&&/^(HP|SIM)-[A-F0-9-]{36}$/.test(id)}
async function reqBody(r){try{const x=await r.text();return x.length<=4000?JSON.parse(x):null}catch{return null}}
export async function sandboxPayments(r,e,ctx){
 const {json,bad,session,staffSession,SITE}=ctx,p=new URL(r.url).pathname;
 if(!e.DB)return bad('database_unavailable',503);
 if(r.method==='POST'&&r.headers.get('origin')!==SITE)return bad('origin',403);
 if(p==='/api/operations/sandbox-payments'&&r.method==='GET'){
  const staff=await staffSession(r,e);if(!staff)return bad('staff_login_required',401);
  if(!permitted(staff,'financial_view'))return bad('staff_permission_denied',403);
  const offset=Math.max(0,Math.min(100000,Number.parseInt(new URL(r.url).searchParams.get('offset')||'0',10)||0));
  const [rows,summary]=await Promise.all([
   e.DB.prepare('SELECT sandbox_payments.*,guest_orders.status AS order_status FROM sandbox_payments JOIN guest_orders ON guest_orders.id=sandbox_payments.order_id ORDER BY sandbox_payments.created_at DESC LIMIT 50 OFFSET ?').bind(offset).all(),
   e.DB.prepare("SELECT COUNT(*) AS count,SUM(CASE WHEN state='simulated_confirmed' THEN 1 ELSE 0 END) AS confirmed,COALESCE(SUM(CASE WHEN state='simulated_confirmed' THEN amount_usdt_cents ELSE 0 END),0) AS confirmed_cents FROM sandbox_payments").first()
  ]);
  return json({payments:(rows.results||[]).map(x=>({...view(x),order_status:x.order_status})),summary,actual_collected_fils:0,test_only:true})
 }
 const user=await session(r,e);if(!user)return bad('telegram_login_required',401);
 if(p==='/api/commerce/sandbox-payment'&&r.method==='GET'){
  const id=new URL(r.url).searchParams.get('order_id');if(!validId(id))return bad('invalid_order');
  const o=await e.DB.prepare("SELECT id FROM guest_orders WHERE id=? AND user_id=? AND payment_method='usdt' AND mode='trial' AND fulfil='delivery'").bind(id,user.id).first();if(!o)return bad('not_found',404);
  const x=await e.DB.prepare('SELECT * FROM sandbox_payments WHERE order_id=? AND user_id=? ORDER BY created_at DESC LIMIT 1').bind(id,user.id).first();
  return json({payment:view(x)})
 }
 if(p==='/api/commerce/sandbox-payment'&&r.method==='POST'){
  const x=await reqBody(r),id=x?.order_id;if(!validId(id)||x?.test_only!==true)return bad('invalid_request');
  const o=await e.DB.prepare("SELECT id,total_fils,status FROM guest_orders WHERE id=? AND user_id=? AND payment_method='usdt' AND mode='trial' AND fulfil='delivery'").bind(id,user.id).first();
  if(!o)return bad('not_found',404);
  if(['cancelled','rejected','completed'].includes(o.status))return bad('order_closed',409);
  const ts=now();await e.DB.prepare("UPDATE sandbox_payments SET state='expired' WHERE order_id=? AND state='pending' AND expires_at<=?").bind(id,ts).run();
  let active=await e.DB.prepare("SELECT * FROM sandbox_payments WHERE order_id=? AND user_id=? AND state IN ('pending','simulated_confirmed') ORDER BY created_at DESC LIMIT 1").bind(id,user.id).first();
  if(active)return json({payment:view(active),reused:true});
  const invoice='SIM-'+crypto.randomUUID().toUpperCase(),cents=Math.round(o.total_fils*10000/36725);
  await e.DB.prepare("INSERT OR IGNORE INTO sandbox_payments(id,order_id,user_id,amount_aed_fils,amount_usdt_cents,quote_basis,created_at,expires_at) SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM sandbox_payments WHERE order_id=? AND state IN ('pending','simulated_confirmed'))").bind(invoice,id,user.id,o.total_fils,cents,rate,ts,ts+15*60*1000,id).run();
  active=await e.DB.prepare("SELECT * FROM sandbox_payments WHERE order_id=? AND user_id=? AND state IN ('pending','simulated_confirmed') ORDER BY created_at DESC LIMIT 1").bind(id,user.id).first();
  return active?json({payment:view(active)},201):bad('payment_create_failed',500)
 }
 if(p==='/api/commerce/sandbox-confirm'&&r.method==='POST'){
  const x=await reqBody(r);if(!validId(x?.invoice_id)||x?.test_only!==true)return bad('invalid_request');
  const inv=await e.DB.prepare("SELECT sandbox_payments.*,guest_orders.status AS order_status FROM sandbox_payments JOIN guest_orders ON guest_orders.id=sandbox_payments.order_id WHERE sandbox_payments.id=? AND sandbox_payments.user_id=? AND guest_orders.mode='trial' AND guest_orders.fulfil='delivery'").bind(x.invoice_id,user.id).first();
  if(!inv)return bad('not_found',404);
  if(inv.state==='simulated_confirmed')return json({payment:view(inv),reused:true});
  if(['cancelled','rejected','completed'].includes(inv.order_status))return bad('order_closed',409);
  const ts=now();if(inv.state!=='pending'||inv.expires_at<=ts){await e.DB.prepare("UPDATE sandbox_payments SET state='expired' WHERE id=? AND state='pending' AND expires_at<=?").bind(inv.id,ts).run();return bad('invoice_expired',409)}
  const receipt='TEST-'+crypto.randomUUID().toUpperCase();
  // The sandbox ledger never sets guest_orders.payment_status or actual settlement.
  const result=await e.DB.prepare("UPDATE sandbox_payments SET state='simulated_confirmed',receipt=?,confirmed_at=? WHERE id=? AND user_id=? AND state='pending' AND expires_at>? AND EXISTS (SELECT 1 FROM guest_orders WHERE id=sandbox_payments.order_id AND status NOT IN ('cancelled','rejected','completed'))").bind(receipt,ts,inv.id,user.id,ts).run();
  const done=await e.DB.prepare('SELECT * FROM sandbox_payments WHERE id=? AND user_id=?').bind(inv.id,user.id).first();
  if(done?.state!=='simulated_confirmed')return bad('payment_conflict',409);
  if(result.meta?.changes===1){
   await logAudit(e,{actor:'guest',role:'guest',module:'order',entityType:'order',entityId:inv.order_id,objectLabel:inv.order_id,action:'sandbox_confirmed',field:'payment',oldValue:'pending',newValue:'simulated_confirmed',source:'miniapp',note:'USDT sandbox simulated; no actual funds collected'});
   await queueAlert(e,ctx,'order',inv.order_id,'sandbox_confirmed')
  }
  return json({payment:view(done)})
 }
 return bad('not_found',404)
}
