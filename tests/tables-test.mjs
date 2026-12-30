import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tablesApi} from '../dist/server/tables.js';
import {operations} from '../dist/server/operations.js';
import QRCode from '../dist/client/vendor/tables-qr.js';

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()){
 db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
}
const DB={
 prepare(sql){
  let args=[];
  return {
   bind(...params){args=params;return this},
   first(){return db.prepare(sql).get(...args)||null},
   all(){return {results:db.prepare(sql).all(...args)}},
   run(){return {meta:db.prepare(sql).run(...args)}}
  }
 },
 batch(statements){
  db.exec('BEGIN');
  try{const results=statements.map(s=>s.run());db.exec('COMMIT');return results}
  catch(err){db.exec('ROLLBACK');throw err}
 }
};
const SITE='https://test.invalid',root='/api/operations/tables';
const ctx={
 SITE,json:Response.json.bind(Response),bad:(error,status=400)=>Response.json({error},{status}),
 staffSession:async r=>r.headers.has('role')?{id:'staff-'+r.headers.get('role'),role:r.headers.get('role')}:null,
 session:async r=>r.headers.has('guest')?{id:'test-guest'}:null
};
async function request(path,role,body,status=200,origin=SITE){
 const headers={origin,'content-type':'application/json'};
 if(role==='guest')headers.guest='1';else if(role)headers.role=role;
 const res=await tablesApi(new Request(SITE+path,{method:body===undefined?'GET':'POST',headers,body:JSON.stringify(body)}),{DB},ctx);
 const data=await res.json();
 assert.equal(res.status,status,path.split('?')[0]+' '+(data.error||res.status));
 return data
}
const list=async(role='manager')=>(await request(root,role)).tables;
const table=async id=>(await list()).find(t=>t.id===id);
const scan=(t,role,status)=>request('/api/commerce/table?code='+encodeURIComponent(new URL(t.url).searchParams.get('table')),role,undefined,status);
const act=(action,t,status=200,role='waiter',extra={})=>request(root+'/'+action,role,{id:t.id,version:t.version,...extra},status);
const transfer=(action,from,to,status=200)=>act(action,from,status,'cashier_waiter',{toId:to.id,toVersion:to.version});
const logs=()=>db.prepare('SELECT count(*) n FROM dining_table_events').get().n;
async function mine(id){
 const res=await operations(new Request(SITE+'/api/commerce/my'),{DB},{...ctx,session:async()=>({id})});
 assert.equal(res.status,200);
 return (await res.json()).orders.map(o=>[o.id,o.table_id]).sort()
}
function order(id,t,state='submitted',guest='g1'){
 db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,
 phone,fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,
 source,created_at,updated_at,table_id,dining_id,status)
 VALUES(?,?,?,'','','','','dinein','','','','[]',1250,0,1250,'onsite','test',1,1,?,?,?)`).run(id,guest,id,t.id,t.diningId,state);
}
function check(id,t,guest='g1'){
 const row=db.prepare('SELECT table_id,dining_id,user_id,total_fils FROM guest_orders WHERE id=?').get(id);
 assert.deepEqual({...row},{table_id:t.id,dining_id:t.diningId,user_id:guest,total_fils:1250});
}
await request(root,null,undefined,401);
await request(root,'guest',undefined,401);
await request(root,'cashier',undefined,200);for(const role of ['kitchen','marketing'])await request(root,role,undefined,403);
await request(root+'/create','owner',{},403,'https://other.invalid');
await request(root+'/create','manager',{id:'A',area:'Hall',capacity:31},400);
await request(root+'/create','waiter',{},403);
await request('/api/commerce/table',null,{},405);
assert.equal(logs(),0);
for(const id of ['A','B','C'])await request(root+'/create','manager',{id,area:'Hall',capacity:4}); /* v78：桌台配置归店长 */
await request(root+'/create','manager',{id:'a',area:'Hall',capacity:2},409);
const start=await table('A');
assert.equal((await list('waiter')).find(t=>t.id==='A').url,undefined);
assert.equal(new URL(start.url).origin,SITE);
assert.match(start.url,/^https:\/\/test\.invalid\/\?table=[a-f0-9]{32}$/);
const qr=new QRCode(0,3);
qr.addData(start.url);qr.make();
assert.ok(qr.getModuleCount()>=21&&qr.isDark(0,0));
assert.deepEqual(await scan(start),{id:'A',area:'Hall',open:false});
assert.equal((await scan(start,'guest')).diningId,null);
await act('edit',start,200,'manager',{area:'Deck',capacity:6});
await act('open',start,409);
const a=await table('A');
assert.equal(a.capacity,6);
assert.equal(a.area,'Deck');
await request(root+'/open','waiter',{id:'A'},400);
const race=await Promise.all(['waiter','manager'].map(role=>tablesApi(new Request(SITE+root+'/open',{
 method:'POST',headers:{origin:SITE,role},body:JSON.stringify({id:'A',version:a.version})
}),{DB},ctx)));
assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
assert.equal(logs(),5);
const first=await table('A');
assert.match(first.diningId,/^[\da-f-]{36}$/);
assert.deepEqual(await scan(a),{id:'A',area:'Deck',open:true});
assert.equal((await scan(a,'guest')).diningId,first.diningId);
order('past',first,'completed');
order('cancel',first,'cancelled');
order('reject',first,'rejected');
await act('clear',first);
await act('open',await table('A'));
assert.deepEqual((await mine('g1')).sort(),[['cancel','A'],['past','A'],['reject','A']]); // finished orders stay visible after clearing
const current=await table('A');
assert.notEqual(first.diningId,current.diningId);
await act('clear',first,409);
assert.throws(()=>order('stale',first),/table_closed/);
for(const state of ['submitted','reviewed','preparing','ready']){
 order(state,current,state);
 await act('clear',current,409);
 db.prepare("UPDATE guest_orders SET status='completed' WHERE id=?").run(state);
}
order('active',current,'submitted','g2');
assert.equal((await table('A')).pending,1);
const empty=await table('B');
await transfer('merge',current,empty,409);
await transfer('move',current,current,400);
await act('open',empty);
const b=await table('B');
order('other',b);
await transfer('move',current,b,409);
await transfer('move',current,empty,409);
const c=await table('C'),count=logs();
db.exec("CREATE TRIGGER fail_transfer BEFORE UPDATE OF dining_id ON guest_orders BEGIN SELECT RAISE(ABORT,'test_failure'); END;");
await assert.rejects(transfer('move',current,c),/test_failure/);
db.exec('DROP TRIGGER fail_transfer');
assert.equal(logs(),count);
assert.deepEqual(await table('A'),{...current,pending:1,orders:5,since:1,amount:6250});
assert.deepEqual(await table('C'),c);
check('active',current,'g2');
await transfer('move',current,c);
const moved=await table('C');
assert.notEqual(moved.diningId,current.diningId);
assert.equal((await scan(a,'guest')).open,false);
check('active',moved,'g2');check('submitted',moved);check('past',first);
assert.deepEqual(await mine('g2'),[['active','C']]);
await transfer('merge',current,b,409);
await transfer('merge',moved,b);
const merged=await table('B');
assert.equal(merged.diningId,b.diningId);
assert.equal(merged.pending,2);
assert.equal((await table('C')).diningId,null);
check('other',merged);check('active',merged,'g2');check('submitted',merged);check('past',first);
assert.deepEqual(await mine('g2'),[['active','B']]);
assert.deepEqual((await mine('g1')).sort(),[['cancel','A'],['other','B'],['past','A'],['preparing','B'],['ready','B'],['reject','A'],['reviewed','B'],['submitted','B']]); // prior finished orders remain visible
await act('rotate',b,409,'manager');
await act('rotate',merged,403);
await act('rotate',merged,200,'manager');
await scan(merged,'guest',404);
const rotated=await table('B');
assert.equal((await scan(rotated,'guest')).diningId,merged.diningId);
await act('disable',rotated,200,'manager');
await scan(rotated,'guest',404);
const disabled=await table('B');
assert.equal(disabled.url,undefined);
await act('clear',disabled,409);
assert.throws(()=>order('blocked',disabled),/table_closed/);
await act('enable',disabled,200,'manager');
await scan(rotated,'guest',404);
const enabled=await table('B');
assert.equal((await scan(enabled,'guest')).diningId,merged.diningId);
db.exec("UPDATE guest_orders SET status='completed' WHERE status='submitted'");
await act('clear',enabled);
assert.deepEqual((await mine('g1')).sort(),[['cancel','A'],['other','B'],['past','A'],['preparing','B'],['ready','B'],['reject','A'],['reviewed','B'],['submitted','B']]); // history retained after clearing
assert.deepEqual(await mine('g2'),[['active','B']]);
assert.throws(()=>order('late',enabled),/table_closed/);
assert.equal((await scan(enabled,'guest')).open,false);
await request(root+'/history?id=C','waiter',undefined,403);
const {events}=await request(root+'/history?id=C','manager');
assert.deepEqual(events.map(x=>x.action),['merge','move','create']);
assert.equal(events[0].actor,'staff-cashier_waiter');
assert.equal(events[0].diningId,moved.diningId);
assert.equal(events[0].resultDiningId,b.diningId);
assert.equal(events[1].diningId,current.diningId);
assert.equal(events[1].resultDiningId,moved.diningId);
db.close();
console.log('tables: permissions, QR lookup, sitting isolation, conflicts, rollback, migration and audit passed');
