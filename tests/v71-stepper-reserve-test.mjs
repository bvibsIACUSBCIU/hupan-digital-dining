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
// dining.css 括号必须平衡：曾有 @media(min-width:1100px) 未闭合，把订位/绑桌/进度条等
// 全部规则吞进宽屏媒体查询，窄屏（手机/Telegram）整体失效——订位页「完全不行」的根因之一。
const stripped=css.replace(/\/\*[\s\S]*?\*\//g,'');
let depth=0;for(const ch of stripped){if(ch==='{')depth++;else if(ch==='}')depth--}
assert.equal(depth,0,'dining.css brace depth must be 0');
// --brand/--card/--muted 必须有定义：订位步进器 + 钮等用 var(--brand)，曾因无定义而白底白字不可见。
assert(css.includes('--brand:var(--hp-action)')&&css.includes('--card:var(--hp-surface)')&&css.includes('--muted:var(--hp-secondary)'),'legacy var aliases missing');
console.log('v71 stepper + reserve ok');
