/* v103 顾客资料持久化修复（v101 真实页面验收不通过）：
   根因（证据见 HANDOVER v103 条）：服务端「下单保存→资料读取」本身可用
   （接口复现通过），坏在两处——① 顾客端 S.contact 快照只在登录/启动时
   由 loadProfile 加载，下单成功后不刷新，同会话二次结账与账户页一直
   读到下单前的空快照；② 账户页保存会把当前表单整表 POST，服务端合并
   逻辑接受显式空值，能把已存资料整表抹空（dev 实测 cust_5 的资料行
   在订单生成 29 秒后被一笔全空写覆盖）。另加服务端兜底：联系字段缺失
   时用已存资料补齐，二次下单不重填也能过校验。
   本测试与 v101 测试的关键区别：v101 用 X-Test-Identity 头打桩 session、
   直调 operations/launchApi，绕开了真实 Cookie 会话层与真实路由装配；
   本测试走 dist/server/index.js 的真实 fetch 入口——真实注册发 Cookie、
   真实 session() 解析身份，再下单/读资料，覆盖网页账户端到端链路。
   断言：
   1) 注册→首单外卖（带联系字段）→ GET profile 返回已存资料；
   2) 二次下单不带任何联系字段 → 成功，订单联系人/电话/地址/备注回落已存资料；
   3) 全空形状的 profile POST（模拟账户页空表单保存）不得抹掉已存联系字段；
   4) clear_profile 后资料清空，此后无字段下单恢复 invalid_order（兜底不造数据）；
   5) 外卖字母为 W（v102 口径更正）：新单长 ID/短号用 W；
   6) 客户端接线：dining.js 下单后同步 S.contact、app.js 进页刷新+保存前
      先加载、operations-ui/settlement 短号字母 W。 */
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import worker from '../dist/server/index.js';
Date.now=()=>Date.parse('2030-01-02T08:00:00Z'); /* 迪拜 12:00 */
const migrations=fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort();
const db=new DatabaseSync(':memory:');
for(const f of migrations)db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
function wrap(db){return{prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s},
 async batch(stmts){const out=[];for(const st of stmts)out.push(await st.run());return out}}}
const SITE='https://test.example';
const env={DB:wrap(db),SITE,WEB_REGISTRATION_OPEN:'1',ASSETS:{fetch:async()=>new Response('not found',{status:404})}}; /* v106：注册默认由部署变量决定，本文件模拟开放部署 */
let cookie='';
async function call(path,body){
 const r=await worker.fetch(new Request(SITE+path,{method:body===undefined?'GET':'POST',
  headers:{origin:SITE,'content-type':'application/json',...(cookie?{cookie}:{})},
  ...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 const set=r.headers.getSetCookie?r.headers.getSetCookie():[r.headers.get('set-cookie')].filter(Boolean);
 for(const c of set){const m=/^(hp_tg=[0-9a-f]{64})/.exec(c);if(m)cookie=m[1]}
 return{status:r.status,data:await r.json().catch(()=>({}))};
}

/* 1) 真实注册（发 Cookie）→ 首单外卖 → 资料已存 */
let r=await call('/api/web/register',{username:'e2e_v103',password:'V103#e2e-pass'});
assert.equal(r.status,201,JSON.stringify(r.data));
assert.match(cookie,/^hp_tg=[0-9a-f]{64}$/,'注册应签发真实会话 Cookie');
assert.match(r.data.user.id,/^web:/,'网页账户身份');
const base={sid:crypto.randomUUID(),source:'web',pay:'cash',acceptTrial:true,
 items:[{id:'m26-003',qty:2}],date:'2030-01-02',time:'19:30',expected_total_fils:12180};
r=await call('/api/commerce/orders',{...base,key:crypto.randomUUID(),fulfil:'delivery',
 name:'E2E Guest',phone:'+971500001111',note:'less spicy',
 address:{area:'Creek Harbour',building:'Tower 1',floor:'3',unit:'302'}});
assert.equal(r.status,201,JSON.stringify(r.data));
/* 5) 外卖字母 W */
assert.match(r.data.order.id,/^HP-300102-W\d{4}$/,'外卖长 ID 用 W');
assert.match(r.data.order.short_no,/^W\d{4}$/,'外卖短号用 W');
let p=await call('/api/commerce/profile');
assert.equal(p.status,200);
assert.deepEqual({name:p.data.profile.contact_name,phone:p.data.profile.phone,notes:p.data.profile.notes,
 area:p.data.profile.address.area,building:p.data.profile.address.building,
 floor:p.data.profile.address.floor,unit:p.data.profile.address.unit},
 {name:'E2E Guest',phone:'+971500001111',notes:'less spicy',
  area:'Creek Harbour',building:'Tower 1',floor:'3',unit:'302'},'首单后资料接口返回已存资料');

/* 2) 二次下单不带联系字段 → 服务端兜底补齐，订单落库值=已存资料
   （顾客端订单输出按隐私最小化不含联系字段，故断言落库行） */
r=await call('/api/commerce/orders',{...base,key:crypto.randomUUID(),fulfil:'delivery'});
assert.equal(r.status,201,JSON.stringify(r.data));
const row2=db.prepare('SELECT contact_name,phone,address,notes FROM guest_orders WHERE id=?').get(r.data.order.id);
assert.equal(row2.contact_name,'E2E Guest','兜底姓名');
assert.equal(row2.phone,'+971500001111','兜底电话');
assert.equal(row2.address,'Creek Harbour · Tower 1 · 3 · 302','兜底地址');
/* 备注不兜底：v101 既有口径「备注清空随提交更新」优先，空备注即清空偏好。 */

/* 3) 全空 profile POST 不得抹掉已存联系字段（偏好/同意仍可改） */
p=await call('/api/commerce/profile',{marketing_consent:false,notes:'',contact_name:'',phone:'',
 address:{area:'',building:'',floor:'',unit:''}});
assert.equal(p.status,200);
assert.equal(p.data.profile.contact_name,'E2E Guest','空保存不抹姓名');
assert.equal(p.data.profile.phone,'+971500001111','空保存不抹电话');
assert.equal(p.data.profile.address.area,'Creek Harbour','空保存不抹地址');

/* 4) clear_profile 后清空；无字段下单恢复 invalid_order */
p=await call('/api/commerce/profile',{clear_profile:true});
assert.equal(p.data.profile.contact_name,'');
assert.equal(p.data.profile.phone,'');
r=await call('/api/commerce/orders',{...base,key:crypto.randomUUID(),fulfil:'delivery'});
assert.equal(r.status,400,'清空后无字段下单仍被校验拦下');
assert.equal(r.data.error,'invalid_order');

/* 6) 客户端接线 */
const dining=fs.readFileSync('dist/client/dining.js','utf8');
assert.ok(dining.includes('S.contact={name:x.name'),'dining.js 下单成功后同步资料快照');
const app=fs.readFileSync('dist/client/app.js','utf8');
assert.ok(app.includes('profileLoadedFor'),'app.js 跟踪资料快照新鲜度');
assert.ok(app.includes("page==='member'||page==='checkout'"),'app.js 进账户/结账页刷新资料');
const opsUi=fs.readFileSync('dist/client/operations-ui.js','utf8');
assert.ok(opsUi.includes("delivery:'W'"),'operations-ui 外卖字母 W');
const settle=fs.readFileSync('dist/client/settlement.js','utf8');
assert.ok(settle.includes("delivery:'W'"),'settlement 外卖字母 W');
console.log('v103 guest profile e2e ok');
