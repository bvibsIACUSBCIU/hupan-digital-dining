// v99 回归：页头账户位身份未决门禁 + 版本钉。
// 缺陷（v98 复验部分通过项）：render() 页头账户按钮只看 S.user 不看
// identityReady，刷新时身份未决（S.user 暂为 null）先渲染「Sign in」，
// 判定完成才换 Member——已登录顾客刷新购物车/订单页必闪登录入口。
// 本测试提取 render() 的页头构建片段（真实源码）在 VM 中以四种身份
// 状态执行，断言产出的页头 HTML；非整文件字符串比对。仅本地自查，
// 不代表线上验收。
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const appSrc=fs.readFileSync('dist/client/app.js','utf8');
const start=appSrc.indexOf("const header=appRoot.querySelector('header')");
const endMark="accountTool+'</div>');";
const end=appSrc.indexOf(endMark,start);
assert.ok(start>=0&&end>start,'header snippet found');
const snippet=appSrc.slice(start,end+endMark.length);
assert.ok(snippet.includes('const accountTool=identityReady?'),'页头账户位应先按 identityReady 分支（accountTool）');

function buildHeader({identityReady,user}){
 const prelude=`
let identityReady=${identityReady};
const S={user:${user?JSON.stringify(user):'null'}};
let __header=null;
const appRoot={querySelector:()=>({})};
const setMarkup=(node,html)=>{__header=html;return true};
const E=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
const actionAttrs=action=>'data-action="'+E(JSON.stringify(Array.isArray(action)?action:[action]))+'"';
const T=(en,zh)=>en;
const icon=name=>'<svg data-icon="'+name+'"></svg>';
const qtyTotal=()=>0;
`;
 const ctx=vm.createContext({});
 return vm.runInContext(prelude+snippet+';__header',ctx,{filename:'header-extract.js'});
}

/* A：身份未决 + 实际已登录（刷新中）——绝不出现 Sign in / loginPage 动作，
   账户位应为中性占位（小转圈 + disabled，无动作）。 */
const a=buildHeader({identityReady:false,user:{id:7,name:'Web Tester'}});
assert.ok(!a.includes('Sign in'),'未决时页头不得出现 Sign in：'+a);
assert.ok(!a.includes('loginPage'),'未决时页头不得带 loginPage 动作');
assert.ok(a.includes('hp-spinner'),'未决时账户位应渲染转圈占位');
assert.ok(a.includes('disabled'),'占位按钮应为 disabled（不可点）');

/* B：身份未决 + 实际未登录——同样只许占位，不得抢先落 Sign in。 */
const b=buildHeader({identityReady:false,user:null});
assert.ok(!b.includes('Sign in'),'未决时（未登录）页头也不得出现 Sign in');
assert.ok(b.includes('hp-spinner'),'未决时（未登录）账户位应为转圈占位');

/* C：身份已决 + 已登录——渲染 Member 入口（go/member），无 Sign in。 */
const c=buildHeader({identityReady:true,user:{id:7,name:'Web Tester'}});
assert.ok(c.includes('aria-label="Member"'),'已登录应渲染 Member 入口');
assert.ok(c.includes('member'),'已登录入口应指向 member');
assert.ok(!c.includes('Sign in'),'已登录页头不得出现 Sign in');

/* D：身份已决 + 未登录——才渲染 Sign in（loginPage/member）。 */
const d=buildHeader({identityReady:true,user:null});
assert.ok(d.includes('aria-label="Sign in"'),'已决未登录应渲染 Sign in');
assert.ok(d.includes('loginPage'),'Sign in 应带 loginPage 动作');

/* 版本钉 v100 */
const index=fs.readFileSync('dist/client/index.html','utf8');
assert.ok(index.includes('data-release="105"')&&index.includes('/v105/app.js?v=105')&&index.includes('/v105/dining.js?v=105'),'index pins v99');

console.log('v99-header-identity-gate: ok');
