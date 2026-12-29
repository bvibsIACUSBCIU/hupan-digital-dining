import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
// No native dialogs anywhere in client JS (they are silently cancelled by automation).
for(const f of readdirSync(new URL('../dist/client',import.meta.url)).filter(x=>x.endsWith('.js'))){
  const src=read('dist/client/'+f).replace(/\/\*[\s\S]*?\*\//g,'');
  assert(!/(^|[^.\w])(confirm|alert|prompt)\s*\(/.test(src),f+' still uses a native dialog');
}
// v57 everywhere, modal loaded before business scripts.
for(const f of readdirSync(new URL('../dist/client',import.meta.url)).filter(x=>x.endsWith('.html'))){
  const src=read('dist/client/'+f);
  assert(!src.includes('v46'),f+' still references v45');
  for(const m of src.matchAll(/\?v=(\d+)/g))assert.equal(m[1],'57',f+' has ?v='+m[1]);
}
const index=read('dist/client/index.html');
assert(index.includes('data-release="57"')&&index.includes('/v57/app.js?v=57')&&index.includes('/v57/dining.js?v=57'));
assert(index.indexOf('confirm-modal.js')<index.indexOf('/v57/app.js'));
assert(read('dist/server/index.js').includes('versionedScript'),'worker serves versioned scripts');
// v57 admin shell on every management page, legacy entries converged.
for(const f of ['operations.html','tables.html','settlement.html','marketing.html','launch.html','audit.html','staff.html','reservations.html','staff-login.html']){
  const src=read('dist/client/'+f);
  assert(src.includes('/admin.css?v=57'),f+' missing admin.css');
  assert(src.includes('/role-nav.js?v=57'),f+' missing role shell');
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
const dining=read('dist/client/dining.js');
assert(dining.includes('t_')&&dining.includes('bindTable')&&dining.includes('dish-textcard')&&dining.includes('10000'));
assert(read('dist/server/tables.js').includes('startapp=t_'));
assert(read('dist/server/operations.js').includes("status IN ('completed','cancelled','rejected')"));
assert(read('dist/client/settlement.js').includes("get('order')"));
assert(read('dist/client/tables.js').includes('并桌：')&&read('dist/client/tables.js').includes('已用餐'));
assert(read('dist/server/marketing.js').includes('deleteMessage')&&read('dist/client/marketing-ui.js').includes('下线并删除'));
assert(read('dist/server/qing-knowledge.js').includes('knowledge/delete')&&read('dist/client/knowledge-ui.js').includes('kbDelete'));
assert(ops.includes('hpTodo')&&ops.includes('hpBulk')&&ops.includes('hpSound'));
// v57 queue+detail, merge only POS-entered same sitting, page-scoped counts, whole-order handover.
assert(ops.includes('hp-queue-layout')&&ops.includes('orderDetail')&&ops.includes('selectOrder')&&ops.includes('detailResult'));
assert(ops.includes('x.pos_ref')&&ops.includes('mergeExcluded')&&ops.includes('不混收'));
assert(ops.includes('本页')&&ops.includes('确认本单上桌')&&ops.includes('只补完结'));
assert(ops.includes('payMethodList().includes(k)')&&ops.includes('dataset.manual'));
assert(read('dist/client/settlement.js').includes("get('order')")&&read('dist/client/settlement.js').includes('b.hidden=!ok'));
assert(read('dist/client/launch-ui.js').includes('一键售罄'));
import {execFileSync} from 'node:child_process';
for(const f of readdirSync(new URL('../dist/client',import.meta.url)).filter(x=>x.endsWith('.js')))execFileSync(process.execPath,['--check',new URL('../dist/client/'+f,import.meta.url).pathname]);
console.log('PASS optimization: no native dialogs, v57, settle-and-complete, queue follow, clear-table prompt, startapp table code, bind entry, text cards, history retention.');
