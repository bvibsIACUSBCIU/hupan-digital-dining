import assert from 'node:assert/strict';
import fs from 'node:fs';

/* v76 语言统一批回归（BUG 清单 2026-12-30：B-03 / B-04 / B-06） */
const read=p=>fs.readFileSync('dist/client/'+p,'utf8');

/* B-03：finance / settlement / tables 三页接入统一 hpI18n：
   初始化读 hpLang、切换走 hpI18n.set、监听 hp-lang-change 回同步。 */
for(const [file,init] of [['finance.js',"en=window.hpI18n?.lang==='en'"],
    ['settlement.js',"en=window.hpI18n?.lang==='en'"],
    ['tables.js',"english=window.hpI18n?.lang==='en'"]]){
  const js=read(file);
  assert.ok(js.includes(init),file+' 初始化须读 hpI18n 语言偏好');
  assert.ok(js.includes('hp-lang-change'),file+' 须监听 hp-lang-change');
  assert.ok(js.includes('hpI18n.set'),file+' 切换须走 hpI18n.set 持久化');
  assert.ok(!js.includes('dataset.zh??='),file+' 不得再用旧的本地 data-en 缓存交换');
}
/* 三页静态文案：每个 data-en 元素必须成对带 data-zh（hpI18n.apply 的交换前提）。 */
for(const file of ['finance.html','settlement.html','tables.html']){
  const html=read(file);
  for(const m of html.matchAll(/<[^>]*?data-en="[^"]*"[^>]*?>/g))
    assert.ok(m[0].includes('data-zh='),file+' 有 data-en 无 data-zh: '+m[0].slice(0,80));
}

/* B-04：双语并排残留清扫。 */
const settle=read('settlement.html');
for(const bad of ['全部 / All','仅差额 / Differences','现金 / Cash','已退款 / Refunded'])
  assert.ok(!settle.includes(bad),'settlement 筛选 option 不得再并排: '+bad);
assert.ok(settle.includes('data-zh="全部" data-en="All"'),'settlement 筛选 option 须单语化');
const launch=read('launch.html');
assert.ok(launch.includes('data-zh="批量导入" data-en="Import"'),'launch 批量导入 summary 须单语化');
assert.ok(!launch.includes('批量导入 / Import'),'launch 不得再出现并排 summary');
const launchUi=read('launch-ui.js');
for(const bad of ["nameZh+' / '+nameEn",'菜品已保存 / Product saved','营业配置已保存 / Saved','操作未完成 / Request failed'])
  assert.ok(!launchUi.includes(bad),'launch-ui 不得再并排: '+bad);
assert.ok(launchUi.includes('catName')&&launchUi.includes('hp-lang-change'),'launch-ui 分类名须按语言取值并在切换后重建');

/* B-06：死代码与陈旧诊断串。 */
const galleryCss=read('gallery.css');
assert.ok(!galleryCss.includes('.film'),'gallery.css .film 死规则须清除');
assert.ok(!galleryCss.includes('--tiles'),'gallery.css --tiles 死变量须清除');
const app=read('app.js');
assert.ok(!app.includes('const subtotal='),'app.js 无人调用的 subtotal 须清除');
assert.ok(!app.includes("'v62'"),'app.js appVersion 不得再硬编码 v62');
const dining=read('dining.js');
assert.ok(!dining.includes("'v63'"),'dining.js diningVersion 不得再硬编码 v63');

console.log('v76 lang unify regression ok');
