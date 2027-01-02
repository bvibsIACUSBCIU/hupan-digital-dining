/* v104 核单弹窗运费文案与实际计费对齐（独立验收实测发现）：外卖核单弹窗
   选「迪拜云溪港」时旧标签「员工核实的免运区域」无条件把区域称作免运区域，
   但 AED 111.30 的单未满 300 仍收运费 50。计费规则本身正确（服务端
   deliveryQuote：云溪港小计满 300、市内满 500 才免运），错的是文案。
   回归口径：弹窗标签改中性「配送区域」；弹窗新增本单运费提示，按与服务端
   同口径的 reviewFeeQuote 现算——实际运费为 0 才出现「免运费」，未达门槛
   写明门槛与本单运费/总额；顾客端预估的「免运费」必须由公式算出 0 才显示。 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {deliveryQuote}=await import('../dist/server/delivery.js');

const ops=fs.readFileSync('dist/client/operations-ui.js','utf8');

/* 1) 弹窗运费口径函数：抽取求值，矩阵 + 与服务端员工核定交叉核对。 */
const start=ops.indexOf('const reviewFeeQuote=');
assert.ok(start>=0,'operations-ui 须含 reviewFeeQuote');
const fnText=ops.slice(start,ops.indexOf('\n};',start)+2).replace('const reviewFeeQuote=','');
const quote=eval('('+fnText+')');
assert.equal(typeof quote,'function');

/* [菜品小计 fils, 区域, 公里, 期望运费 fils, 期望免运] */
const cases=[
 [11130,'creek',1,5000,false],           /* 验收实测单：云溪港 111.30、1km → 50，不免 */
 [29900,'creek',10,5000,false],[30000,'creek',10,0,true],[30000,'creek',18,0,true],
 [49900,'creek',18,0,true],[10000,'creek',18,10000,false],
 [11130,'city',1,5000,false],[49900,'city',10,5000,false],[50000,'city',10,0,true],
 [50000,'city',18,0,true],[10000,'city',18,10000,false],
 [11130,'other',1,5000,false],[50000,'other',10,5000,false],[50000,'other',18,10000,false],
];
const addr={area:'TEST',building:'b',floor:'1',unit:'u'};
const staffFee=(sub,zone,km)=>deliveryQuote({...addr,km,creek:zone==='creek',city:zone!=='other'},sub,true).feeFils;
for(const [sub,zone,km,wantFee,wantFree] of cases){
 const got=quote(sub,zone,km);
 assert.equal(got.fee,wantFee,`${zone}/${km}km/${sub} 运费`);
 assert.equal(got.free,wantFree,`${zone}/${km}km/${sub} 免运标记`);
 assert.equal(got.fee,staffFee(sub,zone,km),`服务端交叉核对 ${zone}/${km}km/${sub}`);
}

/* 2) 弹窗文案接线：无无条件免运宣称；门槛文案与本单运费提示齐备。 */
assert.ok(!ops.includes('员工核实的免运区域'),'区域标签不得再称免运区域');
assert.ok(!ops.includes('免运费区域'),'员工端不得出现「免运费区域」无条件表述');
assert.ok(ops.includes('员工核实的配送区域'),'区域标签须为中性「配送区域」');
assert.ok(ops.includes('data-fee-hint'),'核单弹窗须有本单运费提示位');
assert.ok(ops.includes('reviewFeeQuote(o.subtotal_fils,zone,km)'),'提示须按本单小计现算运费');
assert.ok(ops.includes('迪拜云溪港：满 AED 300 免运费，本单未达门槛'),'云溪港未达门槛须写明 300 门槛');
assert.ok(ops.includes('迪拜市内：满 AED 500 免运费，本单未达门槛'),'市内未达门槛须写明 500 门槛');
assert.ok(ops.includes('本单免运费'),'实际运费为 0 时提示本单免运费');
assert.ok(ops.includes('本单运费 '),'未免运时提示须带本单运费金额');

/* 3) 计费规则未动：验收实测组合在服务端仍是运费 50、总额 = 小计 + 50。 */
const q=deliveryQuote({...addr,km:1,creek:true,city:true},11130,true);
assert.equal(q.feeFils,5000,'服务端云溪港未满 300 仍收 50（规则未动）');
assert.equal(q.totalFils,16130,'服务端总额口径未动');

/* 4) 顾客端结账预估：「免运费」只在公式算出 0 时显示，未满门槛显示金额。 */
const dining=fs.readFileSync('dist/client/dining.js','utf8');
assert.ok(dining.includes("(est?amount(est):T('Free delivery','免运费'))"),'顾客端免运费文案须由预估值是否为 0 决定');
const dStart=dining.indexOf('const deliveryEstimateFils=');
const dFn=dining.slice(dStart,dining.indexOf('};',dStart)+1).replace('const deliveryEstimateFils=','');
const estimate=eval('('+dFn+')');
assert.equal(estimate(11130,'creek','le15'),5000,'顾客端云溪港 111.30 预估运费须为 50 而非免运');
assert.equal(estimate(30000,'creek','le15'),0,'顾客端云溪港满 300 预估免运');

console.log('v104 fee copy tests passed');
