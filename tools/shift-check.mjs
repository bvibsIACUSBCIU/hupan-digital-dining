// Run a synthetic shift on an isolated local Wrangler D1. No external URL or credentials accepted.
// Start during service hours. Seed an EMPTY local DB with --fixture, then use --run.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const site='http://127.0.0.1:8799';
const token=i=>createHash('sha256').update('local-only-hupan-shift-'+i).digest('hex');
const participants=Array.from({length:50},(_,i)=>i);
const day=new Date(Date.now()+4*3600000).toISOString().slice(0,10);
const next=new Date(Date.now()+28*3600000).toISOString().slice(0,10);
if(process.argv[2]==='--fixture'){
 for(let j=0;j<10;j++)console.log(`INSERT INTO dining_tables VALUES ('A${j}','Test',4,1,'table${j}','meal${j}');`);
 for(const i of participants){
  const uid=10000+i,hash=createHash('sha256').update(token(i)).digest('hex'),exp=Date.now()+3600000;
  if(i<45){
   console.log(`INSERT INTO guest_accounts(user_id,created_at,last_login_at) VALUES ('${uid}',1,1);
INSERT INTO guest_sessions(token_hash,user_id,created_at,expires_at) VALUES ('${hash}','${uid}',1,${exp});`);
  }else{
   console.log(`INSERT INTO staff_members(user_id,role,added_by,created_at,updated_at) VALUES ('${uid}','${i===45?'manager':'waiter'}','test',1,1);
INSERT INTO staff_sessions(token_hash,user_id,created_at,expires_at) VALUES ('${hash}','${uid}',1,${exp});`);
  }
 }
 process.exit();
}
assert.ok(['--run','--quick'].includes(process.argv[2]));
const interval=process.argv[2]==='--quick'?300:10000;
const latencies=[];let failures=0;
async function request(i,path,x){
 const start=performance.now();
 try{
  const res=await fetch(site+'/api/'+path,{method:x?'POST':'GET',headers:{origin:site,'content-type':'application/json',cookie:(i>=45?'hp_staff_session=':'hp_tg=')+token(i)},body:x?JSON.stringify(x):undefined,redirect:'error'});
  const data=await res.json();
  if(!res.ok)throw Error(path+' '+res.status+' '+data.error);
  return data;
 }catch(e){failures++;if(failures<5)console.error(e.message);return null}
 finally{latencies.push(performance.now()-start)}
}
const inputs=participants.map(i=>({fulfil:'dinein',code:'table'+(i%10),diningId:'meal'+(i%10),items:[{id:'m26-003',qty:1}],expected_total_fils:5800,key:crypto.randomUUID(),acceptTrial:true,pay:'cash'}));
const start=Date.now();
const burst=await Promise.all(participants.map(i=>request(i%40,'commerce/orders',inputs[i])));
assert.equal(failures,0);assert.equal(new Set(burst.map(x=>x.order.id)).size,50);
const retry=await Promise.all(participants.map(i=>request(i%40,'commerce/orders',inputs[i])));
retry.forEach((v,i)=>assert.equal(v.order.id,burst[i].order.id));
console.log('50 simultaneous orders and 50 retries passed');
const ids=burst.map(v=>v.order.id);
for(let turn=0;turn<90;turn++){
 await Promise.all(participants.map(async i=>{
  if(i<40){
   const result=await request(i,turn%2?'commerce/my':'commerce/catalog');
   if(result?.orders)assert.deepEqual(result.orders.map(o=>o.id).sort(),ids.filter((_,k)=>k%40===i).sort());
  }else if(i<45){
   if(turn===0)await request(i,'commerce/reservations',{key:crypto.randomUUID(),name:'TEST',phone:'00000000',date:next,time:'15:00',guests:2,occasion:'casual',acceptTrial:true});
   else await request(i,turn%2?'commerce/my':'commerce/availability?date='+next+'&guests=2');
  }else if(turn<50){
   const index=turn%10*5+i-45,status=['reviewed','preparing','ready','deliver','completed'][Math.floor(turn/10)];
   if(turn>=40&&turn<42&&i===45){
    for(let n=(turn-40)*5;n<(turn-39)*5;n++)await request(i,'operations/settlement',{mode:'trial',action:'collect',ticket_no:'T'+n,method:'cash',service_day:day,amount_fils:29000,allocations:ids.filter((_,k)=>k%10===n).map(order_id=>({order_id,amount_fils:5800}))});
   }
   if(turn>=40&&turn<42)return;
   await request(i,'operations/status',{type:'order',id:ids[index],status,pos_ref:'POS'+index,verified:true});
  }else if(turn<52)await request(i,'operations/status',{type:'order',id:ids[(turn-50)*5+i-45],status:'completed'});
  else await request(i,'operations/overview');
 }));
 if(turn%10===0)console.log('Round',turn,'requests',latencies.length,'failures',failures);
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,start+(turn+1)*interval-Date.now())));
}
const report=await request(45,'operations/settlement');
const stats=await request(45,'operations/overview');
const p95=latencies.sort((a,b)=>a-b)[Math.ceil(latencies.length*.95)-1];
console.log({requests:latencies.length,failures,p95ms:Math.round(p95),durationSeconds:(Date.now()-start)/1000});
assert.equal(stats.orders.filter(o=>o.status==='completed').length,50);
assert.equal(report.total.net_fils,290000);assert.equal(report.balanced,true);
assert.equal(failures,0);assert.ok(p95<2000);
