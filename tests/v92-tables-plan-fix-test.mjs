/* v92 桌台平面图验收缺陷小修回归（独立验收 v91 后确认清单）：
   1 二楼东南露台 T72/T75 芯片重叠、T72 座位字样被遮——坐标重排后全场
     任意两桌芯片不得重叠（按 tables.css 桌形最小尺寸、参考画布
     1100×640 换算百分比足迹逐对核对）；
   2 一楼补「哈利法塔景观方向」地标、二楼该地标移出 T73 遮挡/画布边缘；
   3 一楼入口箭头按设计图改 ↑（指向室内）；
   4 吧台位（T13/T14/T90/T91）改明确宽条：单行横排、宽 ≥100px、低高、
     加粗底边（台面前缘）；
   5 区域框横向内边距 8→5：二楼包厢框与大厅框脱开。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {SEATING_TABLES} from '../dist/server/seating-data.js';

const at=id=>SEATING_TABLES.find(t=>t.id===id);
/* 缺陷 1 的直接坐标口径 */
assert.deepEqual([at('T72').posX,at('T72').posY],[79,72.5],'T72 移至 (79,72.5)');
assert.deepEqual([at('T75').posX,at('T75').posY],[84,80],'T75 移至 (84,80)');
assert.deepEqual([at('T77').posX,at('T77').posY],[79,65],'T77 移至 (79,65)');
assert.deepEqual([at('T78').posX,at('T78').posY],[88,64],'T78 移至 (88,64)');
assert.deepEqual([at('T76').posX,at('T76').posY],[88,71.5],'T76 移至 (88,71.5)');

/* 全场芯片重叠守卫：桌形足迹与 tables.js planShapeOf + tables.css 一致 */
const FOOT={
 counter:[112,34],long:[104,44],room:[78,56],round:[58,58],square:[56,42]
};
const shapeOf=t=>t.type==='counter'?'counter':(t.id==='T59'||t.id==='T27')?'long':
 t.type==='private_room'?'room':(t.capacityMax>=6&&(t.type==='hall'||t.type==='terrace'))?'round':'square';
const CW=1100,CH=640; /* 参考画布 px：足迹 % = px / 画布边长 */
for(const floor of [1,2]){
 const rows=SEATING_TABLES.filter(t=>t.floor===floor);
 for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
  const a=rows[i],b=rows[j],[aw,ah]=FOOT[shapeOf(a)],[bw,bh]=FOOT[shapeOf(b)];
  const dx=Math.abs(a.posX-b.posX),dy=Math.abs(a.posY-b.posY);
  const overlap=dx<(aw+bw)/2/CW*100&&dy<(ah+bh)/2/CH*100;
  assert.ok(!overlap,`${floor}F ${a.id}(${a.posX},${a.posY}) 与 ${b.id}(${b.posX},${b.posY}) 芯片重叠`);
 }
}

const tablesJs=fs.readFileSync('dist/client/tables.js','utf8');
/* 缺陷 2/3：地标与入口箭头 */
const marks=tablesJs.slice(tablesJs.indexOf('const PLAN_LANDMARKS'),tablesJs.indexOf('const planShapeOf'));
assert.equal((marks.match(/哈利法塔景观方向/g)||[]).length,2,'一、二楼均须有哈利法塔景观方向地标');
assert.ok(marks.includes('入口 Entrance ↑'),'一楼入口箭头须为 ↑（指向室内）');
assert.ok(!marks.includes('入口 Entrance ↓'),'一楼入口不得再用 ↓');
assert.ok(marks.includes('{x:78,y:97.5'),'二楼景观地标须移到 (78,97.5) 空区完整可见');
/* 缺陷 5：区域框横向内边距 5 */
assert.ok(tablesJs.includes('Math.min(...xs)-5')&&tablesJs.includes('Math.max(...xs)+5'),
 '区域框横向内边距须为 5（包厢框与大厅框脱开）');

const tablesCss=fs.readFileSync('dist/client/tables.css','utf8');
/* 缺陷 4：吧台位宽条形态 */
const counterRule=tablesCss.match(/\.plan-table\.shape-counter\{([^}]*)\}/)[1];
const counterWidth=Number(counterRule.match(/min-width:(\d+)px/)[1]);
assert.ok(counterWidth>=100,'吧台位宽条 min-width 须 ≥100px，实际 '+counterWidth);
assert.ok(counterRule.includes('flex-direction:row'),'吧台位须单行横排（宽条）');
assert.ok(counterRule.includes('border-bottom-width:4px'),'吧台位须有加粗底边（台面前缘）');

console.log('PASS v92: SE terrace re-spaced with zero chip overlaps on both floors, landmarks on both floors, entrance arrow up, counter bars, zone-frame padding.');
