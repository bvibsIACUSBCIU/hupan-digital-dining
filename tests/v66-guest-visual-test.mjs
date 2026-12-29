import assert from 'node:assert/strict';
import fs from 'node:fs';

/* v66 顾客端视觉修复回归（对应设计图 01/03/07 对照差异） */
const gallery=fs.readFileSync('dist/client/gallery.js','utf8');
const dining=fs.readFileSync('dist/client/dining.js','utf8');
const app=fs.readFileSync('dist/client/app.js','utf8');

/* 01 首页招牌卡价格：菜品金额字段是 priceFils（分），必须走 amount(priceFils)，
   曾误用 amount(d.price) 导致价格缩小 100 倍（AED 388 显示 3.88）。 */
const sig=gallery.slice(gallery.indexOf('function homeSignature'),gallery.indexOf('function home()'));
assert.ok(sig.includes('amount(d.priceFils'),'招牌卡价格必须用 priceFils 渲染');
assert.ok(!sig.includes('amount(d.price)'),'招牌卡不得再用 amount(d.price)');

/* 01 首页状态行：显示今日截单时间（与服务端 schedule 口径一致的 22:45/23:45）。 */
const status=gallery.slice(gallery.indexOf('function homeStatus'),gallery.indexOf('function homeSignature'));
assert.ok(status.includes("'23:45'")&&status.includes("'22:45'"),'状态行须按迪拜星期计算截单时间');
assert.ok(status.includes('截单'),'状态行须含截单文案');

/* 顶栏品牌字标：书法 logo 旁有 HU PAN / DUBAI 字标（设计图 01）。 */
assert.ok(app.includes('brand-word')&&app.includes('>HU PAN<'),'顶栏须含 HU PAN DUBAI 字标');

/* 03 结算页标题与设计图一致：确认订单。 */
assert.ok(dining.includes("T('Confirm order','确认订单')"),'结算页标题应为确认订单');

/* 07 订位时段：只渲染营业窗口内时段（服务端 inHours），窗口外不刷屏。 */
assert.ok(dining.includes('slot.inHours!==false'),'时段渲染须按 inHours 过滤');

console.log('v66 guest visual regression ok');
