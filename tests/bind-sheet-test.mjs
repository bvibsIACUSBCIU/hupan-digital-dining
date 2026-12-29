// Regression: v61 bind sheet never opened because renderBindSheet() called
// closeBindSheet() first, which reset bindSheetOpen=false and made the render
// guard return immediately. Guard the invariant at source level.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../dist/client/dining.js', import.meta.url), 'utf8');
const start = src.indexOf('function renderBindSheet()');
assert.ok(start >= 0, 'renderBindSheet exists');
const body = src.slice(start, src.indexOf('\n}', start));
const preamble = body.slice(0, body.indexOf('const sheet=document.createElement'));
assert.ok(!preamble.includes('closeBindSheet()'), 'renderBindSheet must not call closeBindSheet before rendering (it resets bindSheetOpen)');
assert.ok(body.includes("if(!bindSheetOpen)return"), 'renderBindSheet keeps the open guard');
assert.ok(src.includes('function openBindSheet(){bindSheetOpen=true;renderBindSheet()}'), 'openBindSheet sets the flag before rendering');
console.log('bind-sheet test PASS');
