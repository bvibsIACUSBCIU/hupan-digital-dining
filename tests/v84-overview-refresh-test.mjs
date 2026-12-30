import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

/* v84（承接 v83 全功能测试 F 项发现，总控批准建议 1–4）：经营概览新单不自动刷出。
   根因：operations-ui.js 的 15 秒轮询守卫过严（details 展开/dialog/任意焦点/hidden 任一即静默跳过且无补刷）、
   无回前台补刷钩子、api() 无超时可把 loading 锁永久占住、队列筛选 hpQueue 用 localStorage 跨会话持久化
   导致下一班进页被旧筛选挡住待核单。修法：①拉取/渲染守卫拆分（tick 无条件拉数，文本输入中只跳过列表
   重绘、计数角标照更，details 与 select 焦点移出拦截）②visibilitychange/pageshow/focus 补刷
   ③api() 加 10 秒 AbortController 超时并释放 loading 锁 ④hpQueue 改 sessionStorage；
   待核计数本就独立于当前筛选（drawMetrics 的 pendingCount 来自 stats），断言其口径不被改动。 */

const src=read('dist/client/operations-ui.js');
new vm.Script(src); // 语法可解析

// 1) 轮询守卫拆分：旧的全拦截守卫必须消失，tick 只受 hidden 约束
assert(!src.includes("document.querySelector('details[open],dialog[open]')"),'old over-strict polling guard must be gone');
assert(src.includes('setInterval(()=>{if(!document.hidden)refresh()'),'poll tick must fetch whenever the page is visible');
assert(!/setInterval\([^)]*activeElement/.test(src),'poll tick must not be gated on focus');

// 2) 渲染守卫：typingActive 只认文本输入；refresh 输入分支只更计数不重绘列表
assert(src.includes('const typingActive=()=>'),'typingActive helper must exist');
const typingDef=src.slice(src.indexOf('const typingActive=()=>'),src.indexOf('const typingActive=()=>')+260);
assert(typingDef.includes("a.tagName==='TEXTAREA'")&&typingDef.includes("a.tagName==='INPUT'"),'typing guard covers textarea/input only');
assert(!typingDef.includes('SELECT'),'select focus must not block rendering (moved out of the guard)');
const refreshDef=src.slice(src.indexOf('async function refresh('),src.indexOf('async function refresh(')+700);
assert(refreshDef.includes('typingActive()'),'refresh must branch on typing state');
assert(refreshDef.includes('drawQueues()')&&refreshDef.includes('drawMetrics()'),'typing branch must still update queue chips and metric counts');
assert(refreshDef.includes('hpEnhance()'),'typing branch must still update shift-alert badges');
assert(refreshDef.includes('finally{loading=false}'),'refresh must always release the loading lock');

// 3) 回前台补刷钩子
for(const ev of ['visibilitychange','pageshow','focus']){
 assert(src.includes(`addEventListener('${ev}'`),`${ev} must trigger a catch-up refresh`);
}
assert((src.match(/addEventListener\('(visibilitychange|pageshow|focus)',\(\)=>\{if\(!document\.hidden\)refresh\(\)/g)||[]).length===3,'all three hooks refresh only when visible');

// 4) api() 超时
const apiDef=src.slice(src.indexOf('async function api('),src.indexOf('async function api(')+560);
assert(apiDef.includes('new AbortController()'),'api must create an AbortController');
assert(apiDef.includes('setTimeout(()=>ctl.abort(),10000)'),'api must abort after ~10s');
assert(apiDef.includes('signal:ctl.signal'),'api must pass the abort signal to fetch');
assert(apiDef.includes('clearTimeout(timer)'),'api must clear the timeout after completion');

// 5) hpQueue 改 sessionStorage；待核计数独立于筛选的口径保留
assert(!src.includes("localStorage.getItem('hpQueue')")&&!src.includes("localStorage.setItem('hpQueue'"),'hpQueue must not persist in localStorage');
assert((src.match(/sessionStorage\.setItem\('hpQueue',queue\)/g)||[]).length===2,'both queue writers (chips + hotkeys) use sessionStorage');
assert(src.includes("sessionStorage.getItem('hpQueue')"),'queue restore reads sessionStorage');
const metricsDef=src.slice(src.indexOf('function drawMetrics()'),src.indexOf('function drawMetrics()')+340);
assert(metricsDef.includes("x.status==='submitted'"),'pending count still derives from stats, independent of the queue filter');

console.log('v84 overview refresh test passed');
