/* v101 顾客资料持久化（Beta 指令：持久存储电话/地址/偏好，首次填、第二次
   点外卖只需点菜下单）：
   1) 新账户资料为空；
   2) 首单（自提）提交成功后自动保存姓名/电话/偏好，地址不被自提单触碰；
   3) 外卖单提交后保存默认配送地址（area/building/floor/unit），改后提交即更新；
   4) 账户页保存路径（POST /api/commerce/profile 带联系字段）可改，营销同意保留；
   5) 清空（clear_profile）后联系人/电话/地址/偏好全空，下次结账恢复空白；
   6) Telegram 身份与网页账户身份各自独立存储、互不串扰；
   7) 校验：非法电话/空请求被拒；旧客户端只发 marketing_consent+notes 仍兼容；
   8) 隐私边界：电话不出现在 operation_events 任何字段；CRM 查询不引用新列；
   9) 运行时兜底：未跑迁移 0050 的老库打开资料接口自动补列、不报错；
   10) 客户端接线：dining.js 预填+期望时间默认、app.js 账户页字段与清空动作。 */
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {operations} from '../dist/server/operations.js';
import {launchApi} from '../dist/server/launch.js';
Date.now=()=>Date.parse('2030-01-01T10:00:00Z');
const migrations=fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort();
function buildDb(files){const d=new DatabaseSync(':memory:');for(const f of files)d.exec(fs.readFileSync('drizzle/'+f,'utf8'));return d}
function wrap(db){return{prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}}}
const db=buildDb(migrations);
const DB=wrap(db);
const site='https://hupan-dining-vic.eth87666.chatgpt.site';
const users={web:{id:'web:11111111-2222-3333-4444-555555555555',name:'Web Guest'},tg:{id:'100',name:'TG Guest',username:'tgguest'}};
const ctx={SITE:site,json:(d,s=200)=>Response.json(d,{status:s}),bad:(code,s=400)=>Response.json({error:code},{status:s}),
 session:async r=>users[r.headers.get('X-Test-Identity')]||null,
 staffSession:async()=>null,tg:async()=>({message_id:1})};
const env={DB};
async function call(handler,path,who,body){const r=await handler(new Request(site+path,{method:body===undefined?'GET':'POST',headers:{'X-Test-Identity':who||'',origin:site,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,ctx);return{status:r.status,data:await r.json()}}
const profile=who=>call(launchApi,'/api/commerce/profile',who);
const saveProfile=(who,x)=>call(launchApi,'/api/commerce/profile',who,x);
const order=(who,x)=>call(operations,'/api/commerce/orders',who,x);
const base={sid:crypto.randomUUID(),source:'web',pay:'cash',items:[{id:'m26-003',qty:2}],acceptTrial:true};
const pickup=(who,extra={})=>order(who,{...base,key:crypto.randomUUID(),fulfil:'pickup',date:'2030-01-02',time:'19:30',expected_total_fils:12180,...extra});
const delivery=(who,extra={})=>order(who,{...base,key:crypto.randomUUID(),fulfil:'delivery',date:'2030-01-02',time:'19:30',expected_total_fils:12180,...extra});

/* 1) 新账户为空 */
let p=await profile('web');
assert.equal(p.status,200);
assert.deepEqual({name:p.data.profile.contact_name,phone:p.data.profile.phone,notes:p.data.profile.notes,
 area:p.data.profile.address.area,building:p.data.profile.address.building,floor:p.data.profile.address.floor,unit:p.data.profile.address.unit},
 {name:'',phone:'',notes:'',area:'',building:'',floor:'',unit:''},'新账户资料为空');

/* 2) 首单（自提）自动保存姓名/电话/偏好，地址保持空 */
let r=await pickup('web',{name:'TEST A',phone:'0500000001',note:'less spicy'});
assert.equal(r.status,201);
p=await profile('web');
assert.equal(p.data.profile.contact_name,'TEST A');
assert.equal(p.data.profile.phone,'0500000001');
assert.equal(p.data.profile.notes,'less spicy','偏好备注=订单备注，自动保存');
assert.equal(p.data.profile.address.area,'','自提单不触碰已存地址');

/* 3) 外卖单保存地址 + 改后提交即更新 */
r=await delivery('web',{name:'TEST A2',phone:'0500000009',note:'ring the bell',
 address:{area:'Creek Harbour',building:'Tower 1',floor:'3',unit:'302'}});
assert.equal(r.status,201);
p=await profile('web');
assert.equal(p.data.profile.contact_name,'TEST A2');
assert.equal(p.data.profile.phone,'0500000009');
assert.equal(p.data.profile.notes,'ring the bell');
assert.deepEqual(p.data.profile.address,{area:'Creek Harbour',building:'Tower 1',floor:'3',unit:'302'},'外卖地址四段保存');

/* 3b) 再下一单改电话/清空备注：资料随之更新，地址保留 */
r=await pickup('web',{name:'TEST A2',phone:'0500000010',note:''});
assert.equal(r.status,201);
p=await profile('web');
assert.equal(p.data.profile.phone,'0500000010','改后提交即更新');
assert.equal(p.data.profile.notes,'','备注清空随提交更新');
assert.equal(p.data.profile.address.building,'Tower 1','自提单不清空已存地址');

/* 4) 账户页保存路径 */
r=await saveProfile('web',{marketing_consent:true,notes:'pref X',contact_name:'TEST B',phone:'0500000002',
 address:{area:'Marina',building:'B2',floor:'1',unit:'101'}});
assert.equal(r.status,200);
p=await profile('web');
assert.equal(p.data.profile.contact_name,'TEST B');
assert.equal(p.data.profile.address.area,'Marina');
assert.equal(p.data.profile.marketing_consent,1,'营销同意独立保留');

/* 7a) 校验：非法电话、空请求、同意字段类型错误 */
assert.equal((await saveProfile('web',{contact_name:'X',phone:'abc'})).status,400,'非法电话被拒');
assert.equal((await saveProfile('web',{phone:'0500000003'})).status,200,'只改电话可保存');
assert.equal((await saveProfile('web',{marketing_consent:'yes'})).status,400,'同意字段必须布尔');
assert.equal((await saveProfile('web',{})).status,400,'空请求被拒');

/* 7b) 旧客户端形状兼容：只发 marketing_consent+notes */
r=await saveProfile('web',{marketing_consent:false,notes:'legacy note'});
assert.equal(r.status,200);
p=await profile('web');
assert.equal(p.data.profile.notes,'legacy note');
assert.equal(p.data.profile.contact_name,'TEST B','旧形状保存不清空联系资料');

/* 5) 清空：四类全空、营销同意不动 */
r=await saveProfile('web',{clear_profile:true});
assert.equal(r.status,200);
p=await profile('web');
assert.deepEqual({name:p.data.profile.contact_name,phone:p.data.profile.phone,notes:p.data.profile.notes,area:p.data.profile.address.area},
 {name:'',phone:'',notes:'',area:''},'清空后恢复空白');
assert.equal(p.data.profile.marketing_consent,0,'清空不动营销同意（此前已被旧形状置 0）');

/* 6) Telegram 身份独立存储 */
p=await profile('tg');
assert.equal(p.data.profile.contact_name,'','TG 身份初始为空，不串网页账户');
r=await pickup('tg',{name:'TG A',phone:'0500000020',note:'tg note'});
assert.equal(r.status,201);
p=await profile('tg');
assert.equal(p.data.profile.contact_name,'TG A');
assert.equal(p.data.profile.phone,'0500000020');
p=await profile('web');
assert.equal(p.data.profile.contact_name,'','网页账户不受 TG 订单影响');

/* 8) 隐私边界：电话不进操作日志；CRM 查询不引用新列 */
const events=JSON.stringify(db.prepare('SELECT * FROM operation_events').all());
assert.ok(!events.includes('0500000001')&&!events.includes('0500000020'),'电话不得出现在操作日志');
const launchSrc=fs.readFileSync('dist/server/launch.js','utf8');
const crmSql=launchSrc.slice(launchSrc.indexOf('launch/crm'),launchSrc.indexOf('launch/crm')+800);
assert.ok(!crmSql.includes('contact_name')&&!crmSql.includes('addr_')&&!crmSql.includes('g.phone'),'CRM 口径不变，不带出电话/地址');

/* 9) 运行时兜底：未跑 0050 的老库 */
const db2=buildDb(migrations.filter(f=>!f.startsWith('0050')));
const env2={DB:wrap(db2)};
const r2=await launchApi(new Request(site+'/api/commerce/profile',{headers:{'X-Test-Identity':'web',origin:site}}),env2,ctx);
assert.equal(r2.status,200,'老库资料接口不报错');
const cols2=db2.prepare("SELECT name FROM pragma_table_info('guest_preferences')").all().map(c=>c.name);
for(const c of ['contact_name','phone','addr_area','addr_building','addr_floor','addr_unit'])assert.ok(cols2.includes(c),'老库自动补列 '+c);

/* 10) 客户端接线 */
const diningJs=fs.readFileSync('dist/client/dining.js','utf8');
assert.ok(diningJs.includes('function seedCheckoutDraft(d)'),'结账预填函数存在');
assert.ok(diningJs.includes('seedCheckoutDraft(d);'),'checkout 渲染前调用预填');
assert.ok(diningJs.includes('function defaultRequestTime()'),'期望时间默认值函数存在');
assert.ok(diningJs.includes("if(d[k]==null&&cp[k])d[k]=cp[k]"),'只填未碰过的字段，顾客改动优先');
const appJs=fs.readFileSync('dist/client/app.js','utf8');
for(const id of ['guest-contact-name','guest-phone','guest-addr-area','guest-addr-building','guest-addr-floor','guest-addr-unit'])assert.ok(appJs.includes(id),'账户页含字段 '+id);
assert.ok(appJs.includes('clearProfile'),'账户页含清空动作');
assert.ok(appJs.includes('S.contact={name:'),'loadProfile 载入已存资料供预填');

console.log('PASS v101: guest contact/address/preference persists per identity (web + telegram), auto-saved on first pickup/delivery order, updated on later submits, editable + clearable on account page, checkout prefill wiring and requested-time default present, phone never logged, legacy DB auto-migrated at runtime.');
