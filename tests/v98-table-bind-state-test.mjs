// v98 回归：绑桌状态流（缺陷2）+ 身份未决门禁（观察项3）+ 版本钉。
// 缺陷2 根因：bindTable 旧顺序先 render() 后 readTable()，渲染时 tableLoading
// 仍 false、table 为 null，tableInfo 落进「桌码暂不可用」误报分支，假横幅
// 停留整个首次查桌时长；且 readTable 吞掉瞬时错误后 bindTable 把有效桌码
// 误判无效并清码。本测试用真实客户端源码（提取函数）+ 本地真实 Worker
// 请求链做行为级断言（帧序列），非源码字符串比对。仅本地自查，不代表线上验收。
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const realLog=console.log;console.log=()=>{};   // 屏蔽 Worker 请求日志
try{
 const {default:worker}=await import('../dist/server/index.js');
 const db=new DatabaseSync(':memory:');
 for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
 const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
 const SITE='https://staging.example.test';
 const env={DB,ASSETS:{fetch:async()=>new Response('<!doctype html><html><body>Hu Pan</body></html>',{headers:{'content-type':'text/html'}})},SITE,WEB_REGISTRATION_OPEN:'1',TELEGRAM_BOT_TOKEN:'<redacted>',TELEGRAM_BOT_USERNAME:'testbot',TELEGRAM_WEBHOOK_SECRET:'whsec',TELEGRAM_SETUP_SECRET:'setupsec'}; /* v106：注册默认由部署变量决定，本文件模拟开放部署 */
 const CODE='0123456789abcdef0123456789abcdef',UNKNOWN='ffffffffffffffffffffffffffffffff';
 db.exec(`INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('T3','room',4,1,'${CODE}',NULL)`);
 let seq=0;
 const register=async()=>{
  const r=await worker.fetch(new Request(SITE+'/api/web/register',{method:'POST',headers:{origin:SITE,'content-type':'application/json'},body:JSON.stringify({username:'bind'+(++seq),password:'secret-1'})}),env);
  assert.equal(r.status,201,'register ok');
  return (r.headers.get('set-cookie')||'').split(';')[0];
 };

 const appSrc=fs.readFileSync('dist/client/app.js','utf8');
 const diningSrc=fs.readFileSync('dist/client/dining.js','utf8');
 const slice=(src,from,to)=>{const a=src.indexOf(from),b=src.indexOf(to,a);assert.ok(a>=0&&b>a,'slice '+from);return src.slice(a,b)};
 const commerceSrc=slice(appSrc,'async function fetchTimeout','function trackPage');
 const basketSrc=slice(diningSrc,'const basketOwner','function clearOrderDraft');
 const clearDraftSrc=slice(diningSrc,'function clearOrderDraft','const dateDubai');
 const tableSrc=slice(diningSrc,'async function readTable','function selectionBlocked');
 const prelude=`
let tableCode=null,bindTableDraft='',manual=false,manualId=null,table=null,tableLoading=false,tableEnded=false;
let tableLoad=null,tableLoadError=null;
let catalogReady=false,catalogLoading=false,catalogError=false;
var __events=[],__snapshots=[],__fakeInput={value:''},__t0=Date.now();
let identityReady=true;
const S={user:null,fulfil:'dinein',cart:{},page:'menu',orders:[],reservations:[],profileReturn:'member'};
const sessionStorage={_m:{},getItem(k){return this._m[k]??null},setItem(k,v){this._m[k]=String(v)},removeItem(k){delete this._m[k]}};
const T=(en,zh)=>en;
const E=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
const actionAttrs=()=>'data-act';
const btn=(label,action,cls)=>'<button type="button" class="btn '+(cls||'')+'">'+label+'</button>';
const fulfilLabel=v=>({dinein:'Dine in'})[v]||v;
const qtyTotal=()=>Object.values(S.cart).reduce((n,l)=>n+(l.qty||0),0);
const persist=()=>{try{sessionStorage.setItem('hp-basket',JSON.stringify({owner:String(S.user?.id??''),fulfil:S.fulfil,scope:basketScope(),items:S.cart}))}catch{}};
const toast=m=>{__events.push(['toast',m])};
/* v105：bindTable/endTable 新增入口桌码暂存钩子，本 harness 只验绑桌状态机，暂存以空实现打桩（其接线由 v105 测试锁定）。 */
const stashEntryTable=()=>{};
const clearEntryTable=()=>{};
const render=()=>{__snapshots.push(tableInfo())};
const location={href:'${SITE}/menu',search:''};
const history={state:null,replaceState(){}};
const document={getElementById:id=>id==='bind-inline-input'?__fakeInput:null,body:{classList:{add(){},remove(){},toggle(){}}},createElement:()=>({setAttribute(){},addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[]})};
const window={};
function resetGuest(){S.user=null;table=null}
function loginPage(){}
`;
 const classify=h=>h.includes('Table code unavailable')?'UNAVAILABLE':h.includes('hp-spinner')?'SPINNER':h.includes('Table bound')?'BOUND':h.includes('bind-inline')?'BIND-BAR':'OTHER';
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 async function runBind({code,delay=0,failFirst=0,thenRefresh=false}){
  const jar=await register();
  let hits=0;
  const shim=async(url,init={})=>{
   const u=String(url);
   if(u.includes('/api/commerce/table')){hits++;if(delay)await sleep(delay);if(failFirst&&hits<=failFirst)throw new TypeError('Failed to fetch')}
   return worker.fetch(new Request(SITE+u,{method:init.method||'GET',headers:{cookie:jar,...(init.headers||{})},body:init.body}),env);
  };
  const ctx=vm.createContext({fetch:shim,AbortController,DOMException,URL,URLSearchParams,setTimeout,clearTimeout,console:{log(){}},crypto});
  vm.runInContext(prelude+commerceSrc+basketSrc+clearDraftSrc+tableSrc,ctx,{filename:'client-extract.js'});
  await vm.runInContext(`(async()=>{S.user={id:'web:driver',kind:'web'};__fakeInput.value='${code}';bindBarPrimary();${thenRefresh?'await new Promise(r=>setTimeout(r,250));await refreshTable();':''}})()`,ctx,{filename:'driver.js'});
  for(let i=0;i<50;i++){await sleep(60);if(ctx.__events.some(e=>e[0]==='toast')&&!thenRefresh)break;if(thenRefresh&&i>8)break}
  await sleep(120);
  const fin=vm.runInContext('({table:table?table.id:null,tableCode,bindError,html:tableInfo()})',ctx);
  return {frames:ctx.__snapshots.map(classify),events:ctx.__events,fin};
 }

 /* A：慢查桌（150ms）——等待期只许转圈，绝不出现 UNAVAILABLE 假横幅 */
 const a=await runBind({code:CODE,delay:150});
 assert.equal(a.frames[0],'SPINNER','首次绑桌第一帧应为转圈，实际 '+a.frames.join(','));
 assert.ok(!a.frames.slice(0,-1).includes('UNAVAILABLE'),'绑定落定前不得出现误报横幅：'+a.frames.join(','));
 assert.equal(a.frames.at(-1),'BOUND');assert.equal(a.fin.table,'T3');
 assert.ok(a.events.some(e=>e[0]==='toast'&&e[1]==='Bound to table T3'),'成功 toast');

 /* C：首次查桌网络失败——保留桌码、不误报无效、刷新后恢复绑定 */
 const c=await runBind({code:CODE,failFirst:1,thenRefresh:true});
 assert.ok(c.events.some(e=>e[0]==='toast'&&e[1].includes('Could not confirm')),'瞬时失败应提示重试，实际 '+JSON.stringify(c.events));
 assert.ok(!c.events.some(e=>e[0]==='toast'&&e[1].includes('invalid, expired')),'瞬时失败不得误报桌码无效');
 assert.equal(c.fin.tableCode,CODE,'瞬时失败必须保留桌码');
 assert.equal(c.fin.table,'T3','刷新桌台后应恢复绑定');
 assert.equal(classify(c.fin.html),'BOUND');

 /* F：真实无效桌码——仍走原无效分支：清码 + 常驻错误行（v95 P3 不回归） */
 const f=await runBind({code:UNKNOWN});
 assert.equal(f.fin.tableCode,null,'无效桌码应清码');
 assert.ok(f.events.some(e=>e[0]==='toast'&&e[1].includes('invalid, expired')),'无效桌码仍报无效');
 assert.ok(f.fin.bindError.includes('invalid, expired'),'绑桌弹层常驻错误行应被设置（setBindError）');

 /* 观察项3（源码级门禁断言，沿 bind-sheet-test 先例）：订单/订单详情页在
    身份未决时不得先渲染登录按钮；checkout 身份门禁须在空车早返回之前。 */
 const fnBody=(name)=>{const a=diningSrc.indexOf('function '+name+'(');assert.ok(a>=0,name+' exists');return diningSrc.slice(a,diningSrc.indexOf('\n}',a))};
 assert.ok(fnBody('ordersPage').includes("identityReady?signIn('orders')"),'ordersPage 应有 identityReady 门禁');
 assert.ok(fnBody('orderPage').includes("identityReady?signIn('orders')"),'orderPage 应有 identityReady 门禁');
 const gateAt=diningSrc.indexOf('if(!identityReady&&!manual)return intro+telegramSignInNotice();');
 const emptyAt=diningSrc.indexOf('if(!qtyTotal()||referenceCatalog())return intro;');
 assert.ok(gateAt>=0&&emptyAt>=0&&gateAt<emptyAt,'checkout 身份门禁应在空车早返回之前');

 /* 版本钉 v100 */
 const index=fs.readFileSync('dist/client/index.html','utf8');
 assert.ok(index.includes('data-release="106"')&&index.includes('/v106/app.js?v=106')&&index.includes('/v106/dining.js?v=106'),'index pins v99');
}finally{console.log=realLog}
console.log('v98-table-bind-state: ok');
