import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const admin=read('dist/client/admin.css');
const settle=read('dist/client/settlement.css');
const settleHtml=read('dist/client/settlement.html');
const resv=read('dist/client/reservations.css');

// v79（Beta 2026-12-31）：管理端侧边栏被压成大半圆胶囊——根因是 settlement.css 的裸 nav
// 通用选择器（收银页内页签胶囊：border-radius:999px + display:flex + flex-wrap）漏进
// role-nav 注入的 <nav class="hp-shell-nav">（财务页也加载 settlement.css 且无自有 nav，
// 侧栏被整条胶囊化）。修复：通用 nav 规则收敛作用域 + 侧栏容器显式直角矩形。

// 1) 侧栏容器显式直角贴边（桌面基础规则 + 手机底栏规则）
const shellBase=admin.slice(admin.indexOf('.hp-shell-nav{'),admin.indexOf('.hp-shell-brand{'));
assert(shellBase.includes('border:0;border-radius:0'),'shell nav must be explicitly rectangular');
const mobileShell=admin.slice(admin.indexOf('@media(max-width:860px)'));
assert(mobileShell.includes('flex-wrap:nowrap;border-radius:0'),'mobile shell nav must stay rectangular, no wrap');

// 2) settlement.css 不得再有裸 nav 元素选择器；页签胶囊收敛到 .settle-tabs 且 HTML 已挂类
const settleCode=settle.replace(/\/\*[\s\S]*?\*\//g,'');
assert(!/(^|[}\s,])nav[\s,{]/.test(settleCode),'settlement.css still has a bare nav selector that leaks into .hp-shell-nav');
assert(settle.includes('.settle-tabs{gap:8px;border-bottom:0;background:#eceadf;border:1px solid var(--rule);border-radius:999px'),
  'settlement tab pill rule must survive, scoped to .settle-tabs');
assert(settleHtml.includes('<nav class="settle-tabs">'),'settlement.html tab nav must carry .settle-tabs');

// 3) reservations.css 的裸 nav 同样收敛到本页 header nav（flex/wrap/padding/居中宽度曾漏进侧栏）
const resvCode=resv.replace(/\/\*[\s\S]*?\*\//g,'').replaceAll('header nav','');
assert(!/(^|[}\s,])nav[\s,{]/.test(resvCode),'reservations.css still has a bare nav selector');

// 4) 顶栏直角（手机深绿 App 顶栏同口径）
const topbar=admin.slice(admin.indexOf('.hp-topbar{'),admin.indexOf('.hp-topbar-store{'));
assert(topbar.includes('border-radius:0'),'topbar must be explicitly rectangular');

// 5) 括号平衡（v72 教训：未闭合 @media 会吞掉后续规则）
for(const [name,css] of [['admin.css',admin],['settlement.css',settle],['reservations.css',resv]]){
  const stripped=css.replace(/\/\*[\s\S]*?\*\//g,'');
  const open=(stripped.match(/\{/g)||[]).length, close=(stripped.match(/\}/g)||[]).length;
  assert.equal(open,close,`${name} braces unbalanced: ${open} vs ${close}`);
}

// 6) 导航项选中态小圆角胶囊是设计口径，必须保留（只改外层容器形状）
assert(admin.includes('.hp-shell-nav a.hp-shell-link{margin:3px 12px;padding:11px 14px;border-radius:11px'),
  'nav link pill radius must be preserved');

console.log('v79-sidebar-test: all assertions passed');
