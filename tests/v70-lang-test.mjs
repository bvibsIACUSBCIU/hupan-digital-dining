import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const nav=read('dist/client/role-nav.js');
assert(nav.includes('hpI18n')&&nav.includes("localStorage.getItem('hpLang')")&&nav.includes('hp-lang-change'),'shared lang mechanism missing');
const res=read('dist/client/reservations.html');
assert(res.includes('id="lang"'),'reservations lang button missing');
for(const bad of ['返回工作台 · Operations','员工登录 · Staff sign-in','今天 · Today','刷新 · Refresh','上一页 · Previous','提交申请 · Request','分配桌位 · Assign table'])
  assert(!res.includes(bad),'reservations still hardcodes: '+bad);
const resJs=read('dist/client/reservations.js');
assert(resJs.includes('hpI18n')&&resJs.includes('const L=')&&resJs.includes("['待确认','Pending']"),'reservations js not lang-aware');
assert(!resJs.includes("'待确认 · Pending'"),'reservations js still bilingual states');
const launch=read('dist/client/launch.html');
assert(launch.includes('id="lang"'),'launch lang button missing');
for(const bad of ['菜单管理 / Menu','财务管理 / Finance','保存菜品 / Save','客户资产 / Customers'])
  assert(!launch.includes(bad),'launch still hardcodes: '+bad);
assert(read('dist/client/launch-ui.js').includes('hpI18n'),'launch toggle not wired');
const staff=read('dist/client/staff.html');
assert(!staff.includes('经营 / Operations'),'staff header still bilingual');
const ops=read('dist/client/operations.html');
assert(!ops.includes('营销 / Marketing'),'operations header still bilingual');
console.log('v70 lang ok');
