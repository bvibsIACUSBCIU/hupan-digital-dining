import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const ui = readFileSync(new URL('../dist/client/marketing-ui.js', import.meta.url), 'utf8');
// R1: checklist text follows state, not hard-coded "filled"
assert.match(ui, /尚未填写标题与正文/);
assert.match(ui, /已填写标题与正文/);
assert.doesNotMatch(ui, /\['title'.*已填写/s);
// R2: submit guard runs before the API call, toasts and focuses the missing field
const submit = ui.slice(ui.indexOf("$('compose').addEventListener('submit'"));
assert.ok(submit.indexOf('标题和正文都要填写') < submit.indexOf("api('campaigns'"), 'guard must precede save request');
assert.match(submit, /\.focus\(\)/);
// whitespace-only counts as empty on both checks
assert.match(ui, /\$\('body'\)\.value\.trim\(\)/);
console.log('v87 marketing empty-body: PASS');
