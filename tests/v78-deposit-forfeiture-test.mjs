/* v78 订金没收定版（Beta 2026-12-31）：可收订金一经支付不可取消、顾客违约不退。
   覆盖：迁移 0046（CHECK 扩展 + 存量可收政策定版 + 预约快照列）、导入政策口径、
   savePolicy 默认口径、确认时快照携带 forfeiture 且不被后续政策版本回写、
   顾客/员工端展示文案。系统仍不自动扣款：actual_receipts 恒为 0。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tablesApi} from '../dist/server/tables.js';
import {scheduleApi} from '../dist/server/schedule.js';

const files=fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort();
const makeDb=upto=>{const d=new DatabaseSync(':memory:');
 for(const f of files.filter(f=>!upto||f<=upto))d.exec(fs.readFileSync('drizzle/'+f,'utf8'));return d};

/* ---- 迁移 0046 升级路径：存量可收政策定版、不可收保持未定、金额与单活触发器保留 ---- */
{
 const legacy=makeDb('0045');
 const ins=legacy.prepare(`INSERT INTO seating_policies(id,table_id,version,minimum_fils,deposit_fils,deposit_collectable,forfeiture,status,note,created_by,created_at)
  VALUES (?,?,1,?,?,?,?, 'active','', 'seed',1)`);
 ins.run('p-collect','VIP-9',600000,100000,1,'undefined');
 ins.run('p-record','T59',600000,null,0,'undefined');
 for(const f of files.filter(f=>f>'0045'))legacy.exec(fs.readFileSync('drizzle/'+f,'utf8'));
 const p1=legacy.prepare('SELECT minimum_fils,deposit_fils,forfeiture FROM seating_policies WHERE id=?').get('p-collect');
 assert.deepEqual({...p1},{minimum_fils:600000,deposit_fils:100000,forfeiture:'non_refundable'},'可收订金政策应定版 non_refundable');
 const p2=legacy.prepare('SELECT forfeiture FROM seating_policies WHERE id=?').get('p-record');
 assert.equal(p2.forfeiture,'undefined','无订金可收的政策保持未定');
 assert.ok(legacy.prepare("SELECT name FROM sqlite_master WHERE type='column' AND name='policy_forfeiture'").get()||
   legacy.prepare("SELECT name FROM pragma_table_info('guest_reservations') WHERE name='policy_forfeiture'").get(),
   'guest_reservations 应新增 policy_forfeiture 快照列');
 legacy.prepare(`INSERT INTO seating_policies(id,table_id,version,minimum_fils,deposit_fils,deposit_collectable,forfeiture,status,note,created_by,created_at)
  VALUES ('p-new','VIP-9',2,600000,100000,1,'non_refundable','draft','', 'seed',2)`).run();
 legacy.prepare("UPDATE seating_policies SET status='active' WHERE id='p-new'").run();
 assert.equal(legacy.prepare("SELECT count(*) n FROM seating_policies WHERE table_id='VIP-9' AND status='active'").get().n,1,'单活触发器在重建后仍生效');
 assert.equal(legacy.prepare("SELECT status FROM seating_policies WHERE id='p-collect'").get().status,'retired','旧 active 应被触发器退役');
 legacy.close();
}

/* ---- 共享 harness（同 seating-v76-test 口径） ---- */
const db=makeDb();
const DB={
 prepare(sql){let args=[];return{bind(...p){args=p;return this},
  first(){return db.prepare(sql).get(...args)||null},
  all(){return{results:db.prepare(sql).all(...args)}},
  run(){return{meta:db.prepare(sql).run(...args)}}}},
 batch(statements){db.exec('BEGIN');try{const r=statements.map(s=>s.run());db.exec('COMMIT');return r}catch(err){db.exec('ROLLBACK');throw err}}
};
const SITE='https://seating.invalid';
const ctx={SITE,json:(d,s=200)=>Response.json(d,{status:s}),bad:(e,s=400)=>Response.json({error:e},{status:s}),
 staffSession:async r=>{const role=r.headers.get('role');return role&&role!=='guest'?{id:'staff-'+role,role}:null},
 session:async r=>r.headers.get('role')==='guest'?{id:'100',name:'Guest',username:'guest100'}:null,
 tg:async()=>{throw Error('offline')}};
const env={DB,TELEGRAM_BOT_USERNAME:''};
async function call(api,path,role,body,status=200){
 const headers={origin:SITE};if(role)headers.role=role;
 const res=await api(new Request(SITE+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)}),env,ctx);
 const data=await res.json();assert.equal(res.status,status,path+' '+(data.error||res.status));return data;
}
const tRoot='/api/operations/tables',sRoot='/api/operations/schedule',book='/api/commerce/reservations';
const stored=id=>db.prepare('SELECT * FROM guest_reservations WHERE id=?').get(id);

const realNow=Date.now;
try{
 Date.now=()=>Date.parse('2027-01-03T20:01:00Z');

 /* ---- 导入：可收订金政策直接定版，T59（无订金）保持未定 ---- */
 await call(tablesApi,tRoot+'/import','manager',{canonical:true,dryRun:false});
 const polOf=id=>db.prepare(`SELECT p.* FROM seating_policies p JOIN dining_tables t ON t.policy_id=p.id WHERE t.id=?`).get(id);
 assert.equal(polOf('VIP-1').forfeiture,'non_refundable');
 assert.equal(polOf('VIP-2').forfeiture,'non_refundable');
 assert.equal(polOf('VIP-4').forfeiture,'non_refundable');
 assert.equal(polOf('T59').forfeiture,'undefined','T59 无订金可收，保持未定');
 const list=(await call(tablesApi,tRoot,'manager')).tables;
 assert.equal(list.find(t=>t.id==='VIP-1').policy.forfeiture,'non_refundable','桌台列表应透出定版口径');

 /* ---- savePolicy：未显式指定时可收订金默认定版；显式 non_refundable 可存 ---- */
 const v2=await call(tablesApi,tRoot+'/policy','manager',{tableId:'VIP-2',minimumFils:310000,depositFils:50000,collectable:true,activate:true});
 assert.equal(db.prepare('SELECT forfeiture FROM seating_policies WHERE table_id=? AND version=?').get('VIP-2',v2.version).forfeiture,'non_refundable','未指定时默认定版');
 const v3=await call(tablesApi,tRoot+'/policy','manager',{tableId:'VIP-2',minimumFils:310000,depositFils:50000,collectable:true,forfeiture:'non_refundable',activate:true});
 assert.equal(db.prepare('SELECT forfeiture FROM seating_policies WHERE table_id=? AND version=?').get('VIP-2',v3.version).forfeiture,'non_refundable');

 /* ---- 确认快照：携带新口径；之后改政策不回写旧预约 ---- */
 const guestReq=(more={})=>({key:crypto.randomUUID(),date:'2027-01-05',time:'19:00',guests:6,occasion:'casual',
   phone:'00000000',name:'Test',acceptTrial:true,...more});
 const bk=(await call(scheduleApi,book,'guest',guestReq(),201)).reservation;
 const confirmed=await call(scheduleApi,sRoot+'/status','manager',{id:bk.id,status:'reviewed',table_id:'VIP-2'});
 const row=stored(bk.id);
 assert.equal(row.deposit_fils,50000);
 assert.equal(row.policy_forfeiture,'non_refundable','确认快照应携带定版口径');
 assert.equal(confirmed.reservation.policy_forfeiture,'non_refundable','顾客视图应透出订金口径');
 assert.equal(confirmed.reservation.deposit_fils,50000,'顾客视图应透出订金金额（付款前可见规则）');
 await call(tablesApi,tRoot+'/policy','manager',{tableId:'VIP-2',minimumFils:320000,depositFils:60000,collectable:true,forfeiture:'refundable',activate:true}); /* 店长可另立新版本，旧快照仍不回写 */
 const after=stored(bk.id);
 assert.equal(after.policy_forfeiture,'non_refundable','旧快照不得被新政策版本回写');
 assert.equal(after.policy_version,row.policy_version);
 assert.equal(db.prepare('SELECT count(*) n FROM actual_receipts').get().n,0,'系统不自动扣订金');
}finally{Date.now=realNow}

/* ---- 展示文案（双语，接入定版口径） ---- */
const dining=fs.readFileSync('dist/client/dining.js','utf8');
assert.ok(dining.includes('订金一经支付不可取消')&&dining.includes('non-refundable if you cancel'),'顾客端预约卡须展示不可退文案');
const tablesClient=fs.readFileSync('dist/client/tables.js','utf8');
assert.ok(tablesClient.includes('订金支付后不可取消、不可退')&&tablesClient.includes('Deposit is non-refundable once paid'),'员工桌台页须展示定版口径');
const resClient=fs.readFileSync('dist/client/reservations.js','utf8');
assert.ok(resClient.includes('支付后不可取消、不可退')&&resClient.includes('non-refundable once paid'),'员工预约页须展示定版口径');

console.log('v78-deposit-forfeiture-test PASS');
