import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {operations} from '../dist/server/operations.js';
import {sandboxPayments} from '../dist/server/sandbox-payments.js';
const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
const messages=[];
const seed=db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,?,0,0)");seed.run('200','owner','Test owner','200');seed.run('201','kitchen','Cook','200');seed.run('202','cashier','Cashier','200');seed.run('203','marketing','Marketing','200');
const site='https://hupan-dining-vic.eth87666.chatgpt.site',env={DB,TELEGRAM_CHANNEL:'@HUPANDDUBAI'};
const guest={id:'100',name:'TEST Guest',username:'testguest'};
const admin={id:'200',name:'TEST Admin',username:'testadmin'};
const ctx={SITE:site,json:(d,s=200)=>Response.json(d,{status:s}),bad:(code,s=400)=>Response.json({error:code},{status:s}),session:async r=>({guest,admin,other:{id:'300',name:'Other'}}[r.headers.get('X-Test-Identity')]||null),staffSession:async r=>r.headers.get('X-Test-Identity')==='admin'?{...admin,role:'owner'}:r.headers.get('X-Test-Identity')==='kitchen'?{id:'201',role:'kitchen'}:r.headers.get('X-Test-Identity')==='cashier'?{id:'202',role:'cashier'}:r.headers.get('X-Test-Identity')==='marketing'?{id:'203',role:'marketing'}:null,tg:async(e,m,b)=>m==='sendMessage'?(messages.push(b),{message_id:messages.length}):m==='getChatMember'?b.user_id===200?{status:'creator'}:{status:'member'}:null};
async function req(path,who,body){const handler=path.includes('sandbox-')?sandboxPayments:operations;const r=await handler(new Request(site+path,{method:body===undefined?'GET':'POST',headers:{'X-Test-Identity':who||'',origin:site,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,ctx);return{status:r.status,data:await r.json()}}
const sid=crypto.randomUUID(),key=crypto.randomUUID(),input={sid,key,source:'telegram_direct',pay:'usdt',fulfil:'delivery',name:'TEST only',phone:'0500000000',time:'19:30',address:'TEST delivery example',note:'trial',items:[{id:'duck',qty:2,price:1,note:'sauce on side'}],acceptTrial:true};
// Historical trial data only. Current checkout must never create a USDT order.
assert.equal((await req('/api/commerce/orders','guest',input)).status,400);
const id='HP-'+crypto.randomUUID().toUpperCase();
db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,source,created_at,updated_at)
 VALUES (?,'100',?,'','','','','delivery','','19:00','','[]',53600,1500,55100,'usdt','web',0,0)`).run(id,key);
const create=who=>req('/api/commerce/sandbox-payment',who,{order_id:id,test_only:true});
assert.equal((await create('')).status,401);assert.equal((await create('other')).status,404);
let x=await create('guest');assert.equal(x.status,201);const p=x.data.payment;assert.equal(p.amount_aed_fils,55100);assert.equal(p.amount_usdt_cents,15003);assert.equal(p.actual_collected_fils,0);assert.equal((await create('guest')).data.payment.id,p.id);
const confirm=(who,i)=>req('/api/commerce/sandbox-confirm',who,{invoice_id:i,test_only:true});
assert.equal((await confirm('other',p.id)).status,404);
db.prepare('UPDATE sandbox_payments SET expires_at=0 WHERE id=?').run(p.id);
assert.equal((await confirm('guest',p.id)).status,409);
x=await create('guest');assert.equal(x.status,201);assert.notEqual(x.data.payment.id,p.id);
let c=await confirm('guest',x.data.payment.id);assert.equal(c.status,200);assert.equal(c.data.payment.state,'simulated_confirmed');assert.match(c.data.payment.receipt,/^TEST-/);
assert.equal((await confirm('guest',x.data.payment.id)).data.payment.receipt,c.data.payment.receipt);
assert.equal(messages.length,1);assert.ok(messages[0].text.includes('USDT 模拟到账'));assert.ok(messages[0].text.includes('150.03 USDT'));assert.ok(messages[0].text.includes('未收款'));
assert.equal((await req('/api/commerce/my','guest')).data.orders[0].payment_status,'not_collected');
assert.equal((await req('/api/operations/sandbox-payments','guest')).status,401);assert.equal((await req('/api/operations/sandbox-payments','kitchen')).status,403);
const ledger=await req('/api/operations/sandbox-payments','cashier');assert.equal(ledger.status,200);assert.equal(ledger.data.summary.count,2);assert.equal(ledger.data.summary.confirmed,1);assert.equal(ledger.data.actual_collected_fils,0);
assert.equal(db.prepare("SELECT COUNT(*) n FROM operation_events WHERE state='sandbox_confirmed'").get().n,1);
console.log('PASS: sandbox payment quote, expiry, reuse, guest isolation, staff permission, simulated receipt, single simulated alert and audit, actual funds unchanged.');
