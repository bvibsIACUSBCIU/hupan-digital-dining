/* v106 安全加固契约（2027-01-02 安全盘点，Beta 批准 dev 落地）：
   1) 明文 HTTP 不再提供服务：任意 http:// 请求 308 跳转 https（区 Always Use
      HTTPS 当前关闭、边缘无 HSTS 的实测缺口，改由 Worker 兜底）。
   2) 所有响应带 Strict-Transport-Security（Worker 层，不依赖区设置）。
   3) POST /api/* 请求体上限 256KB（Content-Length 预检）→ 413；知识库上传
      路径豁免（自有 8MB 校验）。
   4) 网页登录按账号失败节流：同用户名 10 分钟失败 15 次 → 429（含正确密码），
      成功清零；不影响其他账号。补 index.js 只有同 IP 粗限的缺口。
   5) 注册防刷：同 IP 20 次/小时慢速上限（叠加 30 次/分钟粗限）。
   6) 注册默认口径：DB 无显式字段时由部署变量 WEB_REGISTRATION_OPEN 决定——
      dev 设 '1' 保持开放；无此变量（生产口径）默认关闭，注册 403。
   全部经真实 Worker 入口 + 内存 D1（全迁移）验证，不访问网络。 */
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';

const FIXED=Date.now();Date.now=()=>FIXED;
const SITE='https://staging.example.test',TOKEN='<redacted>',WEBHOOK_SECRET='<redacted>',SETUP_SECRET='<redacted>';
const IP='203.0.113.10';
function makeEnv(over={}){
  const db=new DatabaseSync(':memory:');
  for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
  const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
  const ASSETS={fetch:async()=>new Response('<!doctype html><html lang="en"><body>Hu Pan</body></html>',{headers:{'content-type':'text/html; charset=utf-8'}})};
  return {DB,ASSETS,SITE,TELEGRAM_BOT_TOKEN:TOKEN,TELEGRAM_BOT_USERNAME:'testbot',TELEGRAM_WEBHOOK_SECRET:WEBHOOK_SECRET,TELEGRAM_SETUP_SECRET:SETUP_SECRET,...over};
}
async function call(env,path,{method='GET',body,ip=IP,headers={},rawUrl}={}){
  const h={'cf-connecting-ip':ip,origin:SITE,...headers};
  if(body!==undefined)h['content-type']='application/json';
  const r=new Request(rawUrl||(SITE+path),{method,headers:h,...(body===undefined?{}:{body:typeof body==='string'?body:JSON.stringify(body)})});
  return worker.fetch(r,env);
}
const j=async res=>({status:res.status,data:await res.json().catch(()=>null),headers:res.headers});

/* ---- 1) HTTP 跳转 + 2) HSTS ---- */
{
  const env=makeEnv({WEB_REGISTRATION_OPEN:'1'});
  const red=await call(env,'/menu?table=abc',{rawUrl:'http://staging.example.test/menu?table=abc'});
  assert.equal(red.status,308,'http 应 308 跳转');
  assert.equal(red.headers.get('location'),'https://staging.example.test/menu?table=abc','跳转保留路径与查询');
  assert.match(red.headers.get('strict-transport-security')||'',/max-age=31536000/,'跳转响应也应带 HSTS');
  const page=await call(env,'/');
  assert.equal(page.status,200);
  assert.match(page.headers.get('strict-transport-security')||'',/max-age=31536000; includeSubDomains/,'页面响应应带 HSTS');
  const api=await call(env,'/api/web/config');
  assert.match(api.headers.get('strict-transport-security')||'',/max-age=31536000/,'API 响应应带 HSTS');
}

/* ---- 3) 请求体上限 ---- */
{
  const env=makeEnv({WEB_REGISTRATION_OPEN:'1'});
  /* 线上由 Cloudflare 按真实报文设置 Content-Length；Node 构造的 Request 不自动
     带此头，故显式模拟线上入站头。 */
  const big=await call(env,'/api/web/login',{method:'POST',headers:{'content-length':'300013'},body:{username:'nobody1',password:'x'.repeat(300000)}});
  assert.equal(big.status,413,'超大请求体应 413');
  assert.equal((await big.json()).error,'payload_too_large');
  const normal=await call(env,'/api/web/login',{method:'POST',body:{username:'nobody1',password:'whatever-1'}});
  assert.equal(normal.status,401,'正常体积请求应到达登录校验（401 账号不存在）');
}

/* ---- 6) 注册默认口径：无部署变量 = 关闭 ---- */
{
  const env=makeEnv(); /* 不带 WEB_REGISTRATION_OPEN，模拟生产 */
  const cfg=await j(await call(env,'/api/web/config'));
  assert.equal(cfg.data.registrationOpen,false,'无部署变量时注册默认关闭');
  const reg=await j(await call(env,'/api/web/register',{method:'POST',body:{username:'produser1',password:'secret-1'}}));
  assert.equal(reg.status,403);assert.equal(reg.data.error,'registration_closed','默认关闭时注册应 403');
}
{
  const env=makeEnv({WEB_REGISTRATION_OPEN:'1'}); /* dev 口径 */
  const cfg=await j(await call(env,'/api/web/config'));
  assert.equal(cfg.data.registrationOpen,true,'dev 变量开启时注册开放');
}

/* ---- 4) 登录按账号节流 + 5) 注册小时上限 ---- */
{
  const env=makeEnv({WEB_REGISTRATION_OPEN:'1'});
  const reg=await j(await call(env,'/api/web/register',{method:'POST',body:{username:'victim01',password:'correct-1'}}));
  assert.equal(reg.status,201,'注册应成功');
  for(let i=0;i<15;i++){
    const r=await j(await call(env,'/api/web/login',{method:'POST',body:{username:'victim01',password:'wrong-'+i}}));
    assert.equal(r.status,401,'第 '+(i+1)+' 次错密码应 401');
  }
  const blocked=await j(await call(env,'/api/web/login',{method:'POST',body:{username:'victim01',password:'wrong-again'}}));
  assert.equal(blocked.status,429,'失败 15 次后应 429');assert.equal(blocked.data.error,'rate_limited');
  const blockedCorrect=await j(await call(env,'/api/web/login',{method:'POST',body:{username:'victim01',password:'correct-1'}}));
  assert.equal(blockedCorrect.status,429,'节流窗口内正确密码也应 429');
  const other=await j(await call(env,'/api/web/register',{method:'POST',body:{username:'bystander1',password:'secret-2'}}));
  assert.equal(other.status,201,'其他账号注册不受影响');
  const otherLogin=await j(await call(env,'/api/web/login',{method:'POST',body:{username:'bystander1',password:'secret-2'}}));
  assert.equal(otherLogin.status,200,'其他账号登录不受影响');
  /* 成功登录清零：新账号先错 3 次再成功，再错 14 次不应触发（累计已清零）。 */
  for(let i=0;i<3;i++)await call(env,'/api/web/login',{method:'POST',body:{username:'bystander1',password:'nope-'+i}});
  assert.equal((await j(await call(env,'/api/web/login',{method:'POST',body:{username:'bystander1',password:'secret-2'}}))).status,200);
  for(let i=0;i<14;i++){
    const r=await j(await call(env,'/api/web/login',{method:'POST',body:{username:'bystander1',password:'nope2-'+i}}));
    assert.equal(r.status,401,'清零后第 '+(i+1)+' 次失败应仍为 401');
  }
}
{
  const env=makeEnv({WEB_REGISTRATION_OPEN:'1'});
  const ip2='203.0.113.99';
  for(let i=0;i<20;i++){
    const r=await j(await call(env,'/api/web/register',{method:'POST',ip:ip2,body:{username:'flood'+String(i).padStart(2,'0'),password:'secret-x'}}));
    assert.equal(r.status,201,'第 '+(i+1)+' 个注册应成功');
  }
  const over=await j(await call(env,'/api/web/register',{method:'POST',ip:ip2,body:{username:'flood20',password:'secret-x'}}));
  assert.equal(over.status,429,'同 IP 第 21 个注册（1 小时内）应 429');
  assert.equal(over.data.error,'rate_limited');
}

console.log('PASS v106 security: http->https 308, HSTS, body cap 413, login per-account throttle (15/10min, success clears), register hourly cap (20/h/IP), registration default closed without deploy var / open with dev var.');
