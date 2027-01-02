/* v77 Agent A：金额快照/VAT、渠道代录去重、外币实收、自提核验、司机名单。 */
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
Date.now=()=>Date.parse('2030-01-01T10:00:00Z');
const {operations}=await import('../dist/server/operations.js');
const {settlementApi,financeApi}=await import('../dist/server/settlement.js');
const {computeTotals,retotalWithFee,PRICING_VERSION}=await import('../dist/server/pricing.js');

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
const seed=db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,?,0,0)");
seed.run('200','owner','Test owner','200');seed.run('202','cashier','Cashier','200');
const site='https://hupan-dining-vic.eth87666.chatgpt.site',env={DB,TELEGRAM_CHANNEL:'@HUPANDDUBAI'};
const guest={id:'100',name:'TEST Guest',username:'testguest'};
const admin={id:'200',name:'TEST Admin',username:'testadmin'};
const ctx={SITE:site,json:(d,s=200)=>Response.json(d,{status:s}),bad:(code,s=400)=>Response.json({error:code},{status:s}),
 session:async r=>r.headers.get('X-Test-Identity')==='guest'?guest:null,
 staffSession:async r=>r.headers.get('X-Test-Identity')==='admin'?{...admin,role:'manager'} /* v78：定价/代录/财务操作者=店长 */:r.headers.get('X-Test-Identity')==='cashier'?{id:'202',role:'cashier'}:null,
 tg:async()=>({message_id:1})};
async function req(path,who,body){
 const fn=path.startsWith('/api/operations/settlement')?settlementApi:path.startsWith('/api/operations/finance')?financeApi:operations;
 const r=await fn(new Request(site+path,{method:body===undefined?'GET':'POST',headers:{'X-Test-Identity':who||'',origin:site,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,ctx);
 return{status:r.status,data:await r.json()};
}
const first=(sql,...p)=>db.prepare(sql).get(...p);
const ITEM='m26-003',PRICE=5800; // catalog priceFils (operations-test: 2×5800=11600)
const base={sid:crypto.randomUUID(),source:'telegram_direct',pay:'cash',name:'TEST only',phone:'0500000000',date:'2030-01-02',time:'19:30',acceptTrial:true};

/* 0. 迁移与旧单口径：新列存在，手工旧行默认 legacy、金额不变。 */
const cols=db.prepare("PRAGMA table_info(guest_orders)").all().map(c=>c.name);
for(const c of ['vat_fils','vat_rate_bps','pricing_version','external_order_id','external_paid'])assert.ok(cols.includes(c),'missing column '+c);
assert.ok(first("SELECT name FROM sqlite_master WHERE type='table' AND name='fx_receipts'"));
assert.ok(first("SELECT name FROM sqlite_master WHERE type='table' AND name='commerce_settings'"));

/* 1. 报价纯函数：未税 100 → VAT 5 → 应付 105；服务费恒 0；舍入 half-up。 */
let t=computeTotals({subtotalFils:10000},{vatEnabled:true,vatRateBps:500,fxAutoConvert:false,drivers:[]});
assert.equal(t.vat_fils,500);assert.equal(t.total_fils,10500);assert.equal(t.service_charge_fils,0);assert.equal(t.pricing_version,PRICING_VERSION);
t=computeTotals({subtotalFils:10000,discountFils:1000,feeFils:5000},{vatEnabled:true,vatRateBps:500,fxAutoConvert:false,drivers:[]});
assert.equal(t.vat_fils,450,'税基=小计-优惠，不含配送费');assert.equal(t.total_fils,14450);
t=computeTotals({subtotalFils:3333},{vatEnabled:true,vatRateBps:500,fxAutoConvert:false,drivers:[]});
assert.equal(t.vat_fils,167,'half-up 舍入');
t=computeTotals({subtotalFils:10000},{vatEnabled:false,vatRateBps:500,fxAutoConvert:false,drivers:[]});
assert.equal(t.vat_fils,0);assert.equal(t.total_fils,10000,'VAT 显式关时旧口径不变');
assert.deepEqual(retotalWithFee({subtotal_fils:10000,discount_fils:0,vat_fils:500},5000),{fee_fils:5000,vat_fils:500,total_fils:15500});

/* 2. VAT 关口径下的顾客自提单：快照版本新、vat=0、总额旧口径。
   v78 起默认值已启用（Beta 2026-12-31），本节先显式关闭以复现关口径。 */
await req('/api/operations/pricing','admin',{vatEnabled:false});
let a=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',items:[{id:ITEM,qty:1}],expected_total_fils:PRICE});
assert.equal(a.status,201);const pickupId=a.data.order.id;
assert.equal(a.data.order.pricing_version,PRICING_VERSION);assert.equal(a.data.order.vat_fils,0);assert.equal(a.data.order.total_fils,PRICE);

/* 3. 报价设置权限：收银（无 settings）不可改；老板可开 VAT；自动换算拒绝开启。 */
assert.equal((await req('/api/operations/pricing','cashier',{vatEnabled:true})).status,403);
assert.equal((await req('/api/operations/pricing','admin',{fxAutoConvert:true})).status,409);
let p=await req('/api/operations/pricing','admin',{vatEnabled:true,vatRateBps:500});
assert.equal(p.status,200);assert.equal(p.data.pricing.vatEnabled,true);

/* 4. VAT 开：服务端重算校验期望总额（少报 VAT 被拒）；足额单 vat=290、总额 6090。 */
let badTotal=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',items:[{id:ITEM,qty:1}],expected_total_fils:PRICE});
assert.equal(badTotal.status,409);assert.equal(badTotal.data.error,'stock_or_price_changed');
let v=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',items:[{id:ITEM,qty:1}],expected_total_fils:6090});
assert.equal(v.status,201);assert.equal(v.data.order.vat_fils,290);assert.equal(v.data.order.vat_rate_bps,500);assert.equal(v.data.order.total_fils,6090);

/* 5. 平台代录：VAT 开着也不叠加；无平台单号拒绝；同号去重；不可重复收款；可无小票完结。 */
const plat={...base,key:crypto.randomUUID(),source:'talabat',external_order_id:'TB-9001',external_paid:true,pay:'card',fulfil:'pickup',items:[{id:ITEM,qty:1}],expected_total_fils:PRICE};
let noExt=await req('/api/operations/manual','admin',{...plat,key:crypto.randomUUID(),external_order_id:''});
assert.equal(noExt.status,400);assert.equal(noExt.data.error,'external_order_id_required');
let m1=await req('/api/operations/manual','admin',plat);
assert.equal(m1.status,201);const platId=m1.data.order.id;
assert.equal(m1.data.order.source,'talabat');assert.equal(m1.data.order.external_paid,true);
assert.equal(m1.data.order.payment_status,'collected');assert.equal(m1.data.order.total_fils,PRICE,'平台单不叠加 VAT');
assert.equal(m1.data.order.vat_fils,0);
let m2=await req('/api/operations/manual','admin',{...plat,key:crypto.randomUUID()});
assert.equal(m2.status,200);assert.equal(m2.data.reused,true);assert.equal(m2.data.order.id,platId,'同来源+单号去重');
assert.equal(first("SELECT count(*) n FROM guest_orders WHERE external_order_id='TB-9001'").n,1);
assert.equal((await req('/api/operations/review-collect','admin',{id:platId,method:'cash'})).status,409,'平台单禁止重复收款');
const upd=(id,status,extra={},who='admin')=>req('/api/operations/status',who,{type:'order',id,status,...extra});
assert.equal((await upd(platId,'reviewed',{time:'19:30'})).status,200);
assert.equal((await upd(platId,'preparing',{verified:true,pos_ref:'PX1'})).status,409,'v100：平台单核单已自动录 POS 进备餐');
assert.equal((await upd(platId,'ready')).status,200);
assert.equal((await upd(platId,'deliver',{orderNumber:platId})).status,200);
assert.equal((await upd(platId,'completed')).status,200,'平台单无本店小票也可完结');

/* 6. 自提核验：同号选单 + 手机号后 4 位交餐；错后 4 位拒绝；完整订单号仍可用。 */
assert.equal((await upd(pickupId,'reviewed',{time:'19:30'})).status,200);
assert.equal((await upd(pickupId,'preparing',{verified:true,pos_ref:'PK1'})).status,409,'v100：自提单核单已自动录 POS 进备餐');
assert.equal((await upd(pickupId,'ready')).status,200);
let look=await req('/api/operations/pickup-lookup?phone=0500000000','admin');
assert.equal(look.status,200);assert.ok(look.data.orders.some(o=>o.id===pickupId),'按手机号选单命中');
assert.equal((await req('/api/operations/pickup-lookup?phone=123','admin')).status,400);
assert.equal((await upd(pickupId,'deliver',{phone_verify:'9999'})).status,409,'错后4位拒绝交餐');
assert.equal((await upd(pickupId,'deliver',{phone_verify:'0000'})).status,200,'手机号后4位核验交餐');

/* 7. 司机名单：配置后分派只认在册在岗司机；未配置前自由填写的单不受影响。 */
let dv=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'delivery',items:[{id:ITEM,qty:2}],expected_total_fils:11600+580,address:{area:'TEST',building:'b',floor:'1',unit:'u'},note:''});
assert.equal(dv.status,201);const dvId=dv.data.order.id; // VAT 开：11600*5%=580，运费待核=0
assert.equal((await upd(dvId,'reviewed',{time:'19:30',km:10,city:true})).status,200); // 运费 5000，总额 11600+580+5000
let row=first('SELECT total_fils,vat_fils FROM guest_orders WHERE id=?',dvId);
assert.equal(row.total_fils,17180);assert.equal(row.vat_fils,580,'核运费后 VAT 快照不变');
assert.equal((await req('/api/commerce/accept-fee','guest',{id:dvId,status:'accept_fee',total:17180})).status,200);
assert.equal((await upd(dvId,'preparing',{verified:true,pos_ref:'DL1'})).status,409,'v100：运费确认后已自动录 POS 进备餐');
assert.equal((await upd(dvId,'ready')).status,200);
let dr=await req('/api/operations/drivers','admin',{drivers:[{name:'Driver One',phone:'0501111111'},{name:'Driver Two',active:false}]});
assert.equal(dr.status,200);assert.equal(dr.data.drivers.length,2);
assert.equal((await req('/api/operations/drivers','cashier',{drivers:[]})).status,403,'司机配置限 settings');
assert.equal((await upd(dvId,'dispatch',{driver:'Nobody'})).status,409,'不在册司机拒绝分派');
assert.equal((await upd(dvId,'dispatch',{driver:'Driver Two'})).status,409,'停用司机拒绝分派');
assert.equal((await upd(dvId,'dispatch',{driver:'Driver One'})).status,200);
assert.equal(JSON.parse(first('SELECT dispatch_json FROM guest_orders WHERE id=?',dvId).dispatch_json).driver,'Driver One');

/* 8. 外币实收：登记/差额/查询；AED 拒绝；财务聚合带 VAT 与 FX。 */
let fx=await req('/api/operations/settlement/fx','cashier',{action:'register',mode:'trial',ticket_no:'FX1',currency:'CNY',amount_minor:10000,rate_micro:510000,aed_fils:5100,expected_fils:5000,note:'TEST'});
assert.equal(fx.status,200);assert.equal(fx.data.difference_fils,100);
assert.equal((await req('/api/operations/settlement/fx','cashier',{action:'register',mode:'trial',ticket_no:'FX2',currency:'AED',amount_minor:100})).status,400,'AED 走普通小票');
let fxList=await req('/api/operations/settlement/fx?mode=trial&day=2030-01-01','cashier');
assert.equal(fxList.data.receipts.length,1);assert.equal(fxList.data.receipts[0].currency,'CNY');
let fin=await req('/api/operations/finance?mode=trial&from=2030-01-01&to=2030-01-02','admin');
assert.equal(fin.status,200);assert.equal(fin.data.vat_fils,290+580,'财务期间 VAT 合计');
assert.equal(fin.data.fx_aed_fils,5100);assert.equal(fin.data.fx.length,1,'FX 明细限老板/店长');
let finCashier=await req('/api/operations/finance?mode=trial&from=2030-01-01&to=2030-01-02','cashier');
assert.equal(finCashier.data.fx.length,0,'收银只看 FX 合计不看明细');

/* 9. 关 VAT 后新单恢复旧口径；旧单快照不被改写。 */
await req('/api/operations/pricing','admin',{vatEnabled:false});
let after=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',items:[{id:ITEM,qty:1}],expected_total_fils:PRICE});
assert.equal(after.status,201);assert.equal(after.data.order.vat_fils,0);
assert.equal(first('SELECT vat_fils FROM guest_orders WHERE id=?',v.data.order.id).vat_fils,290,'已落单 VAT 快照保持');

/* 10. DB 层（live 口径直插）：0041 重建的优惠券守卫认含 VAT 总额、拒不含 VAT 总额；
   平台已支付单不扣库存，直营 live 单照常扣减。 */
const run=(sql,...p)=>db.prepare(sql).run(...p);
run("INSERT INTO restaurant_settings(id,body,updated_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",JSON.stringify({live:true}),Date.now());
run("INSERT INTO restaurant_coupons(code,discount_fils,minimum_fils,max_uses,expires_at,enabled,created_at,created_by) VALUES ('VAT10',1000,1,10,4102444800000,1,?,?)",Date.now(),'200');
const insOrder=(id,total,vat)=>run(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,created_at,updated_at,mode,discount_fils,coupon_code,vat_fils,vat_rate_bps,pricing_version)
 VALUES (?, 'u1', ?, '', '', 'T', '0500000000', 'pickup', '', '19:30', '', '[]', 10000, 0, ?, 'cash', 'submitted', 'web', ?, ?, 'live', 1000, 'VAT10', ?, 500, 'v77.1')`,id,id,total,Date.now(),Date.now(),vat);
insOrder('ord-vat-ok',9450,450); // 10000 - 1000 + 450(VAT) = 9450
assert.throws(()=>insOrder('ord-vat-bad',9000,450),/coupon_unavailable/,'不含 VAT 的总额被守卫拒绝');
run("INSERT INTO restaurant_products(id,body,updated_at) VALUES ('stk-1',?,?)",JSON.stringify({active:true,approved:true,priceFils:1000,pickup:true,delivery:true,dinein:true,stock:5}),Date.now());
const insLive=(id,externalPaid)=>run(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,created_at,updated_at,mode,external_paid,external_order_id)
 VALUES (?, 'u1', ?, '', '', 'T', '0500000000', 'pickup', '', '19:30', '', ?, 1000, 0, 1000, 'card', 'submitted', 'talabat', ?, ?, 'live', ?, ?)`,
 id,id,JSON.stringify([{id:'stk-1',qty:2,priceFils:1000,lineFils:2000}]),Date.now(),Date.now(),externalPaid,externalPaid?'EXT-STK-1':null);
insLive('ord-plat-stk',1);
assert.equal(JSON.parse(first("SELECT body FROM restaurant_products WHERE id='stk-1'").body).stock,5,'平台已支付单不扣库存');
insLive('ord-direct-stk',0);
assert.equal(JSON.parse(first("SELECT body FROM restaurant_products WHERE id='stk-1'").body).stock,3,'直营 live 单照常扣库存');

console.log('PASS v77: pricing snapshot/VAT 100->105 & server recheck; platform dedupe/no-retax/no-recollect/complete; pickup lookup + phone-verify handover; driver registry dispatch guard; FX register/difference/finance aggregation; legacy totals unchanged; coupon guard VAT-aware; platform orders skip inventory.');
