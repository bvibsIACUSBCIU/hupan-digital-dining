import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
// No native dialogs anywhere in client JS (they are silently cancelled by automation).
for(const f of readdirSync(new URL('../dist/client',import.meta.url)).filter(x=>x.endsWith('.js'))){
  const src=read('dist/client/'+f).replace(/\/\*[\s\S]*?\*\//g,'');
  assert(!/(^|[^.\w])(confirm|alert|prompt)\s*\(/.test(src),f+' still uses a native dialog');
}
// v51 everywhere, modal loaded before business scripts.
for(const f of readdirSync(new URL('../dist/client',import.meta.url)).filter(x=>x.endsWith('.html'))){
  const src=read('dist/client/'+f);
  assert(!src.includes('v46'),f+' still references v45');
  for(const m of src.matchAll(/\?v=(\d+)/g))assert.equal(m[1],'51',f+' has ?v='+m[1]);
}
const index=read('dist/client/index.html');
assert(index.includes('data-release="51"')&&index.includes('/v51/app.js?v=51')&&index.includes('/v51/dining.js?v=51'));
assert(index.indexOf('confirm-modal.js')<index.indexOf('/v51/app.js'));
// Key behaviours wired.
const ops=read('dist/client/operations-ui.js');
assert(ops.includes('登记收款并完结')&&ops.includes('尚未登记收款')&&ops.includes('/settlement?order='));
assert(ops.includes('followQueue')&&ops.includes('offerClearTable')&&ops.includes('20261229-03'));
const dining=read('dist/client/dining.js');
assert(dining.includes('t_')&&dining.includes('bindTable')&&dining.includes('dish-textcard')&&dining.includes('10000'));
assert(read('dist/server/tables.js').includes('startapp=t_'));
assert(read('dist/server/operations.js').includes("status IN ('completed','cancelled','rejected')"));
assert(read('dist/client/settlement.js').includes("get('order')"));
assert(read('dist/client/tables.js').includes('并桌：')&&read('dist/client/tables.js').includes('已用餐'));
assert(read('dist/server/marketing.js').includes('deleteMessage')&&read('dist/client/marketing-ui.js').includes('下线并删除'));
assert(read('dist/server/qing-knowledge.js').includes('knowledge/delete')&&read('dist/client/knowledge-ui.js').includes('kbDelete'));
assert(ops.includes('hpTodo')&&ops.includes('hpBulk')&&ops.includes('hpSound'));
assert(read('dist/client/launch-ui.js').includes('一键售罄'));
import {execFileSync} from 'node:child_process';
for(const f of readdirSync(new URL('../dist/client',import.meta.url)).filter(x=>x.endsWith('.js')))execFileSync(process.execPath,['--check',new URL('../dist/client/'+f,import.meta.url).pathname]);
console.log('PASS optimization: no native dialogs, v51, settle-and-complete, queue follow, clear-table prompt, startapp table code, bind entry, text cards, history retention.');
