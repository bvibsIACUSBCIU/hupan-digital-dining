import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {launchApi,menuCatalog} from '../dist/server/launch.js';

const source=JSON.parse(fs.readFileSync('docs/menu/menu-2026.json','utf8'));
const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()){
  db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
}
const DB={prepare(sql){
  const stmt=db.prepare(sql);
  let args=[];
  return {
    bind(...values){args=values;return this},
    async first(){return stmt.get(...args)??null},
    async all(){return {results:stmt.all(...args)}},
    async run(){return {meta:stmt.run(...args)}}
  };
}};
const env={DB},SITE='https://menu.invalid';
const ctx={SITE,json:data=>Response.json(data),bad:(error,status=400)=>Response.json({error},{status}),
  staffSession:async r=>r.headers.has('role')?{role:r.headers.get('role'),id:'staff-'+r.headers.get('role')}:null};
async function call(route,body,role='manager',status=200,origin=SITE){
  const url=SITE+(route==='catalog'?'/api/commerce/':'/api/operations/launch/')+route;
  const r=await launchApi(new Request(url,{headers:{origin,...(role?{role}:{})},
    ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})}),env,ctx);
  const data=await r.json();
  assert.equal(r.status,status,route+' '+(data.error||''));
  return data;
}
const publicMenu=()=>call('catalog',undefined,null);
const printed={source:'menu-2026'};
await call('menu-import',printed,null,401);await call('product',{},null,401);await call('menu-history?id=m26-001',undefined,null,401);
await call('menu-import',printed,'cashier',403);await call('product',{},'cashier',400);await call('menu-history?id=m26-001',undefined,'cashier',200);
await call('menu-import',printed,'kitchen',403);await call('product',{},'kitchen',400);await call('menu-history?id=m26-001',undefined,'kitchen',403);
await call('product',{},'marketing',403);await call('menu-history?id=m26-001',undefined,'marketing',200);
await call('menu-import',printed,'owner',403,'https://other.invalid');
const first=await publicMenu(),admin=await call('settings');
assert.equal(first.categories.length,19);
assert.deepEqual(first.categories.map(c=>c.id),source.categories.map(c=>c.id));
assert.equal(source.items.length,161);
assert.equal(admin.products.length,170);
assert.equal(new Set(admin.products.map(p=>p.id)).size,170);
assert.equal(first.items.length,168);
assert.ok(first.items.every(p=>p.id.startsWith('m26-')&&p.updatedAt==null));
assert.deepEqual((await menuCatalog(env)).items,first.items);
assert.deepEqual(admin.products.filter(p=>p.priceFils===null).map(p=>p.nameZh),['烧鹅面','烧鹅腿面']);
for(const [i,dish] of source.items.entries()){
  const photo='/assets/menu/'+String(i+1).padStart(3,'0')+'.webp';
  const products=admin.products.filter(p=>p.id.startsWith('m26-'+String(i+1).padStart(3,'0')));
  for(const p of products)assert.equal(p.photo,fs.existsSync('dist/client'+photo)?photo:'');
  const choices=dish.variants.length?dish.variants:dish.options.length?dish.options:[null];
  assert.equal(products.length,choices.length);
  for(const [j,p] of products.entries()){
    const choice=choices[j],amount=choice?.amountAed??dish.price.amountAed;
    assert.equal(p.priceFils,amount?amount*100:null);
    assert.ok(p.nameZh.startsWith(dish.nameZh)&&p.name.startsWith(dish.nameEn));
    if(choice){
      assert.ok(p.nameZh.includes(choice.labelZh||choice.nameZh));
      assert.ok(p.name.includes(choice.labelEn||choice.nameEn||choice.labelZh.replace('寸',' inch')));
    }
    assert.equal(p.group,dish.category);
    assert.deepEqual(p.tags,dish.tags);
    assert.deepEqual(p.waitMinutes,dish.waitMinutes);
    assert.equal(p.inquiry,dish.price.type==='by_weight');
    if(p.inquiry||p.waitMinutes)assert.equal(p.delivery,false);
    assert.equal(p.active,!!amount);
    assert.ok(p.allergens.includes('请告知服务员'));
  }
}
assert.deepEqual(await call('menu-import',printed),{ok:true,inserted:170,skipped:0});
assert.deepEqual((await publicMenu()).items.map(p=>p.id),first.items.map(p=>p.id));
const stored=(await menuCatalog(env)).rows;
assert.equal(stored.length,170);
assert.ok(stored.every(p=>!p.approved));
const save=async(p,changes={},status=200)=>call('product',{...p,expectedUpdatedAt:p.updatedAt,...changes},'manager',status); /* v78：改价核定仅店长 */
const draft=stored.find(p=>p.id==='m26-002');
await save(draft,{name:'Draft only',printed:true});
assert.ok(!(await publicMenu()).items.some(p=>p.id===draft.id));
const crab=stored.find(p=>p.inquiry);
const inquiry=(await save(crab,{approved:true,inquiry:false,dinein:true,pickup:true,delivery:true})).product;
assert.ok(inquiry.inquiry&&!inquiry.dinein&&!inquiry.delivery&&!inquiry.pickup);
const noodle=(await save(stored.find(p=>p.priceFils===null),{active:true,approved:true})).product;
assert.ok(!noodle.active&&!noodle.approved);
const original=stored.find(p=>p.id==='m26-001');
await save(original,{priceFils:3.5},400);
await save(original,{waitMinutes:{min:30,max:10}},400);
await save(original,{stock:-1},400);
const product=(await save(original,{stock:2,approved:true})).product;
await save(original,{stock:9},409);
const revised=(await save(product,{priceFils:12345,approved:true})).product;
assert.equal(revised.approved,true,'老板改价直接生效免审');
assert.ok((await publicMenu()).items.some(p=>p.id===product.id&&p.priceFils===12345));
assert.equal((await call('menu-import',printed)).inserted,0);
const custom={...product,id:'house-1',printed:true};
await call('menu-import',{items:[custom,{...custom,id:'house-2',priceFils:0}]},'manager',400);
assert.equal(db.prepare("SELECT count(*) n FROM restaurant_products WHERE id LIKE 'house-%'").get().n,0);
await call('menu-import',{items:[custom,custom]},'manager',400);
assert.equal((await call('menu-import',{items:[custom]})).inserted,1);
assert.ok(!(await publicMenu()).items.some(p=>p.id===custom.id));
db.exec(`INSERT INTO restaurant_settings(id,body,updated_at) VALUES(1,'{"live":true}',0)`);
assert.deepEqual(new Set((await publicMenu()).items.map(p=>p.id)),new Set([crab.id,product.id]));
const approved=(await save(revised,{approved:true})).product;
assert.equal(approved.priceFils,12345);
assert.equal(approved.stock,2);
assert.throws(()=>db.prepare("UPDATE restaurant_products SET body=json_set(body,'$.priceFils',1) WHERE id=?").run(approved.id),/menu_price_review/);

// Exercise the original live triggers, including same-millisecond stock edits.
function order(p,priceFils,qty=1){
  db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,
    phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,
    source,created_at,updated_at,mode) VALUES('test','guest','test','','','','','pickup','','19:00','',?,?,0,?,'cash','web',?,?,'live')`)
    .run(JSON.stringify([{id:p.id,qty,priceFils}]),qty*priceFils,qty*priceFils,approved.updatedAt,approved.updatedAt);
}
assert.throws(()=>order(crab,crab.priceFils),/stock_or_price_changed/);
assert.throws(()=>order(product,product.priceFils),/stock_or_price_changed/);
assert.throws(()=>order(approved,12345,3),/stock_or_price_changed/);
order(approved,12345,2);
assert.equal((await publicMenu()).items.find(p=>p.id===product.id).stock,0);
await save(approved,{stock:8},409);
db.exec("UPDATE guest_orders SET status='cancelled' WHERE id='test'");
assert.equal((await publicMenu()).items.find(p=>p.id===product.id).stock,2);
const {history}=await call('menu-history?id='+product.id);
assert.deepEqual(history.map(h=>h.action),['inventory','inventory','edit','approve','price','approve','import']);
assert.equal(history[0].actor,'system');
assert.equal(history.at(-1).actor,'staff-manager');
assert.equal(history[4].actor,'staff-manager');
assert.equal(history[4].before.priceFils,38800);
assert.equal(history[4].after.priceFils,12345);
// v60: frontline price change is stored as a pending price; the dish stays
// visible at the current price until a manager approves or rejects it.
const freshProduct=async id=>(await call('settings')).products.find(p=>p.id===id);
const frontSave=async(p,changes={})=>call('product',{...p,expectedUpdatedAt:p.updatedAt,...changes},'cashier');
const cur=await freshProduct(product.id);
assert.equal(cur.priceFils,12345);
const pend=await frontSave(cur,{priceFils:15000});
assert.equal(pend.pricePending,true);
assert.equal(pend.product.priceFils,12345,'pending keeps current price');
assert.equal(pend.product.pendingPriceFils,15000);
assert.equal(pend.product.approved,true,'pending keeps approval');
const liveItem=(await publicMenu()).items.find(p=>p.id===product.id);
assert.ok(liveItem&&liveItem.priceFils===12345,'dish stays visible at current price during review');
assert.ok(!('pendingPriceFils' in liveItem),'guest catalog must not leak the pending price');
// Manager rejects by saving at the current price.
const pendRow=await freshProduct(product.id);
const rejected=await save(pendRow,{priceFils:12345});
assert.equal(rejected.product.pendingPriceFils,null);
assert.equal(rejected.product.priceFils,12345);
// Frontline resubmits; manager approves by saving at the pending price.
const pend2=await frontSave(await freshProduct(product.id),{priceFils:15000});
assert.equal(pend2.product.pendingPriceFils,15000);
const approvedPending=await save(await freshProduct(product.id),{priceFils:15000,approved:true});
assert.equal(approvedPending.product.priceFils,15000);
assert.equal(approvedPending.product.pendingPriceFils,null);
assert.equal(approvedPending.product.approved,true);
assert.equal((await publicMenu()).items.find(p=>p.id===product.id).priceFils,15000,'approved pending price goes live');
await save(await freshProduct(product.id),{priceFils:12345,approved:true});
console.log('PASS: 161 dishes / 170 rows, 19 categories, import, approval, history, permissions, inquiry and inventory.');
