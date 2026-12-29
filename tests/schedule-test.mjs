import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {dubaiNow,inService,scheduleApi,serviceDate} from '../dist/server/schedule.js';

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort()){
  db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
}
const env={DB:{prepare(sql){
  let args=[];
  const stmt=db.prepare(sql);
  return {
    bind(...values){args=values;return this},
    async first(){return stmt.get(...args)||null},
    async all(){return {results:stmt.all(...args)}},
    async run(){return {meta:stmt.run(...args)}}
  };
}}};
const SITE='https://schedule.invalid', sent=[];
const ctx={SITE,json:(data,status=200)=>Response.json(data,{status}),
  bad:(error,status=400)=>Response.json({error},{status}),
  session:async r=>r.headers.get('role')==='guest'?{id:'100'}:null,
  staffSession:async r=>['guest','anon'].includes(r.headers.get('role'))?null:{id:'200',role:r.headers.get('role')},
  tg:async(e,method,message)=>{sent.push(message);throw Error('offline')}};
const root='/api/operations/schedule', book='/api/commerce/reservations';
const date='2027-01-05', next='2027-01-06';
async function call(path,role,body,expected=200,origin=SITE){
  const r=new Request(SITE+path,{method:body?'POST':'GET',headers:{role,origin},body:body?JSON.stringify(body):undefined});
  const response=await scheduleApi(r,env,ctx), result=await response.json();
  assert.equal(response.status,expected,path+' '+String(result.error||''));
  return result;
}
const request=(more={})=>({key:crypto.randomUUID(),date,time:'19:00',guests:3,occasion:'casual',
  phone:'00000000',name:'Test',acceptTrial:true,...more});
const create=async(more,code=201)=>(await call(book,'guest',request(more),code)).reservation;
const change=(id,status,expected=200,more={})=>call(root+'/status','waiter',{id,status,...more},expected);
const hours=(x,code=200)=>call(root+'/hours','manager',x,code);
const open=(d,t)=>inService(env,d,t);
async function slots(d=date){
  const result=await call('/api/commerce/availability?date='+d+'&guests=3','anon');
  return Object.fromEntries(result.slots.map(x=>[x.time,x.available]));
}
const realNow=Date.now;
try{
  Date.now=()=>Date.parse('2027-01-03T20:01:00Z');
  assert.deepEqual(dubaiNow(),{date:'2027-01-04',time:'00:01'});
  for(const [d,t,expected] of [
    ['2027-01-04','11:59',false],[date,'12:00',true],['2027-01-07','22:44',true],
    ['2027-01-07','22:45',false],['2027-01-08','23:44',true],['2027-01-09','23:45',false],
    ['2027-01-10','23:44',true],['2027-01-11','00:00',false],['2027-02-29','12:00',false],[date,'24:00',false]
  ]) assert.equal(await open(d,t),expected,d+' '+t);

  await call(book,'anon',request(),401);
  await call(book,'guest',request(),403,'https://other.invalid');
  await call(root,'anon',null,401);
  await call(root,'cashier',null,200);for(const role of ['kitchen','marketing']) await call(root,role,null,403);
  await call(root+'/hours','waiter',{date,closed:true},403);
  await create({date:'2027-02-30'},400);
  await create({acceptTrial:false},400);
  await create({date:'2027-01-04'},409);
  await create({date:'2027-01-12'},409);
  await create({time:'21:31'},409);
  await create({items:[{id:'missing',qty:1}]},409);

  db.exec(`INSERT INTO dining_tables(id,area,capacity,enabled,code) VALUES
    ('small','hall',2,1,'test1'),('disabled','hall',8,0,'test2')`);
  await create({},409);
  db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code) VALUES ('A','private',4,1,'test3')");
  await create({date:'2027-01-11',time:'21:30'});
  const input=request({budget:'123.45',entered_by:'fake',deposit_fils:100,source:'phone',table_id:'A'});
  const first=(await call(book,'guest',input,201)).reservation;
  assert.equal(first.status,'submitted');
  assert.equal(first.table_id,null);
  assert.equal(first.phone,undefined);
  assert.equal((await call(book,'guest',input)).reused,true);
  const stored=id=>db.prepare('SELECT * FROM guest_reservations WHERE id=?').get(id);
  assert.equal(stored(first.id).budget_fils,12345);
  assert.equal(stored(first.id).entered_by,null);
  assert.equal(stored(first.id).deposit_fils,null);
  assert.equal(stored(first.id).source,'web');
  assert.equal((await slots())['19:00'],true);
  /* v66: inHours 标记营业窗口（周二 12:00 开市、22:45 截单），顾客端据此过滤整日禁用时段 */
  const rawSlots=(await call('/api/commerce/availability?date='+date+'&guests=3','anon')).slots;
  const inHoursOf=t=>rawSlots.find(x=>x.time===t)?.inHours;
  assert.equal(inHoursOf('00:00'),false);
  assert.equal(inHoursOf('11:45'),false);
  assert.equal(inHoursOf('12:00'),true);
  assert.equal(inHoursOf('19:00'),true);
  assert.equal(inHoursOf('23:30'),false);
  const second=await create({time:'19:30'});
  await change(first.id,'completed',409);
  await change(first.id,'reviewed',409,{table_id:'disabled'});
  await change(first.id,'reviewed',409,{table_id:'small'});
  await change(first.id,'reviewed',400,{deposit_fils:1.2});
  const race=await Promise.all([first,second].map(async row=>{
    const r=new Request(SITE+root+'/status',{method:'POST',headers:{origin:SITE,role:'waiter'},
      body:JSON.stringify({id:row.id,status:'reviewed',minimum_fils:100000,deposit_fils:50000})});
    return (await scheduleApi(r,env,ctx)).status;
  }));
  assert.deepEqual([...race].sort(),[200,409]);
  const [winner,other]=race[0]===200?[first,second]:[second,first];
  assert.equal(stored(winner.id).table_id,'A');
  assert.equal(stored(winner.id).deposit_fils,50000);
  assert.equal(stored(other.id).table_id,null);
  await change(winner.id,'reviewed',409);
  const times=await slots();
  assert.equal(times['18:15'],false);
  assert.equal(times['20:15'],false);
  assert.equal(times['21:00'],true);
  await hours({date,closed:true},409);
  await change(winner.id,'cancelled');
  await change(other.id,'reviewed');
  await change(other.id,'completed');
  assert.equal((await slots())[other.time],false);

  const manual=request({date:next,source:'whatsapp',deposit_fils:9900,minimum_fils:12345,entered_by:'fake'});
  await call(root+'/reservations','waiter',{...manual,source:''},400);
  const record=await call(root+'/reservations','cashier_waiter',manual,201);
  const list=await call(root+'?date='+next,'waiter');
  assert.equal(list.reservations[0].entered_by,'200');
  assert.equal(list.reservations[0].source,'whatsapp');
  assert.equal(list.tables.some(t=>'code' in t),false);
  assert.equal(stored(record.reservation.id).user_id,'staff:200');
  assert.equal(db.prepare('SELECT count(*) AS n FROM actual_receipts').get().n,0);
  await hours({date:next,closed:true});
  await hours({date:next,reset:true,revision:list.hours.revision},409);
  assert.equal(await open(next,'13:00'),false);
  await change(record.reservation.id,'reviewed',409);
  await hours({date:next,reset:true});
  await change(record.reservation.id,'rejected');
  await hours({date:next,opening:'12:00',cutoff:'23:01',closing:'23:00'},400);
  await hours({date:next,opening:'17:00',cutoff:'01:45',closing:'02:00'});
  const after='2027-01-07';
  assert.equal(await serviceDate(env,after,'00:00'),next);
  assert.equal(await serviceDate(env,after,'01:44'),next);
  assert.equal(await serviceDate(env,after,'01:45'),null);
  assert.equal(await serviceDate(env,after,'12:00'),after);
  assert.equal(await serviceDate(env,after,'24:00'),null);
  assert.equal(await open(after,'01:44'),true);
  assert.equal(await open(after,'01:45'),false);
  const late=await create({date:next,time:'23:00'});
  const early=await create({date:after,time:'00:29'});
  await change(late.id,'reviewed');
  await change(early.id,'reviewed',409);
  assert.equal((await slots(after))['00:15'],false);
  const adjacent=await create({date:after,time:'00:30'});
  await change(adjacent.id,'reviewed');
  assert.equal(stored(adjacent.id).service_day,next);
  await hours({date:next,reset:true},409);
  assert.equal(sent.length,0);

  // Local fixture only. Verify trial isolation, server pricing and failure handling.
  db.prepare("INSERT INTO restaurant_settings VALUES(1,?,1)").run(JSON.stringify({live:true}));
  db.prepare("INSERT INTO restaurant_products(id,body,updated_at) VALUES('sample',?,1)").run(JSON.stringify({
    id:'sample',name:'Sample',nameZh:'示例',priceFils:1234,active:true,approved:true,dinein:true,stock:3,group:'tea'}));
  await create({},400);
  const live=await create({acceptLive:true,time:other.time,items:[{id:'sample',qty:2,priceFils:1}]});
  assert.equal(live.preorder[0].lineFils,2468);
  await change(live.id,'reviewed');
  assert.equal(stored(live.id).guest_notice,'failed');
  assert.equal(sent.length,1);
  assert.equal(db.prepare("SELECT json_extract(body,'$.stock') AS n FROM restaurant_products WHERE id='sample'").get().n,3);
  assert.equal(db.prepare('SELECT count(*) AS n FROM guest_orders').get().n,0);
  console.log('PASS schedule: Dubai hours, overrides, dates, roles, idempotency, 90-minute conflicts, staff entries, preferences and notices.');
}finally{
  Date.now=realNow;
  db.close();
}
