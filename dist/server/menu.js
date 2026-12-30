import {categories,guidance,menu2026,originals} from './catalog.js';
import {logAudit,logDiff,aed} from './audit.js';

const groups=new Set(categories.map(c=>c.id));
// Existing restaurant_products may use the previous six groups.
const legacyGroups=new Set(['chinese','japanese','tea','coffee','drinks','set']);
const validId=id=>typeof id==='string'&&/^[a-z0-9-]{1,64}$/.test(id);
const text=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const imageKey=v=>typeof v==='string'&&/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(v);
const clock=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
// Optional sale window for time-boxed products (e.g. the weekend buffet).
// Absent means unrestricted; a present but malformed window invalidates the
// product so a broken window can never silently widen availability.
function safeWindow(w){
  if(w===undefined||w===null)return null;
  if(typeof w!=='object'||!Array.isArray(w.days)||!w.days.length||w.days.length>7||
     w.days.some(d=>!Number.isInteger(d)||d<0||d>6)||!clock(w.start)||!clock(w.end)||w.start>=w.end)return undefined;
  return {days:[...new Set(w.days)].sort((a,b)=>a-b),start:w.start,end:w.end};
}

export function safeProduct(x){
  if(!validId(x?.id)||!text(x.name,120)||!text(x.nameZh,120)||
     !(groups.has(x.group)||legacyGroups.has(x.group))||!(x.stock===null||int(x.stock,0,9999)))return null;
  const base=originals.get(x.id);
  if(!base&&x.id.startsWith('m26-'))return null;
  const pending=x.priceFils===null&&base?.priceFils===null;
  if(!pending&&!int(x.priceFils,1,10000000))return null;
  const tags=x.tags??base?.tags??[];
  if(!Array.isArray(tags)||tags.some(t=>!['signature','chefs_choice'].includes(t)))return null;
  const wait=x.waitMinutes===undefined?base?.waitMinutes:x.waitMinutes;
  if(wait!=null&&(!int(wait.min,1,1440)||!int(wait.max,wait.min,1440)))return null;
  const inquiry=base?.inquiry===true||x.inquiry===true;
  const canSell=!inquiry&&!pending;
  const image=imageKey(x.image)?x.image:'';
  const pendingPriceFils=x.pendingPriceFils===undefined?(base?.pendingPriceFils??null):x.pendingPriceFils;
  if(pendingPriceFils!==null&&!int(pendingPriceFils,1,10000000))return null;
  const saleWindow=safeWindow(x.saleWindow===undefined?base?.saleWindow:x.saleWindow);
  if(saleWindow===undefined)return null;
  const perPerson=(x.perPerson===undefined?base?.perPerson:x.perPerson)===true;
  return {
    id:x.id,name:text(x.name,120),nameZh:text(x.nameZh,120),priceFils:x.priceFils,group:x.group,
    pendingPriceFils,
    desc:text(x.desc,1600),descZh:text(x.descZh,1600),allergens:text(x.allergens,600)||guidance,
    craft:text(x.craft,1200),size:base?.inquiry?'kg':text(x.size,120),stock:x.stock,
    active:!pending&&x.active===true,dinein:canSell&&x.dinein===true,pickup:canSell&&x.pickup===true,
    delivery:canSell&&x.delivery===true,approved:!pending&&x.approved===true,
    tags:[...new Set(tags)],waitMinutes:wait?{min:wait.min,max:wait.max}:null,inquiry,
    // Only present on products that opt in, so existing product shapes are unchanged.
    ...(perPerson?{perPerson:true}:{}),...(saleWindow?{saleWindow}:{}),
    image,photo:image?'/api/commerce/product-image?key='+image:base?.photo||''
  };
}

export async function products(e){
  const {results}=await e.DB.prepare('SELECT id,body,updated_at FROM restaurant_products ORDER BY id').all();
  return results.map(row=>{
    const stored=JSON.parse(row.body);
    const p=safeProduct({name:row.id,nameZh:row.id,group:categories[0].id,stock:null,
      ...stored,id:row.id});
    if(!p)throw Error('invalid_stored_product');
    return {...p,updatedAt:row.updated_at,printed:stored.printed===true};
  });
}

export function allProducts(rows){
  const byId=new Map(rows.map(p=>[p.id,p]));
  return [...menu2026.map(p=>byId.get(p.id)||p),...rows.filter(p=>!originals.has(p.id))];
}

export function visibleProducts(rows,live){
  // Trial previews the printed edition. Never expose a new draft or a revised
  // price until reviewed. Live orders always need the actual D1 inventory row.
  return allProducts(rows).filter(p=>p.active&&p.priceFils!=null&&
    (p.approved||(!live&&(p.updatedAt==null||p.printed))));
}

export async function saveProduct(e,ctx,staff,raw){
  const product=safeProduct(raw);
  if(!product)return ctx.bad('invalid_product');
  const prior=await e.DB.prepare('SELECT body,updated_at FROM restaurant_products WHERE id=?').bind(product.id).first();
  if((raw.expectedUpdatedAt??null)!==(prior?.updated_at??null))return ctx.bad('product_conflict',409);
  const old=prior?JSON.parse(prior.body):originals.get(product.id);
  const priceChanged=!!old&&old.priceFils!==product.priceFils;
  const oldPending=old?.pendingPriceFils??null;
  const managerRole=['owner','manager'].includes(staff.role); /* v80：改价核定归全权账号（老板/店长同级） */
  // 厨房仅可售罄/恢复供应（改库存），其余字段与现行菜品不一致即拒绝。
  if(staff.role==='kitchen'){
    if(!old||priceChanged||product.name!==old.name||product.nameZh!==old.nameZh||product.active!==old.active||product.approved!==old.approved)
      return ctx.bad('staff_permission_denied',403);
    Object.assign(product,{...old,stock:product.stock});
  }else if(managerRole){
    if(prior&&oldPending!=null){
      // 处理前线待审价：提交价=待审价且勾核定→通过（下方两步生效）；
      // 提交价=现价→驳回待审价；提交其他价→按新价直接改价。三者都清待审标记。
      product.pendingPriceFils=null;
      if(product.priceFils!==oldPending&&product.priceFils!==old.priceFils&&product.priceFils!=null)product.approved=true;
    }else{
      // 老板/店长改价直接生效免审（Beta 修订）；新建菜品按表单核定状态。
      product.pendingPriceFils=null;
      if(priceChanged&&product.priceFils!=null)product.approved=true;
    }
  }else{
    if(prior&&priceChanged){
      // 前线改价提交待审：现价与核定状态保持不变，顾客端继续按现价可见，
      // 新价只记为待审价，老板/店长核定后才切换（核定逻辑见上）。
      product.pendingPriceFils=product.priceFils;
      product.priceFils=old.priceFils;
      product.approved=old.approved===true;
    }else{
      // 无改价的编辑不影响待审价；也不能自行核定待审价格或新建即核定。
      product.pendingPriceFils=oldPending;
      if(!old||old.approved!==true)product.approved=false;
    }
  }
  let updatedAt=Math.max(Date.now(),(prior?.updated_at??0)+1);
  // DB 触发器禁止「改价+核定」同一步（menu_price_review）；老板/店长免审改价
  // 分两步：先落新价待核定，再同价核定，历史里留 price+approve 两条。
  const directApprove=!!prior&&managerRole&&priceChanged&&product.approved===true;
  const firstBody=JSON.stringify(directApprove?{...product,approved:false}:product);
  const result=prior
    ?await e.DB.prepare(`UPDATE restaurant_products SET body=?,updated_at=?,menu_actor=?,menu_revision=menu_revision+1
        WHERE id=? AND updated_at=? RETURNING id`).bind(firstBody,updatedAt,staff.id,product.id,prior.updated_at).first()
    :await e.DB.prepare(`INSERT INTO restaurant_products(id,body,updated_at,menu_actor,menu_revision)
        VALUES(?,?,?,?,1) ON CONFLICT(id) DO NOTHING RETURNING id`).bind(product.id,firstBody,updatedAt,staff.id).first();
  if(!result)return ctx.bad('product_conflict',409);
  if(directApprove){
    const approveAt=updatedAt+1;
    const approved=await e.DB.prepare(`UPDATE restaurant_products SET body=?,updated_at=?,menu_actor=?,menu_revision=menu_revision+1
        WHERE id=? AND updated_at=? RETURNING id`).bind(JSON.stringify(product),approveAt,staff.id,product.id,updatedAt).first();
    if(!approved)return ctx.bad('product_conflict',409);
    updatedAt=approveAt;
  }
  const base={staff,module:'menu',entityType:'product',entityId:product.id,
   objectLabel:product.nameZh+' · '+product.id,action:prior?'edit':'create'};
  if(!prior)await logAudit(e,{...base,field:'priceFils',oldValue:null,newValue:aed(product.priceFils),
   note:'active='+product.active+' approved='+product.approved});
  else await logDiff(e,base,[
   {field:'priceFils',action:'price',oldValue:aed(old?.priceFils),newValue:aed(product.priceFils)},
   {field:'pendingPriceFils',action:'price',oldValue:aed(oldPending),newValue:aed(product.pendingPriceFils)},
   {field:'active',action:product.active?'shelf_on':'shelf_off',oldValue:old?.active,newValue:product.active},
   {field:'stock',action:product.stock===0?'sold_out':'stock',oldValue:old?.stock??'unlimited',newValue:product.stock??'unlimited'},
   {field:'approved',action:product.approved?'approve':'unapprove',oldValue:old?.approved,newValue:product.approved},
   {field:'nameZh',oldValue:old?.nameZh,newValue:product.nameZh}]);
  return ctx.json({ok:true,product:{...product,updatedAt},priceChanged,pricePending:product.pendingPriceFils!=null});
}

export async function importMenu(e,ctx,staff,raw){
  const printed=raw?.source==='menu-2026'&&raw.items===undefined;
  const rows=printed?menu2026:raw?.items;
  if(!Array.isArray(rows)||!rows.length||rows.length>300)return ctx.bad('invalid_import');
  const items=[],seen=new Set();
  for(const row of rows){
    const p=safeProduct(row);
    if(!p||seen.has(p.id))return ctx.bad('invalid_import');
    seen.add(p.id);
    // Only the unchanged printed edition can be previewed in trial before review.
    // The marker is never accepted from a file or from the single-product form.
    items.push({...p,approved:false,printed});
  }
  // One statement is atomic and keeps the bound parameter count independent of menu size.
  const result=await e.DB.prepare(`INSERT INTO restaurant_products(id,body,updated_at,menu_actor)
    SELECT json_extract(value,'$.id'),value,?,? FROM json_each(?) WHERE 1
    ON CONFLICT(id) DO NOTHING RETURNING id`).bind(Date.now(),staff.id,JSON.stringify(items)).all();
  const inserted=result.results.length;
  await logAudit(e,{staff,module:'menu',entityType:'product',entityId:'menu-import',
   objectLabel:'菜单导入',action:'import',field:'count',oldValue:null,
   newValue:'inserted '+inserted+' skipped '+(items.length-inserted)});
  return ctx.json({ok:true,inserted,skipped:items.length-inserted});
}

export async function menuHistory(e,ctx,id){
  if(!validId(id))return ctx.bad('invalid_product');
  const {results}=await e.DB.prepare(`SELECT actor,action,before_json,after_json,changed_at
    FROM menu_history WHERE product_id=? ORDER BY id DESC LIMIT 50`).bind(id).all();
  return ctx.json({history:results.map(r=>({actor:r.actor,action:r.action,changedAt:r.changed_at,
    before:JSON.parse(r.before_json),after:JSON.parse(r.after_json)}))});
}
