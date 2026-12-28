import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {qingAsk,qingApi} from '../dist/server/qing-ai.js';
const db=new DatabaseSync(':memory:');
for(const f of fs.readdirSync('drizzle').filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync('drizzle/'+f,'utf8'));
const DB={prepare(sql){let args=[];const s={bind(...a){args=a;return s},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:db.prepare(sql).run(...args)}}};return s}};
const e={DB,QING_AI_BASE_URL:'https://modelflare.dev/v1',QING_AI_MODEL:'test-model',QING_AI_KEY:'test-only-secret'};
let calls=0;const mock=async(url,o)=>{calls++;assert.equal(url,'https://modelflare.dev/v1/chat/completions');assert.equal(o.redirect,'manual');assert.equal(o.headers.authorization,'Bearer test-only-secret');const body=JSON.parse(o.body);assert.equal(body.model,'test-model');assert.equal(body.messages[0].role,'system');assert.ok(body.messages[0].content.includes('Peking Duck'));assert.equal(body.max_tokens,700);return Response.json({choices:[{message:{content:'Welcome to Hu Pan'}}],usage:{prompt_tokens:320,completion_tokens:20,total_tokens:340}})};
const u={id:'100'};
const a=await qingAsk(e,u,'mini_app','What is Peking duck?',[],'one',mock);assert.equal(a.reply,'Welcome to Hu Pan');assert.equal(a.usage_reported,true);
assert.equal((await qingAsk(e,u,'telegram','duplicate',[],'one',mock)).error,'ai_duplicate');assert.equal(calls,1);
const b=await qingAsk(e,u,'telegram','Hello',[],'two',async()=>new Response('',{status:401}));assert.equal(b.error,'ai_provider_unavailable');
for(let j=0;j<18;j++)await qingAsk(e,u,'mini_app','Menu',[],String(j),mock);
assert.equal((await qingAsk(e,u,'mini_app','Menu',[],'overlimit',mock)).error,'ai_limit');
const ctx={SITE:'https://example.test',json:(x,s=200)=>Response.json(x,{status:s}),bad:(error,s=400)=>Response.json({error},{status:s}),session:async()=>null,staffSession:async r=>r.headers.get('x-role')?{role:r.headers.get('x-role')}:null};
const req=(path,role)=>new Request(ctx.SITE+path,{headers:role?{'x-role':role}:{}});
assert.equal((await qingApi(req('/api/operations/qing-usage'),e,ctx)).status,401);
assert.equal((await qingApi(req('/api/operations/qing-usage','kitchen'),e,ctx)).status,403);
const m=await (await qingApi(req('/api/operations/qing-usage','owner'),e,ctx)).json();assert.equal(m.summary.calls,20);assert.equal(m.summary.successful,19);assert.equal(m.summary.total_tokens,6460);assert.equal(m.cost,null);
assert.equal((await qingApi(new Request(ctx.SITE+'/api/qingci/chat',{method:'POST',headers:{origin:ctx.SITE},body:'{}'}),e,ctx)).status,401);
// Configuration controls the endpoint for both supported chat sources.
const alternate={...e,QING_AI_BASE_URL:' https://ai-provider.example/custom/v1/// '};
for(const source of ['mini_app','telegram']){
 let request;
 const result=await qingAsk(alternate,{id:'endpoint-test'},source,'Hello',[],'endpoint-'+source,async(url,options)=>{
  request={url,options};
  return Response.json({choices:[{message:{content:'Hello'}}]});
 });
 assert.equal(result.reply,'Hello');
 assert.equal(request.url,'https://ai-provider.example/custom/v1/chat/completions');
 assert.equal(request.options.redirect,'manual');
 assert.equal(request.options.signal instanceof AbortSignal,true);
}
let invalidCalls=0;
for(const value of [undefined,'','  ','invalid','http://ai-provider.example/v1','ftp://ai-provider.example/v1','https://name:secret@ai-provider.example/v1','https://ai-provider.example/v1?key=secret','https://ai-provider.example/v1#fragment']){
 const result=await qingAsk({...e,QING_AI_BASE_URL:value},{id:'invalid-config'},'mini_app','Hello',[],crypto.randomUUID(),async()=>{invalidCalls++;throw Error('must not call')});
 assert.equal(result.error,'ai_unavailable');
}
assert.equal(invalidCalls,0);
let redirectCalls=0;
const redirected=await qingAsk(alternate,{id:'redirect-test'},'mini_app','Hello',[],'redirect-test',async(url,options)=>{
 redirectCalls++;
 assert.equal(options.redirect,'manual');
 return new Response(null,{status:307,headers:{location:'https://other-provider.example/chat/completions'}});
});
assert.equal(redirected.error,'ai_provider_unavailable');
assert.equal(redirectCalls,1);
assert.equal(db.prepare('SELECT error_code FROM qing_usage WHERE id=?').get('redirect-test').error_code,'provider_http_307');
// Exercise the authenticated API with its default fetch, including the Worker redirect constraint.
const originalFetch=globalThis.fetch;
let defaultCalls=0;
globalThis.fetch=async(url,options)=>{
 defaultCalls++;
 if(options.redirect==='error')throw new TypeError('Unsupported redirect mode');
 assert.equal(url,'https://ai-provider.example/custom/v1/chat/completions');
 return Response.json({choices:[{message:{content:'欢迎来到湖畔'}}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}});
};
try{
 const response=await qingApi(new Request(ctx.SITE+'/api/qingci/chat',{method:'POST',headers:{origin:ctx.SITE},body:JSON.stringify({message:'你好'})}),alternate,{...ctx,session:async()=>({id:'signed-in-test'})});
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.reply,'欢迎来到湖畔');
 assert.equal(result.usage_reported,true);
 assert.equal(defaultCalls,1);
}finally{globalThis.fetch=originalFetch}
const help=await qingAsk(e,{id:'guest'},'mini_app','有包间吗',[],'help',async()=>
 Response.json({choices:[{message:{content:'[STAFF]'}}]}));
assert.equal(help.handoff,true);
assert.match(help.reply,/联系餐厅/);
assert.doesNotMatch(help.reply,/STAFF/);
const report=async()=>await (await qingApi(req('/api/operations/qing-usage','owner'),e,ctx)).json();
const fill=db.prepare('INSERT INTO qing_usage(id,user_id,source,created_at,day) VALUES(?,?,?,?,?)');
for(let j=(await report()).summary.calls;j<119;j++)fill.run('usage-'+j,'sample-'+j,'mini_app',Date.now(),m.day);
const at119=await report();
assert.equal(at119.remaining,31);
assert.equal(at119.near_limit,false);
fill.run('check','system-probe','probe',Date.now(),m.day);
const at120=await report();
assert.equal(at120.summary.calls,119);
assert.equal(at120.near_limit,true);
assert.equal(at120.remaining,30);
for(let j=120;j<150;j++)fill.run('usage-'+j,'sample-'+j,'mini_app',Date.now(),m.day);
assert.equal((await report()).remaining,0);
assert.equal((await qingAsk(e,{id:'new'},'telegram','Hi',[],'blocked',mock)).error,'ai_limit');
console.log('PASS: protected model calls, bounded usage, shared quota, deduplication, provider failure, actual reported tokens, staff-only metrics, configurable HTTPS endpoints, no redirect following, authenticated chat with default fetch');
