import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const dining=read('dist/client/dining.js');
const css=read('dist/client/dining.css');
const app=read('dist/client/app.js');

// 1) 步进器缩小一号（Beta 2026-12-30：加减号按钮太大了），触控下限约 32px
const v71css=css.slice(css.indexOf('v71: menu steppers'));
assert(v71css.includes('.plate-stepper button{width:34px;height:34px}'),'plate stepper not shrunk');
assert(v71css.includes('.plate-row .plus-dish{width:34px;height:34px'),'plus-dish not shrunk');
assert(v71css.includes('.counter button{width:34px;height:34px'),'checkout counter not shrunk');
assert(!v71css.includes('width:44px;height:44px'),'oversized stepper remains in v71 block');

// 2) 订位页按设计图 07 重做：卡片结构、分段开关、底部固定提交栏
assert(dining.includes('res-card')&&dining.includes('res-submit-bar'),'reserve cards / sticky submit bar missing');
assert(dining.includes('data-res-summary')&&dining.includes('updateResSummary'),'sticky summary not wired');
assert(dining.includes("T('My bookings','我的订位')"),'my-bookings link missing');
assert(dining.includes('res-contact'),'contact card missing');
assert(dining.includes('餐厅确认后订位才会生效'),'confirm note missing');
// 功能口径保留：TG 自动填入、隐藏 select 仍是提交数据源、午/晚市 17:00 分界与营业窗口过滤不变
assert(dining.includes('telegram_username')&&dining.includes('tgAuto'),'telegram autofill removed');
assert(dining.includes('res-time-select')&&dining.includes("slot.inHours!==false"),'time select / in-hours filter changed');
assert(dining.includes("slot.time<'17:00'"),'lunch/dinner boundary changed');
// 分段开关动作已注册
assert(app.includes('resSeg'),'resSeg action not registered');
assert(typeof dining==='string'&&dining.includes('function resSeg'),'resSeg function missing');
console.log('v71 stepper + reserve ok');
