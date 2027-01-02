/* v100「核单直达厨房」回归（Beta 指令：服务员认领核单后直接传达给厨房）：
   1) 堂食/自提：核单（reviewed）一次动作后订单即 status=preparing、自动生成
      POS 号绑定，厨房 KDS 口径（operations overview · kitchen）立即可见，
      全程没有第二次「核单确认 POS 号」动作；
   2) 外卖：核单产生待顾客确认运费（confirmFee）时停在 reviewed、无 POS 号、
      KDS 不可见、员工强推 preparing 被 409 拦（门禁保留）；顾客 accept_fee
      落定即自动录 POS 进备餐，KDS 立即可见；
   3) 外卖核单时运费与提交口径一致（confirmFee=false）→ 核单直接进备餐；
   4) 收银不回归：已核单直达的订单出现在日结待结批次（settlement report
      orders）且带 pos_ref，仍按 POS 号登记收款；
   5) 财务页账本同批修复的接线断言：finance.js 首屏不带 mode（modeInit 门禁）。 */
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {operations} from '../dist/server/operations.js';
import {settlementApi} from '../dist/server/settlement.js';
Date.now=()=>Date.parse('2030-01-01T10:00:00Z');
const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
const seed=db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,?,0,0)");
seed.run('200','owner','Test owner','200');seed.run('201','kitchen','Cook','200');seed.run('202','cashier','Cashier','200');
const site='https://hupan-dining-vic.eth87666.chatgpt.site',env={DB,TELEGRAM_CHANNEL:'@HUPANDDUBAI'};
const guest={id:'100',name:'TEST Guest',username:'testguest'};
const ctx={SITE:site,json:(d,s=200)=>Response.json(d,{status:s}),bad:(code,s=400)=>Response.json({error:code},{status:s}),
 session:async r=>r.headers.get('X-Test-Identity')==='guest'?guest:null,
 staffSession:async r=>({admin:{id:'200',role:'manager'},kitchen:{id:'201',role:'kitchen'},cashier:{id:'202',role:'cashier'}}[r.headers.get('X-Test-Identity')]||null),
 tg:async()=>({message_id:1})};
async function req(path,who,body){const r=await operations(new Request(site+path,{method:body===undefined?'GET':'POST',headers:{'X-Test-Identity':who||'',origin:site,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,ctx);return{status:r.status,data:await r.json()}}
const row=id=>db.prepare('SELECT status,pos_ref,dispatch_json FROM guest_orders WHERE id=?').get(id);
const kdsIds=async()=>(await req('/api/operations/overview','kitchen')).data.orders.map(o=>o.id);
let seq=0;
function insertOrder(id,{fulfil,total=5800,table=null,dining=null,day='2030-01-01',pickup=null,dispatchJson=null,subtotal=null,vat=null}={}){
 seq++;
 db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,
  fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,
  created_at,updated_at,mode,dining_id,table_id,pos_ref,pickup_date,service_day,dispatch_json,vat_fils)
  VALUES (?,'guest',?,'','','','',?,'','19:30','','[]',?,0,?,'cash','submitted','test',?,?,'trial',?,?,?,?,?,?,?)`)
  .run(id,'k'+seq,fulfil,subtotal??total,total,Date.now()+seq,Date.now()+seq,
   dining,table,null,pickup,day,dispatchJson,vat??0);
}

/* 1) 堂食：核单一次 → 备餐中 + 自动 POS 号 + KDS 可见 */
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('03','room',4,1,'code03','visit1')");
insertOrder('d1',{fulfil:'dinein',table:'03',dining:'visit1',day:'2030-01-01'});
let r=await req('/api/operations/status','cashier',{type:'order',id:'d1',status:'reviewed'});
assert.equal(r.status,200);
assert.equal(r.data.pos_ref,'0101-03-01','核单响应即带自动 POS 号');
assert.equal(row('d1').status,'preparing','核单后直接备餐中，不停在 reviewed');
assert.equal(row('d1').pos_ref,'0101-03-01');
assert.ok((await kdsIds()).includes('d1'),'KDS 立即可见（未做任何录 POS 动作）');

/* 2) 自提：同口径直达 */
insertOrder('p1',{fulfil:'pickup',day:'2030-01-02',pickup:'2030-01-02'});
r=await req('/api/operations/status','cashier',{type:'order',id:'p1',status:'reviewed',time:'19:30'});
assert.equal(r.status,200);
assert.equal(row('p1').status,'preparing');
assert.equal(row('p1').pos_ref,'0102-PK-01');
assert.ok((await kdsIds()).includes('p1'));

/* 3) 外卖运费与提交口径一致：核单直接进备餐（confirmFee 不成立） */
insertOrder('w1',{fulfil:'delivery',subtotal:11600,vat:580,total:17180,day:'2030-01-02',pickup:'2030-01-02',
 dispatchJson:JSON.stringify({km:15,pending:false})});
db.exec("UPDATE guest_orders SET fee_fils=5000 WHERE id='w1'");
r=await req('/api/operations/status','admin',{type:'order',id:'w1',status:'reviewed',time:'19:30',km:15,city:true});
assert.equal(r.status,200);
assert.equal(row('w1').status,'preparing','运费无变化、无待确认 → 核单直达备餐');
assert.equal(row('w1').pos_ref,'0102-DL-01');
assert.ok((await kdsIds()).includes('w1'));

/* 4) 外卖待顾客确认运费：门禁保留，确认后直达 */
const input={sid:crypto.randomUUID(),key:crypto.randomUUID(),source:'telegram_direct',pay:'cash',fulfil:'delivery',expected_total_fils:12180,date:'2030-01-02',name:'TEST only',phone:'0500000000',time:'19:30',address:{area:'TEST',building:'delivery',floor:'1',unit:'example'},items:[{id:'m26-003',qty:2}],acceptTrial:true};
const a=await req('/api/commerce/orders','guest',input);
assert.equal(a.status,201);const wid=a.data.order.id;
assert.equal((await req('/api/operations/status','admin',{type:'order',id:wid,status:'reviewed',time:'19:30',km:15,city:true})).status,200);
assert.equal(row(wid).status,'reviewed','待顾客确认运费时停在 reviewed');
assert.equal(row(wid).pos_ref,null,'运费未确认前不生成 POS 号');
assert.equal(JSON.parse(row(wid).dispatch_json).confirmFee,true);
assert.ok(!(await kdsIds()).includes(wid),'运费未确认前 KDS 不可见');
assert.equal((await req('/api/operations/status','admin',{type:'order',id:wid,status:'preparing',verified:true,pos_ref:'P1'})).status,409,'门禁：员工不得绕过运费确认强推备餐');
assert.equal((await req('/api/commerce/accept-fee','guest',{id:wid,status:'accept_fee',total:17180})).status,200);
assert.equal(row(wid).status,'preparing','顾客确认运费后自动进备餐');
assert.equal(row(wid).pos_ref,'0102-DL-02','确认后自动生成 POS 号（同日同渠道顺延）');
assert.ok((await kdsIds()).includes(wid),'确认后 KDS 立即可见');

/* 5) 收银不回归：待结批次含已直达订单与 POS 号 */
const bookRes=await settlementApi(new Request(site+'/api/operations/settlement?day=2030-01-01&mode=trial'),env,
 {...ctx,staffSession:async()=>({id:'200',role:'manager'})});
const book=await bookRes.json();
const batch=(book.orders||[]).find(o=>o.id==='d1');
assert.ok(batch,'日结待结批次包含核单直达的堂食单');
assert.equal(batch.pos_ref,'0101-03-01','批次按 POS 号登记口径不变');

/* 6) 财务页账本接线（同批修复）：首屏不带 mode、服务端定默认、会话内保持 */
const finJs=fs.readFileSync('dist/client/finance.js','utf8');
assert.ok(finJs.includes("if(modeInit)q.set('mode',$('mode').value)"),'finance 首屏须不带 mode 请求');
assert.ok(finJs.includes("$('mode').onchange=()=>{modeInit=true;sync()}"),'finance 手动切换后本会话保持选择');
assert.ok(finJs.includes("$('mode').value=data.mode"),'finance 保留服务端 mode 回填 select');

console.log('PASS v100: review goes straight to kitchen (dinein/pickup/delivery-no-fee-change) with auto POS; delivery fee gate preserved until guest accept_fee, then auto-advances; settlement batches unchanged; finance ledger defaults server-side.');
