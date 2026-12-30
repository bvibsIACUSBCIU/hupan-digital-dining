import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const dining=read('dist/client/dining.js');
// 申请时间格式化：不得再把毫秒时间戳切片展示
assert(!dining.includes("String(o.cancel_requested_at).replace('T',' ')"),'raw ms timestamp still rendered');
assert(dining.includes("new Date(Number(o.cancel_requested_at))")&&dining.includes("timeZone:'Asia/Dubai'"),'cancel time not formatted in Dubai tz');
// 订位午/晚市分组（17:00 界）
assert(dining.includes("slot.time<'17:00'")&&dining.includes('res-group')&&dining.includes('data-period'), 'lunch/dinner grouping missing');
assert(dining.includes("T('Lunch','午餐')")&&dining.includes("T('Dinner','晚餐')")&&dining.includes('resSeg'),'segment toggle missing (v71 design 07)');
const dcss=read('dist/client/dining.css');
assert(dcss.includes('.res-times-row')&&dcss.includes('.res-seg'),'group css missing');
const ops=read('dist/client/operations-ui.js');
// 待取消审批队列片仅老板/店长可见
assert(ops.includes("const canCancel=['owner','manager'].includes(data.role)"),'cancel chip gate missing');
assert(ops.includes("k!=='cancel'||canCancel"),'cancel chip filter missing');
// 厨房：状态筛选收敛 + 页脚厨房文案
assert(ops.includes('kitchenTrimmed')&&ops.includes("'preparing','ready','completed','cancelled'"),'kitchen filter trim missing');
assert(ops.includes('备餐以已录 POS 批次为准'),'kitchen banner text missing');
// 营销页残留隐藏标题清除
const mkt=read('dist/client/marketing.html');
assert(!mkt.includes('请先登录营销员工账号'),'marketing residual h2 still present');
console.log('v67 fixes ok');
