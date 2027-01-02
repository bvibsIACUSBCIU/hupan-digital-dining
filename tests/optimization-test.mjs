import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
// No native dialogs anywhere in client JS (they are silently cancelled by automation).
for(const f of readdirSync(new URL('../dist/client',import.meta.url)).filter(x=>x.endsWith('.js'))){
  const src=read('dist/client/'+f).replace(/\/\*[\s\S]*?\*\//g,'');
  assert(!/(^|[^.\w])(confirm|alert|prompt)\s*\(/.test(src),f+' still uses a native dialog');
}
// v60 everywhere, modal loaded before business scripts.
for(const f of readdirSync(new URL('../dist/client',import.meta.url)).filter(x=>x.endsWith('.html'))){
  const src=read('dist/client/'+f);
  assert(!src.includes('v46'),f+' still references v45');
  for(const m of src.matchAll(/\?v=(\d+)/g))assert.equal(m[1],'105',f+' has ?v='+m[1]);
}
const index=read('dist/client/index.html');
assert(index.includes('data-release="105"')&&index.includes('/v105/app.js?v=105')&&index.includes('/v105/dining.js?v=105'));
assert(index.indexOf('confirm-modal.js')<index.indexOf('/v105/app.js'));
assert(read('dist/server/index.js').includes('versionedScript'),'worker serves versioned scripts');
// v60 admin shell on every management page, legacy entries converged.
for(const f of ['operations.html','tables.html','settlement.html','marketing.html','launch.html','audit.html','staff.html','reservations.html','staff-login.html']){
  const src=read('dist/client/'+f);
  assert(src.includes('/admin.css?v=105'),f+' missing admin.css');
  assert(src.includes('/role-nav.js?v=105'),f+' missing role shell');
}
const shell=read('dist/client/role-nav.js');
assert(shell.includes('hp-shell-nav')&&shell.includes('shortcutBlocked')&&shell.includes('pushLayer')&&shell.includes('aria-current'));
const adminCss=read('dist/client/admin.css');
for(const token of ['#24382F','#E8B34B','#F5F4EC','#173448','#305343','min-height:44px','min-height:48px','font-size:16px','hp-state','hp-detail-open'])
  assert(adminCss.includes(token),'admin.css missing '+token);
// Key behaviours wired.
const ops=read('dist/client/operations-ui.js');
assert(ops.includes('登记收款并完结')&&ops.includes('尚未登记收款')&&ops.includes('/settlement?order='));
assert(ops.includes('followQueue')&&ops.includes('offerClearTable')&&ops.includes('核单并收款'));
const diningJs=read('dist/client/dining.js');
assert(diningJs.includes('t_')&&diningJs.includes('bindTable')&&diningJs.includes('dish-textcard')&&diningJs.includes('10000'));
assert(read('dist/server/tables.js').includes('startapp=t_'));
assert(read('dist/server/operations.js').includes("status IN ('completed','cancelled','rejected')"));
assert(read('dist/client/settlement.js').includes("get('order')"));
assert(read('dist/client/tables.js').includes('并桌')&&read('dist/client/tables.js').includes('首单至今')&&read('dist/client/tables.js').includes('座位'));
assert(read('dist/server/marketing.js').includes('deleteMessage')&&read('dist/client/marketing-ui.js').includes('下线并删除'));
assert(read('dist/server/qing-knowledge.js').includes('knowledge/delete')&&read('dist/client/knowledge-ui.js').includes('kbDelete'));
assert(ops.includes('hpTodo')&&ops.includes('hpBulk')&&ops.includes('hpSound'));
// v58 queue+detail, merge only POS-entered same sitting, page-scoped counts, whole-order handover.
assert(ops.includes('hp-queue-layout')&&ops.includes('orderDetail')&&ops.includes('selectOrder')&&ops.includes('detailResult'));
assert(ops.includes('x.pos_ref')&&ops.includes('mergeExcluded')&&ops.includes('不混收'));
assert(ops.includes('本页')&&ops.includes('确认本单上桌')&&ops.includes('只补完结'));
assert(ops.includes('payMethodList().includes(k)')&&ops.includes('dataset.manual'));
assert(read('dist/client/settlement.js').includes("get('order')")&&read('dist/client/settlement.js').includes('b.hidden=!ok'));
assert(read('dist/client/launch-ui.js').includes('一键售罄'));

// v58 batch2: cockpit metrics basis, manager cancel pinning, KDS, dual mode, off-screenshot modules.
assert(ops.includes('hpCockpit')&&ops.includes('当日净收')&&ops.includes('不是已结单数')&&ops.includes('平均订单金额')&&ops.includes('七日渠道'));
assert(ops.includes('待取消审批 · 已等')&&ops.includes('超时'));
assert(ops.includes('hp-kds')&&ops.includes('整单备妥')&&ops.includes('已冻结')&&ops.includes('data-kds-select')&&ops.includes('菜品售罄'));
assert(read('dist/server/operations.js').includes('AS cancel_requested_at FROM guest_orders')&&read('dist/server/operations.js').includes('delivered_at'));
assert(ops.includes('hpDualMode')&&ops.includes('saveOpsContext')&&read('dist/client/tables.js').includes('saveTablesContext'));
assert(ops.includes('必达通知，不可关闭')&&ops.includes('notifySound')&&ops.includes('定位对象'));
assert(ops.includes('不宣称因果')&&ops.includes('未知（供应商未返回价格）'));
const tables=read('dist/client/tables.js');
assert(tables.includes('受影响')&&tables.includes('版本冲突')&&tables.includes('桌码打印/轮换需老板或店长授权')&&tables.includes('上桌/看单'));
const mkt=read('dist/client/marketing-ui.js');
assert(mkt.includes('hpMkDraft')&&mkt.includes('mkChecklist')&&mkt.includes('不自动重发')||mkt.includes('不要重复发布'));
assert(read('dist/client/settlement.js').includes('ticketFilter')&&read('dist/client/settlement.js').includes('点差额进原票'));
assert(read('dist/client/reservations.js').includes('分配前重新核对')&&read('dist/client/reservations.js').includes('未确认：可直接取消'));
const launch=read('dist/client/launch-ui.js');
assert(launch.includes('价格对照')&&launch.includes('文字卡')&&launch.includes('积分当前关闭')&&read('dist/client/launch.html').includes('优惠券已接通顾客结账页'));
assert(read('dist/client/knowledge-ui.js').includes('顾客可见标题')&&read('dist/client/knowledge-ui.js').includes('草稿（未发布/已撤下）'));
assert(read('dist/client/staff-ui.js').includes('会话立即失效')&&read('dist/client/staff-ui.js').includes('受保护'));
assert(read('dist/client/audit.js').includes('audit-change')&&read('dist/client/audit.css').includes('position:sticky'));
assert(read('dist/client/staff-login.html').includes('/stafflogin')&&read('dist/client/staff-login.html').includes('必达通知'));

// v60 batch3 acceptance fixes: detail back truly hides layer; deep links survive staff login.
assert(ops.includes('detailOpen')&&ops.includes("aside.hidden=true")&&ops.includes('if(!detailOpen)'),'detail close must hide layer and not reopen on refresh');
assert(ops.includes("q.set('order',ord)")&&ops.includes("q.set('hash'"),'operations 401 must preserve order/hash through login');
const login=read('dist/client/staff-login.js');
assert(login.includes('nextOrder')&&login.includes('nextHash')&&login.includes("'?order='+encodeURIComponent(nextOrder)"),'staff login must restore deep-link target');
assert(read('dist/client/launch-ui.js').includes('&hash='),'launch 401 must preserve anchor');
assert(read('dist/client/settlement.js').includes('next=settlement&order='),'settlement login must preserve preselected order');
assert(read('dist/client/tables.html').includes('/staff-login?next=tables'),'tables login must return to tables');
assert(read('dist/client/reservations.html').includes('/staff-login?next=reservations'),'reservations login must return to reservations');

// v60 defect fixes: coupon checkout entry, marketing image delete, pending price keeps dish visible.
const diningV60=read('dist/client/dining.js');
assert(diningV60.includes('couponBox')&&diningV60.includes("commerce('coupon'")&&diningV60.includes("commerce('coupons'")&&diningV60.includes('coupon_code:couponDiscount()'),'checkout must offer coupon code + available coupons and send coupon_code');
/* v78 更新（Beta 2026-12-31 启用 VAT）：期望总额改走 payableFils()——小计-优惠+VAT，
   与服务端 computeTotals 同口径；原断言核对的「净优惠」语义已并入 payableFils。 */
assert(diningV60.includes('expected_total_fils:payableFils()'),'expected total must use payableFils (subtotal - coupon discount + VAT)');
assert(read('dist/server/loyalty.js').includes("/api/commerce/coupons"),'guest available-coupons endpoint');
assert(read('dist/server/index.js').includes("'/api/commerce/coupons'"),'coupons route wired');
const mktSrv=read('dist/server/marketing.js');
assert(mktSrv.includes("/api/marketing/image/delete")&&mktSrv.includes('image_referenced'),'image delete endpoint with reference guard');
assert(read('dist/client/marketing-ui.js').includes('deleteUploadedImage')&&read('dist/client/marketing-ui.js').includes('data-del-image'),'image library delete entry');
const menuJs=read('dist/server/menu.js');
assert(menuJs.includes('pendingPriceFils'),'pending price stored separately from current price');
assert(read('dist/server/launch.js').includes('pendingPriceFils,...item'),'guest catalog must not leak pending price');
assert(launch.includes('待审新价')&&launch.includes('继续按现价对顾客可见'),'launch UI explains pending price behaviour');

import {execFileSync} from 'node:child_process';
for(const f of readdirSync(new URL('../dist/client',import.meta.url)).filter(x=>x.endsWith('.js')))execFileSync(process.execPath,['--check',new URL('../dist/client/'+f,import.meta.url).pathname]);
console.log('PASS optimization v60 batch3 acceptance + no native dialogs, v58, settle-and-complete, queue follow, clear-table prompt, startapp table code, bind entry, text cards, history retention.');
