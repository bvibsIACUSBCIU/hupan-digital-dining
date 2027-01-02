/* v93 顾客端文案口径回归（Beta 2027-01-01：「页面明示『本桌将在提交订单时自动开台』删掉，
   用户不需要知道管理需要知道的」）：顾客端不得出现开台/餐次/核单/收银机等内部管理概念，
   绑桌后只保留顾客信息（用餐方式 + 桌号）；自动开桌的功能行为不在本测试范围（v91 已覆盖）。 */
import assert from 'node:assert';
import fs from 'node:fs';

const diningJs = fs.readFileSync('dist/client/dining.js', 'utf8');
const appJs = fs.readFileSync('dist/client/app.js', 'utf8');
const index = fs.readFileSync('dist/client/index.html', 'utf8');

/* 1) Beta 点名删除的句子及其变体彻底消失 */
for (const phrase of ['本桌将在提交订单时自动开台', '提交订单时自动开台', 'opens automatically when you submit'])
  assert.ok(!diningJs.includes(phrase), `顾客端不得出现「${phrase}」`);

/* 2) 绑桌流程只剩顾客语言：桌号信息在位，餐次概念清零 */
assert.ok(diningJs.includes('已绑定桌号，可直接下单'), '未开台绑桌状态改为顾客语言');
assert.ok(diningJs.includes("T('Table bound','已绑定桌号')"), '已开台绑桌状态只说已绑定桌号');
assert.ok(diningJs.includes("T('Bound to table ','已绑定桌号 ')"), '绑桌成功 toast 只报桌号');
for (const phrase of ['当前餐次', '退出餐次', '餐次已结束'])
  assert.ok(!diningJs.includes(phrase), `顾客端不得出现「${phrase}」`);
assert.ok(diningJs.includes('本次用餐已结束'), 'table_closed 改顾客语言');
assert.ok(diningJs.includes('离开当前桌台并新开一单') && diningJs.includes('离开桌台并新开一单'), '离开桌台改顾客语言');

/* 3) 订单状态名不暴露核单/收银机等内部环节（dining.js 订单卡+进度条、app.js 状态 toast） */
for (const [file, src] of [['dining.js', diningJs], ['app.js', appJs]]) {
  for (const phrase of ['待员工核单', '已核单', '已录收银机', 'In POS', 'Awaiting staff review'])
    assert.ok(!src.includes(phrase), `${file} 顾客状态名不得出现「${phrase}」`);
}
assert.ok(diningJs.includes("submitted:T('Awaiting confirmation','待餐厅确认')"), 'submitted 改「待餐厅确认」');
assert.ok(diningJs.includes("preparing:T('Preparing','备餐中')"), 'preparing 只说「备餐中」');

/* 4) 资源钉 = 95 */
assert.ok(index.includes('data-release="100"') && index.includes('/v100/app.js?v=100') && index.includes('/v100/dining.js?v=100'), 'index pins v99');

/* 5) v94 收尾（Beta 2027-01-01 00:36 拍板）：「员工核单/核准/员工确认」统一改「餐厅确认」，
   顾客端（含青瓷事实回复）不得再出现员工核单类表述，信息不丢。 */
const qingFacts = fs.readFileSync('dist/server/qing-facts.js', 'utf8');
for (const [file, src] of [['dining.js', diningJs], ['app.js', appJs], ['qing-facts.js', qingFacts]]) {
  for (const phrase of ['员工核单', '员工核准', '员工确认', '员工核实', '服务员核单', 'Submit for staff review', 'Staff confirmation is required'])
    assert.ok(!src.includes(phrase), `${file} 顾客文案不得出现「${phrase}」`);
}
assert.ok(diningJs.includes('餐厅确认时按实际距离核定'), '运费预估说明改餐厅确认口径');
assert.ok(diningJs.includes('运费预估 · 以餐厅确认为准'), '运费预估图例改餐厅确认口径');
assert.ok(diningJs.includes('申请须经餐厅确认'), '提交条款勾选改餐厅确认口径');
assert.ok(diningJs.includes('餐厅确认后才会处理'), '订单详情改餐厅确认口径');
assert.ok(diningJs.includes('须经餐厅确认') && diningJs.includes('由餐厅确认'), '预约说明与期望时间改餐厅确认口径');
assert.ok(qingFacts.includes('提交申请后须经餐厅确认'), '青瓷回复改餐厅确认口径');

console.log('PASS v93+v94: customer copy hides internal ops concepts (auto-open notice removed, sitting/核单/POS wording gone, 员工核单类统一改餐厅确认), pins 95.');
