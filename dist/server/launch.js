import {categories,menu2026} from './catalog.js';
import {products,allProducts,visibleProducts,saveProduct,importMenu,menuHistory} from './menu.js';
export {products,safeProduct} from './menu.js';
import {permitted} from './staff.js';
import {pricingConfig,defaultPricing} from './pricing.js';
import {logAudit,logDiff} from './audit.js';
import {queueAlert} from './notifications.js';
const defaults={live:false,paused:false,deliveryApproved:false,origin:null,opening:'12:00',closing:'23:00',slotMinutes:90,tables:[],deliveryFeeFils:5000,minDeliveryFils:0,deliveryArea:'',policyZh:'',policyEn:'',approved:false,webRegistration:true}; /* webRegistration：用户名+密码注册开关（web-accounts.js 读取同一字段），默认开放 */
const text=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const time=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export async function settings(e){const r=await e.DB.prepare('SELECT body FROM restaurant_settings WHERE id=1').first();return r?{...defaults,...JSON.parse(r.body)}:{...defaults}}
export async function menuCatalog(e){
 const [cfg,rows]=await Promise.all([settings(e),products(e)]);
 return {cfg,rows,items:visibleProducts(rows,cfg.live)};
}
export async function publicCatalog(e){
 const {cfg,items}=await menuCatalog(e);
 /* 总控接线：只透出 VAT 配置供前端展示（如「结账另加 5% VAT」提示），
    是否计税仍由服务端 pricingConfig 在下单时决定，此处不开税、不改价。 */
 const pricing=await pricingConfig(e).catch(()=>defaultPricing);
 return {live:cfg.live,paused:cfg.paused,locationEnabled:!!cfg.origin,deliveryLive:cfg.live&&cfg.deliveryApproved,slotMinutes:90,minDeliveryFils:cfg.minDeliveryFils,deliveryArea:cfg.deliveryArea,policyZh:cfg.policyZh,policyEn:cfg.policyEn,vatEnabled:pricing.vatEnabled===true,vatRateBps:pricing.vatRateBps,categories,items:items.map(({updatedAt,printed,pendingPriceFils,...item})=>item)};
}
export const printedCatalog={categories,items:menu2026.filter(item=>item.active&&item.priceFils!=null)};
async function input(r,max=40000){try{const t=await r.text();return t.length<=max?JSON.parse(t):null}catch{return null}}
function parseSettings(x){if(!x||!time(x.opening)||!time(x.closing)||x.opening>=x.closing||![30,60,90,120].includes(x.slotMinutes)||!Array.isArray(x.tables)||x.tables.length>100||!int(x.deliveryFeeFils,0,100000)||!int(x.minDeliveryFils,0,1000000))return null;const origin=x.origin;
 if(origin!=null&&(!Number.isFinite(origin.lat)||!Number.isFinite(origin.lng)||Math.abs(origin.lat)>90||Math.abs(origin.lng)>180))return null;
 const tables=x.tables.map(t=>({id:text(t.id,40),capacity:t.capacity}));if(tables.some(t=>!t.id||!int(t.capacity,1,30))||new Set(tables.map(t=>t.id)).size!==tables.length)return null;return {live:x.live===true,paused:x.paused===true,deliveryApproved:x.deliveryApproved===true,
 origin:origin?{lat:origin.lat,lng:origin.lng}:null,approved:x.approved===true,opening:x.opening,closing:x.closing,slotMinutes:x.slotMinutes,tables,deliveryFeeFils:x.deliveryFeeFils,minDeliveryFils:x.minDeliveryFils,deliveryArea:text(x.deliveryArea,500),policyZh:text(x.policyZh,5000),policyEn:text(x.policyEn,5000),
 webRegistration:x.webRegistration===undefined?undefined:x.webRegistration===true}}
/* v101 顾客资料持久化：联系人/电话/默认配送地址存 guest_preferences 扩展列
   （迁移 0050；运行时按 PRAGMA 兜底补列，未跑迁移的老库也不报错）。
   资料只按本人身份（guest_accounts.user_id）读写、只供本人结账预填与账户页
   自行管理，不写操作日志、不进任何员工端查询（含 CRM，口径不变）。 */
const PROFILE_CONTACT_COLS=['contact_name','phone','addr_area','addr_building','addr_floor','addr_unit'];
const profileEnsured=new WeakSet();
export async function ensureGuestProfile(e){
 if(!e?.DB||profileEnsured.has(e.DB))return;
 try{
  const cols=await e.DB.prepare("SELECT name FROM pragma_table_info('guest_preferences')").all();
  const have=new Set((cols.results||[]).map(c=>c.name));
  for(const c of PROFILE_CONTACT_COLS)if(!have.has(c))await e.DB.prepare("ALTER TABLE guest_preferences ADD COLUMN "+c+" TEXT NOT NULL DEFAULT ''").run();
  profileEnsured.add(e.DB);
 }catch{}
}
const phoneOk=v=>v===''||(/^[+0-9 ()\-.]{5,40}$/.test(v)&&v.replace(/\D/g,'').length>=6);
export function guestContactOf(row){
 return {contact_name:row?.contact_name||'',phone:row?.phone||'',
  address:{area:row?.addr_area||'',building:row?.addr_building||'',floor:row?.addr_floor||'',unit:row?.addr_unit||''}};
}
/* 保存顾客资料（下单自动保存与账户页保存共用）：address=null 时不触碰已存
   地址（自提单没有地址字段，不能把回头客的默认地址清掉）；note 同步写入
   既有 notes 列（用餐偏好），与账户页偏好编辑同口径。营销同意/会员列不动。 */
export async function saveGuestContact(e,userId,{name,phone,note,address}={}){
 await ensureGuestProfile(e);
 const ts=Date.now();
 if(address){
  await e.DB.prepare(`INSERT INTO guest_preferences(user_id,marketing_consent,notes,updated_at,contact_name,phone,addr_area,addr_building,addr_floor,addr_unit)
   VALUES (?,0,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET notes=excluded.notes,updated_at=excluded.updated_at,
   contact_name=excluded.contact_name,phone=excluded.phone,addr_area=excluded.addr_area,addr_building=excluded.addr_building,addr_floor=excluded.addr_floor,addr_unit=excluded.addr_unit`)
   .bind(userId,text(note,500),ts,text(name,120),text(phone,40),text(address.area,90),text(address.building,90),text(address.floor,90),text(address.unit,90)).run();
 }else{
  await e.DB.prepare(`INSERT INTO guest_preferences(user_id,marketing_consent,notes,updated_at,contact_name,phone)
   VALUES (?,0,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET notes=excluded.notes,updated_at=excluded.updated_at,
   contact_name=excluded.contact_name,phone=excluded.phone`)
   .bind(userId,text(note,500),ts,text(name,120),text(phone,40)).run();
 }
}
/* v103：读回已存资料（下单联系字段缺失时服务端兜底预填用）。无行返回 null。 */
export async function readGuestContact(e,userId){
 await ensureGuestProfile(e);
 const row=await e.DB.prepare('SELECT contact_name,phone,notes,addr_area,addr_building,addr_floor,addr_unit FROM guest_preferences WHERE user_id=?').bind(userId).first();
 if(!row)return null;
 return {name:row.contact_name||'',phone:row.phone||'',note:row.notes||'',
  address:{area:row.addr_area||'',building:row.addr_building||'',floor:row.addr_floor||'',unit:row.addr_unit||''}};
}
export async function launchApi(r,e,ctx){const u=new URL(r.url),p=u.pathname;const {json,bad}=ctx;if(!e.DB)return bad('database_unavailable',503);if(r.method==='POST'&&r.headers.get('origin')!==ctx.SITE)return bad('origin',403);
 if(p==='/api/commerce/catalog'&&r.method==='GET')return json(await publicCatalog(e));
 if(p==='/api/commerce/product-image'&&r.method==='GET'){const key=u.searchParams.get('key');if(!/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(key||'')||!e.KB_FILES)return bad('not_found',404);const item=await e.KB_FILES.get('product/'+key);if(!item)return bad('not_found',404);return new Response(item.body,{headers:{'content-type':key.endsWith('.png')?'image/png':key.endsWith('.webp')?'image/webp':'image/jpeg','cache-control':'public,max-age=86400','x-content-type-options':'nosniff'}})}
 if(p==='/api/commerce/profile'){
  const user=await ctx.session(r,e);if(!user)return bad('telegram_login_required',401);
  await ensureGuestProfile(e);
  const readRow=()=>e.DB.prepare('SELECT marketing_consent,notes,contact_name,phone,addr_area,addr_building,addr_floor,addr_unit FROM guest_preferences WHERE user_id=?').bind(user.id).first();
  const readProfile=async()=>{const row=await readRow();return {marketing_consent:row?.marketing_consent?1:0,notes:row?.notes||'',...guestContactOf(row)}};
  if(r.method==='POST'){
   const x=await input(r);if(!x||typeof x!=='object'||Array.isArray(x))return bad('invalid_request');
   if(x.clear_profile===true){
    /* v101 清空已存资料：联系人/电话/地址/偏好全清；营销同意是独立授权，不动。 */
    await e.DB.prepare(`INSERT INTO guest_preferences(user_id,marketing_consent,notes,updated_at,contact_name,phone,addr_area,addr_building,addr_floor,addr_unit)
     VALUES (?,0,'',?,'','','','','','') ON CONFLICT(user_id) DO UPDATE SET notes='',updated_at=excluded.updated_at,
     contact_name='',phone='',addr_area='',addr_building='',addr_floor='',addr_unit=''`).bind(user.id,Date.now()).run();
    return json({profile:await readProfile()});
   }
   const hasContact=['contact_name','phone','address'].some(k=>k in x);
   if(!('marketing_consent' in x)&&!hasContact)return bad('invalid_request');
   if('marketing_consent' in x&&typeof x.marketing_consent!=='boolean')return bad('invalid_request');
   const cur=await readRow();
   const merged={marketing_consent:'marketing_consent' in x?(x.marketing_consent?1:0):(cur?.marketing_consent?1:0),
    notes:'notes' in x?text(x.notes,500):(cur?.notes||''),
    contact_name:'contact_name' in x?text(x.contact_name,120):(cur?.contact_name||''),
    phone:'phone' in x?text(x.phone,40):(cur?.phone||'')};
   const addrIn=x.address&&typeof x.address==='object'&&!Array.isArray(x.address)?x.address:null;
   const addr={area:addrIn&&'area' in addrIn?text(addrIn.area,90):(cur?.addr_area||''),
    building:addrIn&&'building' in addrIn?text(addrIn.building,90):(cur?.addr_building||''),
    floor:addrIn&&'floor' in addrIn?text(addrIn.floor,90):(cur?.addr_floor||''),
    unit:addrIn&&'unit' in addrIn?text(addrIn.unit,90):(cur?.addr_unit||'')};
   /* v103 防整表抹空：已存的联系字段不接受被显式空值覆盖（账户页表单在
      资料未加载完/快照过期时保存会整表发空，曾把下单自动保存的资料抹掉）；
      真正清空只走上面的 clear_profile 专用动作。偏好备注与营销同意不受此限。 */
   if(cur){
    if(!merged.contact_name&&cur.contact_name)merged.contact_name=cur.contact_name;
    if(!merged.phone&&cur.phone)merged.phone=cur.phone;
    for(const k of ['area','building','floor','unit'])if(!addr[k]&&cur['addr_'+k])addr[k]=cur['addr_'+k];
   }
   if(!phoneOk(merged.phone))return bad('invalid_request');
   await e.DB.prepare(`INSERT INTO guest_preferences(user_id,marketing_consent,notes,updated_at,contact_name,phone,addr_area,addr_building,addr_floor,addr_unit)
    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET marketing_consent=excluded.marketing_consent,notes=excluded.notes,updated_at=excluded.updated_at,
    contact_name=excluded.contact_name,phone=excluded.phone,addr_area=excluded.addr_area,addr_building=excluded.addr_building,addr_floor=excluded.addr_floor,addr_unit=excluded.addr_unit`)
    .bind(user.id,merged.marketing_consent,merged.notes,Date.now(),merged.contact_name,merged.phone,addr.area,addr.building,addr.floor,addr.unit).run();
  }
  return json({profile:await readProfile()});
 }
 const staff=await ctx.staffSession(r,e);if(!staff)return bad('staff_login_required',401);
 if(p==='/api/operations/launch/finance'){
  if(!permitted(staff,'refund'))return bad('staff_permission_denied',403);
  if(r.method!=='GET')return bad('use_settlement',410);
  // Only the POS ticket register includes POS-only amounts and disputed tickets.
  return bad('use_settlement',410);
 }
 if(p==='/api/operations/launch/crm'&&r.method==='GET'){if(!permitted(staff,'crm'))return bad('staff_permission_denied',403);{const rows=await e.DB.prepare("SELECT o.user_id,MAX(o.telegram_name) AS name,MAX(o.telegram_username) AS username,COUNT(DISTINCT o.id) AS orders,COALESCE(SUM(CASE WHEN o.status='completed' AND o.payment_status='collected' THEN a.amount_fils ELSE 0 END),0) AS spent,MAX(o.created_at) AS last_order,COALESCE(g.marketing_consent,0) AS consent,g.notes FROM guest_orders o LEFT JOIN actual_receipts a ON a.order_id=o.id LEFT JOIN guest_preferences g ON g.user_id=o.user_id WHERE o.mode='live' GROUP BY o.user_id ORDER BY spent DESC LIMIT 200").all();return json({customers:rows.results||[]})}}
 if(p==='/api/operations/launch/settings'){if(r.method==='GET'){if(!permitted(staff,'menu')&&!permitted(staff,'menu_view')&&!permitted(staff,'menu_soldout'))return bad('staff_permission_denied',403);const [cfg,rows]=await Promise.all([settings(e),products(e)]);return json({settings:cfg,products:allProducts(rows),categories,deliveryLive:cfg.live&&cfg.deliveryApproved,whatsappConnected:false,role:staff.role})}if(!permitted(staff,'settings'))return bad('staff_permission_denied',403);const cfg=parseSettings(await input(r));if(!cfg)return bad('invalid_settings');const old=await settings(e);
 if(cfg.webRegistration===undefined)cfg.webRegistration=old.webRegistration!==false; /* 营业设置表单不含注册开关时保留原值，开关只在员工页网页账户区切换 */
 if(old.live&&!cfg.live&&await e.DB.prepare("SELECT 1 FROM guest_orders WHERE mode='live' AND status NOT IN ('completed','cancelled','rejected') LIMIT 1").first())return bad('open_orders',409);
 if((old.slotMinutes!==cfg.slotMinutes||JSON.stringify(old.tables)!==JSON.stringify(cfg.tables))&&await e.DB.prepare("SELECT id FROM guest_reservations WHERE mode='live' AND status='reviewed' AND date>=? LIMIT 1").bind(new Date(Date.now()+4*3600000).toISOString().slice(0,10)).first())return bad('active_booking_conflict',409);if(cfg.live&&(!cfg.approved||!(await e.DB.prepare('SELECT 1 FROM dining_tables WHERE enabled=1 LIMIT 1').first())||!cfg.policyZh||!cfg.policyEn||!(await products(e)).some(x=>x.approved&&x.active&&!x.inquiry&&x.stock!==0&&(x.dinein||x.pickup))))return bad('launch_requirements',409);await e.DB.prepare('INSERT INTO restaurant_settings(id,body,updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,updated_at=excluded.updated_at').bind(JSON.stringify(cfg),Date.now()).run();
await logDiff(e,{staff,module:'settings',entityType:'settings',entityId:'restaurant',objectLabel:'营业设置',action:'settings'},
 ['live','paused','deliveryApproved','approved','opening','closing','slotMinutes','deliveryFeeFils','minDeliveryFils','deliveryArea']
 .map(k=>({field:k,oldValue:old[k],newValue:cfg[k]}))
 .concat([{field:'tables',oldValue:JSON.stringify(old.tables),newValue:JSON.stringify(cfg.tables)},
  {field:'policyZh',oldValue:(old.policyZh||'').length+' chars',newValue:(cfg.policyZh||'').length+' chars'},
  {field:'policyEn',oldValue:(old.policyEn||'').length+' chars',newValue:(cfg.policyEn||'').length+' chars'}]));
if(old.paused!==cfg.paused)await queueAlert(e,ctx,'settings','paused-'+Date.now(),'paused_changed',{paused:cfg.paused});
return json({ok:true})}
 if(p==='/api/operations/launch/product'&&r.method==='POST'){if(!permitted(staff,'menu')&&!permitted(staff,'menu_soldout'))return bad('staff_permission_denied',403);return saveProduct(e,ctx,staff,await input(r))}
 if(p==='/api/operations/launch/menu-import'&&r.method==='POST'){if(!permitted(staff,'settings'))return bad('staff_permission_denied',403);return importMenu(e,ctx,staff,await input(r,1000000))}
 if(p==='/api/operations/launch/menu-history'&&r.method==='GET'){if(!permitted(staff,'menu')&&!permitted(staff,'menu_view'))return bad('staff_permission_denied',403);return menuHistory(e,ctx,u.searchParams.get('id'))}
 if(p==='/api/operations/launch/image'&&r.method==='POST'){if(!permitted(staff,'menu'))return bad('staff_permission_denied',403);if(!e.KB_FILES)return bad('storage_unavailable',503);const type=r.headers.get('content-type'),ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'})[type];if(!ext||Number(r.headers.get('content-length')||0)>4000000)return bad('invalid_image');const buf=await r.arrayBuffer();if(buf.byteLength<12||buf.byteLength>4000000)return bad('invalid_image');const a=new Uint8Array(buf);if(ext==='jpg'&&!(a[0]===255&&a[1]===216)||ext==='png'&&!(a[0]===137&&a[1]===80&&a[2]===78&&a[3]===71)||ext==='webp'&&!(String.fromCharCode(...a.slice(0,4))==='RIFF'&&String.fromCharCode(...a.slice(8,12))==='WEBP'))return bad('invalid_image');const key=crypto.randomUUID()+'.'+ext;await e.KB_FILES.put('product/'+key,buf);await logAudit(e,{staff,module:'menu',entityType:'product',entityId:key,objectLabel:'菜品图片 '+key,action:'image_upload',field:'image',oldValue:null,newValue:key});return json({key})}
 return bad('not_found',404)
}
