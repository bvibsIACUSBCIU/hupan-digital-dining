import assert from 'node:assert/strict';
import fs from 'node:fs';

/* v75 小修复批回归（BUG 清单 2026-12-30：B-01 / B-02 / B-05） */
const dining=fs.readFileSync('dist/client/dining.js','utf8');
const finance=fs.readFileSync('dist/client/finance.js','utf8');
const qing=fs.readFileSync('dist/client/qing.js','utf8');

/* B-01 桌面「我的餐单」摘要行：金额必须是行小计（单价×数量），与 cartRows 口径一致；
   曾用 amount(d.priceFils) 只显示单价，数量≥2 时各行加总与菜品小计对不上。 */
const summary=dining.slice(dining.indexOf('function menuSummary'),dining.indexOf('function renderMenuPage'));
assert.ok(summary.includes('amount(d.priceFils*line.qty)'),'餐单摘要行金额须为单价×数量（行小计）');
assert.ok(!summary.includes('amount(d.priceFils)'),'餐单摘要行不得再只显示单价');
const rows=dining.slice(dining.indexOf('function cartRows'),dining.indexOf('let basketExpanded'));
assert.ok(rows.includes('amount(dish.priceFils*line.qty)'),'购物车行金额口径基准（行小计）仍须在位');

/* B-02 财务中心横幅：按所选账本 data.mode 渲染；data.live 是餐厅营业开关，
   正式营业后恒 true，会让演练账本也显示「正式账本」。 */
const bannerLine=finance.split('\n').find(l=>l.includes("$('banner').textContent"));
assert.ok(bannerLine&&bannerLine.includes("data.mode==='live'"),'财务横幅须按 data.mode 判断账本');
assert.ok(!bannerLine.includes('data.live'),'财务横幅不得再用 data.live 判断');

/* B-05 青瓷推荐行：金额口径与购物车一致（行小计），合计不变。 */
const cards=qing.slice(qing.indexOf('function qDishCards'),qing.indexOf('function addQingDishes'));
assert.ok(cards.includes('amount(d.priceFils*qty)'),'青瓷推荐行金额须为行小计（单价×数量）');
assert.ok(cards.includes('d.priceFils*qty,0'),'青瓷推荐合计口径须保持单价×数量累加');

console.log('v75 bugfix regression ok');
