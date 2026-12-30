import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {settlementApi,financeApi} from '../dist/server/settlement.js';

const db=new DatabaseSync(':memory:');
const first=(sql,...params)=>db.prepare(sql).get(...params);
const run=(sql,...params)=>db.prepare(sql).run(...params);
const today=new Date(Date.now()+4*3600000).toISOString().slice(0,10);
const day=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
function order(id,total,serviceDay=day) {
  run(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,
    phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,
    status,source,created_at,updated_at,mode,dining_id,table_id,pos_ref,service_day)
    VALUES (?,'test-user',?,'','','private-name','private-phone','pickup','private-address','','','[]',?,0,?,
    'cash','ready','test',?,?, 'live',NULL,NULL,'check-01',?)`,id,id,total,total,Date.now(),Date.now(),serviceDay);
}
for (const name of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()) {
  if (name==='0014_settlement.sql') {
    db.exec(`INSERT INTO restaurant_settings VALUES (1,'{"live":true}',1);`);
  }
  db.exec(readFileSync('drizzle/'+name,'utf8'));
}
order('a',18000); order('b',6000);
const DB={
  prepare(sql) { let args=[];
    return { bind(...a){args=a;return this},
      async run(){return {meta:run(sql,...args)}},
      async first(){return first(sql,...args)??null},
      async all(){return {results:db.prepare(sql).all(...args)}} };
  },
  async batch(statements){return Promise.all(statements.map(s=>s.all()))}
};
const SITE='https://test.invalid';
async function call(api,role,path,method='GET'){
  const ctx={SITE,json:data=>Response.json(data),bad:(error,status=400)=>Response.json({error},{status}),
    staffSession:async()=>role?{role,id:'test-'+role}:null};
  const r=new Request(SITE+path,{method,headers:{origin:SITE}});
  const res=await api(r,{DB},ctx);
  return {status:res.status,data:res.headers.get('content-type').includes('json')?await res.json():await res.text()};
}
/* 登记一张试算小票（现金 24000，含 POS 独有项 0 差额需 allocations 合计=票面） */
const post=async x=>{
  const ctx={SITE,json:data=>Response.json(data),bad:(error,status=400)=>Response.json({error},{status}),
    staffSession:async()=>({role:'cashier',id:'test-cashier'})};
  const r=new Request(SITE+'/api/operations/settlement',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify(x)});
  const res=await settlementApi(r,{DB},ctx);
  assert.equal(res.status,200,JSON.stringify(await res.clone().json().catch(()=>({}))));
  return res.json();
};
const collected=await post({action:'collect',mode:'live',service_day:day,terminal:'A',ticket_no:'F01',
  method:'cash',amount_fils:18000,allocations:[{order_id:'a',amount_fils:18000}]});
assert.ok(collected.ticket_id);
/* 财务中心：店长读期间汇总 */
const fin=await call(financeApi,'manager','/api/operations/finance?mode=live&from='+day+'&to='+today);
assert.equal(fin.status,200,JSON.stringify(fin.data));
assert.equal(fin.data.total.received_fils,18000);
assert.equal(fin.data.total.net_fils,18000);
assert.equal(fin.data.channels.cash.received_fils,18000);
assert.equal(fin.data.days.length,2);
assert.equal(fin.data.refunds.length,0);
/* 收银可读汇总但不见退款台账/不可导出 */
const finCashier=await call(financeApi,'cashier','/api/operations/finance?mode=live&from='+day+'&to='+today);
assert.equal(finCashier.status,200);
assert.equal(finCashier.data.manager,false);
assert.equal(finCashier.data.refunds.length,0);
const expCashier=await call(financeApi,'cashier','/api/operations/finance/export?mode=live&from='+day+'&to='+today);
assert.equal(expCashier.status,403);
/* 厨房无 financial_view → 403；未登录 → 401 */
assert.equal((await call(financeApi,'kitchen','/api/operations/finance?mode=live')).status,403);
assert.equal((await call(financeApi,null,'/api/operations/finance?mode=live')).status,401);
/* 退款后退款台账与净收变化（退款计入登记当日 today） */
const mgrCtx={SITE,json:data=>Response.json(data),bad:(error,status=400)=>Response.json({error},{status}),
  staffSession:async()=>({role:'manager',id:'test-manager'})};
const rr=new Request(SITE+'/api/operations/settlement',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},
  body:JSON.stringify({action:'refund',mode:'live',ticket_id:collected.ticket_id,reference:'POS refund slip 9'})});
const rres=await settlementApi(rr,{DB},mgrCtx);
assert.equal(rres.status,200,JSON.stringify(await rres.clone().json().catch(()=>({}))));
const fin2=await call(financeApi,'manager','/api/operations/finance?mode=live&from='+day+'&to='+today);
assert.equal(fin2.data.refunds.length,1);
assert.equal(fin2.data.refunds[0].ticket_no,'F01');
assert.equal(fin2.data.total.refunded_fils,18000);
assert.equal(fin2.data.total.net_fils,0);
/* CSV 导出（店长） */
const exp=await call(financeApi,'manager','/api/operations/finance/export?mode=live&from='+day+'&to='+today);
assert.equal(exp.status,200);
assert.ok(String(exp.data).includes('refund')&&String(exp.data).includes('F01'));
/* 参数校验 */
assert.equal((await call(financeApi,'manager','/api/operations/finance?mode=live&from='+today+'&to='+day)).status,400);
assert.equal((await call(financeApi,'manager','/api/operations/finance?mode=live&from=2026-01-01&to=2026-12-31')).status,400);
/* 客户端与导航接线 */
const nav=readFileSync(new URL('../dist/client/role-nav.js',import.meta.url),'utf8');
assert.equal((nav.match(/\['财务中心','\/finance','fin'\]/g)||[]).length,2,'role-nav finance link');
const finHtml=readFileSync(new URL('../dist/client/finance.html',import.meta.url),'utf8');
assert(finHtml.includes('/finance.js')&&finHtml.includes('/role-nav.js'),'finance page wiring');
const finJs=readFileSync(new URL('../dist/client/finance.js',import.meta.url),'utf8');
assert(finJs.includes("API+'/export?'"),'finance export link');
console.log('v69 finance ok');
