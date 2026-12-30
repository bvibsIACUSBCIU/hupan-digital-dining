import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {knowledgeApi,retrieveKnowledge} from '../dist/server/qing-knowledge.js';
import {qingAsk} from '../dist/server/qing-ai.js';
const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s},async batch(ss){db.exec('BEGIN');try{const out=[];for(const s of ss)out.push(await s.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}}};
const bucket=new Map(),e={DB,KB_FILES:{put:async(k,d)=>bucket.set(k,d),get:async k=>bucket.has(k)?{body:bucket.get(k)}:null,delete:async k=>bucket.delete(k)},QING_AI_BASE_URL:'https://modelflare.dev/v1',QING_AI_MODEL:'test',QING_AI_KEY:'example'};
const ctx={SITE:'https://example.test',json:(x,s=200)=>Response.json(x,{status:s}),bad:(error,s=400)=>Response.json({error},{status:s}),staffSession:async r=>r.headers.get('x-role')?{role:r.headers.get('x-role'),id:'owner-1'}:null};
async function req(path,role='owner',body){const headers={'x-role':role,origin:ctx.SITE};if(body&&!(body instanceof FormData))headers['content-type']='application/json';return knowledgeApi(new Request(ctx.SITE+'/api/operations/knowledge'+path,{method:body?'POST':'GET',headers,...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{})}),e,ctx)}
assert.equal((await req('','')).status,401);assert.equal((await req('','cashier')).status,403);assert.equal((await req('','manager')).status,200,'店长知识全权');assert.equal((await req('','marketing')).status,200,'营销知识草稿');
const form=new FormData();form.set('title','青花瓷文化');form.set('category','culture');form.set('body','青花瓷使用钴料绘画；湖畔测试知识：蓝白餐具。');form.set('file',new File(['test doc'],'文化.txt',{type:'text/plain'}));
assert.equal((await req('/save','cashier',form)).status,403);assert.equal((await req('/publish','marketing',{id:'00000000-0000-0000-0000-000000000000',revision:1})).status,403,'营销不可发布知识');
let s=await (await req('/save','manager',form)).json();assert.equal(s.revision,1); /* v78：知识写操作归店长 */
assert.equal(bucket.size,1);
assert.equal((await retrieveKnowledge(e,'青花瓷是什么')).length,0);
assert.equal((await req('/file?id='+s.id,'cashier')).status,403);const download=await req('/file?id='+s.id);assert.equal(await download.text(),'test doc');assert.ok(download.headers.get('content-disposition').startsWith('attachment'));
assert.equal((await req('/publish','manager',{id:s.id,revision:1})).status,200);
let hits=await retrieveKnowledge(e,'青花瓷是什么');assert.ok(hits[0].excerpt.includes('蓝白餐具'));
let mock=async(url,o)=>{const body=JSON.parse(o.body);assert.ok(body.messages[0].content.includes('蓝白餐具'));return Response.json({choices:[{message:{content:'Hello'}}],usage:{total_tokens:45}})};
const response=await qingAsk(e,{id:'guest'},'mini_app','青花瓷是什么',[],'kb-check',mock);
assert.equal(response.reply,'Hello');
assert.ok(response.sources.includes('青花瓷文化'));
assert.ok(!JSON.stringify(response).includes('文化.txt'));
assert.ok(!JSON.stringify(response).includes('蓝白餐具'));
const edit=new FormData();edit.set('id',s.id);edit.set('revision','1');edit.set('title','青花瓷文化');edit.set('category','culture');edit.set('body','新草稿：未发布内容。');
assert.equal((await req('/save','manager',edit)).status,200);assert.ok((await retrieveKnowledge(e,'青花瓷')).some(x=>x.excerpt.includes('蓝白餐具')));assert.ok(!(await retrieveKnowledge(e,'未发布内容')).some(x=>x.excerpt.includes('新草稿')));
assert.equal((await req('/publish','manager',{id:s.id,revision:1})).status,409);const history=await req('/history?id='+s.id,'owner');assert.equal(history.status,200);assert.ok((await history.json()).revisions.some(v=>v.revision===1&&v.body.includes('蓝白餐具')));
assert.equal((await req('/publish','manager',{id:s.id,revision:2})).status,200);assert.ok((await retrieveKnowledge(e,'未发布内容')).some(x=>x.excerpt.includes('新草稿')));
assert.equal((await req('/unpublish','manager',{id:s.id,revision:2})).status,200);assert.equal((await retrieveKnowledge(e,'青花瓷')).length,0);
const after=await qingAsk(e,{id:'guest'},'mini_app','青花瓷是什么',[{role:'assistant',content:'蓝白餐具'}],'after-unpublish',async(url,o)=>{
 assert.doesNotMatch(o.body,/青花瓷文化|蓝白餐具|新草稿/);
 return Response.json({choices:[{message:{content:'Hello'}}]});
});
assert.equal(after.reply,'Hello');
assert.ok(!after.sources.includes('青花瓷文化'));
const publicDoc=new FormData();
publicDoc.set('title','门店联系方式');publicDoc.set('category','service');
publicDoc.set('body','2027-01-02 12:00 订位请致电 +971 58 588 6266 或 +971 4 576 1932');
const publicSaved=await (await req('/save','manager',publicDoc)).json();
assert.equal((await req('/publish','manager',publicSaved)).status,200);
for(const [title,body,issue] of [
 ['Sample contact','sample@example.invalid','private_email'],
 ['+000 123 456 789','Test only','private_phone'],
 ['Test only','+971 58 588 6266 / +000 123 456 789','private_phone'],
 ['Sample','订单号：TEST-1234','private_identifier']
]){
 const draft=new FormData();
 draft.set('title',title);draft.set('category','service');draft.set('body',body);
 const saved=await (await req('/save','manager',draft)).json();
 const rejected=await req('/publish','manager',saved);
 assert.equal(rejected.status,422);
 assert.deepEqual(await rejected.json(),{error:issue});
 assert.equal((await retrieveKnowledge(e,'Sample contact')).length,0);
}
// v47: idempotent re-save with stale revision but identical content succeeds; delete removes doc+file.
const again=new FormData();again.set('id',s.id);again.set('revision','1');again.set('title','青花瓷文化');again.set('category','culture');again.set('body','新草稿：未发布内容。');
const againRes=await req('/save','manager',again);assert.equal(againRes.status,200);assert.equal((await againRes.json()).idempotent,true);
assert.equal((await req('/delete','manager',{id:s.id})).status,400);
assert.equal((await req('/delete','manager',{id:s.id,confirm:true})).status,200);
assert.equal((await req('/detail?id='+s.id)).status,404);assert.equal(bucket.size,0);
console.log('PASS owner-only original upload/download, draft/publish isolation, stale revision rejection, published retrieval injected into model, unpublish');
