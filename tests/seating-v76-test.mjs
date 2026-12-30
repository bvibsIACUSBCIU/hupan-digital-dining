import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {tablesApi} from '../dist/server/tables.js';
import {scheduleApi} from '../dist/server/schedule.js';
import {SEATING_TABLES} from '../dist/server/seating-data.js';

/* ---- B01: canonical dataset statistics (business facts, 2026-12-30 reply) ---- */
assert.equal(SEATING_TABLES.length,75);
assert.equal(new Set(SEATING_TABLES.map(t=>t.id)).size,75);
assert.equal(SEATING_TABLES.reduce((s,t)=>s+t.capacityMin,0),342);
assert.equal(SEATING_TABLES.reduce((s,t)=>s+t.capacityMax,0),353);
const zoneStats={};
for(const t of SEATING_TABLES){zoneStats[t.zone]??={n:0,min:0,max:0};zoneStats[t.zone].n++;zoneStats[t.zone].min+=t.capacityMin;zoneStats[t.zone].max+=t.capacityMax}
assert.deepEqual(zoneStats,{
 GF_HALL:{n:11,min:46,max:46},GF_JAPANESE_COUNTER:{n:2,min:8,max:8},GF_TERRACE:{n:17,min:76,max:76},
 FF_HALL:{n:9,min:46,max:49},FF_BAR_COUNTER:{n:2,min:8,max:8},FF_PRIVATE_ROOM:{n:4,min:28,max:36},
 FF_TERRACE:{n:30,min:130,max:130}});
const byId=id=>SEATING_TABLES.find(t=>t.id===id);
assert.equal(byId('T6').capacityMax,6);assert.equal(byId('T7').capacityMax,8);
assert.equal(byId('T56').capacityMax,6);assert.equal(byId('T57').capacityMax,8);
assert.equal(byId('T59').type,'hall');assert.equal(byId('T59').minSpendAed,6000);assert.equal(byId('T59').depositAed,null);
assert.equal(byId('VIP-1').minSpendAed,6000);assert.equal(byId('VIP-1').depositAed,1000);
assert.ok(SEATING_TABLES.filter(t=>t.type==='terrace').every(t=>t.depositAed===null&&t.minSpendAed===null));

/* ---- Migration upgrade path: 0025 legacy row survives 0036-0040 ---- */
{
 const files=fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort();
 const legacy=new DatabaseSync(':memory:');
 for(const f of files.filter(f=>f<='0025'))legacy.exec(fs.readFileSync('drizzle/'+f,'utf8'));
 legacy.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code) VALUES('OLD','Hall',4,1,'oldcode')");
 for(const f of files.filter(f=>f>'0025'&&f<='0040'))legacy.exec(fs.readFileSync('drizzle/'+f,'utf8'));
 const row=legacy.prepare('SELECT area,capacity,floor,zone,policy_id FROM dining_tables WHERE id=?').get('OLD');
 assert.deepEqual({...row},{area:'Hall',capacity:4,floor:null,zone:null,policy_id:null});
 legacy.close();
}

/* ---- Shared harness ---- */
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
const SITE='https://seating.invalid';
const ctx={
 SITE,json:(data,status=200)=>Response.json(data,{status}),bad:(error,status=400)=>Response.json({error},{status}),
 staffSession:async r=>{const role=r.headers.get('role');return role&&role!=='guest'?{id:'staff-'+role,role}:null},
 session:async r=>r.headers.get('role')==='guest'?{id:'100',name:'Guest',username:'guest100'}:null,
 tg:async()=>{throw Error('offline')}
};
const env={DB,TELEGRAM_BOT_USERNAME:''};
async function call(api,path,role,body,status=200){
 const headers={origin:SITE};
 if(role)headers.role=role;
 const res=await api(new Request(SITE+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)}),env,ctx);
 const data=await res.json();
 assert.equal(res.status,status,path+' '+(data.error||res.status));
 return data;
}
const tRoot='/api/operations/tables', sRoot='/api/operations/schedule', book='/api/commerce/reservations';
const tablesList=async(role='manager')=>(await call(tablesApi,tRoot,role)).tables;
const stored=id=>db.prepare('SELECT * FROM guest_reservations WHERE id=?').get(id);
const tableRow=id=>db.prepare('SELECT * FROM dining_tables WHERE id=?').get(id);

const realNow=Date.now;
try{
 Date.now=()=>Date.parse('2027-01-03T20:01:00Z'); // Dubai 2027-01-04 00:01

 /* ---- B02: import permissions, dry-run, apply, idempotency ---- */
 await call(tablesApi,tRoot+'/import',null,{canonical:true,dryRun:true},401);
 await call(tablesApi,tRoot+'/import','waiter',{canonical:true,dryRun:true},403);
 const dry=await call(tablesApi,tRoot+'/import','manager',{canonical:true,dryRun:true});
 assert.deepEqual(dry.counts,{create:75,update:0,duplicate:0,skip:0,conflict:0});
 assert.equal(db.prepare('SELECT count(*) n FROM dining_tables').get().n,0);
 const applied=await call(tablesApi,tRoot+'/import','manager',{canonical:true,dryRun:false});
 assert.deepEqual(applied.counts,{create:75,update:0,duplicate:0,skip:0,conflict:0});
 assert.equal(db.prepare('SELECT count(*) n FROM dining_tables').get().n,75);
 const list=await tablesList();
 assert.equal(list.length,75);
 const t59=list.find(t=>t.id==='T59'),vip1=list.find(t=>t.id==='VIP-1');
 assert.equal(t59.type,'hall');assert.equal(t59.capacityMin,12);assert.equal(t59.capacityMax,15);
 assert.deepEqual([t59.policy.minimumFils,t59.policy.depositFils,t59.policy.collectable],[600000,null,false]);
 assert.deepEqual([vip1.policy.minimumFils,vip1.policy.depositFils,vip1.policy.collectable],[600000,100000,true]);
 assert.equal(vip1.policy.version,1);
 const codeT21=list.find(t=>t.id==='T21').url, codeT5=list.find(t=>t.id==='T5').url;
 const again=await call(tablesApi,tRoot+'/import','manager',{canonical:true,dryRun:true});
 assert.deepEqual(again.counts,{create:0,update:0,duplicate:75,skip:0,conflict:0});
 const list2=await tablesList();
 assert.equal(list2.find(t=>t.id==='T21').url,codeT21); // import never rotates codes
 assert.equal(list2.find(t=>t.id==='T5').url,codeT5);

 /* ---- B05: layout groups both floors and mirrors live state ---- */
 const layout=await call(tablesApi,tRoot+'/layout','waiter');
 assert.deepEqual(layout.floors.map(f=>f.floor),[1,2]);
 assert.equal(layout.floors.flatMap(f=>f.zones.flatMap(z=>z.tables)).length,75);
 assert.equal(layout.unplaced.length,0);
 assert.equal(layout.floors[0].zones.find(z=>z.zone==='GF_TERRACE').tables.length,17);

 /* ---- B02: update path, in-use conflict, disabled skip, invalid row ---- */
 const t1={...byId('T1')};
 const upd=await call(tablesApi,tRoot+'/import','manager',{rows:[{id:'T1',floor:1,zone:'GF_HALL',type:'hall',capacityMin:2,capacityMax:3}],dryRun:false});
 assert.deepEqual(upd.counts,{create:0,update:1,duplicate:0,skip:0,conflict:0});
 assert.equal(tableRow('T1').capacity,3);
 const t1Now=(await tablesList()).find(t=>t.id==='T1');
 await call(tablesApi,tRoot+'/open','waiter',{id:'T1',version:t1Now.version});
 const inUse=await call(tablesApi,tRoot+'/import','manager',{rows:[{id:'T1',floor:1,zone:'GF_HALL',type:'hall',capacityMin:2,capacityMax:2}],dryRun:true});
 assert.deepEqual(inUse.rows,[{id:'T1',action:'conflict',reason:'in_use',policy:'none'}].map(({policy,...r})=>r).map(r=>({id:r.id,action:r.action,reason:r.reason})));
 assert.equal(inUse.counts.conflict,1);
 assert.equal(tableRow('T1').capacity,3); // occupied table untouched
 const t1Open=(await tablesList()).find(t=>t.id==='T1');
 await call(tablesApi,tRoot+'/clear','waiter',{id:'T1',version:t1Open.version});
 const restore=await call(tablesApi,tRoot+'/import','manager',{canonical:true,dryRun:false});
 assert.equal(restore.counts.update,1);assert.equal(tableRow('T1').capacity,2);
 const t3=(await tablesList()).find(t=>t.id==='T3');
 await call(tablesApi,tRoot+'/disable','manager',{id:'T3',version:t3.version});
 const skipped=await call(tablesApi,tRoot+'/import','manager',{rows:[{id:'T3',floor:1,zone:'GF_HALL',type:'hall',capacityMin:4,capacityMax:6}],dryRun:true});
 assert.equal(skipped.counts.skip,1);assert.equal(skipped.rows[0].reason,'disabled');
 const t3d=(await tablesList()).find(t=>t.id==='T3');
 await call(tablesApi,tRoot+'/enable','manager',{id:'T3',version:t3d.version});
 const invalid=await call(tablesApi,tRoot+'/import','manager',{rows:[{id:'T21',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:8,capacityMax:8,depositAed:100}],dryRun:true});
 assert.equal(invalid.counts.conflict,1);assert.equal(invalid.rows[0].reason,'invalid_row');

 /* ---- B04: policy versions, deposit rules, single active ---- */
 await call(tablesApi,tRoot+'/policy','manager',{tableId:'T59',depositFils:10000,activate:true},400);
 await call(tablesApi,tRoot+'/policy','waiter',{tableId:'VIP-3',minimumFils:1},403);
 const v2=await call(tablesApi,tRoot+'/policy','manager',{tableId:'VIP-3',minimumFils:310000,depositFils:50000,collectable:true,activate:true});
 assert.equal(v2.version,2);
 await call(tablesApi,tRoot+'/policy','waiter',{tableId:'VIP-3',minimumFils:310000,depositFils:50000,collectable:true,forfeiture:'refundable',activate:true},403); /* v80：非全权账号不可偏离定版没收口径 */
 const v3=await call(tablesApi,tRoot+'/policy','owner',{tableId:'VIP-3',minimumFils:310000,depositFils:50000,collectable:true,forfeiture:'refundable',activate:true}); /* v80：偏离守卫认全权账号，老板与店长同级（原 v78「老板 403」断言已改写） */
 assert.equal(v3.version,3);
 const policies=(await call(tablesApi,tRoot+'/policies','manager')).policies.filter(p=>p.tableId==='VIP-3');
 assert.equal(policies.length,3);
 assert.deepEqual(policies.map(p=>[p.version,p.status,p.current]),[[1,'retired',false],[2,'retired',false],[3,'active',true]]);

 /* ---- B03: guest preferences ---- */
 const guestReq=(more={})=>({key:crypto.randomUUID(),date:'2027-01-05',time:'19:00',guests:4,occasion:'casual',
   phone:'00000000',name:'Test',acceptTrial:true,...more});
 const pref=(await call(scheduleApi,book,'guest',guestReq({pref_zone:'FF_TERRACE',pref_table_id:'T60'}),201)).reservation;
 assert.equal(pref.pref_zone,'FF_TERRACE');assert.equal(pref.pref_table_id,'T60');assert.equal(pref.expand_status,'none');
 await call(scheduleApi,book,'guest',guestReq({pref_zone:'ROOF'}),400);
 await call(scheduleApi,book,'guest',guestReq({pref_table_id:'NOPE'}),400);

 /* ---- B04: policy snapshot at review; no automatic charge ---- */
 const snap=(await call(scheduleApi,book,'guest',guestReq({date:'2027-01-05',time:'21:00',guests:6}),201)).reservation;
 await call(scheduleApi,sRoot+'/status','manager',{id:snap.id,status:'reviewed',table_id:'VIP-2'});
 const snapRow=stored(snap.id);
 assert.equal(snapRow.table_id,'VIP-2');
 assert.deepEqual([snapRow.minimum_fils,snapRow.deposit_fils,snapRow.policy_version],[300000,50000,1]);
 assert.ok(snapRow.policy_id);
 assert.equal(db.prepare('SELECT count(*) n FROM actual_receipts').get().n,0);
 await call(tablesApi,tRoot+'/policy','manager',{tableId:'VIP-2',minimumFils:320000,depositFils:50000,collectable:true,activate:true});
 const snapAfter=stored(snap.id);
 assert.deepEqual([snapAfter.minimum_fils,snapAfter.policy_version],[300000,1]); // history not rewritten

 /* ---- B02: confirmed booking protects its table from import ---- */
 const booked=(await call(scheduleApi,book,'guest',guestReq({date:'2027-01-06',time:'19:00',guests:6}),201)).reservation;
 await call(scheduleApi,sRoot+'/status','manager',{id:booked.id,status:'reviewed',table_id:'VIP-3'});
 const prot=await call(tablesApi,tRoot+'/import','manager',{rows:[{id:'VIP-3',floor:2,zone:'FF_PRIVATE_ROOM',type:'private_room',capacityMin:4,capacityMax:8,minSpendAed:3000,depositAed:500}],dryRun:true});
 assert.equal(prot.counts.conflict,1);assert.equal(prot.rows[0].reason,'has_bookings');
 assert.equal(tableRow('VIP-3').capacity_min,6);

 /* ---- B03: expansion request and manual approval ---- */
 await call(scheduleApi,book,'guest',guestReq({date:'2027-01-05',time:'19:00',guests:20}),409);
 const big=(await call(scheduleApi,book,'guest',guestReq({date:'2027-01-05',time:'19:00',guests:20,expand:true}),201)).reservation;
 assert.equal(big.expand_status,'pending');
 await call(scheduleApi,sRoot+'/status','waiter',{id:big.id,status:'reviewed',table_id:'VIP-1',expand:'approved'},403);
 await call(scheduleApi,sRoot+'/status','manager',{id:big.id,status:'reviewed',table_id:'VIP-1',expand:'approved'});
 const bigRow=stored(big.id);
 assert.equal(bigRow.table_id,'VIP-1');assert.equal(bigRow.expand_status,'approved');
 const big2=(await call(scheduleApi,book,'guest',guestReq({date:'2027-01-06',time:'21:00',guests:20,expand:true}),201)).reservation;
 await call(scheduleApi,sRoot+'/status','manager',{id:big2.id,status:'reviewed',expand:'rejected'},409);
 // The expand decision itself is persisted even though no seat could be
 // assigned in the same request; the booking stays submitted and unseated.
 assert.equal(stored(big2.id).expand_status,'rejected');
 assert.equal(stored(big2.id).status,'submitted');
 assert.equal(stored(big2.id).table_id,null);

 /* ---- B03: anti double-booking on canonical tables ---- */
 const r1=(await call(scheduleApi,book,'guest',guestReq({date:'2027-01-07',time:'19:00',guests:2}),201)).reservation;
 const r2=(await call(scheduleApi,book,'guest',guestReq({date:'2027-01-07',time:'19:00',guests:2}),201)).reservation;
 await call(scheduleApi,sRoot+'/status','waiter',{id:r1.id,status:'reviewed',table_id:'T60'});
 await call(scheduleApi,sRoot+'/status','waiter',{id:r2.id,status:'reviewed',table_id:'T60'},409);

 /* ---- B03: availability can be scoped to a zone ---- */
 const avail=async qs=>(await call(scheduleApi,'/api/commerce/availability?'+qs,'guest')).slots;
 assert.ok((await avail('date=2027-01-05&guests=6&zone=FF_PRIVATE_ROOM')).some(s=>s.available));
 assert.ok((await avail('date=2027-01-05&guests=20&zone=GF_HALL')).every(s=>!s.available));
 await call(scheduleApi,'/api/commerce/availability?date=2027-01-05&guests=3&zone=ROOF','guest',undefined,400);

 /* ---- B05: legacy table-code lookup keeps working after import ---- */
 const t21=(await tablesList()).find(t=>t.id==='T21');
 const scan=await call(tablesApi,'/api/commerce/table?code='+encodeURIComponent(new URL(t21.url).searchParams.get('table')),'guest');
 assert.equal(scan.id,'T21');assert.equal(scan.open,false);
 await call(tablesApi,tRoot+'/open','waiter',{id:'T21',version:t21.version});
 const layout2=await call(tablesApi,tRoot+'/layout','waiter');
 const t21Plan=layout2.floors[0].zones.find(z=>z.zone==='GF_TERRACE').tables.find(t=>t.id==='T21');
 assert.equal(t21Plan.state,'open');
 const scan2=await call(tablesApi,'/api/commerce/table?code='+encodeURIComponent(new URL(t21.url).searchParams.get('table')),'guest');
 assert.equal(scan2.open,true);
 const t21Open=(await tablesList()).find(t=>t.id==='T21');
 await call(tablesApi,tRoot+'/clear','waiter',{id:'T21',version:t21Open.version});

 console.log('PASS seating-v76: dataset, upgrade, import dry-run/idempotency/protection, policies, preferences, expansion, double-booking, zone availability, layout and legacy codes.');
}finally{
 Date.now=realNow;
 db.close();
}
