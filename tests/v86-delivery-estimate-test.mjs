/* v86 配送费预估展示（Beta 2026-12-31 拍板）：配送结账页按顾客自选区域/
   距离档位即时显示预估运费与含运费预估总额，明示以餐厅确认为准。
   回归口径：顾客端 deliveryEstimateFils 的四档费率与两档免运门槛必须与
   服务端 deliveryQuote 的员工核定口径逐项一致；预估只作展示，不改变
   提交载荷与服务端待核入账（expected_total 仍走 payableFils、不含运费）。 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {deliveryQuote}=await import('../dist/server/delivery.js');

const src=fs.readFileSync('dist/client/dining.js','utf8');
const start=src.indexOf('const deliveryEstimateFils=');
assert.ok(start>=0,'dining.js 须含 deliveryEstimateFils');
const fnText=src.slice(start,src.indexOf('};',start)+1).replace('const deliveryEstimateFils=','');
const estimate=eval('('+fnText+')');
assert.equal(typeof estimate,'function');

/* 顾客端口径矩阵：[菜品小计 fils, 区域, 档位, 期望运费 fils] */
const cases=[
 [10000,'creek','le15',5000],[29900,'creek','le15',5000],[30000,'creek','le15',0],[30000,'creek','gt15',0],[80000,'creek','gt15',0],
 [10000,'city','le15',5000],[49900,'city','le15',5000],[50000,'city','le15',0],[50000,'city','gt15',0],[10000,'city','gt15',10000],
 [10000,'other','le15',5000],[50000,'other','le15',5000],[50000,'other','gt15',10000],[10000,'other','gt15',10000],
];
for(const [sub,zone,band,want] of cases)assert.equal(estimate(sub,zone,band),want,`${zone}/${band}/${sub}`);

/* 与服务端员工核定口径交叉核对：同一（区域,距离,小计）下两者必须同价。
   服务端 zone 映射（operations-ui）：creek→{creek,city}, city→{city}, other→{}。 */
const addr={area:'TEST',building:'b',floor:'1',unit:'u'};
const staffFee=(sub,zone,km)=>deliveryQuote({...addr,km,creek:zone==='creek',city:zone!=='other'},sub,true).feeFils;
for(const [sub,zone,band] of cases){
 const km=band==='le15'?10:18;
 assert.equal(estimate(sub,zone,band),staffFee(sub,zone,km),`服务端交叉核对 ${zone}/${band}/${sub}`);
}

/* 展示与载荷接线（静态断言）：预估框只在配送表单出现、双语明示以员工
   核实为准、预估总额=应付+预估运费、提交前剥离预估字段、期望总额口径不变。 */
assert.ok(src.includes('deliveryEstimateBox(d)'),'配送结账表单须渲染预估框');
assert.ok(src.includes("T('Delivery fee estimate · restaurant confirmation prevails','运费预估 · 以餐厅确认为准')"),'预估框须明示以餐厅确认为准');
assert.ok(src.includes('name="est_zone"')&&src.includes('name="est_band"'),'预估依据须有区域/距离档位选择');
assert.ok(src.includes('payableFils()+est'),'预估总额须为应付+预估运费');
assert.ok(src.includes('delete draft.est_zone;delete draft.est_band;'),'预估字段不得进入提交载荷');
assert.ok(src.includes('expected_total_fils:payableFils()'),'提交期望总额仍不含运费（服务端待核口径不变）');

console.log('v86-delivery-estimate-test PASS');
