// Worker 入口测试：路由、Telegram 登录与会话、来源校验、机器人回调、请求编号、安全响应头、限流、日志脱敏。
// 所有外部调用（机器人、静态资源）均为本地模拟，不访问网络；站点、令牌、用户均为虚构值。
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
import {allow,pruneRateLimits} from '../dist/server/platform.js';

const realNow=Date.now,realLog=console.log,realError=console.error,realFetch=globalThis.fetch;
const FIXED=Date.now();Date.now=()=>FIXED;
const logs=[],calls=[];
console.log=(...a)=>logs.push(['log',...a]);console.error=(...a)=>logs.push(['error',...a]);
globalThis.fetch=async(url,init={})=>{
  calls.push({url:String(url),init});
  const m=String(url).match(/api\.telegram\.org\/bot[^/]+\/(\w+)$/);if(!m)return new Response('{}',{status:404});
  const method=m[1];
  if(method==='getMe')return Response.json({ok:true,result:{id:1,username:'testbot',has_main_web_app:true}});
  if(method==='getChatMember')return Response.json({ok:true,result:{status:'member'}});
  if(method==='sendMessage')return Response.json({ok:true,result:{message_id:calls.length}});
  if(method==='getWebhookInfo')return Response.json({ok:true,result:{url:'',pending_update_count:0}});
  return Response.json({ok:true,result:true});
};

const SITE='https://staging.example.test',TOKEN='123456:TEST-TOKEN-NOT-REAL',WEBHOOK_SECRET='test-webhook-secret',SETUP_SECRET='test-setup-secret';
const IP='203.0.113.10',PHONE='0500000000',NAME='TEST only';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const enc=new TextEncoder();
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const mac=async(key,msg)=>new Uint8Array(await crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',typeof key==='string'?enc.encode(key):key,{name:'HMAC',hash:'SHA-256'},false,['sign']),enc.encode(msg)));
// 浏览器 Telegram 登录组件：hash = HMAC_SHA256(按字段名排序的字符串, SHA256(bot_token))。
async function widget(user,authDate=Math.floor(FIXED/1000),extra={}){
  const fields={id:String(user.id),first_name:user.first_name||'',last_name:user.last_name||'',username:user.username||'',auth_date:String(authDate),...extra};
  const canonical=Object.keys(fields).filter(k=>fields[k]!=='').sort().map(k=>k+'='+fields[k]).join('\n');
  const key=await crypto.subtle.digest('SHA-256',enc.encode(TOKEN));
  return {...fields,hash:hex(await mac(key,canonical))};
}
async function initData(user,authDate=Math.floor(FIXED/1000),extra=[]){
  const params=[['auth_date',String(authDate)],['query_id','AAH_test'],['user',JSON.stringify(user)],...extra];
  const canonical=params.slice().sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
  return new URLSearchParams([...params,['hash',hex(await mac(await mac('WebAppData',TOKEN),canonical))]]).toString();
}
function makeEnv(over={}){
  const db=new DatabaseSync(':memory:');
  for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
  const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
  const ASSETS={fetch:async()=>new Response('<!doctype html><html lang="en"><body>Hu Pan</body></html>',{headers:{'content-type':'text/html; charset=utf-8'}})};
  return {db,env:{DB,ASSETS,SITE,TELEGRAM_BOT_TOKEN:TOKEN,TELEGRAM_BOT_USERNAME:'testbot',TELEGRAM_WEBHOOK_SECRET:WEBHOOK_SECRET,TELEGRAM_SETUP_SECRET:SETUP_SECRET,...over}};
}
async function call(env,path,{method='GET',body,origin=SITE,cookie,ip=IP,headers={}}={}){
  const h={'cf-connecting-ip':ip,...headers};if(origin)h.origin=origin;if(cookie)h.cookie=cookie;if(body!==undefined)h['content-type']='application/json';
  const r=new Request(SITE+path,{method,headers:h,...(body===undefined?{}:{body:typeof body==='string'?body:JSON.stringify(body)})});
  return worker.fetch(r,env);
}
const data=async res=>({status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0],raw:res.headers.get('set-cookie')});
const user={id:100,first_name:'Test',last_name:'User',username:'testuser'};

try{
  // Telegram private codes are single-use and portal-specific. Never log the actual codes.
  {
    const {db,env}=makeEnv();
    const issue=async (id,text)=>{
      const r=await call(env,'/api/telegram/webhook',{method:'POST',origin:null,headers:{'x-telegram-bot-api-secret-token':WEBHOOK_SECRET},
        body:{message:{chat:{id,type:'private'},from:{id,first_name:'Test'},text}}});
      assert.equal(r.status,200);
      const message=JSON.parse(calls.at(-1).init.body);
      return message.text.match(/<code>([A-Z0-9]{12})<\/code>/)?.[1];
    };
    const redeem=(code,staff=false)=>call(env,staff?'/api/staff/widget':'/api/telegram/login',{method:'POST',body:{code}});
    db.exec("INSERT INTO staff_members(user_id,role,enabled,label,telegram_name,telegram_username,added_by,created_at,updated_at) VALUES('44','owner',1,'Owner','','','44',0,0)");
    assert.equal(await issue(33,'/stafflogin'),undefined);
    const old=await issue(33,'/login'),guest=await issue(33,'/start web_login');
    assert.ok(guest&&old);
    assert.equal((await redeem(old)).status,401);
    assert.equal((await redeem(guest,true)).status,401);
    const rr=await Promise.all([redeem(guest),redeem(guest)]);
    assert.deepEqual(rr.map(x=>x.status).sort(),[200,401]);
    const g=await data(rr.find(x=>x.ok));
    assert.equal(g.data.user.id,'33');assert.match(g.cookie,/^hp_tg=/);
    const staffCode=await issue(44,'/start staff_login');
    assert.ok(staffCode);
    assert.equal((await redeem(staffCode)).status,401);
    const staff=await data(await redeem(staffCode,true));
    assert.equal(staff.data.role,'owner');assert.match(staff.cookie,/^hp_staff_session=/);
    assert.equal((await redeem(staffCode,true)).status,401);
    const expired=await issue(44,'/stafflogin');
    db.exec('UPDATE telegram_login_codes SET expires_at=0');
    assert.equal((await redeem(expired,true)).status,401);
    db.exec("INSERT INTO staff_members(user_id,role,enabled,label,telegram_name,telegram_username,added_by,created_at,updated_at) VALUES('55','manager',1,'Manager','','','44',0,0)");
    const revoked=await issue(55,'/stafflogin');
    db.exec('UPDATE staff_members SET enabled=0 WHERE user_id=55');
    assert.equal((await redeem(revoked,true)).status,403);
    assert.ok(!JSON.stringify(logs).includes(guest));
  }
  // 1 站点未配置
  let {env}=makeEnv({SITE:undefined});
  let r=await call(env,'/api/telegram/config');
  assert.equal(r.status,503);assert.equal((await r.json()).error,'site_not_configured');assert.ok(UUID.test(r.headers.get('x-request-id')));

  let db;({env,db}=makeEnv());
  // 2 配置与初始会话
  let x=await data(await call(env,'/api/telegram/config'));
  assert.deepEqual(x.data,{configured:true,username:'testbot',botId:'123456',channel:null});
  assert.deepEqual((await data(await call(env,'/api/telegram/session'))).data,{user:null});

  // 3 登录：来源、签名、时效、重复键
  assert.equal((await data(await call(env,'/api/telegram/login',{method:'POST',origin:'https://evil.example',body:{initData:await initData(user)}}))).data.error,'origin');
  assert.equal((await data(await call(env,'/api/telegram/login',{method:'POST',body:{initData:'user=%7B%7D&auth_date=1&hash=00'}}))).status,401);
  assert.equal((await data(await call(env,'/api/telegram/login',{method:'POST',body:{initData:await initData(user,Math.floor(FIXED/1000)-301)}}))).status,401,'过期');
  assert.equal((await data(await call(env,'/api/telegram/login',{method:'POST',body:{initData:await initData(user,Math.floor(FIXED/1000)+61)}}))).status,401,'未来时间');
  assert.equal((await data(await call(env,'/api/telegram/login',{method:'POST',body:{initData:await initData(user,Math.floor(FIXED/1000),[['user','{}']])}}))).status,401,'重复键');
  assert.equal((await data(await call(env,'/api/telegram/login',{method:'POST',body:{initData:await initData({id:-1})}}))).status,401,'非法用户');
  const ok=await data(await call(env,'/api/telegram/login',{method:'POST',body:{initData:await initData(user)}}));
  assert.equal(ok.status,200);assert.deepEqual(ok.data.user,{id:'100',name:'Test User',username:'testuser'});
  assert.match(ok.raw,/^hp_tg=[0-9a-f]{64}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800$/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_sessions').get().n,1,'会话只存哈希');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_accounts').get().n,1);

  // 4 会话：有效、伪造、登出后服务端撤销
  assert.equal((await data(await call(env,'/api/telegram/session',{cookie:ok.cookie}))).data.user.id,'100');
  const forged=ok.cookie.slice(5,-1)+(ok.cookie.endsWith('a')?'b':'a');
  assert.equal((await data(await call(env,'/api/telegram/session',{cookie:'hp_tg='+forged}))).data.user,null,'令牌被改');
  assert.equal((await data(await call(env,'/api/telegram/session',{cookie:'hp_tg='+Buffer.from('{"id":"999","exp":9999999999}').toString('base64url')}))).data.user,null,'伪造载荷');
  assert.equal((await data(await call(env,'/api/telegram/session',{cookie:'hp_tg='+ok.cookie.slice(5)+ok.cookie.slice(5)}))).data.user,null,'多余段');
  assert.equal((await data(await call(env,'/api/commerce/my'))).status,401);
  assert.equal((await data(await call(env,'/api/commerce/my',{cookie:ok.cookie}))).status,200);
  const out=await data(await call(env,'/api/telegram/logout',{method:'POST',cookie:ok.cookie}));
  assert.equal(out.status,200);assert.match(out.raw,/^hp_tg=; .*Max-Age=0$/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_sessions').get().n,0,'登出应删除服务端会话');
  assert.equal((await data(await call(env,'/api/telegram/session',{cookie:ok.cookie}))).data.user,null,'登出后旧令牌失效');

  // 4b 浏览器登录组件：签名、时效、字段白名单；同一 Telegram 账号沿用同一档案
  const w=await data(await call(env,'/api/telegram/login',{method:'POST',body:{widget:await widget(user)}}));
  assert.equal(w.status,200);assert.deepEqual(w.data.user,{id:'100',name:'Test User',username:'testuser'});
  assert.match(w.raw,/^hp_tg=[0-9a-f]{64}; .*Max-Age=604800$/);
  const sessionCookie=w.cookie;
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_accounts').get().n,1,'同一账号不重复建档');
  const login=async(body,origin)=>data(await call(env,'/api/telegram/login',{method:'POST',body,...(origin?{origin}:{})}));
  assert.equal((await login({widget:{...await widget(user),hash:'0'.repeat(64)}})).status,401,'签名错误');
  assert.equal((await login({widget:await widget(user,Math.floor(FIXED/1000)-301)})).status,401,'过期');
  assert.equal((await login({widget:await widget(user,Math.floor(FIXED/1000)+61)})).status,401,'未来时间');
  assert.equal((await login({widget:await widget(user,Math.floor(FIXED/1000),{role:'owner'})})).status,401,'多余字段');
  assert.equal((await login({widget:await widget({id:'abc'})})).status,401,'非法用户');
  assert.equal((await login({widget:await widget({id:101,first_name:'Other'})})).status,200,'其他账号');
  assert.equal((await login({})).status,401,'缺少凭据');
  assert.equal((await login({widget:await widget(user)},'https://evil.example')).data.error,'origin');
  assert.equal((await data(await call(env,'/api/telegram/session',{cookie:sessionCookie}))).data.user.id,'100','其他账号登录不影响本会话');

  // 5 下单经入口：响应与日志不含联系方式
  const order=key=>({sid:crypto.randomUUID(),key,source:'web',pay:'cash',fulfil:'pickup',name:NAME,phone:PHONE,date:new Date(FIXED+28*3600000).toISOString().slice(0,10),time:'19:30',note:'',expected_total_fils:38800,items:[{id:'m26-001',qty:1,price:1}],acceptTrial:true});
  const first=await call(env,'/api/commerce/orders',{method:'POST',cookie:sessionCookie,body:order(crypto.randomUUID())});
  const firstText=await first.text();
  assert.equal(first.status,201);assert.ok(!firstText.includes(PHONE)&&!firstText.includes(NAME),'响应不应含姓名电话');
  assert.equal(first.headers.get('cache-control'),'no-store');assert.ok(UUID.test(first.headers.get('x-request-id')));
  assert.equal((await call(env,'/api/commerce/orders',{method:'POST',cookie:sessionCookie,body:{...order(crypto.randomUUID()),expected_total_fils:1}})).status,409,'不接受过时的价格');

  // 6 每账号限流：每分钟 10 单
  let created=1,limited=null;
  for(let i=0;i<12&&!limited;i++){const res=await call(env,'/api/commerce/orders',{method:'POST',cookie:sessionCookie,body:order(crypto.randomUUID())});if(res.status===429)limited=res;else{assert.equal(res.status,201);created++}}
  assert.equal(created,9,'10 次请求中一次报价已失效');assert.ok(limited,'第 11 单应被限流');
  assert.equal(limited.headers.get('retry-after'),'60');assert.equal((await limited.json()).error,'rate_limited');
  assert.equal((await data(await call(env,'/api/commerce/my',{cookie:sessionCookie}))).data.orders.length,9);

  // 7 每地址限流：登录每分钟 100 次（前面已用 16 次）
  let loginCount=16,loginLimited=false;
  for(let i=0;i<110&&!loginLimited;i++){const res=await call(env,'/api/telegram/login',{method:'POST',body:{initData:'bad'}});loginCount++;if(res.status===429)loginLimited=true}
  assert.equal(loginCount,101,'第 101 次登录应被限流');assert.ok(loginLimited);
  assert.equal((await call(env,'/api/telegram/login',{method:'POST',ip:'203.0.113.11',body:{initData:'bad'}})).status,401,'其他地址不受影响');
  const keys=(await env.DB.prepare('SELECT key FROM rate_limits').all()).results;
  assert.ok(keys.length>0&&keys.every(k=>/^[0-9a-f]{40}$/.test(k.key)),'限流键应为哈希');

  // 8 机器人回调
  assert.equal((await call(env,'/api/telegram/webhook',{method:'POST',origin:null,headers:{'x-telegram-bot-api-secret-token':'wrong'},body:{}})).status,401);
  const before=calls.length;
  assert.equal((await call(env,'/api/telegram/webhook',{method:'POST',origin:null,headers:{'x-telegram-bot-api-secret-token':WEBHOOK_SECRET},body:{update_id:1,message:{chat:{id:5,type:'private'},from:{id:5},text:'/whoami'}}})).status,200);
  assert.equal(calls.length,before+1);assert.equal(calls.at(-1).url.split('/').pop(),'sendMessage');assert.ok(calls.at(-1).init.signal,'机器人调用应带超时');
  assert.equal((await call(env,'/api/telegram/webhook',{method:'POST',origin:null,headers:{'x-telegram-bot-api-secret-token':WEBHOOK_SECRET},body:{update_id:2,message:{chat:{id:-100,type:'channel'},text:'hello'}}})).status,200);
  assert.equal((await call(env,'/api/telegram/webhook',{method:'POST',origin:null,headers:{'x-telegram-bot-api-secret-token':WEBHOOK_SECRET},body:{update_id:3,callback_query:{id:'q',data:'hp_allow:not-a-uuid',from:{id:5},message:{chat:{id:5,type:'private'}}}}})).status,200);
  assert.equal(calls.length,before+1,'非私聊和无效回调不应发消息');
  assert.equal((await call(env,'/api/telegram/webhook',{method:'POST',origin:null,headers:{'x-telegram-bot-api-secret-token':WEBHOOK_SECRET},body:'not json'})).status,400);
  const question=()=>call(env,'/api/telegram/webhook',{method:'POST',origin:null,
    headers:{'x-telegram-bot-api-secret-token':WEBHOOK_SECRET},
    body:{update_id:77,message:{chat:{id:5,type:'private'},from:{id:5},text:'明天营业时间'}}});
  assert.equal((await question()).status,200);
  assert.match(JSON.parse(calls.at(-1).init.body).text,/门店营业日历/);
  assert.equal((await question()).status,200);
  assert.equal(calls.length,before+2,'同一私聊更新只回复一次');
  assert.ok(calls.every(c=>c.url.startsWith('https://api.telegram.org/bot'+TOKEN+'/')),'只应调用模拟机器人');

  // 9 初始化接口与未知路由
  assert.equal((await call(env,'/api/telegram/setup',{method:'POST',origin:null,body:{}})).status,401);
  assert.equal((await call(env,'/api/telegram/navigation',{method:'POST',origin:null,headers:{authorization:'Bearer '+SETUP_SECRET},body:{confirm:true}})).status,409,'未配置频道');
  const setup=await data(await call(env,'/api/telegram/setup',{method:'POST',origin:null,headers:{authorization:'Bearer '+SETUP_SECRET}}));
  assert.equal(setup.status,200);assert.equal(setup.data.username,'testbot');
  assert.equal(JSON.parse(calls.find(c=>c.url.endsWith('/setWebhook')).init.body).secret_token,WEBHOOK_SECRET);
  assert.equal((await call(env,'/api/telegram/nope')).status,404);

  // 10 安全响应头
  const guest=await call(env,'/');
  const csp=guest.headers.get('content-security-policy');
  assert.equal(guest.status,200);assert.ok(csp.includes("frame-ancestors 'self' https://web.telegram.org"));assert.equal(guest.headers.get('x-frame-options'),null);
  assert.equal(guest.headers.get('x-content-type-options'),'nosniff');assert.equal(guest.headers.get('referrer-policy'),'strict-origin-when-cross-origin');
  assert.equal(guest.headers.get('permissions-policy'),'geolocation=(self),camera=(),microphone=(),payment=()');assert.equal(guest.headers.get('cross-origin-opener-policy'),null);
  assert.ok(csp.includes("connect-src 'self' https://oauth.telegram.org"),'登录组件取回结果所需的域名')&&assert.ok(csp.includes("script-src 'self' 'unsafe-inline' https://telegram.org")&&csp.includes("object-src 'none'")&&csp.includes("base-uri 'self'")&&csp.includes("frame-src 'self' https://telegram.org https://*.telegram.org"));
  const staff=await call(env,'/operations');
  assert.equal(staff.headers.get('x-frame-options'),'DENY');assert.ok(staff.headers.get('content-security-policy').endsWith("frame-ancestors 'none'"));
  const api=await call(env,'/api/telegram/config');
  assert.equal(api.headers.get('content-security-policy'),null);assert.ok(UUID.test(api.headers.get('x-request-id')));
  const fresh=await call(env,'/');
  assert.notEqual(fresh.headers.get('x-request-id'),guest.headers.get('x-request-id'),'每次请求编号不同');

  // 11 故障路径
  const broken=makeEnv({DB:{prepare(){throw new Error('boom secret detail')}}}).env;
  const failed=await call(broken,'/api/commerce/catalog');
  assert.equal(failed.status,500);assert.equal((await failed.json()).error,'request_failed');assert.ok(UUID.test(failed.headers.get('x-request-id')));

  // 12 日志：结构化、不含姓名电话地址和地址段
  const lines=logs.map(([level,...a])=>({level,obj:JSON.parse(a[0])}));
  const blob=JSON.stringify(lines);
  assert.ok(!blob.includes(PHONE)&&!blob.includes(NAME)&&!blob.includes(IP)&&!blob.includes('boom secret detail'),'日志不应含敏感内容');
  const apiLines=lines.filter(l=>l.level==='log');
  assert.ok(apiLines.length>20);assert.ok(apiLines.every(l=>l.obj.id&&l.obj.method&&l.obj.path&&Number.isInteger(l.obj.status)&&Number.isInteger(l.obj.ms)));
  assert.ok(apiLines.every(l=>!l.obj.path.includes('?')));assert.equal(lines.find(l=>l.level==='error').obj.id,failed.headers.get('x-request-id'));

  // 13 限流模块
  const e2=makeEnv();
  assert.equal(await allow(e2.env,'b','s1',2,1000),true);assert.equal(await allow(e2.env,'b','s1',2,1000),true);
  assert.equal(await allow(e2.env,'b','s1',2,1000),false);assert.equal(await allow(e2.env,'b','s2',2,1000),true);
  assert.equal(await allow({},'b','s1',1,1000),true,'无数据库时不限流');
  e2.db.prepare("INSERT INTO rate_limits(key,window_start,count) VALUES ('old',1,1)").run();
  await pruneRateLimits(e2.env);assert.equal(e2.db.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE key='old'").get().n,0);

  console.log=realLog;
  console.log('PASS entry: site guard; Mini App and browser login signature/freshness/field whitelist; server-side revocable sessions; origin; order via entry without PII; per-account and per-address limits; webhook secret; setup auth; security headers; request ids; structured PII-free logs; rate-limit module.');
}finally{
  Date.now=realNow;console.log=realLog;console.error=realError;globalThis.fetch=realFetch;
}
