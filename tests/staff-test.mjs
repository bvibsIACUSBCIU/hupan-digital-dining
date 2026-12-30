// 员工身份测试：Telegram 登录组件验签登录、角色权限、多个老板、停用与改角色即撤销会话。
// 站点、令牌、用户均为虚构值，不访问网络。
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {staffApi,staffSession,mayOpenStaff,permitted} from '../dist/server/staff.js';
import {marketing} from '../dist/server/marketing.js';
const db=new DatabaseSync(':memory:');for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
const TOKEN='123456:TEST-TOKEN-NOT-REAL';
const e={DB,TELEGRAM_BOT_TOKEN:TOKEN,TELEGRAM_CHANNEL:'@HUPANDDUBAI',TELEGRAM_BOT_USERNAME:'hupan976bot'};
const SITE='https://staff.example.test';
const tg=async(e,m,b)=>m==='getChatMember'?{status:b.user_id===10?'creator':b.user_id===11?'administrator':'member'}:true;
const ctx={json:(x,s=200,headers={})=>Response.json(x,{status:s,headers}),bad:(x,s=400)=>Response.json({error:x},{status:s}),SITE,tg};
const enc=new TextEncoder(),hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const mac=async(key,msg)=>new Uint8Array(await crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']),enc.encode(msg)));
async function widget(id,name='Staff',extra={}){
  const f={id:String(id),first_name:name,auth_date:String(Math.floor(Date.now()/1000)),...extra};
  const canonical=Object.keys(f).sort().map(k=>k+'='+f[k]).join('\n');
  return {...f,hash:hex(await mac(await crypto.subtle.digest('SHA-256',enc.encode(TOKEN)),canonical))};
}
async function call(path,body,cookie='',origin=SITE){const r=await staffApi(new Request(SITE+'/api/staff/'+path,{method:body===undefined?'GET':'POST',headers:{origin,cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),e,ctx);return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],raw:r.headers.get('set-cookie')}}
const login=async(id,name,extra)=>call('widget',{widget:await widget(id,name,extra)});

// 认领老板：只有官方频道创建者，且尚无老板时
assert.equal(await mayOpenStaff(e,tg,11),false,'频道管理员不能认领');
assert.equal(await mayOpenStaff(e,tg,10),true,'频道创建者可以认领');
assert.equal((await call('me')).status,401);
assert.equal((await call('challenge',{})).status,401,'未登录不暴露接口');
assert.equal((await call('poll',{})).status,401,'未登录不暴露接口');
assert.equal((await login(10,'Owner',{hash:'0'.repeat(64)})).status,401,'签名错误');
assert.equal((await login(11,'Admin')).status,403,'非员工不能登录');
assert.equal((await call('widget',{widget:await widget(10,'Owner')},'','https://evil.example')).status,403,'来源不符');
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staff_members").get().n,0,'未通过验证前不建档');
const s=await login(10,'Owner');assert.equal(s.status,200);assert.equal(s.data.role,'owner');
assert.match(s.raw,/^hp_staff_session=[0-9a-f]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=43200$/);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staff_sessions").get().n,1);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staff_access_log WHERE action='bootstrap_owner'").get().n,1);
assert.equal((await call('challenge',{},s.cookie)).status,404,'旧的链接批准接口已移除');
assert.equal((await call('poll',{},s.cookie)).status,404,'旧的轮询接口已移除');

// v80（Beta 2026-12-31 再定版）：老板与店长完全同级——老板可直接经 API 创建店长
//（v78 的「老板不可管理员工」403 断言已改写）；后续管理员动作由店长会话执行。
assert.equal((await call('members',{id:'2',role:'manager',label:'Manager'},s.cookie)).status,200,'老板可管理员工（v80 同级）');
const a=await login(2,'Manager');assert.equal(a.status,200);assert.equal(a.data.role,'manager');

// 已有老板后，频道创建者也不能再自行认领；普通员工表外账号一律拒绝
assert.equal(await mayOpenStaff(e,tg,10),true,'已在员工表内');
assert.equal(await mayOpenStaff(e,tg,12),false);
assert.equal((await login(12,'Stranger')).status,403);
assert.equal((await login('abc','Bad')).status,401,'非法用户');

// 权限清单
const m=await call('me',undefined,s.cookie);assert.equal(m.data.staff.role,'owner');
const FULL=['operations','manage_orders','manage_reservations','financial_view','refund','alerts','marketing','staff','menu','settings','crm','loyalty','knowledge','knowledge_publish','cancel_approve','reports'];
assert.deepEqual(m.data.permissions,FULL,'老板能力集=全权（v80 定版，与店长完全相同）');
assert.equal(permitted(m.data.staff,'refund'),true,'老板可退款（v80 同级）');
const FRONT=['operations','manage_orders','manage_reservations','financial_view','alerts','menu','crm','loyalty'];
const expect={owner:FULL,manager:FULL,cashier_waiter:FRONT,waiter:FRONT,cashier:FRONT,
 kitchen:['kitchen','menu_soldout','alerts'],marketing:['marketing','knowledge_draft','loyalty','menu_view','alerts']};
/* v80：owner/manager 可经 API 由全权账号创建（同级互管），能力集纯函数核对；
   全部岗位都走完整 API 创建→登录→停用流程。 */
import {effectiveCapabilities} from '../dist/server/staff.js';
for(const role of ['owner','manager'])assert.deepEqual(effectiveCapabilities({role}),expect[role],role+' 能力集');
for(const [role,list] of Object.entries(expect)){
  assert.equal((await call('members',{id:'900',role,label:'TEST '+role},a.cookie)).status,200,role);
  const t=await login(900,'TEST');assert.equal(t.status,200);assert.equal(t.data.role,role);
  const me=await call('me',undefined,t.cookie);assert.deepEqual(me.data.permissions,list,role);
  assert.equal((await call('members',undefined,t.cookie)).status,['owner','manager'].includes(role)?200:403,role+' 管理员工的权限');
  assert.equal(permitted({role},'refund'),['owner','manager'].includes(role),role+' 退款权限（v80：老板/店长同级）');
  assert.equal((await call('disable',{id:'900'},a.cookie)).status,200);
  assert.equal((await call('me',undefined,t.cookie)).status,401,role+' 停用后会话失效');
}
assert.equal((await call('members',{id:'901',role:'boss',label:'x'},a.cookie)).status,400,'未知角色');
assert.equal((await call('members',{id:'2',role:'waiter',label:'x'},a.cookie)).status,400,'不能改自己');
assert.equal((await call('members',{id:'902',role:'waiter',label:''},a.cookie)).status,400,'缺少名称');
assert.equal((await call('members',{id:'0',role:'waiter',label:'x'},a.cookie)).status,400,'非法账号');

// 厨房与营销互不可见
const k=await call('members',{id:'20',role:'kitchen',label:'Cook'},a.cookie);assert.equal(k.status,200);
const ks=await login(20,'Cook');assert.equal(ks.data.role,'kitchen');
let r=await marketing(new Request(SITE+'/api/marketing/status',{headers:{cookie:ks.cookie}}),e,{...ctx,staffSession});assert.equal(r.status,403);
const mk=await call('members',{id:'21',role:'marketing',label:'Marketer'},a.cookie);
const ms=await login(21,'Marketer');assert.equal(ms.data.role,'marketing');
r=await marketing(new Request(SITE+'/api/marketing/status',{headers:{cookie:ms.cookie}}),e,{...ctx,staffSession});assert.equal(r.status,200);
async function marketingCall(path,body,tg=ctx.tg){
  const r=await marketing(new Request(SITE+path,{method:body===undefined?'GET':'POST',headers:{cookie:ms.cookie,origin:SITE,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),e,{...ctx,staffSession,tg});
  return{status:r.status,data:await r.json()};
}
const campaign=await marketingCall('/api/marketing/campaigns',{title:'TEST campaign',body:'TEST copy',image:'venue/001.webp',target:'menu'});
assert.equal(campaign.status,201,'marketing staff can save a campaign draft');
assert.equal((await marketingCall('/api/marketing/campaigns',{id:campaign.data.id,title:'TEST revised',body:'TEST revised copy',image:'menu/061.webp',target:'reserve'})).status,200,'marketing staff can edit a draft');
const revised=db.prepare('SELECT * FROM campaigns WHERE id=?').get(campaign.data.id);
assert.equal(revised.title,'TEST revised');assert.equal(revised.body,'TEST revised copy');assert.equal(revised.image,'menu/061.webp');assert.equal(revised.target,'reserve');
assert.equal((await marketingCall('/api/marketing/campaigns',{title:'TEST bad image',body:'TEST copy',image:'real-terrace.jpg',target:'home'})).status,400,'campaigns cannot use unavailable legacy image files');
db.prepare("UPDATE campaigns SET status='published' WHERE id=?").run(campaign.data.id);
assert.equal((await marketingCall('/api/marketing/campaigns',{id:campaign.data.id,title:'TEST revised again',body:'TEST copy',image:'',target:'home'})).status,409,'only drafts can be edited');
const legacyId=crypto.randomUUID();db.prepare("INSERT INTO campaigns(id,title,body,image,target,created_at) VALUES (?,?,?,?,?,?)").run(legacyId,'TEST legacy image','TEST copy','real-terrace.jpg','home',Date.now());
const readyTg=async(e,method)=>method==='getMe'?{id:99,has_main_web_app:true}:method==='getChat'?{type:'channel',title:'TEST channel'}:method==='getChatMember'?{status:'administrator',can_post_messages:true,can_edit_messages:true}:null;
const stalePublish=await marketingCall('/api/marketing/publish',{id:legacyId,confirm:true},readyTg);
assert.equal(stalePublish.status,409);assert.equal(stalePublish.data.error,'campaign_image_unavailable');
assert.equal(db.prepare('SELECT status FROM campaigns WHERE id=?').get(legacyId).status,'draft','unavailable legacy media remains editable and is not sent');

// 改角色后旧会话作废
const w0=await call('members',{id:'30',role:'waiter',label:'Waiter'},a.cookie);
const w=await login(30,'Waiter');assert.equal(w.data.role,'waiter');
assert.equal((await call('members',{id:'30',role:'cashier',label:'Cashier'},a.cookie)).status,200);
assert.equal((await call('me',undefined,w.cookie)).status,401,'改角色后须重新登录');
const w2=await login(30,'Cashier');assert.equal(w2.data.role,'cashier');

// v80：老板/店长同级互管——店长可创建/停用另一位老板（仍有其他全权账号时）；
// 「最后一个全权账号」保护由 API 409 + DB 触发器（0048）双层兜底，触发器验证在本文件末尾。
assert.equal((await call('members',{id:'40',role:'owner',label:'Second owner'},a.cookie)).status,200,'店长可创建老板（v80 同级）');
assert.equal((await call('disable',{id:'40'},a.cookie)).status,200,'店长可停用另一位老板（仍有全权账号）');
assert.equal((await call('disable',{id:'2'},a.cookie)).status,400,'不能停用自己');
assert.equal((await call('disable',{id:'999'},a.cookie)).status,404);
assert.equal((await call('members',{id:'41',role:'waiter',label:'Temp'},a.cookie)).status,200);
assert.equal((await call('disable',{id:'41'},a.cookie)).status,200);
assert.equal((await call('disable',{id:'41'},a.cookie)).status,404,'已停用');

// 停用员工立即撤销其全部会话
const c1=await login(20,'Cook'),c2=await login(20,'Cook');
assert.equal((await call('me',undefined,c1.cookie)).status,200);assert.equal((await call('me',undefined,c2.cookie)).status,200);
assert.equal((await call('disable',{id:'20'},a.cookie)).status,200);
assert.equal((await call('me',undefined,c1.cookie)).status,401);assert.equal((await call('me',undefined,c2.cookie)).status,401);
assert.equal((await login(20,'Cook')).status,403,'停用后不能登录');
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staff_sessions WHERE user_id='20'").get().n,0);
const members=await call('members',undefined,a.cookie);assert.ok(members.data.members.length>=4);assert.ok(members.data.logs.length>0);
assert.equal((await call('members',undefined,s.cookie)).status,200,'老板可查看员工名单（v80 同权）');

// 登出
assert.equal((await call('logout',{},a.cookie)).status,200);assert.equal((await call('me',undefined,a.cookie)).status,401);
assert.match((await call('logout',{})).raw,/^hp_staff_session=; .*Max-Age=0$/);
assert.equal(await staffSession(new Request(SITE+'/api/staff/me',{headers:{cookie:'hp_staff_session='+'a'.repeat(64)}}),e),null,'伪造令牌');

// v80 不变量（迁移 0048 触发器 keep_full_authority）：此刻启用的全权账号只剩老板 '10'
// 与店长 '2'。先把店长直改普通角色（允许：老板仍在位），再把老板转店长（仍是全权，
// 互转放行）；此后 '10' 是唯一全权账号，停用/降级都应被触发器原子阻止。
db.prepare("UPDATE staff_members SET role='waiter' WHERE user_id='2'").run();
db.prepare("UPDATE staff_members SET role='manager' WHERE user_id='10'").run();
assert.equal(db.prepare("SELECT role FROM staff_members WHERE user_id='10'").get().role,'manager','唯一全权账号老板转店长放行（v80 互转）');
let lastFullBlocked=false;try{db.prepare("UPDATE staff_members SET enabled=0 WHERE user_id='10'").run()}catch{lastFullBlocked=true}
assert.ok(lastFullBlocked,'DB 触发器阻止停用最后一个全权账号');
let lastFullDemoteBlocked=false;try{db.prepare("UPDATE staff_members SET role='waiter' WHERE user_id='10'").run()}catch{lastFullDemoteBlocked=true}
assert.ok(lastFullDemoteBlocked,'DB 触发器阻止降级最后一个全权账号');
assert.equal(db.prepare("SELECT enabled FROM staff_members WHERE user_id='10'").get().enabled,1,'最后全权账号仍启用');
console.log('PASS staff: widget signature login; creator-only one-time owner bootstrap; v80 roles (owner/manager equal full authority); refunds owner/manager; last-full-authority DB protection; role change and disable revoke all sessions; logout.');
