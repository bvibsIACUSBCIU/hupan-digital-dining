// Catalog eligibility, pricing and stock rules shared by ordering (A) and
// reservations (B). This module is the single D-owned entry point for
// "can this product be sold, to how many, at what total" so channels never
// re-derive price or availability from raw product rows.
import {dubaiNow} from './schedule.js';

// Weekend dim-sum buffet, per the restaurant's 2026-12-30 business reply:
// Sat/Sun 12:00–17:00 Dubai time, AED 188 per person. The buffet itself is
// confirmed, but its tax basis, child price, last seating and included menu
// are NOT confirmed yet. The product therefore ships as the draft payload
// below (inactive, unapproved) for the owner to create through the normal
// menu flow once those points are settled; it is not seeded into
// restaurant_products, so baseline product counts are unchanged, and
// eligibility fails closed until a stored product is approved and active.
export const WEEKEND_BUFFET_ID='pkg-weekend-dimsum-buffet';
export const weekendBuffet={
  id:WEEKEND_BUFFET_ID,
  name:'Weekend Dim Sum Buffet · Per Person',
  nameZh:'周末点心自助 · 每位',
  priceFils:18800,
  group:'set',
  perPerson:true,
  saleWindow:{days:[0,6],start:'12:00',end:'17:00'},
  stock:null,
  pendingConfirmation:['tax_inclusive','child_price','last_seating','buffet_menu_contents']
};
// Full body for the existing product-save flow (menu management). Saving it
// as-is creates an inactive, unapproved draft; approval and activation stay
// with the owner/manager review flow in menu.js.
export const weekendBuffetProduct={
  ...weekendBuffet,
  desc:'Weekend dim sum buffet, per person. Saturdays and Sundays 12:00–17:00. Included dishes, tax basis, child price and last seating are to be confirmed by the restaurant before this item goes on sale.',
  descZh:'周末点心自助，每位计价。周六、周日 12:00–17:00。套餐内容、含税口径、儿童价与最后入座时间待餐厅确认后才可正式售卖。',
  size:'每位',active:false,dinein:true,pickup:false,delivery:false,approved:false,
  tags:[],waitMinutes:null,inquiry:false,image:''
};

const minute=t=>+t.slice(0,2)*60+ +t.slice(3);
const weekdayOf=date=>new Date(date+'T00:00:00Z').getUTCDay();

// Evaluate one product for a prospective line. `when` is a Dubai-local
// {date:'YYYY-MM-DD', time:'HH:MM'}; it defaults to now in Dubai. `qty`
// counts people for per-person products and portions otherwise. Approval and
// activation are hard gates: an unapproved or inactive product is never
// eligible, whatever the window says. Returns fils totals computed here, the
// only totals callers may quote for such products.
export function productEligibility(product,{when,qty=1,channel='dinein'}={}){
  const now=when||dubaiNow();
  const reasons=[];
  if(!product||typeof product!=='object')return {eligible:false,reasons:['unknown_product'],unitPriceFils:null,qty,totalFils:null};
  if(!Number.isSafeInteger(qty)||qty<1||qty>30)reasons.push('invalid_qty');
  if(product.priceFils==null)reasons.push('price_pending');
  if(product.inquiry)reasons.push('inquiry_only');
  if(product.active!==true)reasons.push('inactive');
  if(product.approved!==true)reasons.push('not_approved');
  if(channel&&product[channel]!==true)reasons.push('channel_unavailable');
  if(product.stock===0)reasons.push('sold_out');
  else if(product.stock!=null&&Number.isSafeInteger(qty)&&qty>product.stock)reasons.push('insufficient_stock');
  const w=product.saleWindow;
  if(w){
    if(!w.days.includes(weekdayOf(now.date)))reasons.push('outside_sale_day');
    else if(!(minute(now.time)>=minute(w.start)&&minute(now.time)<minute(w.end)))reasons.push('outside_sale_hours');
  }else if(product.perPerson){
    // A per-person product without a validated window must never sell by
    // accident; safeProduct drops malformed windows, so absence means the
    // product was never configured for timed sale.
    reasons.push('window_unconfigured');
  }
  const eligible=reasons.length===0;
  return {eligible,reasons,unitPriceFils:product.priceFils??null,qty,
    totalFils:eligible?product.priceFils*qty:null,perPerson:product.perPerson===true,
    saleWindow:w||null};
}

// Immutable snapshot of what was quoted when a line passed eligibility.
// A (orders) and B (reservation pre-orders) persist this with their writes so
// later menu edits never rewrite what the guest was charged or promised.
export function eligibilitySnapshot(product,result,when){
  if(!product||!result)return null;
  const now=when||dubaiNow();
  return {productId:product.id,name:product.name,nameZh:product.nameZh,
    unit:result.perPerson?'person':product.inquiry?'kg':'portion',
    unitPriceFils:result.unitPriceFils,qty:result.qty,totalFils:result.totalFils,
    perPerson:result.perPerson===true,saleWindow:result.saleWindow||null,
    stockAtCheck:product.stock??null,priceVersion:product.updatedAt??null,
    checkedAt:now.date+' '+now.time};
}

// Kitchen station routing, for C's notification routing: every menu group
// maps to the station that prepares it. Stations follow the kitchen sections
// in the restaurant's business reply (dim sum, roast duck, lamian, wok,
// shangza, Japanese). Unknown groups fall back to the generic kitchen
// station instead of being dropped.
export const kitchenStations={
  dim_sum:{id:'dim_sum',nameZh:'点心部',nameEn:'Dim Sum Station'},
  roast:{id:'roast',nameZh:'烧味档（含烤鸭）',nameEn:'Roast Station (incl. Peking Duck)'},
  lamian:{id:'lamian',nameZh:'拉面档',nameEn:'Lamian Station'},
  wok:{id:'wok',nameZh:'炒锅',nameEn:'Wok Station'},
  shangza:{id:'shangza',nameZh:'上杂',nameEn:'Shangza Station'},
  japanese:{id:'japanese',nameZh:'日料档',nameEn:'Japanese Station'},
  drinks:{id:'drinks',nameZh:'茶饮档',nameEn:'Tea & Drinks Station'},
  kitchen:{id:'kitchen',nameZh:'厨房',nameEn:'Kitchen'}
};
const groupStation={
  'dim-sum':'dim_sum','desserts':'dim_sum',
  'cantonese-roasts':'roast',
  'noodles':'lamian',
  'wok-specialties':'wok','live-seafood':'wok','crab-shellfish':'wok',
  'fresh-fish':'wok','rice-noodles':'wok','vegetables':'wok',
  'cold-appetizers':'shangza','cantonese-soups':'shangza',
  'sashimi':'japanese','nigiri-sushi':'japanese','rolls-gunkan':'japanese',
  'tempura-specialties':'japanese',
  'signature-drinks':'drinks','fresh-refreshing':'drinks','tea-refreshments':'drinks',
  'set':'kitchen'
};
export function stationForGroup(group){
  return kitchenStations[groupStation[group]||'kitchen'];
}
export function stationForProduct(product){
  return stationForGroup(product?.group);
}
