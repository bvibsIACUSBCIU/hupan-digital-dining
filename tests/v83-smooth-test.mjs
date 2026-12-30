import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

/* v83（Beta 2026-12-31 录屏反馈）：管理端切页仍出现「正在加载」红字 + 空白页，
   且录屏逐帧可见外壳整页重绘（侧栏消失/顶栏塌陷/EN 漂移）、标题与控件重叠、
   operations 内容分三段蹦入。根因：数据区文字占位 + 内容容器整页 hidden；
   岗位外壳等 DOMContentLoaded 后才注入且 body 几何（padding）随后才生效；
   各页验证/数据串行。根本修法：统一品牌 spinner（hpSpin，150ms 阈值）+
   外壳首绘预留（hp-shell-site 首绘隐藏旧顶栏、hp-preverified 预留几何）+
   role-nav 前移到 <body> 后同步建壳 + 列表 SWR 短时缓存（hpCache）+
   内容外壳静态先行。顾客端同口径：目录/登录/桌台/青瓷等待态统一品牌转圈。 */

const gate=read('dist/client/auth-gate.js');
const adminCss=read('dist/client/admin.css');
const roleNav=read('dist/client/role-nav.js');
const ADMIN=['marketing','operations','staff','launch','audit','finance','settlement','tables','reservations'];
const htmls=Object.fromEntries(ADMIN.map(p=>[p,read(`dist/client/${p}.html`)]));
const js=f=>read('dist/client/'+f);

// 1) 统一 spinner 组件与外壳首绘预留（admin.css）
assert(adminCss.includes('.hp-spinner{')&&adminCss.includes('@keyframes hp-spin-rot'),'admin.css must define the brand spinner');
assert(adminCss.includes('.hp-spinbox{')&&adminCss.includes('.hp-spin-overlay{'),'admin.css must define spinbox/overlay');
assert(adminCss.includes('html.hp-shell-site .hp-legacy-nav{display:none!important}'),'legacy topbar must be hidden from first paint on shell pages');
assert(adminCss.includes('html.hp-preverified body{padding-left:var(--hp-nav-w)}'),'preverified pages must reserve sidebar geometry before the shell is injected');
assert(adminCss.includes('html.hp-preverified body{padding-bottom:'),'preverified mobile pages must reserve bottom-nav geometry');

// 2) auth-gate：hpSpin（150ms 阈值）+ hpCache（只存业务数据、退出连带清）+ shell-site 标记
assert(gate.includes('window.hpSpin'),'auth-gate must expose hpSpin');
assert(gate.includes('opts.delay == null ? 150 : opts.delay'),'spinner must default to a 150ms anti-flicker delay');
assert(gate.includes("var DKEY = 'hpDataCacheV1'")&&gate.includes('window.hpCache'),'auth-gate must expose hpCache');
assert(gate.includes('sessionStorage.removeItem(DKEY)'),'logout clear() must also drop the data cache');
const cacheSrc=gate.slice(gate.indexOf('window.hpCache'));
assert(!cacheSrc.includes('permissions'),'data cache must never store permissions');
assert(gate.includes("classList.add('hp-shell-site')")&&gate.includes("'/staff-login'"),'shell-site marker must be set for admin pages except staff-login');

// 3) role-nav：<body> 后立即同步建壳；各管理页脚本标签已前移（在 header/main 之前）
assert(roleNav.includes('if(document.body)init()'),'role-nav must init immediately when body exists (no DOMContentLoaded wait)');
for(const p of ADMIN){
  const h=htmls[p];
  const navAt=h.indexOf('role-nav.js');
  assert(navAt>0,`${p}.html must load role-nav`);
  assert(navAt<h.indexOf('<main')&&navAt<h.indexOf('<header'),`${p}.html role-nav must sit right after <body>, before header/main`);
}

// 4) 文字版加载占位清零（管理端）
const banned=[
 ['reservations.html','正在加载'],['reservations.js',"L('正在加载','Loading…')"],
 ['finance.js',"notice(t('正在读取…'"],['settlement.js',"notice(t('正在核对…'"],
 ['tables.html','正在读取桌台'],['tables.js',"t('正在读取…','Loading…')"],
 ['launch-ui.js',"out.textContent='读取中…'"],['operations.html','正在验证 Telegram'],
 ['marketing.html','正在验证员工身份'],['staff.html','验证全权账号（老板/店长同级）…'],
 ['audit.html','正在验证老板/店长权限'],['operations-ui.js','读取桌台中…'],
 ['operations.html','正在验证员工权限。'],['marketing.html','正在读取频道状态'],
];
for(const [f,txt] of banned){
  const src=f.endsWith('.html')?htmls[f.replace('.html','')]:js(f);
  assert(!src.includes(txt),`${f} must not contain text loading placeholder: ${txt}`);
}
// 骨架屏统一转圈（logo + spinner，无文字）
for(const p of ['marketing','operations','staff']){
  const h=htmls[p];
  const skel=h.slice(h.indexOf('id="authSkeleton"'),h.indexOf('id="authSkeleton"')+400);
  assert(skel.includes('hp-spinner')&&!skel.includes('正在加载工作台'),`${p}.html skeleton must use the brand spinner, no text`);
}

// 5) 内容外壳静态先行 + 数据区内置 spinner
assert(htmls.reservations.includes('<div id="board">'),'reservations board shell must be visible from first paint');
assert(htmls.reservations.includes('<div id="list"><div class="hp-spinbox"'),'reservations list must start with a spinbox');
assert(htmls.finance.includes('<div id="book">'),'finance book shell must be visible from first paint');
assert(htmls.finance.includes('<div id="kpis" class="fin-kpis"><div class="hp-spinbox"'),'finance kpis must start with a spinbox');
assert(htmls.settlement.includes('id="bookSpin"'),'settlement must carry a static spinbox before the book');
assert(htmls.tables.includes('<section id="board" class="table-board">'),'tables board shell must be visible from first paint');
assert(htmls.tables.includes('<div id="grid"><div class="hp-spinbox"'),'tables grid must start with a spinbox');
assert(htmls.audit.includes('<section id="auditPanel">'),'audit panel shell must be visible from first paint');
assert(htmls.audit.includes('<tbody id="auditRows"><tr><td colspan="9"><div class="hp-spinbox"'),'audit rows must start with a spinbox row');
assert(htmls.staff.includes('<div id="members"><div class="hp-spinbox"'),'staff members must start with a spinbox');
assert(htmls.marketing.includes('aria-live="polite"><div class="hp-spinbox"'),'marketing campaigns must start with a spinbox');
assert(htmls.operations.includes('<div id="list"><div class="hp-spinbox"'),'operations list must start with a spinbox');
assert(htmls.launch.includes('id="launchSpin"'),'launch must carry a spinbox while verifying');

// 6) SWR 与刷新口径接线
assert(js('reservations.js').includes("window.hpCache?.get(cacheKey)")&&js('reservations.js').includes("'res:'"),'reservations must SWR via hpCache');
assert(js('reservations.js').includes('bust'),'reservations must bust cache after writes/refresh');
assert(js('finance.js').includes("window.hpCache?.get(cacheKey)")&&js('finance.js').includes("'fin:'"),'finance must SWR via hpCache');
assert(js('tables.js').includes("window.hpCache?.get('tables')")&&js('tables.js').includes('applyTables'),'tables must SWR via hpCache');
assert(js('settlement.js').includes("$('bookSpin').hidden=true"),'settlement must retire the static spinbox after first load');
assert(!js('settlement.js').includes("$('book').hidden=true;\n    book=await request"),'settlement must not hide the whole book mid-sync');
assert(js('marketing-ui.js').includes('Promise.all([refresh(), loadImages()])'),'marketing must fetch campaigns and images in parallel');

// 7) hpSpin / hpCache 行为（vm + 最小 DOM 桩）
{
  const store=new Map();
  const sessionStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
  const mkEl=()=>({children:[],isConnected:true,className:'',attrs:{},
    classList:{add(){},remove(){},toggle(){}},
    setAttribute(k,v){this.attrs[k]=v},
    appendChild(c){this.children.push(c);c.isConnected=true;return c},
    remove(){this.isConnected=false}});
  const sandbox={
    sessionStorage, localStorage:sessionStorage, location:{pathname:'/tables'},
    document:{documentElement:{classList:{add(){},remove(){}}},createElement:()=>mkEl()},
    fetch:()=>new Promise(()=>{}), setTimeout, clearTimeout, console
  };
  sandbox.window=sandbox;
  vm.createContext(sandbox);
  vm.runInContext(gate,sandbox);
  assert(sandbox.hpSpin&&sandbox.hpCache,'hpSpin/hpCache must be exposed');
  const host=mkEl();
  sandbox.hpSpin.show(host,{delay:0});
  assert.equal(host.children.length,1,'spinner box must be appended');
  assert(host.children[0].children[0].className.includes('hp-spinner'),'spinner ring must be rendered');
  sandbox.hpSpin.hide(host);
  assert.equal(host.children[0].isConnected,false,'hide must detach the spinner box');
  sandbox.hpCache.set('k',{a:1},60000);
  assert.equal(JSON.stringify(sandbox.hpCache.get('k')),JSON.stringify({a:1}),'cache round-trip');
  sandbox.hpCache.set('old',{a:2},-1);
  assert.equal(sandbox.hpCache.get('old'),null,'expired cache entries must not be served');
  sandbox.hpAuth.clear();
  assert.equal(sandbox.hpCache.get('k'),null,'clear() must drop cached business data');
}

// 8) 顾客端同口径：统一品牌转圈、文字占位清零
const styleCss=read('dist/client/style.css');
assert(styleCss.includes('.hp-spinner{')&&styleCss.includes('.hp-spinbox{'),'customer style.css must define the brand spinner');
const dining=js('dining.js'), app=js('app.js'), qing=js('qing.js'), indexHtml=read('dist/client/index.html');
assert(dining.includes('aria-label="Loading"><span class="hp-spinner"></span>'),'menu loading state must be spinner-only');
assert(!dining.includes('正在确认今日菜单')&&!dining.includes('正在确认桌台'),'dining.js text loading placeholders must be gone');
assert(!app.includes("T('Checking your sign-in…','正在确认登录状态…')"),'account sign-in placeholder must be a spinner');
assert(!app.includes("T('Connecting…','正在连接…')"),'guest code connecting placeholder must be a spinner');
assert(!qing.includes('正在查询…'),'qing waiting state must be a spinner');
assert(indexHtml.includes('id="app-startup"')&&indexHtml.includes('hp-spinner'),'app startup splash must show the brand spinner');

console.log('v83-smooth-test: all assertions passed');
