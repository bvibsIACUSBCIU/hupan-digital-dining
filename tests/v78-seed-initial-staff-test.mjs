/* 首位老板/店长数据库播种回归（Beta 2026-12-31 拍板：「部署时数据库直接播种老板与店长」）：
   - 空库播种后：老板与店长同级全权（v80），两人都可创建员工；
   - 重复播种幂等：不产生重复行、不覆盖店长已有的 grants/revokes 档案；
   - 缺参数：解析报错且不落库；
   - 已有其他全权账号时仍可播种（v80 同级可并存；防零全权校验替代 v78 防双老板）；
   - 已播种老板后：频道创建者认领流程不得再产生第二个老板；
   - --sql 模式生成的 SQL 可直接执行且结果一致。
   站点、令牌、用户 ID 均为虚构值，不访问网络、不含真实资料。 */
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {staffApi,staffSession,mayOpenStaff} from '../dist/server/staff.js';
import {parseSeedParams,seedInitialStaff,seedSql} from '../tools/seed-initial-staff.mjs';

function makeDb(){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())
  db.exec(readFileSync('drizzle/'+f,'utf8'));
 return db;
}
function d1(db){
 return {prepare(sql){let args=[];const s={bind(...a){args=a;return s},
  async first(){return db.prepare(sql).get(...args)??null},
  async all(){return{results:db.prepare(sql).all(...args)}},
  async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
}
const SITE='https://seed.invalid',TOKEN='seed-test-token';
const PARAMS={ownerId:'900001',ownerName:'Seed Owner',managerId:'900002',managerName:'Seed Manager'};

/* ---------- 1. 参数解析：缺参/非法一律拒绝 ---------- */
assert.throws(()=>parseSeedParams({argv:[],env:{}}),/播种参数缺失/,'全缺应报错');
assert.throws(()=>parseSeedParams({env:{OWNER_TG_ID:'900001',OWNER_NAME:'O',MANAGER_TG_ID:'900002'}}),/MANAGER_NAME/,'缺店长名应报错');
assert.throws(()=>parseSeedParams({env:{...PARAMS,ownerId:undefined,OWNER_TG_ID:'0abc',OWNER_NAME:'O',MANAGER_TG_ID:'900002',MANAGER_NAME:'M'}}),/非法/,'非法 ID 应报错');
assert.throws(()=>parseSeedParams({env:{OWNER_TG_ID:'900001',OWNER_NAME:'O',MANAGER_TG_ID:'900001',MANAGER_NAME:'M'}}),/不能是同一个/,'老板店长同人应报错');
assert.deepEqual(parseSeedParams({argv:['--owner-id','1','--owner-name','A','--manager-id','2','--manager-name','B'],
 env:{OWNER_TG_ID:'9',OWNER_NAME:'x',MANAGER_TG_ID:'9',MANAGER_NAME:'y'}}),
 {ownerId:'1',ownerName:'A',managerId:'2',managerName:'B'},'命令行参数优先于环境变量');

/* ---------- 2. 缺参数播种不落库 ---------- */
{
 const db=makeDb(),DB=d1(db);
 await assert.rejects(()=>seedInitialStaff(DB,{ownerId:'900001',ownerName:'O'}),/播种参数缺失/);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM staff_members').get().n,0,'缺参时 staff_members 应为空');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM staff_access_profiles').get().n,0,'缺参时 profiles 应为空');
}

/* ---------- 3. 空库播种 + 权限口径 ---------- */
const db=makeDb(),DB=d1(db),e={DB,TELEGRAM_BOT_TOKEN:TOKEN,TELEGRAM_CHANNEL:'@SEEDCHAN'};
const r=await seedInitialStaff(DB,PARAMS);
assert.equal(r.owner.created,true);assert.equal(r.manager.created,true);
{
 const rows=db.prepare('SELECT user_id,role,enabled,label FROM staff_members ORDER BY user_id').all();
 assert.deepEqual(rows.map(x=>[x.user_id,x.role,x.enabled]),
  [['900001','owner',1],['900002','manager',1]],'播种应恰好产生老板+店长两行');
 const prof=db.prepare('SELECT user_id,review_state,grants_json,revokes_json FROM staff_access_profiles ORDER BY user_id').all();
 assert.deepEqual(prof.map(x=>x.review_state),['approved','approved'],'两人 review_state=approved');
 assert.deepEqual(prof.map(x=>x.grants_json),['[]','[]'],'初始 grants 为空');
}
const sha=s=>createHash('sha256').update(s).digest('hex');
function seedSession(id,ch){
 const token=Array(64).fill(ch).join('');
 db.prepare('INSERT INTO staff_sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,0)')
  .run(sha(token),id,Date.now()+3600000);
 return 'hp_staff_session='+token;
}
const ctx={SITE,json:(d,s=200,h={})=>Response.json(d,{status:s,headers:h}),
 bad:(error,s=400)=>Response.json({error},{status:s}),tg:async()=>({status:'member'}),session:async()=>null,staffSession};
async function staff(path,cookie,body){
 const res=await staffApi(new Request(SITE+path,{method:body===undefined?'GET':'POST',
  headers:{origin:SITE,cookie:cookie||'','content-type':'application/json'},
  ...(body===undefined?{}:{body:JSON.stringify(body)})}),e,ctx);
 return {status:res.status,j:await res.json().catch(()=>({}))};
}
const ownerCk=seedSession('900001','a'),managerCk=seedSession('900002','b');
assert.equal((await staff('/api/staff/me',ownerCk)).j.staff.role,'owner');
assert.equal((await staff('/api/staff/members',ownerCk)).status,200,'老板可读员工名单');
assert.equal((await staff('/api/staff/members',ownerCk,{id:'900003',role:'waiter',label:'W'})).status,200,'老板同权可写员工管理（v80；v78 的 403 断言已改写）');
assert.equal((await staff('/api/staff/me',managerCk)).j.staff.role,'manager');
assert.ok((await staff('/api/staff/me',managerCk)).j.permissions.includes('staff'),'店长含员工管理能力');
assert.equal((await staff('/api/staff/members',managerCk,{id:'900003',role:'waiter',label:'Seed Waiter'})).status,200,'店长可创建员工');
assert.equal(db.prepare("SELECT role FROM staff_members WHERE user_id='900003'").get().role,'waiter','员工已落库');

/* ---------- 4. 重复播种幂等，且不覆盖已有授权档案 ---------- */
assert.equal((await staff('/api/staff/members',managerCk,
 {id:'900003',role:'waiter',label:'Seed Waiter',grants:['cashier_collect']})).status,200,'店长给服务员授予收银');
/* 给店长本人档案预置 grants/revokes（模拟运行一段时间后的状态），验证重跑播种不覆盖 */
db.prepare("UPDATE staff_access_profiles SET grants_json='[\"cashier_collect\"]',revokes_json='[\"reports\"]' WHERE user_id='900002'").run();
const r2=await seedInitialStaff(DB,PARAMS);
assert.equal(r2.owner.created,false);assert.equal(r2.manager.created,false);
assert.equal(db.prepare('SELECT COUNT(*) AS n FROM staff_members').get().n,3,'重跑播种不产生重复行');
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE role='owner' AND enabled=1").get().n,1,'始终只有一个老板');
const waiterProf=db.prepare("SELECT grants_json,review_state FROM staff_access_profiles WHERE user_id='900003'").get();
assert.deepEqual(JSON.parse(waiterProf.grants_json),['cashier_collect'],'播种不得覆盖服务员已有 grants 档案');
const mgrProf=db.prepare("SELECT grants_json,revokes_json,review_state FROM staff_access_profiles WHERE user_id='900002'").get();
assert.deepEqual(JSON.parse(mgrProf.grants_json),['cashier_collect'],'播种不得覆盖店长已有 grants 档案');
assert.deepEqual(JSON.parse(mgrProf.revokes_json),['reports'],'播种不得覆盖店长已有 revokes 档案');
assert.equal(mgrProf.review_state,'approved','店长 review_state 保持 approved');

/* ---------- 5. 已有其他全权账号时仍可播种（v80：同级可并存） ---------- */
{
 const db2=makeDb(),DB2=d1(db2);
 db2.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES ('800001','owner',1,'Claimed','800001',0,0)").run();
 const rr=await seedInitialStaff(DB2,PARAMS);
 assert.equal(rr.owner.created,true,'已有老板时播种不再被拒（v78 防双老板断言已改写）');
 assert.equal(db2.prepare('SELECT COUNT(*) AS n FROM staff_members').get().n,3,'播种在已有老板之上补齐参数老板+店长');
 assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE enabled=1 AND role IN ('owner','manager')").get().n,3,'全权账号共 3 个（老板/店长可并存，防零全权满足）');
 assert.equal(db2.prepare("SELECT role FROM staff_members WHERE user_id='800001'").get().role,'owner','既有老板不被播种改动');
}

/* ---------- 6. 播种后认领流程不得产生第二个老板 ---------- */
{
 const enc=new TextEncoder(),hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
 const mac=async(key,msg)=>new Uint8Array(await crypto.subtle.sign('HMAC',
  await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']),enc.encode(msg)));
 async function widget(id,name){
  const f={id:String(id),first_name:name,auth_date:String(Math.floor(Date.now()/1000))};
  const canonical=Object.keys(f).sort().map(k=>k+'='+f[k]).join('\n');
  return {...f,hash:hex(await mac(await crypto.subtle.digest('SHA-256',enc.encode(TOKEN)),canonical))};
 }
 const tgCreator=async(e2,m,b)=>m==='getChatMember'?{status:b.user_id===900099?'creator':'member'}:true;
 assert.equal(await mayOpenStaff(e,tgCreator,900099),false,'已播种老板后，频道创建者不得再认领');
 const res=await staffApi(new Request(SITE+'/api/staff/widget',{method:'POST',
  headers:{origin:SITE,'content-type':'application/json'},
  body:JSON.stringify({widget:await widget(900099,'Stranger Owner')})}),e,{...ctx,tg:tgCreator});
 assert.equal(res.status,403,'认领登录应被拒绝');
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE role='owner'").get().n,1,'老板仍恰好一个');
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE user_id='900099'").get().n,0,'认领者未被建档');
}

/* ---------- 7. --sql 模式：生成的 SQL 可执行且口径一致 ---------- */
{
 const db3=makeDb();
 db3.exec(seedSql(PARAMS,{now:1700000000000}));
 const rows=db3.prepare('SELECT user_id,role,enabled FROM staff_members ORDER BY user_id').all();
 assert.deepEqual(rows.map(x=>[x.user_id,x.role,x.enabled]),
  [['900001','owner',1],['900002','manager',1]],'SQL 播种产生老板+店长');
 assert.deepEqual(db3.prepare('SELECT review_state FROM staff_access_profiles ORDER BY user_id').all()
  .map(x=>x.review_state),['approved','approved'],'SQL 播种 review_state=approved');
 db3.exec(seedSql(PARAMS,{now:1700000001000}));
 assert.equal(db3.prepare('SELECT COUNT(*) AS n FROM staff_members').get().n,2,'SQL 重跑幂等');
}

console.log('PASS seed (v80): deploy-time DB seeding of first owner+manager; owner/manager equal full authority after seed; seeding coexists with existing full-authority accounts (zero-full-authority guard); idempotent re-run preserving access profiles; missing params write nothing; claim flow cannot create a second owner; --sql output executable.');
