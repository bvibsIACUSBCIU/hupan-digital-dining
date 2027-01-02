/* v88 订单队列布局修复回归（Beta 2026-12-31 录屏反馈）：
   1) #queueState / #hpBulk 必须插到 #queueLayout 之前，不得成为网格项把列表挤进详情列；
   2) ≥1280 双列只在详情打开（.hp-detail-on）时生效，关闭详情不预留 440px 列；
   3) 队列卡片与最新订单只显示短码 HP-XXXXXXXX，全号在 title 中；
   4) 状态徽标不被挤压（flex:none + nowrap），hidden 批量条真正隐藏；
   5) 顶部指标 #opmetrics 五等列、标签独行、数字不折行；
   6) 资源钉全量 = 88。 */
import {readFileSync} from 'node:fs';
import assert from 'node:assert';
const ui=readFileSync('dist/client/operations-ui.js','utf8');
const admin=readFileSync('dist/client/admin.css','utf8');
const ops=readFileSync('dist/client/operations.css','utf8');

assert(ui.includes("($('queueLayout')||$('list')).before(box)"),'queueState must anchor before #queueLayout');
assert(ui.includes("($('queueLayout')||$('list')).before(bulk)"),'hpBulk must anchor before #queueLayout');
assert(!ui.includes("$('list').before(box)")&&!ui.includes("$('list').before(bulk)"),'no helper bar may insert before #list (inside grid)');

assert(admin.includes('.hp-queue-layout.hp-detail-on{grid-template-columns:minmax(0,1fr) minmax(340px,440px)}'),'two-col grid gated by .hp-detail-on');
assert(!/\.hp-queue-layout\{grid-template-columns/.test(admin),'bare two-col template must be gone');
assert(ui.includes("layout.classList.add('hp-detail-on')")&&ui.includes("classList.remove('hp-detail-on')"),'renderDetail/closeDetail toggle .hp-detail-on');

assert(ui.includes('const shortId='),'shortId helper exists');
assert(ui.includes('title="${esc(o.id)}"')&&ui.includes('${esc(orderNo(o))}'),'card title uses orderNo (v102 short no, legacy shortId fallback) with full id in title');
assert(ui.includes('class="hp-latest-id" title="'),'cockpit latest rows use shortId with full id in title');

assert(admin.includes('.entry-card .hp-tag{flex:none;white-space:nowrap}'),'queue card tags must not be squeezed');
assert(admin.includes('#hpBulk[hidden]{display:none!important}'),'hidden bulk bar must really hide');
assert(admin.includes('.entry-select strong{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'),'card title single-line ellipsis');

assert(ops.includes('#opmetrics{grid-template-columns:repeat(5,minmax(0,1fr))}'),'metrics five equal columns');
assert(ops.includes('#opmetrics small{display:block'),'metrics label on its own line');
assert(ops.includes('#opmetrics strong{display:block;white-space:nowrap'),'metrics numbers must not wrap');

console.log('v88 orders layout: PASS');

/* 契约条目 8：终态折叠区 */
assert(ui.includes('const splitDone=!data.kitchen&&!queue&&!isTerm({status:st})'),'terminal split only under All queue without explicit terminal status filter');
assert(ui.includes('class="hp-done-fold" id="doneFold"'),'folded terminal section rendered below main list');
assert(ui.includes('doneFoldOpen'),'fold open state persists across re-renders, default closed');
assert(ui.includes("if(['completed','cancelled','rejected'].includes(hit.status))doneFoldOpen=true"),'scan-locate expands fold for terminal orders');
assert(admin.includes('.hp-done-fold>summary'),'fold header styling with count');
console.log('v88 orders layout (item 8): PASS');
