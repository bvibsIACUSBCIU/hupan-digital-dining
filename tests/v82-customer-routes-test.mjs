// 顾客端干净路由回归（v82）：每个顾客视图有独立可直达路径，服务端返回 SPA
// 入口并注入目录；旧 ?view=/#hp-menu 入口兼容；管理端路径不被顾客路由吞掉。
// 外部调用全部本地模拟，不访问网络；站点与令牌为虚构值。
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';

const SITE='https://staging.example.test';
const INDEX_HTML='<!doctype html><html><head><title>HU PAN</title></head><body><!-- public-catalog --><main>guest-entry</main></body></html>';
function makeEnv(){
  const db=new DatabaseSync(':memory:');
  for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
  const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
  // 资产桩：只有根文档存在；其余路径按路径回显，便于断言顾客路由取的是根文档、
  // 管理端/未知路径仍走原始资产通道。
  const ASSETS={fetch:async req=>{
    const p=new URL(req.url).pathname;
    if(p==='/'||p==='/index.html')return new Response(INDEX_HTML,{headers:{'content-type':'text/html; charset=utf-8'}});
    return new Response('asset:'+p,{status:200,headers:{'content-type':'text/plain'}});
  }};
  return {DB,ASSETS,SITE,TELEGRAM_BOT_TOKEN:'1:test',TELEGRAM_BOT_USERNAME:'testbot',TELEGRAM_WEBHOOK_SECRET:'hook',TELEGRAM_SETUP_SECRET:'setup'};
}
const env=makeEnv();
const get=path=>worker.fetch(new Request(SITE+path,{headers:{'cf-connecting-ip':'203.0.113.10'}}),env);

const ROUTES=['/menu','/reserve','/qingci','/account','/cart','/checkout','/orders'];
try{
  // 1) 每个干净路由：200 + SPA 入口 + 目录注入（证明走了 guestApp 而非资产 404/回显）。
  for(const path of ROUTES){
    const res=await get(path);
    assert.equal(res.status,200,path+' 应返回 200');
    const body=await res.text();
    assert.ok(body.includes('guest-entry'),path+' 应返回顾客端入口文档');
    assert.ok(body.includes('catalog-bootstrap'),path+' 应注入目录 bootstrap');
    assert.equal(res.headers.get('x-hupan-catalog-source')!==null,true,path+' 应带目录来源头');
  }
  // 2) 根路径与旧入口兼容：/ 与 /?view=menu、/?from=tg&view=reserve 仍是同一入口。
  for(const path of ['/','/index.html','/?view=menu','/?from=tg&view=reserve','/?table=TESTCODE&view=menu']){
    const res=await get(path);
    assert.equal(res.status,200,path+' 应返回 200');
    assert.ok((await res.text()).includes('catalog-bootstrap'),path+' 应注入目录');
  }
  // 3) 管理端与未知路径不被顾客路由吞掉：原样走资产通道、无目录注入。
  for(const path of ['/tables','/reservations','/staff-login','/no-such-page']){
    const res=await get(path);
    assert.equal(await res.text(),'asset:'+path,path+' 应走资产通道');
  }
  // 4) 带查询参数的干净路由（桌码/来源）同样命中入口。
  {
    const res=await get('/menu?table=TESTCODE&from=tg');
    assert.equal(res.status,200);
    assert.ok((await res.text()).includes('catalog-bootstrap'));
  }

  // 5) 前端静态口径：路由表/反查/启动定位/标题/底部导航。
  const app=fs.readFileSync('dist/client/app.js','utf8');
  const server=fs.readFileSync('dist/server/index.js','utf8');
  for(const [page,path] of Object.entries({home:'/',menu:'/menu',reserve:'/reserve',ai:'/qingci',member:'/account',cart:'/cart',checkout:'/checkout',orders:'/orders'}))
    assert.ok(app.includes(page+":'"+path+"'"),'PAGE_PATHS 缺 '+page+'->'+path);
  for(const [path,page] of Object.entries({'/menu':'menu','/reserve':'reserve','/qingci':'ai','/account':'member','/cart':'cart','/checkout':'checkout','/orders':'orders'}))
    assert.ok(app.includes("'"+path+"':'"+page+"'"),'PATH_PAGES 缺 '+path+'->'+page);
  /* v95 P4 起：冷开落点只认入口意图（sessionStorage 标记 hp3-booted 区分
     冷开/会话内重载），会话内重载才按路径定位；?view= 仍为显式意图回落。 */
  assert.ok(app.includes("sessionStorage.getItem('hp3-booted')"), '启动定位应以 hp3-booted 标记区分冷开与会话内重载');
  assert.ok(app.includes("(coldBoot?null:pageFromPath())||params.get('view')"), '冷开不按路径落点、会话内重载按路径，?view= 为显式回落');
  assert.ok(app.includes("go(dest,{replace:!!pageFromPath()})"),'干净路径直达的启动定位应 replace 不重复推条目');
  assert.ok(!app.includes("key==='menu'?menuHash:pageHref(key)"),'底部导航菜单项应走干净路径而非 #hp-menu');
  assert.ok(app.includes("'预订 · HU PAN'")&&app.includes("'菜单 · HU PAN'")&&app.includes("'青瓷 · HU PAN'"),'每视图标题应随视图设置');
  assert.ok(app.includes("url.searchParams.delete('view')"),'生成干净 URL 时应去掉旧 view 参数');
  // 子状态复用主视图路径（history.state 携带子状态，与旧口径一致）。
  for(const sub of ['detail','login','order','tea','sandbox'])
    assert.ok(new RegExp(sub+":'/(menu|account|orders|reserve|checkout)'").test(app),'子状态 '+sub+' 应映射到主视图路径');
  // 服务端：路由集合与机器人按钮口径。
  for(const path of ROUTES)assert.ok(server.includes("'"+path+"'"),'CUSTOMER_ROUTES 缺 '+path);
  assert.ok(server.includes("SITE+'/menu?from=tg'")&&server.includes("SITE+'/reserve?from=tg'"),'机器人菜单按钮应使用干净路径');
  assert.ok(server.includes("CUSTOMER_ROUTES.has(p)"),'干净路由应统一走 guestApp');
  console.log('v82 customer routes: PASS');
}catch(err){
  console.error('v82 customer routes: FAIL');
  console.error(err);
  process.exit(1);
}
