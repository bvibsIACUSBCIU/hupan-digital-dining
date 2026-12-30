/* v77 总控集成接线回归：品牌档案路由、桌客凭证优先识别、收银门
   cashier_collect 分离（兼容 financial_view）、公开目录 VAT 展示字段。
   只用本地内存库与虚构身份，不访问网络/生产。 */
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import {settlementApi} from '../dist/server/settlement.js';
import {publicCatalog} from '../dist/server/launch.js';
import {issueTableGuest,revokeTableGuests} from '../dist/server/guest-access.js';

function makeDb(){
  const db=new DatabaseSync(':memory:');
  for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
  const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
  return {db,DB};
}
const SITE='https://wiring.example.test';

/* 1. 品牌档案路由（Worker 入口）：GET 200 含公开档案，POST 405。 */
{
  const {DB}=makeDb();
  const env={DB,ASSETS:{fetch:async()=>new Response('{}',{headers:{'content-type':'application/json'}})},SITE};
  const get=await worker.fetch(new Request(SITE+'/api/brand/profile'),env);
  assert.equal(get.status,200);
  const body=await get.json();
  assert.equal(body.profile.nameEn,'Hu Pan Restaurant & Lounge');
  assert.equal(body.profile.email,'hupan@yingji.me');
  const post=await worker.fetch(new Request(SITE+'/api/brand/profile',{method:'POST',headers:{origin:SITE}}),env);
  assert.equal(post.status,405);
  console.log('PASS wiring: brand profile route');
}

/* 2. 桌客凭证优先识别：命中时 /api/telegram/session 回 table_guest 上下文，
      不签发顾客会话 Cookie；撤销后失效；无凭证时回落为未登录。 */
{
  const {db,DB}=makeDb();
  const env={DB,ASSETS:{fetch:async()=>new Response('{}',{headers:{'content-type':'application/json'}})},SITE};
  db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('T1','Hall',4,1,'code-t1','dining-1')");
  const issued=await issueTableGuest(env,{tableId:'T1',issuedBy:'200'});
  assert.ok(issued?.token);
  const hit=await worker.fetch(new Request(SITE+'/api/telegram/session',{headers:{'x-hp-table-guest':issued.token}}),env);
  assert.equal(hit.status,200);
  const hitBody=await hit.json();
  assert.equal(hitBody.user?.kind,'table_guest');
  assert.equal(hitBody.user?.id,'table_guest:T1:dining-1');
  assert.ok(!(hit.headers.get('set-cookie')||'').includes('hp_tg='),'table guest must not issue a guest session cookie');
  const anon=await worker.fetch(new Request(SITE+'/api/telegram/session'),env);
  assert.equal((await anon.json()).user,null);
  await revokeTableGuests(env,{diningId:'dining-1'});
  const revoked=await worker.fetch(new Request(SITE+'/api/telegram/session',{headers:{'x-hp-table-guest':issued.token}}),env);
  assert.equal((await revoked.json()).user,null);
  console.log('PASS wiring: table_guest-first session identification');
}

/* 3. 收银门：仅有 cashier_collect 授予（无 financial_view）的服务员可进入
      收款写路径（非权限错误），但读报表 403、退款 403。 */
{
  const {DB}=makeDb();
  const env={DB};
  /* 用厨房角色作主体：其默认能力不含 financial_view（前线 FRONTLINE 含），
     能干净地隔离出「只有 cashier_collect 授予」的状态。 */
  const collector={id:'301',role:'kitchen',grants:['cashier_collect']};
  const ctx={SITE,json:(d,s=200)=>Response.json(d,{status:s}),bad:(code,s=400)=>Response.json({ok:false,error:code},{status:s}),
    staffSession:async()=>collector};
  const post=await settlementApi(new Request(SITE+'/api/operations/settlement',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify({mode:'trial',action:'collect'})}),env,ctx);
  const postBody=await post.json();
  assert.notEqual(postBody.error,'staff_permission_denied','cashier_collect holder must pass the collection gate');
  const get=await settlementApi(new Request(SITE+'/api/operations/settlement'),env,ctx);
  assert.equal(get.status,403,'cashier_collect alone must not read finance reports');
  const refund=await settlementApi(new Request(SITE+'/api/operations/settlement',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify({mode:'trial',action:'refund',ticket_id:'x',reference:'r'})}),env,ctx);
  assert.equal(refund.status,403,'refund stays manager-only');
  console.log('PASS wiring: settlement cashier_collect gate separation');
}

/* 4. 公开目录透出 VAT 展示字段：v78 起默认启用（Beta 2026-12-31 拍板）、税率 500bps。 */
{
  const {DB}=makeDb();
  const cat=await publicCatalog({DB});
  assert.equal(cat.vatEnabled,true);
  assert.equal(cat.vatRateBps,500);
  console.log('PASS wiring: publicCatalog VAT display fields');
}
console.log('v77 integration wiring: OK');
