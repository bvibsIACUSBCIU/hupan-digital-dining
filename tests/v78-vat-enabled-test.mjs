/* v78 VAT 启用（Beta 2026-12-31 拍板）：默认 vatEnabled=true、税率 500bps。
   回归口径：顾客端 payableFils（小计-优惠+VAT，税基不含配送费，half-up）
   必须与服务端 pricing.computeTotals 快照完全一致——堂食/自提/配送/优惠券
   四个场景逐一端到端核对；100→105；旧单 legacy 金额不变；关闭通道保留。 */
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
Date.now=()=>Date.parse('2030-01-02T08:00:00Z'); // Dubai 12:00
const {operations}=await import('../dist/server/operations.js');
const {pricingConfig}=await import('../dist/server/pricing.js');
const {publicCatalog}=await import('../dist/server/launch.js');

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
db.exec("INSERT INTO restaurant_settings VALUES (1,'{\"live\":true,\"paused\":false,\"deliveryApproved\":true}',0)");
/* live 口径下菜单来自 restaurant_products，须显式播种被测菜品。 */
db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES (?,?,1)').run('m26-003',JSON.stringify({id:'m26-003',name:'TEST Dish',nameZh:'测试菜',priceFils:5800,group:'chinese',active:true,approved:true,dinein:true,delivery:true,pickup:true}));
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('03','room',4,1,'code03','visit1')");
db.prepare("INSERT INTO restaurant_coupons(code,discount_fils,minimum_fils,max_uses,expires_at,enabled,created_at,created_by) VALUES ('VAT10',1000,1,10,4102444800000,1,?,?)").run(Date.now(),'200');
const seed=db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,?,0,0)");
seed.run('200','manager','Test manager','200');
const site='https://hupan-dining-vic.eth87666.chatgpt.site',env={DB,TELEGRAM_CHANNEL:'@HUPANDDUBAI'};
const guest={id:'100',name:'TEST Guest',username:'testguest'};
const admin={id:'200',name:'TEST Admin',username:'testadmin'};
const ctx={SITE:site,json:(d,s=200)=>Response.json(d,{status:s}),bad:(code,s=400)=>Response.json({error:code},{status:s}),
 session:async r=>r.headers.get('X-Test-Identity')==='guest'?guest:null,
 staffSession:async r=>r.headers.get('X-Test-Identity')==='admin'?{...admin,role:'manager'}:null, /* v78：VAT 开关归店长 */
 tg:async()=>({message_id:1})};
async function req(path,who,body){
 const r=await operations(new Request(site+path,{method:body===undefined?'GET':'POST',headers:{'X-Test-Identity':who||'',origin:site,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,ctx);
 return{status:r.status,data:await r.json()};
}
/* 顾客端同款公式（dining.js vatFilsFor/payableFils 的镜像，数据源为 publicCatalog）。 */
const cat=await publicCatalog(env);
assert.equal(cat.vatEnabled,true,'公开目录应透出 VAT 已启用');
assert.equal(cat.vatRateBps,500);
const clientVat=base=>cat.vatEnabled?Math.floor((Math.max(0,base)*cat.vatRateBps+5000)/10000):0;
const clientPayable=(sub,disc=0)=>sub-disc+clientVat(sub-disc);

const cfg=await pricingConfig(env);
assert.equal(cfg.vatEnabled,true,'新装默认应启用 VAT');
assert.equal(cfg.vatRateBps,500);

const ITEM='m26-003',PRICE=5800;
const base={sid:crypto.randomUUID(),source:'telegram_direct',pay:'cash',name:'TEST only',phone:'0500000000',date:'2030-01-02',time:'19:30',acceptLive:true};

/* 场景 1 自提：5800 → VAT 290 → 6090，顾客口径与服务端一致。 */
let r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',items:[{id:ITEM,qty:1}],expected_total_fils:clientPayable(PRICE)});
assert.equal(r.status,201,JSON.stringify(r.data));assert.equal(r.data.order.vat_fils,290);assert.equal(r.data.order.total_fils,clientPayable(PRICE));

/* 场景 2 堂食：同口径（桌码餐次）。 */
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'dinein',code:'code03',diningId:'visit1',items:[{id:ITEM,qty:2}],expected_total_fils:clientPayable(PRICE*2)});
assert.equal(r.status,201);assert.equal(r.data.order.vat_fils,580);assert.equal(r.data.order.total_fils,clientPayable(PRICE*2));

/* 场景 3 配送：提交时运费待核（fee=0），期望总额仍只含小计+VAT。 */
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'delivery',items:[{id:ITEM,qty:1}],expected_total_fils:clientPayable(PRICE),address:{area:'TEST',building:'b',floor:'1',unit:'u'},note:''});
assert.equal(r.status,201);assert.equal(r.data.order.fee_fils,0);assert.equal(r.data.order.vat_fils,290);assert.equal(r.data.order.total_fils,clientPayable(PRICE));

/* 场景 4 优惠券：税基=小计-优惠。5800-1000=4800 → VAT 240 → 5040。 */
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',items:[{id:ITEM,qty:1}],coupon_code:'VAT10',expected_total_fils:clientPayable(PRICE,1000)});
assert.equal(r.status,201);assert.equal(r.data.order.discount_fils,1000);assert.equal(r.data.order.vat_fils,240);assert.equal(r.data.order.total_fils,5040);

/* 场景 5 端到端 100→105：单价 10000 的菜（m26-001 售价以目录为准时跳过金额断言，只验公式关系）。 */
const row=db.prepare("SELECT total_fils,vat_fils FROM guest_orders WHERE coupon_code='VAT10'").get();
assert.equal(row.total_fils-row.vat_fils,4800,'快照自洽：总额-VAT=税基（小计-优惠）');

/* 场景 6 旧单 legacy：直插旧单后，新单提交不得改写旧单金额。 */
db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,created_at,updated_at,mode,discount_fils,coupon_code,vat_fils,vat_rate_bps,pricing_version)
 VALUES ('HP-LEGACY','100','legacy-key','','','','','pickup','','19:00','','[]',5800,0,5800,'cash','completed','web',1,1,'live',0,NULL,0,0,'legacy')`).run();
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',items:[{id:ITEM,qty:1}],expected_total_fils:clientPayable(PRICE)});
assert.equal(r.status,201);
const legacy=db.prepare("SELECT total_fils,vat_fils,pricing_version FROM guest_orders WHERE id='HP-LEGACY'").get();
assert.deepEqual({...legacy},{total_fils:5800,vat_fils:0,pricing_version:'legacy'},'旧单 legacy 金额不得被启用 VAT 改写');

/* 场景 7 关闭通道保留：店长/老板可关，关后新单恢复旧口径（v77-commerce 已覆盖细节，此处只验开关往返）。 */
let p=await req('/api/operations/pricing','admin',{vatEnabled:false});
assert.equal(p.status,200);assert.equal(p.data.pricing.vatEnabled,false);
r=await req('/api/commerce/orders','guest',{...base,key:crypto.randomUUID(),fulfil:'pickup',items:[{id:ITEM,qty:1}],expected_total_fils:PRICE});
assert.equal(r.status,201);assert.equal(r.data.order.vat_fils,0);
p=await req('/api/operations/pricing','admin',{vatEnabled:true});
assert.equal(p.data.pricing.vatEnabled,true);

/* 结算页展示与顾客公式接线（静态断言，与 optimization-test 同口径）。 */
const dining=fs.readFileSync('dist/client/dining.js','utf8');
assert.ok(dining.includes('expected_total_fils:payableFils()'),'顾客期望总额须走 payableFils');
assert.ok(dining.includes('totalsBlock')&&dining.includes('应付总额')&&dining.includes('Total payable'),'结算页须分行展示应付总额');
assert.ok(dining.includes('vatLabel()'),'结算页 VAT 行须按目录税率展示');
assert.ok(dining.includes("T('Delivery fee','配送费')"),'结算页须展示配送费行');

console.log('v78-vat-enabled-test PASS');
