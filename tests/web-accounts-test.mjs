// 网页账户（用户名+密码）测试：注册/登录/角色分配/停用/注册开关/密码哈希。
// 站点与账户均为虚构值，不访问网络。仅本地行为自查，不代表线上验收。
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {webApi,hashPassword,verifyPassword,webAccountActive} from '../dist/server/web-accounts.js';
import {guestSession} from '../dist/server/guest-access.js';
import {staffSession} from '../dist/server/staff.js';
const db=new DatabaseSync(':memory:');for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
const e={DB,WEB_REGISTRATION_OPEN:'1'}; /* v106：注册默认改由部署环境变量决定；本文件模拟 dev（显式开放）。无此变量的生产口径（默认关闭）在 v106-security-test.mjs 覆盖。 */
const SITE='https://web.example.test';
const ctx={json:(x,s=200,headers={})=>Response.json(x,{status:s,headers}),bad:(x,s=400)=>Response.json({error:x},{status:s}),SITE};
const sha=async s=>{const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));return Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('')};
async function call(path,body,cookie=''){
 const r=await webApi(new Request(SITE+path,{method:body===undefined?'GET':'POST',headers:{origin:SITE,cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),e,ctx);
 const cookies=r.headers.getSetCookie?r.headers.getSetCookie():[r.headers.get('set-cookie')].filter(Boolean);
 return {status:r.status,data:await r.json(),cookies,
  guest:cookies.find(c=>c.startsWith('hp_tg='))?.split(';')[0]||'',
  staff:cookies.find(c=>c.startsWith('hp_staff_session='))?.split(';')[0]||''};
}
const reqWith=cookie=>new Request(SITE+'/',{headers:{cookie}});

// 密码哈希：加盐 PBKDF2、可验、错密码拒绝、两次哈希不同（随机盐）
const h1=await hashPassword('secret-1'),h2=await hashPassword('secret-1');
assert.match(h1,/^pbkdf2\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);assert.notEqual(h1,h2);
assert.equal(await verifyPassword('secret-1',h1),true);assert.equal(await verifyPassword('secret-2',h1),false);

// 注册：成功即登录（顾客会话可用），默认普通用户
assert.equal((await call('/api/web/config',undefined)).data.registrationOpen,true,'环境变量显式开放时可注册（v106）');
assert.equal((await call('/api/web/register',{username:'ab',password:'secret-1'})).status,400,'用户名过短');
assert.equal((await call('/api/web/register',{username:'bad name!',password:'secret-1'})).status,400,'用户名非法字符');
assert.equal((await call('/api/web/register',{username:'alice01',password:'123'})).status,400,'密码过短');
const reg=await call('/api/web/register',{username:'Alice01',password:'secret-1'});
assert.equal(reg.status,201);assert.equal(reg.data.user.kind,'web');assert.equal(reg.data.user.username,'Alice01');assert.equal(reg.data.staff,null,'默认无员工角色');
assert.ok(reg.guest.startsWith('hp_tg='));
const stored=db.prepare('SELECT * FROM web_accounts WHERE username_key=?').get('alice01');
assert.ok(stored&&stored.password_hash.startsWith('pbkdf2$')&&!stored.password_hash.includes('secret-1'),'密码只存哈希');
assert.equal(JSON.stringify(reg.data).includes(stored.password_hash),false,'响应不含哈希');
const who=await guestSession(reqWith(reg.guest),e);assert.equal(who.id,'web:'+stored.id,'顾客会话识别网页账户');
assert.equal(await webAccountActive(e,who.id),true);
assert.equal((await call('/api/web/register',{username:'ALICE01',password:'secret-9'})).status,409,'用户名大小写不敏感唯一');

// 登录：错密码 401，对密码 200
assert.equal((await call('/api/web/login',{username:'alice01',password:'nope-nope'})).status,401);
assert.equal((await call('/api/web/login',{username:'ghost99',password:'secret-1'})).status,401,'不存在同口径');
const login=await call('/api/web/login',{username:'alice01',password:'secret-1'});
assert.equal(login.status,200);assert.equal(login.data.staff,null);

// 管理端门禁：无员工会话 401；非全权员工 403
assert.equal((await call('/api/web/admin/accounts',undefined)).status,401);
const mkStaff=async(id,role)=>{const t=(id==='777'?'ab':'cd').repeat(32);db.prepare('INSERT OR REPLACE INTO staff_members(user_id,role,enabled,label,telegram_name,telegram_username,added_by,created_at,updated_at) VALUES (?,?,1,?,\'\',\'\',\'self\',0,0)').run(id,role,'T'+id);
 db.prepare('INSERT INTO staff_sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,0)').run(await sha(t),id,Date.now()+3600000);return 'hp_staff_session='+t};
const waiterCookie=await mkStaff('777','waiter');
assert.equal((await call('/api/web/admin/accounts',undefined,waiterCookie)).status,403,'服务员不可管理网页账户');
const ownerCookie=await mkStaff('888','owner');

// 管理员：列表（不含哈希）、分配角色 → 该账户登录即带员工会话
const list=await call('/api/web/admin/accounts',undefined,ownerCookie);
assert.equal(list.status,200);assert.equal(list.data.accounts.length,1);assert.equal(list.data.accounts[0].staffRole,null);
assert.equal(JSON.stringify(list.data).includes('pbkdf2'),false,'列表不含哈希');
assert.equal((await call('/api/web/admin/role',{id:stored.id,role:'waiter'},ownerCookie)).status,200);
const staffLogin=await call('/api/web/login',{username:'alice01',password:'secret-1'});
assert.equal(staffLogin.data.staff.role,'waiter');assert.ok(staffLogin.staff.startsWith('hp_staff_session='));
const staffWho=await staffSession(reqWith(staffLogin.staff),e);assert.equal(staffWho.role,'waiter');assert.equal(staffWho.id,'web:'+stored.id,'员工会话识别网页账户');
// 改回普通用户 → 员工会话作废、不再签发
assert.equal((await call('/api/web/admin/role',{id:stored.id,role:null},ownerCookie)).status,200);
assert.equal(await staffSession(reqWith(staffLogin.staff),e),null,'改角色后旧员工会话失效');
assert.equal((await call('/api/web/login',{username:'alice01',password:'secret-1'})).data.staff,null);

// 关闭注册：新注册拒绝、老账户仍可登录
assert.equal((await call('/api/web/admin/registration',{open:false},ownerCookie)).status,200);
assert.equal((await call('/api/web/config',undefined)).data.registrationOpen,false);
assert.equal((await call('/api/web/register',{username:'bob2027',password:'secret-2'})).status,403,'关闭后拒绝新注册');
assert.equal((await call('/api/web/login',{username:'alice01',password:'secret-1'})).status,200,'老账户仍可登录');
assert.equal((await call('/api/web/admin/registration',{open:true},ownerCookie)).status,200);
assert.equal((await call('/api/web/register',{username:'bob2027',password:'secret-2'})).status,201,'重开后可注册');

// 停用：登录被拒、现有顾客会话失效（webAccountActive=false 且会话行已删）
const bob=db.prepare('SELECT * FROM web_accounts WHERE username_key=?').get('bob2027');
const bobLogin=await call('/api/web/login',{username:'bob2027',password:'secret-2'});assert.ok(bobLogin.guest);
assert.equal((await call('/api/web/admin/enabled',{id:bob.id,enabled:false},ownerCookie)).status,200);
assert.equal((await call('/api/web/login',{username:'bob2027',password:'secret-2'})).status,403,'停用后登录被拒');
assert.equal(await webAccountActive(e,'web:'+bob.id),false);
assert.equal(await guestSession(reqWith(bobLogin.guest),e)?.id,undefined,'停用删除顾客会话行');
// 启用恢复
assert.equal((await call('/api/web/admin/enabled',{id:bob.id,enabled:true},ownerCookie)).status,200);
assert.equal((await call('/api/web/login',{username:'bob2027',password:'secret-2'})).status,200);

// 登出：两类会话 Cookie 均清
const out=await call('/api/web/logout',{},login.guest);assert.equal(out.status,200);
assert.ok(out.cookies.some(c=>c.startsWith('hp_tg=;'))&&out.cookies.some(c=>c.startsWith('hp_staff_session=;')));

// v98 缺陷1：无请求体 POST logout（浏览器 logout() 的真实形态：fetch POST 无 body）
// 必须到达处理函数并注销会话——旧实现先 r.json() 解析空体必抛错、400 且会话不注销。
const rawPost=async(path,{body,cookie=''}={})=>{
 const r=await webApi(new Request(SITE+path,{method:'POST',headers:{origin:SITE,cookie,...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body})}),e,ctx);
 const cookies=r.headers.getSetCookie?r.headers.getSetCookie():[r.headers.get('set-cookie')].filter(Boolean);
 return {status:r.status,data:await r.json().catch(()=>null),cookies};
};
const login2=await call('/api/web/login',{username:'alice01',password:'secret-1'});assert.equal(login2.status,200);
const outBare=await rawPost('/api/web/logout',{cookie:login2.guest});
assert.equal(outBare.status,200,'无体 logout 应 200（旧行为 400 invalid_request）');
assert.equal(outBare.data.ok,true);
assert.ok(outBare.cookies.some(c=>c.startsWith('hp_tg=;')),'无体 logout 清顾客 Cookie');
assert.equal(await guestSession(reqWith(login2.guest),e),null,'无体 logout 后旧会话已注销');
// 非空非法 JSON 仍 400 invalid_request；空体到达各接口自身的参数校验（不放松校验）
const badJson=await rawPost('/api/web/login',{body:'{oops'});
assert.equal(badJson.status,400);assert.equal(badJson.data.error,'invalid_request','非法 JSON 仍拒绝');
const emptyReg=await rawPost('/api/web/register');
assert.equal(emptyReg.status,400);assert.equal(emptyReg.data.error,'invalid_username','空体应到达 register 参数校验而非 invalid_request');
const emptyLogin=await rawPost('/api/web/login');
assert.equal(emptyLogin.status,401);assert.equal(emptyLogin.data.error,'invalid_credentials','空体 login 走凭据校验');
const emptySwitch=await rawPost('/api/web/admin/registration',{body:'{}',cookie:ownerCookie});
assert.equal(emptySwitch.status,400);assert.equal(emptySwitch.data.error,'invalid_request','registration 的 open 必须 boolean 校验保留');

console.log('web-accounts: ok');
