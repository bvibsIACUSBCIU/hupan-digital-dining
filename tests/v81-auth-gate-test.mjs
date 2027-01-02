import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

/* v81（Beta 2026-12-31）：管理端切页必闪「请从独立员工后台登录」卡——根因是各页各自
   fetch /api/staff/me 独立验证、无共享引导无跨页缓存，且 marketing/operations/staff
   三页 #locked 登录卡在静态 HTML 默认可见，首绘必闪；role-nav 还要再单独验一次。
   根本修法：全站共享 auth-gate.js 会话引导（同步恢复会话缓存→外壳/骨架先行渲染，
   verify() 全页唯一请求去重，401 才回落登录态）+ 统一品牌骨架屏。
   另：侧栏滚动条隐藏；「驾驶舱」改名「Hupan 经营后台」。 */

const gate=read('dist/client/auth-gate.js');
const admin=read('dist/client/admin.css');
const PAGES=['marketing','operations','staff','launch','audit','finance','settlement','tables','reservations','staff-login'];
const htmls=Object.fromEntries(PAGES.map(p=>[p,read(`dist/client/${p}.html`)]));

// 1) 共享引导：缓存口径、安全边界、去重、401 清理、登录页清理
assert(gate.includes("sessionStorage.getItem(KEY)")&&gate.includes("'hpStaffAuthV1'"),'gate must read the shared session cache');
assert(gate.includes('10 * 60 * 1000'),'cache TTL must be 10 minutes');
const writeFn=gate.slice(gate.indexOf('function write'),gate.indexOf('function clear'));
assert(!writeFn.includes('permissions'),'cache must never store permissions (display identity only)');
assert(writeFn.includes('label')&&writeFn.includes('role'),'cache stores display identity only');
assert(gate.includes("location.pathname === '/staff-login'"),'login page must clear the cache');
assert(gate.includes("res.status === 401")||gate.includes('status === 401'),'401 must clear the cache');
assert(gate.includes("classList.add('hp-preverified')"),'fresh cache must mark <html> before first paint');

// 2) 全部管理页在 head 引入共享引导（且早于各自页面脚本）
for(const p of PAGES){
  const h=htmls[p];
  assert(h.includes('<script src="/auth-gate.js?v=106"></script>'),`${p}.html must load auth-gate.js`);
  assert(h.indexOf('auth-gate.js')<h.indexOf('role-nav.js'),`${p}.html auth-gate must precede role-nav`);
}

// 3) 三页登录卡默认隐藏 + 统一骨架屏（无登录文案）
for(const p of ['marketing','operations','staff']){
  const h=htmls[p];
  const locked=h.match(/<[^>]*id="locked"[^>]*>/)[0];
  assert(locked.includes('hidden'),`${p}.html #locked must be hidden by default`);
  assert(h.includes('id="authSkeleton" class="hp-auth-skeleton"'),`${p}.html must carry the shared skeleton`);
  const skel=h.slice(h.indexOf('id="authSkeleton"'),h.indexOf('id="locked"'));
  assert(!skel.includes('登录'),'skeleton must not contain login wording');
}

// 4) 页面脚本与外壳统一走 hpAuth，不再各自直连 /api/staff/me
for(const f of ['marketing-ui.js','operations-ui.js','launch-ui.js','tables.js','role-nav.js','staff-ui.js']){
  const s=read('dist/client/'+f);
  assert(s.includes('hpAuth'),`${f} must use the shared hpAuth bootstrap`);
  assert(!s.includes("fetch('/api/staff/me')"),`${f} must not fetch /api/staff/me directly`);
}
// 失败回落：校验明确失败才显示登录卡
assert(read('dist/client/marketing-ui.js').includes("$('locked').hidden = false"),'marketing failure path must reveal locked card');
assert(read('dist/client/operations-ui.js').includes("$('locked').hidden=false"),'operations failure path must reveal locked card');
assert(read('dist/client/staff-ui.js').includes("$('locked').hidden=false"),'staff failure path must reveal locked card');
// 命中缓存先行渲染（乐观外壳/工作区）
assert(read('dist/client/role-nav.js').includes('hpAuth?.cached'),'role-nav must render shell from cache first');
for(const f of ['marketing-ui.js','operations-ui.js','staff-ui.js','launch-ui.js'])
  assert(read('dist/client/'+f).includes('hpAuth?.cached'),`${f} must pre-render from cache`);

// 5) 骨架屏与预验证 CSS；侧栏滚动条隐藏（外壳类），内容区功能滚动条不动
assert(admin.includes('.hp-auth-skeleton{'),'skeleton styles missing');
assert(admin.includes('html.hp-preverified .hp-auth-skeleton{display:none!important}'),'preverified must hide skeleton pre-paint');
assert(admin.includes('html.hp-preverified #locked{display:none!important}'),'preverified must hide locked pre-paint');
const navRule=admin.slice(admin.indexOf('.hp-shell-nav{'),admin.indexOf('.hp-shell-brand{'));
assert(navRule.includes('scrollbar-width:none'),'shell nav scrollbar must be hidden (firefox)');
assert(admin.includes('.hp-shell-nav::-webkit-scrollbar{display:none}'),'shell nav scrollbar must be hidden (webkit)');
assert(admin.includes('.hp-shell-sheet::-webkit-scrollbar{display:none}'),'shell sheet scrollbar must be hidden (webkit)');
assert(!admin.includes('.hp-table-wrap{scrollbar-width:none'),'content-area functional scrollbars must stay');

// 6) 改名：全站无「驾驶舱」；胶囊品牌名 + 角色副标题；双语对同步
for(const p of PAGES) assert(!htmls[p].includes('驾驶舱'),`${p}.html still says 驾驶舱`);
for(const f of ['role-nav.js','operations-ui.js','staff-ui.js','marketing-ui.js','launch-ui.js'])
  assert(!read('dist/client/'+f).includes('驾驶舱'),`${f} still says 驾驶舱`);
const rn=read('dist/client/role-nav.js');
assert(rn.includes('Hupan 经营后台')&&rn.includes('ROLE_NAMES'),'capsule must be brand name + role subtitle');
assert(rn.includes('hp-shell-role">Hupan 经营后台<small>'),'capsule markup must keep role as small subtitle');
assert(htmls.operations.includes('data-zh="经营数据 · 近7日" data-en="Business data · Last 7 days"'),'dashboard panel bilingual rename');
assert(read('dist/client/operations-ui.js').includes("t('Hupan 经营后台','Hupan Admin')"),'workspace title bilingual rename');

// 7) 行为测试：vm 里跑真实 auth-gate.js
function harness({seed,fetchImpl,path='/operations'}){
  const store=new Map(Object.entries(seed||{}));
  const classes=new Set();
  let fetchCalls=0;
  const sandbox={
    console,Date,JSON,Promise,setTimeout,
    sessionStorage:{getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)},
    document:{documentElement:{classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)}}},
    location:{pathname:path},
    fetch:(...a)=>{fetchCalls++;return fetchImpl(...a)},
  };
  sandbox.window=sandbox;
  vm.createContext(sandbox);
  vm.runInContext(gate,sandbox);
  return {sandbox,store,classes,calls:()=>fetchCalls};
}
const okRes=()=>Promise.resolve({ok:true,status:200,json:()=>Promise.resolve({staff:{id:'42',label:'店长甲',role:'manager'},permissions:['staff']})});
// A) 无缓存：verify 去重（多次调用只发一次请求）；成功后写缓存且不含 permissions
{
  const h=harness({fetchImpl:okRes});
  const p1=h.sandbox.hpAuth.verify(),p2=h.sandbox.hpAuth.verify();
  assert.equal(p1,p2,'verify() must return one shared promise');
  const res=await p1;
  assert.equal(res.ok,true);assert.equal(h.calls(),1,'exactly one /api/staff/me per page load');
  const saved=JSON.parse(h.store.get('hpStaffAuthV1'));
  assert.equal(saved.staff.role,'manager');assert.equal(saved.staff.label,'店长甲');
  assert(!('permissions' in saved)&&!('permissions' in saved.staff),'cached payload must exclude permissions');
  assert.equal(h.sandbox.hpAuth.cached,null,'no cache at load → no optimistic identity');
}
// B) 新鲜缓存：同步暴露 cached + html 预验证类（首绘前生效）
{
  const seed={hpStaffAuthV1:JSON.stringify({at:Date.now(),staff:{id:'7',label:'老板乙',role:'owner'}})};
  const h=harness({seed,fetchImpl:okRes});
  assert.equal(h.sandbox.hpAuth.cached.role,'owner');
  assert(h.classes.has('hp-preverified'),'fresh cache must add hp-preverified synchronously');
}
// C) 过期缓存不算数；401 清缓存并撤预验证类
{
  const seed={hpStaffAuthV1:JSON.stringify({at:Date.now()-11*60*1000,staff:{id:'7',label:'老板乙',role:'owner'}})};
  const h=harness({seed,fetchImpl:()=>Promise.resolve({ok:false,status:401,json:()=>Promise.resolve({error:'staff_login_required'})})});
  assert.equal(h.sandbox.hpAuth.cached,null,'stale cache must be ignored');
  const res=await h.sandbox.hpAuth.verify();
  assert.equal(res.status,401);
  assert(!h.store.has('hpStaffAuthV1'),'401 must clear the cache');
}
// D) 登录页：落地即清缓存（退出登录回落）
{
  const seed={hpStaffAuthV1:JSON.stringify({at:Date.now(),staff:{id:'7',label:'老板乙',role:'owner'}})};
  const h=harness({seed,fetchImpl:okRes,path:'/staff-login'});
  assert(!h.store.has('hpStaffAuthV1'),'staff-login must clear cached identity');
}
console.log('v81-auth-gate-test: all assertions passed');
