/* v91 桌台重设计回归（Beta 2026-12-31 契约 1–9 条）：
   A 平面图数据——标准数据集 75 桌坐标与一/二楼座位图相对位置一致，
     桌台页默认平面图视图、桌形与用餐中时长/金额渲染代码在位；
   B 扫码自动开桌——未开台桌码下单自动建餐次、后续加单并入同餐次，
     停用/轮换/错码与旧餐次 diningId 仍拒，失败提交不凭空开台，
     自提不触发开台，员工手动开台保留；
   第 9 条 结账自动清台——餐次订单全部完成且结清后桌台自动回空桌，
     无需手动清台，同桌再扫码可直接下新单。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {operations} from '../dist/server/operations.js';
import {tablesApi} from '../dist/server/tables.js';
import {settlementApi} from '../dist/server/settlement.js';
import {SEATING_TABLES} from '../dist/server/seating-data.js';

const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={
 prepare(sql){let args=[];const stmt=db.prepare(sql);return{
  bind(...v){args=v;return this},
  async first(){return stmt.get(...args)??null},
  async all(){return {results:stmt.all(...args)}},
  async run(){const total=()=>db.prepare('SELECT total_changes() n').get().n;const before=total();stmt.run(...args);
   return {meta:{changes:total()-before}}}
 }},
 async batch(stmts){db.exec('BEGIN');try{const out=[];for(const s of stmts)out.push(await s.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}
};
const day='2030-01-02';
Date.now=()=>Date.parse(day+'T14:00:00+04:00');
const SITE='https://test.invalid';
const env={DB,TELEGRAM_BOT_TOKEN: ['x','x'].join('')};
const ctx={SITE,json:(x,s=200)=>Response.json(x,{status:s}),bad:(error,s=400)=>Response.json({error},{status:s}),
 session:async r=>({id:r.headers.get('test')}),
 staffSession:async r=>{const id=r.headers.get('test');return {id,role:({a:'waiter',b:'waiter',m:'manager',c:'cashier',k:'kitchen'})[id]}},
 tg:async()=>({message_id:1})};
async function call(path,who,x){
 const r=new Request(SITE+'/api/'+path,{method:x?'POST':'GET',headers:{test:who,origin:SITE},body:x?JSON.stringify(x):undefined});
 const f=path.includes('/table')?tablesApi:path.endsWith('settlement')?settlementApi:operations;
 const res=await f(r,env,ctx);return {status:res.status,...await res.json()};
}
const tblCtx={SITE,json:ctx.json,bad:ctx.bad,
 staffSession:async r=>r.headers.has('role')?{id:'staff-'+r.headers.get('role'),role:r.headers.get('role')}:null,
 session:async()=>null};
async function tbl(path,role,body){
 const res=await tablesApi(new Request(SITE+path,{method:body===undefined?'GET':'POST',
  headers:{origin:SITE,role},body:body===undefined?undefined:JSON.stringify(body)}),{DB},tblCtx);
 return {status:res.status,...await res.json()};
}
const cfg={live:true,deliveryApproved:true,origin:{lat:25,lng:55}};
db.prepare('INSERT OR REPLACE INTO restaurant_settings VALUES (1,?,0)').run(JSON.stringify(cfg));
db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES (?,?,1)').run('dish',
 JSON.stringify({id:'dish',name:'TEST',nameZh:'演练',priceFils:12000,group:'chinese',active:true,approved:true,dinein:true,delivery:true,pickup:true,stock:50}));
db.exec(`INSERT INTO dining_tables(id,area,capacity,enabled,code) VALUES
 ('T1','Hall',4,1,'code-t1'),('T2','Hall',4,0,'code-t2'),('T3','Hall',4,1,'code-new'),
 ('T4','Hall',4,1,'code-t4'),('T5','Hall',4,1,'code-t5')`);
const diningOf=id=>db.prepare('SELECT dining_id FROM dining_tables WHERE id=?').get(id).dining_id;
const events=(id,action)=>db.prepare('SELECT actor FROM dining_table_events WHERE table_id=? AND action=? ORDER BY seq').all(id,action);
const item=(code,extra={})=>({items:[{id:'dish',qty:1}],acceptLive:true,key:crypto.randomUUID(),fulfil:'dinein',code,pay:'cash',expected_total_fils:12600,...extra});
const order=(uid,x)=>call('commerce/orders',uid,x);
const status=(who,id,st,extra)=>call('operations/status',who,{type:'order',id,status:st,...extra});

/* ---- B：自动开桌全链 ---- */
assert.equal(diningOf('T1'),null,'前提：T1 未开台');
const o1=await order('g1',item('code-t1'));
assert.equal(o1.status,201,JSON.stringify(o1));
const s1=diningOf('T1');
assert.ok(s1,'扫码下单后 T1 应自动开台');
assert.equal(db.prepare('SELECT dining_id FROM guest_orders WHERE id=?').get(o1.order.id).dining_id,s1,'订单并入自动餐次');
assert.equal(events('T1','open').length,1,'自动开台写一条开台事件');
assert.ok(events('T1','open')[0].actor.includes('g1'),'开台事件记下单顾客');

/* 后续加单（另一位同桌顾客、无 diningId）并入同一餐次 */
const o2=await order('g2',item('code-t1'));
assert.equal(o2.status,201,JSON.stringify(o2));
assert.equal(diningOf('T1'),s1,'加单不得另开餐次');
assert.equal(db.prepare('SELECT dining_id FROM guest_orders WHERE id=?').get(o2.order.id).dining_id,s1);

/* 边界：旧餐次/伪造 diningId、错码、停用桌、轮换前旧码——全部拒 */
assert.equal((await order('g1',item('code-t1',{diningId:'stale-session'}))).error,'table_closed','旧餐次 diningId 串入应拒');
assert.equal((await order('g1',item('code-wrong'))).error,'table_closed','错码应拒');
assert.equal((await order('g1',item('code-t2'))).error,'table_closed','停用桌桌码应拒');
assert.equal(diningOf('T2'),null,'停用桌不得被开台');
assert.equal((await order('g1',item('code-old'))).error,'table_closed','轮换前旧码应拒（现码 code-new）');
assert.equal(diningOf('T3'),null,'旧码不得开台');

/* 失败提交不凭空开台：金额对不上先拒，桌仍空；改对后才开台 */
assert.equal((await order('g1',item('code-t4',{expected_total_fils:1}))).error,'stock_or_price_changed');
assert.equal(diningOf('T4'),null,'校验失败的提交不得开台');
const o4=await order('g1',item('code-t4'));
assert.equal(o4.status,201);assert.ok(diningOf('T4'),'校验通过后自动开台');

/* 自提不触发任何开台 */
const pk=await order('g1',{items:[{id:'dish',qty:1}],acceptLive:true,key:crypto.randomUUID(),fulfil:'pickup',date:day,time:'19:30',pay:'cash',name:'TEST',phone:'0500000000',expected_total_fils:12600});
assert.equal(pk.status,201,JSON.stringify(pk));
assert.equal(db.prepare("SELECT count(*) n FROM dining_table_events WHERE action='open'").get().n,2,'自提不得产生开台事件（仅 T1/T4 两次）');

/* ---- 第 9 条：结账收款确认后自动清台 ---- */
for(const o of [o1.order,o2.order]){
 assert.equal((await status('a',o.id,'reviewed')).ok,true);
 assert.equal((await status('a',o.id,'preparing',{verified:true,pos_ref:'P-1'})).ok,true);
 assert.equal((await status('k',o.id,'ready')).status,200);
 assert.equal((await status('a',o.id,'deliver')).ok,true);
}
const receipt={mode:'live',action:'collect',service_day:day,method:'card',ticket_no:'T91',
 amount_fils:25200,allocations:[o1.order,o2.order].map(o=>({order_id:o.id,amount_fils:12600})),pos_items:[]};
assert.equal((await call('operations/settlement','c',receipt)).settled,true,'两单全额结清');
assert.equal((await status('a',o1.order.id,'completed')).ok,true);
assert.equal(diningOf('T1'),s1,'尚有一单未完结时不得清台');
assert.equal((await status('a',o2.order.id,'completed')).ok,true);
assert.equal(diningOf('T1'),null,'最后一单完成且已结清 → 自动清台回空桌');
assert.equal(events('T1','clear').at(-1).actor,'auto:settlement','清台事件标注自动结账清台');

/* 同桌再扫码：无需员工任何动作，直接下新单并开出新餐次 */
const o3=await order('g3',item('code-t1'));
assert.equal(o3.status,201,JSON.stringify(o3));
const s3=diningOf('T1');
assert.ok(s3&&s3!==s1,'再扫码应开出新餐次');

/* 拒单后餐次只剩终态单 → 同样自动回空桌；员工预开的空桌不受影响 */
assert.equal((await status('a',o3.order.id,'rejected',{note:'演练拒单'})).status,200);
assert.equal(diningOf('T1'),null,'唯一订单被拒后餐次自动关闭');
const opened=await tbl('/api/operations/tables/open','manager',{id:'T3',version:0});
assert.equal(opened.ok,true,'员工手动开台保留');
assert.ok(diningOf('T3'),'员工预开的空餐次保持开启（0 单不自动清）');
const t3=await tbl('/api/operations/tables','manager');
const cleared=await tbl('/api/operations/tables/clear','manager',{id:'T3',version:t3.tables.find(t=>t.id==='T3').version});
assert.equal(cleared.ok,true,'手动清台兜底保留');

/* ---- A：平面图数据与前端渲染口径 ---- */
assert.equal(SEATING_TABLES.length,75,'标准数据集 75 桌');
for(const t of SEATING_TABLES){
 assert.ok(Number.isFinite(t.posX)&&t.posX>=0&&t.posX<=100&&Number.isFinite(t.posY)&&t.posY>=0&&t.posY<=100,t.id+' 坐标须在画布内');
}
const at=id=>SEATING_TABLES.find(t=>t.id===id);
assert.ok(at('T13').floor===1&&at('T13').posY<15&&at('T14').posY<15,'一楼日料吧台在北侧');
assert.ok(at('T1').posY>at('T13').posY&&at('T11').posY<70,'一楼大厅居中');
assert.ok(at('T37').posX>60&&at('T21').posY>70,'一楼露台环绕东与南');
assert.ok(at('T24').posY>at('T25').posY,'入口南侧下排在上排之南');
assert.ok(at('VIP-1').floor===2&&at('VIP-1').posX<25&&at('VIP-4').posX<15,'二楼包间在西侧');
assert.ok(at('T90').floor===2&&at('T90').posY<20&&at('T91').posY<20,'二楼酒吧吧台在北侧');
assert.ok(at('T59').floor===2&&at('T59').posY>at('T57').posY,'T59 长桌在大厅南侧');
assert.ok(at('T89').posX>70&&at('T89').posY<20,'二楼露台东北端 T89');
assert.ok(at('T60').posY>85&&at('T73').posY>85,'二楼露台南排');
const tablesJs=fs.readFileSync('dist/client/tables.js','utf8');
assert.ok(tablesJs.includes('planVisible=true'),'桌台页默认平面图视图');
assert.ok(tablesJs.includes('日料吧台')&&tablesJs.includes('开放式厨房')&&tablesJs.includes('酒吧吧台'),'平面图地标（吧台/厨房/入口）渲染在位');
assert.ok(tablesJs.includes('shape-')&&tablesJs.includes('planShapeOf'),'桌形区分（圆/长/吧台/包间）在位');
assert.ok(tablesJs.includes('plan-meta')&&tablesJs.includes('r.since')&&tablesJs.includes('r.amount'),'用餐中直显开桌时长与金额在位');
assert.ok(tablesJs.includes('setView')&&tablesJs.includes("$('viewList')"),'列表保留为次级入口');
const diningJs=fs.readFileSync('dist/client/dining.js','utf8');
assert.ok(!diningJs.includes('请联系服务员开台'),'顾客端不再要求联系服务员开台');
assert.ok(!diningJs.includes('本桌将在提交订单时自动开台')&&!diningJs.includes('提交订单时自动开台')&&!diningJs.includes('当前餐次')&&!diningJs.includes('退出餐次'),'顾客端不暴露开台/餐次等内部概念（v93 文案口径，Beta 2027-01-01）');

console.log('PASS v91: scan auto-open chain, rejection boundaries, settle-to-auto-clear, rescan, floor-plan data.');
