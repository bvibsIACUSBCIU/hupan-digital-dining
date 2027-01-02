/* G16 交叉状态回归：外卖 reviewed + confirmFee（待顾客确认运费总额）时，
   顾客又提交普通取消申请（订单冻结）后的费用动作约束。
   覆盖：
   1) confirmFee 待确认状态下普通取消申请允许提交，提交后即冻结；
   2) 冻结期间顾客 accept_fee / decline_fee 均 409 already_cancel_requested，
      且不覆盖订单状态、confirmFee 与取消申请本身；
   3) 老板拒绝取消审批后冻结解除，accept_fee 恢复可用；
   4) 老板同意取消审批后订单 cancelled，事后 accept_fee 仍冲突；
   5) 无取消申请时 decline_fee 语义不变：直接撤单，不走普通取消审批。 */
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {operations} from '../dist/server/operations.js';
Date.now=()=>Date.parse('2030-01-01T10:00:00Z');
const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
const seed=db.prepare("INSERT INTO staff_members(user_id,role,enabled,label,added_by,created_at,updated_at) VALUES (?,?,1,?,?,0,0)");
seed.run('200','owner','Test owner','200');seed.run('202','cashier','Cashier','200');
const site='https://hupan-dining-vic.eth87666.chatgpt.site',env={DB,TELEGRAM_CHANNEL:'@HUPANDDUBAI'};
const guest={id:'100',name:'TEST Guest',username:'testguest'};
const admin={id:'200',name:'TEST Admin',username:'testadmin'};
const ctx={SITE:site,json:(d,s=200)=>Response.json(d,{status:s}),bad:(code,s=400)=>Response.json({error:code},{status:s}),session:async r=>({guest,admin,other:{id:'300',name:'Other'}}[r.headers.get('X-Test-Identity')]||null),staffSession:async r=>r.headers.get('X-Test-Identity')==='admin'?{...admin,role:'manager'} /* v78：全权操作者=店长 */:r.headers.get('X-Test-Identity')==='cashier'?{id:'202',role:'cashier'}:null,tg:async(e,m,b)=>m==='sendMessage'?{message_id:1}:m==='editMessageText'?true:m==='getChatMember'?{status:'member'}:null};
async function req(path,who,body){const r=await operations(new Request(site+path,{method:body===undefined?'GET':'POST',headers:{'X-Test-Identity':who||'',origin:site,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),env,ctx);return{status:r.status,data:await r.json()}}
const orderRow=id=>db.prepare('SELECT status,dispatch_json FROM guest_orders WHERE id=?').get(id);
const confirmFee=id=>!!JSON.parse(orderRow(id).dispatch_json||'{}').confirmFee;
const cancelPending=id=>!!db.prepare("SELECT 1 FROM cancel_requests WHERE entity_type='order' AND entity_id=?").get(id);
async function deliveryToConfirmFee(){
 const input={sid:crypto.randomUUID(),key:crypto.randomUUID(),source:'telegram_direct',pay:'cash',fulfil:'delivery',expected_total_fils:12180,date:'2030-01-02',name:'TEST only',phone:'0500000000',time:'19:30',address:{area:'TEST',building:'delivery',floor:'1',unit:'example'},items:[{id:'m26-003',qty:2}],acceptTrial:true};
 const a=await req('/api/commerce/orders','guest',input);assert.equal(a.status,201);
 const id=a.data.order.id;
 assert.equal((await req('/api/operations/status','admin',{type:'order',id,status:'reviewed',time:'19:30',km:15,city:true})).status,200);
 assert.equal(orderRow(id).status,'reviewed');assert.equal(confirmFee(id),true,'前置：reviewed + confirmFee');
 return id;
}

/* 场景 A：取消申请可提交（需求 4）→ 冻结期间 accept/decline 均拒绝（需求 1/2）
   → 老板拒绝取消后解冻，accept_fee 恢复（审批处理路径不受冻结误伤）。 */
{
 const id=await deliveryToConfirmFee();
 const c=await req('/api/commerce/cancel','guest',{type:'order',id,reason:'TEST change of plans'});
 assert.equal(c.status,200,'confirmFee 待确认时普通取消申请应允许提交');assert.equal(c.data.pending,true);
 assert.equal(cancelPending(id),true);
 const accept=await req('/api/commerce/accept-fee','guest',{id,status:'accept_fee',total:17180});
 assert.equal(accept.status,409);assert.equal(accept.data.error,'already_cancel_requested','冻结期间 accept_fee 必须冲突拒绝');
 const decline=await req('/api/commerce/accept-fee','guest',{id,status:'decline_fee'});
 assert.equal(decline.status,409);assert.equal(decline.data.error,'already_cancel_requested','冻结期间 decline_fee 不得绕过审批直接撤单');
 /* 拒绝尝试不得覆盖任何状态 */
 assert.equal(orderRow(id).status,'reviewed');assert.equal(confirmFee(id),true);assert.equal(cancelPending(id),true);
 /* 员工普通推进同样冻结（既有规则 sanity check） */
 assert.equal((await req('/api/operations/status','admin',{type:'order',id,status:'preparing',verified:true,pos_ref:'P1'})).status,409);
 /* 老板拒绝取消 → 冻结解除 → accept_fee 可用且清 confirmFee */
 assert.equal((await req('/api/operations/status','admin',{type:'order',id,status:'cancel_reject',note:'TEST keep order'})).status,200);
 assert.equal(cancelPending(id),false);
 assert.equal((await req('/api/commerce/accept-fee','guest',{id,status:'accept_fee',total:17180})).status,200);
 /* v100：运费确认后自动录 POS 进备餐（核单已完成），不再停在 reviewed 等录 POS。 */
 assert.equal(orderRow(id).status,'preparing');assert.equal(confirmFee(id),false);
 assert.equal(db.prepare('SELECT pos_ref FROM guest_orders WHERE id=?').get(id).pos_ref,'0102-DL-01','v100：accept_fee 自动生成 POS 号');
}

/* 场景 B：冻结期间费用动作被拒 → 老板同意取消 → 订单 cancelled，事后 accept_fee 仍冲突。 */
{
 const id=await deliveryToConfirmFee();
 assert.equal((await req('/api/commerce/cancel','guest',{type:'order',id})).status,200);
 assert.equal((await req('/api/commerce/accept-fee','guest',{id,status:'accept_fee',total:17180})).status,409);
 assert.equal((await req('/api/operations/status','admin',{type:'order',id,status:'cancel_approve'})).status,200);
 assert.equal(orderRow(id).status,'cancelled');assert.equal(cancelPending(id),false);
 assert.equal((await req('/api/commerce/accept-fee','guest',{id,status:'accept_fee',total:17180})).status,409);
}

/* 场景 C（需求 3）：无普通取消申请时 decline_fee 仍直接撤单，不套用取消审批。 */
{
 const id=await deliveryToConfirmFee();
 const d=await req('/api/commerce/accept-fee','guest',{id,status:'decline_fee'});
 assert.equal(d.status,200);assert.equal(orderRow(id).status,'cancelled');
 assert.equal(confirmFee(id),false);assert.equal(cancelPending(id),false,'decline_fee 不应生成取消申请记录');
}
console.log('PASS G16: cancel request allowed in confirmFee state and freezes accept_fee/decline_fee (409 already_cancel_requested) until manager decision; cancel_reject unfreezes accept_fee; cancel_approve cancels; decline_fee without a cancel request still cancels directly.');
