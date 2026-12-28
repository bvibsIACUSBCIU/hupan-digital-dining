import {menuCatalog} from './launch.js';
import {permitted} from './staff.js';

const QUOTE = '/api/commerce/delivery-quote';
const CREATE = '/api/commerce/demo-invoice';
const CONFIRM = '/api/commerce/demo-confirm';
const DEMO_TTL = 15 * 60 * 1000;
const RATE = '3.6725 AED/USDT · fixed simulation, not a live market quote';

// Only pass true with distance and zone fields confirmed by an authorized employee.
export function deliveryQuote(x, subtotalFils, staff = false, origin = null) {
  if (!Number.isSafeInteger(subtotalFils) || subtotalFils < 0 ||
      !x || typeof x !== 'object' || Array.isArray(x)) return null;
  for (const key of ['area', 'building', 'floor', 'unit']) {
    if (typeof x[key] !== 'string' || !x[key].trim() || x[key].trim().length > 90) return null;
  }
  if (x.lat != null || x.lng != null) {
    if (!Number.isFinite(x.lat) || Math.abs(x.lat) > 90 ||
        !Number.isFinite(x.lng) || Math.abs(x.lng) > 180) return null;
  }

  // A location gives a straight-line estimate only. A member of staff
  // checks the actual distance and any zone discount before POS entry.
  if (!staff && origin && x.lat != null && x.lng != null) {
    const rad = n => n * Math.PI / 180;
    const a = Math.sin(rad(x.lat-origin.lat)/2)**2 +
      Math.cos(rad(origin.lat))*Math.cos(rad(x.lat))*Math.sin(rad(x.lng-origin.lng)/2)**2;
    const distance = 12742*Math.asin(Math.min(1,Math.sqrt(a)));
    if (distance>20) return null;
    const km=Math.round(distance*100)/100;
    return {subtotalFils,km,feeFils:null,totalFils:null};
  }
  if (staff !== true || x.km == null) {
    return {subtotalFils, km: null, feeFils: null, totalFils: null};
  }
  const {km, creek = false, city = false} = x;
  if (!Number.isFinite(km) || km < 0 || km > 20 ||
      typeof creek !== 'boolean' || typeof city !== 'boolean') return null;
  const free = (creek && subtotalFils >= 30000) || (city && subtotalFils >= 50000);
  const feeFils = free ? 0 : km <= 15 ? 5000 : 10000;
  const totalFils = subtotalFils + feeFils;
  return Number.isSafeInteger(totalFils) ? {subtotalFils, km, feeFils, totalFils} : null;
}

function cartSubtotal(products, items) {
  if (!Array.isArray(items) || !items.length || items.length > 80) return null;
  const available = new Map(products.map(product => [product.id, product]));
  let count = 0, subtotal = 0;
  for (const item of items) {
    const product = available.get(item?.id);
    if (!product || product.inquiry || !product.active || !product.delivery ||
        !Number.isSafeInteger(product.priceFils) || product.priceFils <= 0 ||
        !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 30 ||
        (product.stock != null && item.qty > product.stock)) return null;
    available.delete(item.id); // Reject duplicate lines, including split stock requests.
    count += item.qty;
    subtotal += item.qty * product.priceFils;
    if (count > 80 || !Number.isSafeInteger(subtotal * 10000)) return null;
  }
  return subtotal;
}

function demoView(row) {
  return {...row, quote_basis: RATE, test_only: true, actual_collected_fils: 0};
}

async function createDemo(db, userId, subtotal, json) {
  const now = Date.now();
  const invoice = {
    id: 'DEMO-' + crypto.randomUUID().toUpperCase(),
    amount_aed_fils: subtotal,
    amount_usdt_cents: Math.round(subtotal * 10000 / 36725),
    state: 'pending', created_at: now, expires_at: now + DEMO_TTL,
    confirmed_at: null, receipt: null
  };
  await db.prepare(`INSERT INTO demo_invoices
    (id,user_id,amount_aed_fils,amount_usdt_cents,created_at,expires_at)
    VALUES (?,?,?,?,?,?)`).bind(invoice.id, userId, subtotal, invoice.amount_usdt_cents,
      now, invoice.expires_at).run();
  return json({invoice: demoView(invoice)}, 201);
}

async function confirmDemo(db, userId, id, {json, bad}) {
  if (typeof id !== 'string' || !/^DEMO-[A-F0-9-]{36}$/.test(id)) return bad('invalid_request');
  const now = Date.now();
  const receipt = 'TEST-' + crypto.randomUUID().toUpperCase();
  // Only one request can change a pending invoice. Retries read the original receipt.
  const result = await db.prepare(`UPDATE demo_invoices
    SET state='simulated_confirmed', confirmed_at=?, receipt=?
    WHERE id=? AND user_id=? AND state='pending' AND expires_at>?`)
    .bind(now, receipt, id, userId, now).run();
  const row = await db.prepare(`SELECT id,amount_aed_fils,amount_usdt_cents,state,
    created_at,expires_at,confirmed_at,receipt FROM demo_invoices WHERE id=? AND user_id=?`)
    .bind(id, userId).first();
  if (!row) return bad('not_found', 404);
  if (row.state !== 'simulated_confirmed') return bad('invoice_expired', 409);
  return json({invoice: demoView(row), reused: result.meta.changes === 0});
}

async function requestBody(r) {
  if (Number(r.headers.get('content-length')) > 20000) return null;
  try {
    const text = await r.text();
    return text.length <= 20000 ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export async function deliveryApi(r, e, ctx) {
  const {json, bad, SITE, session, staffSession} = ctx;
  const path = new URL(r.url).pathname;
  if (![QUOTE, CREATE, CONFIRM].includes(path)) return bad('not_found', 404);
  if (r.method !== 'POST') return bad('method_not_allowed', 405);
  if (!SITE || r.headers.get('origin') !== SITE) return bad('origin', 403);
  if (!e.DB) return bad('database_unavailable', 503);
  const user = await session(r, e);
  const staff = path === QUOTE ? await staffSession(r, e) : null;
  const canConfirm = permitted(staff, 'manage_orders') && (!user || staff.id === user.id);
  if (!user && !canConfirm) return bad('telegram_login_required', 401);

  const body = await requestBody(r);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('invalid_request');
  if (path === CONFIRM) return confirmDemo(e.DB, user.id, body.invoice_id, ctx);
  const menu = await menuCatalog(e);
  const subtotal = cartSubtotal(menu.items, body.items);
  if (subtotal == null) return bad('invalid_items');
  if (path === CREATE) return createDemo(e.DB, user.id, subtotal, json);
  if (subtotal < menu.cfg.minDeliveryFils) return bad('minimum_order', 409);
  const quote = deliveryQuote(body.address ?? body, subtotal, canConfirm, menu.cfg.origin);
  return quote ? json({quote}) : bad('invalid_delivery');
}
