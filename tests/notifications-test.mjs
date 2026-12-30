// v55 Bot 通知：按角色分发、图标模板、同单合并编辑、偏好/必达、回调审批、日汇总。
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {queueAlert,buildNotice,guestNotice,savePrefs,staffPrefs,handlePrefCallback,dailySummaries,EVENT_ROUTES}
 from '../dist/server/notifications.js';
import {changeReservation} from '../dist/server/schedule.js';
import worker from '../dist/server/index.js';

const db=new DatabaseSync(':memory:');
for(const f of readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())
 db.exec(readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},
 async first(){return db.prepare(sql).get(...args)??null},
 async all(){return{results:db.prepare(sql).all(...args)}},
 async run(){const before=db.prepare('SELECT total_changes() n').get().n;
  db.prepare(sql).run(...args);
  return{meta:{changes:db.prepare('SELECT total_changes() n').get().n-before}}}};return s},
 async batch(stmts){db.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(await s.run());
  db.exec('COMMIT');return r}catch(err){db.exec('ROLLBACK');throw err}}};
const e={DB},SITE='https://test.invalid';
const calls=[];let mid=0;
const ctx={SITE,json:(d,s=200)=>Response.json(d,{status:s}),
 bad:(c,s=400)=>Response.json({ok:false,error:c},{status:s}),
 tg:async(_e,method,body)=>{calls.push({method,body});
  return method==='sendMessage'?{message_id:++mid}:true}};
const sentTo=()=>calls.filter(c=>c.method==='sendMessage').map(c=>c.body.chat_id);
const lastText=chat=>calls.filter(c=>c.body.chat_id===chat).at(-1)?.body.text||'';

const staff=[['101','owner'],['102','manager'],['103','cashier'],['104','waiter'],
 ['105','cashier_waiter'],['106','kitchen'],['107','marketing']];
for(const [id,role] of staff)
 db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,'101',0,0)")
  .run(id,role,role);
db.exec("INSERT INTO restaurant_settings VALUES (1,'{\"live\":true,\"paused\":false}',0)");
db.exec("INSERT INTO dining_tables(id,area,capacity,enabled,code,dining_id) VALUES ('03','room',4,1,'code03','visit1')");
const today=new Date(Date.now()+4*3600000).toISOString().slice(0,10);
for(const [id,nameZh,priceFils] of [['d1','凉拌黄瓜',5800],['d2','鸡汤小笼包',5000]])
 db.prepare('INSERT INTO restaurant_products(id,body,updated_at) VALUES (?,?,1)')
  .run(id,JSON.stringify({id,nameZh,name:id,priceFils,approved:true,active:true,dinein:true,pickup:true,delivery:true}));
const items=JSON.stringify([{id:'d1',name:'Cucumber salad',nameZh:'凉拌黄瓜',qty:1,priceFils:5800,lineFils:5800},
 {id:'d2',name:'Chicken soup dumplings',nameZh:'鸡汤小笼包',qty:1,priceFils:5000,lineFils:5000}]);
function seedOrder(id,status='submitted',extra={}){
 db.prepare(`INSERT INTO guest_orders(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,
  fulfil,address,preferred_time,notes,items_json,subtotal_fils,fee_fils,total_fils,payment_method,status,source,
  created_at,updated_at,mode,dining_id,table_id,service_day,coupon_code,discount_fils)
  VALUES (?,'900',?,'GuestName','guestuser','Secret Name','0500000000','dinein','Secret Address','19:00','少辣',?,10800,0,?,'cash',?,'test',?,?,'live','visit1','03',?,?,?)`)
  .run(id,'k-'+id,items,10800-(extra.discount||0),status,Date.now(),Date.now(),today,extra.coupon||null,extra.discount||0);
}
seedOrder('HP-N1');

/* 1. 新订单只推店长/收银/收银兼服务员，模板与按钮，无 PII */
await queueAlert(e,ctx,'order','HP-N1','submitted');
assert.deepEqual(sentTo().sort(),[102,103,105],'新单责任角色');
const sample=lastText(103);
assert.match(sample,/^🆕 新订单 · 03桌\n━+\nHP-N1 · \d{2}:\d{2}\n凉拌黄瓜 ×1 · 鸡汤小笼包 ×1\n合计 AED 108\.00 · 待收款/);
assert.ok(sample.split('\n').length<=7,'标题+分隔线+正文≤5行');
assert.ok(!/Secret|0500000000|guestuser/.test(sample),'通知不含顾客 PII');
const cashierBtns=calls.find(c=>c.body.chat_id===103).body.reply_markup.inline_keyboard.flat();
assert.ok(cashierBtns.length<=3&&cashierBtns[0].url.includes('/operations?order=HP-N1'),'按钮直达处理页');
console.log('样例（收银新单）:\n'+sample);

/* 2. 同单多阶段合并编辑原消息，不刷屏 */
calls.length=0;
db.exec("UPDATE guest_orders SET status='reviewed',claimed_by='103' WHERE id='HP-N1'");
await queueAlert(e,ctx,'order','HP-N1','reviewed');
assert.equal(calls.filter(c=>c.method==='sendMessage').length,0,'核单不发新消息');
assert.deepEqual(calls.filter(c=>c.method==='editMessageText').map(c=>c.body.chat_id).sort(),[102,103,105],
 '有原消息者合并更新，不发新消息');
assert.match(lastText(103),/^📋 待录 POS/);
calls.length=0;
db.exec("UPDATE guest_orders SET status='preparing',pos_ref='1229-03-01' WHERE id='HP-N1'");
await queueAlert(e,ctx,'order','HP-N1','preparing');
assert.deepEqual(sentTo(),[106],'备餐只推厨房');
assert.match(lastText(106),/^🍳 待备餐 · 03桌/);
assert.ok(!lastText(106).includes('AED'),'厨房通知不含金额');
calls.length=0;
db.exec("UPDATE guest_orders SET status='ready' WHERE id='HP-N1'");
await queueAlert(e,ctx,'order','HP-N1','ready');
assert.deepEqual(sentTo(),[104],'备妥新推服务员');
assert.ok(calls.some(c=>c.method==='editMessageText'&&c.body.chat_id===106),'厨房原消息合并为已备妥');
assert.match(lastText(104),/^🔔 已备妥待上桌/);

/* 3. 取消申请必达老板/店长（关总开关+关分类仍到），带同意/拒绝按钮 */
await savePrefs(e,'101',{subscribed:false,off:['cancel']});
db.exec(`CREATE TABLE IF NOT EXISTS cancel_requests(entity_type TEXT,entity_id TEXT,requested_at INTEGER,reason TEXT,PRIMARY KEY(entity_type,entity_id));
 INSERT INTO cancel_requests VALUES ('order','HP-N1',${Date.now()},'临时有事')`);
calls.length=0;
await queueAlert(e,ctx,'order','HP-N1','cancel_requested');
assert.deepEqual(sentTo().sort(),[101,102],'取消审批必达老板店长');
assert.match(lastText(101),/^🚫 取消申请 · 待审批 · 03桌/);
assert.ok(lastText(101).includes('当前阶段：已备妥'),'含当前阶段');
const cxBtns=calls.find(c=>c.body.chat_id===101).body.reply_markup.inline_keyboard.flat();
assert.ok(cxBtns.some(b=>b.callback_data==='hp_cx:a:order:HP-N1'),'同意取消回调按钮');
assert.ok(cxBtns.some(b=>b.callback_data==='hp_cx:r:order:HP-N1'),'拒绝回调按钮');
assert.ok(cxBtns.length<=3);
/* 同意后厨房停做新推，老板原消息合并更新 */
db.exec("DELETE FROM cancel_requests WHERE entity_id='HP-N1';UPDATE guest_orders SET status='cancelled' WHERE id='HP-N1'");
calls.length=0;
await queueAlert(e,ctx,'order','HP-N1','cancel_approved');
assert.deepEqual(sentTo(),[106],'停做新推厨房');
assert.match(lastText(106),/请停做/);
assert.ok(calls.some(c=>c.method==='editMessageText'&&c.body.chat_id===101),'老板取消消息合并更新为已同意');

/* 4. 个人偏好：分类关 + 语言 */
await savePrefs(e,'103',{off:['new_order']});
await savePrefs(e,'102',{lang:'en'});
seedOrder('HP-N2');calls.length=0;
await queueAlert(e,ctx,'order','HP-N2','submitted');
assert.deepEqual(sentTo().sort(),[102,105],'收银关新单分类后不再收到');
assert.match(lastText(102),/^🆕 New order · Table 03/,'按接收人语言英文');
assert.ok(lastText(102).includes('Cucumber salad'),'英文菜名');
await savePrefs(e,'102',{lang:'zh'});await savePrefs(e,'103',{off:[]});

/* 5. 预约只推店长；预约取消审批按钮 + changeReservation 回归（cancel_approve 曾被拒） */
db.prepare(`INSERT INTO guest_reservations(id,user_id,client_key,telegram_name,telegram_username,contact_name,phone,
 date,time,guests,occasion,notes,status,source,created_at,updated_at,mode,preorder_json,service_day)
 VALUES ('RS-N1','900','rk1','','','Secret','0500000000',?,'19:00',2,'casual','','submitted','test',?,?,'live','[]',?)`)
 .run(today,Date.now(),Date.now(),today);
calls.length=0;
await queueAlert(e,ctx,'reservation','RS-N1','submitted');
assert.deepEqual(sentTo(),[102],'新预约只推店长');
assert.match(lastText(102),/^📅 新预约/);
db.exec(`UPDATE guest_reservations SET status='reviewed',table_id='03' WHERE id='RS-N1';
 INSERT INTO cancel_requests VALUES ('reservation','RS-N1',${Date.now()},'')`);
calls.length=0;
await queueAlert(e,ctx,'reservation','RS-N1','cancel_requested');
assert.deepEqual(sentTo().sort(),[101,102]);
assert.ok(calls.find(c=>c.body.chat_id===102).body.reply_markup.inline_keyboard.flat()
 .some(b=>b.callback_data==='hp_cx:a:reservation:RS-N1'));
const approved=await changeReservation(e,ctx,{id:'102',role:'manager',label:'店长'},
 {id:'RS-N1',status:'cancel_approve'});
assert.equal(approved.status,200,'预约取消同意可执行');
assert.equal(db.prepare("SELECT status FROM guest_reservations WHERE id='RS-N1'").get().status,'cancelled');

/* 6. 差额/退款推老板店长；暂停推老板店长；营销推营销，营销停用兜底老板 */
db.exec("UPDATE guest_orders SET status='reviewed',claimed_by='103' WHERE id='HP-N2';UPDATE guest_orders SET status='preparing',pos_ref='1229-03-02' WHERE id='HP-N2'");
db.prepare(`INSERT INTO settlement_tickets(id,mode,service_day,terminal,ticket_no,method,amount_fils,allocations,pos_items,difference_fils,actor,created_at)
 VALUES ('t-diff','live',?,'POS','T-9','cash',10000,'[{"order_id":"HP-N2","amount_fils":10800}]','[]',-800,'103',?)`)
 .run(today,Date.now());
calls.length=0;
await queueAlert(e,ctx,'ticket','t-diff','difference');
assert.deepEqual(sentTo(),[102],'差额推老板店长；老板关总开关时只到店长（取消审批才必达）');
assert.match(lastText(102),/^⚠️ 收款差额/);
calls.length=0;
await queueAlert(e,ctx,'settings','paused-1','paused_changed',{paused:true});
assert.ok(sentTo().includes(102)&&/🛑 暂停接单变更/.test(lastText(102)));
calls.length=0;
await queueAlert(e,ctx,'campaign','c1:1','published',{title:'TEST 营销'});
assert.deepEqual(sentTo(),[107],'发布结果只推营销');
db.exec("UPDATE staff_members SET enabled=0 WHERE user_id='107'");
await savePrefs(e,'101',{subscribed:true,off:[]});
calls.length=0;
await queueAlert(e,ctx,'campaign','c1:2','published',{title:'TEST 营销2'});
assert.deepEqual(sentTo(),[101],'营销无人时兜底老板');
db.exec("UPDATE staff_members SET enabled=1 WHERE user_id='107'");

/* 7. 日汇总：日结推老板，券核销推营销 */
db.prepare('INSERT INTO restaurant_coupons(code,discount_fils,minimum_fils,max_uses,expires_at,created_at,created_by) VALUES (?,?,?,?,?,?,?)').run('TEST10',1000,2000,10,Date.now()+86400000,Date.now(),'107');
seedOrder('HP-N3','submitted',{coupon:'TEST10',discount:1000});
db.exec("UPDATE guest_orders SET status='reviewed',claimed_by='103' WHERE id='HP-N3';UPDATE guest_orders SET status='preparing',pos_ref='1229-03-03' WHERE id='HP-N3'");
db.prepare(`INSERT INTO settlement_tickets(id,mode,service_day,terminal,ticket_no,method,amount_fils,allocations,pos_items,difference_fils,actor,created_at)
 VALUES ('t-ok','live',?,'POS','T-10','cash',9800,'[{"order_id":"HP-N3","amount_fils":9800}]','[]',0,'103',?)`)
 .run(today,Date.now());
calls.length=0;
await dailySummaries(e,ctx,today);
assert.ok(sentTo().includes(101)&&/📊 日结汇总/.test(lastText(101)),'日结推老板');
assert.ok(sentTo().includes(107)&&/🎟️ 优惠券核销日汇总/.test(lastText(107)),'券汇总推营销');
calls.length=0;
await dailySummaries(e,ctx,today);
assert.equal(sentTo().length,0,'日汇总同日只发一次');

/* 8. 偏好回调 + 顾客模板 */
calls.length=0;
await handlePrefCallback(e,ctx,{id:'q1',data:'hp_pref:__lang',from:{id:104},
 message:{chat:{id:104},message_id:5}});
assert.equal((await staffPrefs(e,'104')).lang,'en','Bot 回调切语言');
await handlePrefCallback(e,ctx,{id:'q2',data:'hp_pref:service',from:{id:104},
 message:{chat:{id:104},message_id:5}});
assert.deepEqual((await staffPrefs(e,'104')).off,['service'],'Bot 回调关分类');
const guest=guestNotice('order','ready',{id:'HP-N2',table_id:'03',fulfil:'dinein',preferred_time:'19:00',
 items:JSON.parse(items),total_fils:10800},SITE);
assert.match(guest.text,/^🔔 已备妥待上桌 \/ Ready to serve\n━+/,'顾客端新排版');
assert.ok(EVENT_ROUTES.order.cancel_requested.must,'取消审批必达标记');

/* 9. Webhook 回调审批：服务员无权；v80 起老板与店长同级全权，两人回调同意均生效
   （v78「老板回调不能审批」断言已按新口径改写） */
seedOrder('HP-N4','preparing');
db.exec(`INSERT INTO cancel_requests VALUES ('order','HP-N4',${Date.now()},'')`);
seedOrder('HP-N5','preparing');
db.exec(`INSERT INTO cancel_requests VALUES ('order','HP-N5',${Date.now()},'')`);
const fetchCalls=[];
globalThis.fetch=async(url,init)=>{fetchCalls.push({url:String(url),body:JSON.parse(init.body)});
 return Response.json({ok:true,result:{message_id:999}})};
const env={DB,ASSETS:{fetch:async()=>new Response('x')},SITE,TELEGRAM_BOT_TOKEN:'1:test',
 TELEGRAM_BOT_USERNAME:'testbot',TELEGRAM_WEBHOOK_SECRET:'whsec'};
const webhook=cb=>worker.fetch(new Request(SITE+'/api/telegram/webhook',{method:'POST',
 headers:{'x-telegram-bot-api-secret-token':'whsec','content-type':'application/json'},
 body:JSON.stringify({update_id:1,callback_query:cb})}),env);
await webhook({id:'c1',data:'hp_cx:a:order:HP-N4',from:{id:104},message:{chat:{id:104,type:'private'},message_id:7}});
assert.equal(db.prepare("SELECT status FROM guest_orders WHERE id='HP-N4'").get().status,'preparing','服务员回调不能审批');
await webhook({id:'c2',data:'hp_cx:a:order:HP-N4',from:{id:101},message:{chat:{id:101,type:'private'},message_id:8}});
assert.equal(db.prepare("SELECT status FROM guest_orders WHERE id='HP-N4'").get().status,'cancelled','老板回调同意取消生效（v80 同级全权）');
await webhook({id:'c3',data:'hp_cx:a:order:HP-N5',from:{id:102},message:{chat:{id:102,type:'private'},message_id:9}});
assert.equal(db.prepare("SELECT status FROM guest_orders WHERE id='HP-N5'").get().status,'cancelled','店长回调同意取消生效');
assert.ok(fetchCalls.some(c=>c.url.endsWith('/answerCallbackQuery')),'回调有应答');

console.log('PASS notifications: role routing, icon templates, merge-edit, must-deliver cancel, prefs/lang, callback approval, daily summaries.');
