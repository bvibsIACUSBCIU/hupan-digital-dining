import {permitted} from './staff.js';
import {logAudit,logDiff} from './audit.js';
const categories=new Set(['menu','culture','tea','brand','member','service']);
const fileTypes=/\.(pdf|docx|xlsx|txt|md|csv|json|png|jpg|jpeg|webp)$/i;
const idValid=x=>typeof x==='string'&&/^[0-9a-f-]{36}$/.test(x);
const maxBody=18000,maxFile=8*1024*1024;
const text=(x,n)=>typeof x==='string'?x.trim().slice(0,n):'';
// Structured allowlist of contacts the restaurant itself publishes for
// guests (business reply 2026-12-30). Only these exact addresses may appear
// in published knowledge; every other email stays blocked as private.
export const publicEmails=new Set(['hupan@yingji.me']);
// Check searchable text only. Original uploads stay private to the owner.
export function publicationIssue(title,body){
 const raw=(title+'\n'+body).normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g,'');
 const s=[...publicEmails].reduce((t,mail)=>t.split(mail).join(' '),raw);
 if(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(s))return 'private_email';
 // The two public restaurant lines also appear in the guest contact panel.
 const publicLines=new Set(['971585886266','97145761932']);
 const numbers=s.replace(/\b\d{4}-\d\d-\d\d(?=\s+\d{1,2}:\d\d\b)/g,'');
 for(const [hit] of numbers.matchAll(/\+?\d(?:[ ().-]*\d){8,}/g)){
  if(!publicLines.has(hit.replace(/\D/g,'')))return 'private_phone';
 }
 if(/(?:\bHP-[a-f0-9]{8}-[a-f0-9-]{27}\b|(?:telegram\s*(?:user\s*)?id|订单号|顾客编号|客户编号|会员编号|order\s*(?:no\.?|id))\s*[:#]?\s*[a-z0-9-]{4,})/i.test(s))return 'private_identifier';
 return null;
}
function chunks(body){
 const out=[];let rest=body.trim();
 while(rest&&out.length<30){let n=Math.min(rest.length,850);if(n<rest.length){const k=rest.lastIndexOf('\n',n);if(k>400)n=k}
  out.push(rest.slice(0,n).trim());rest=rest.slice(n).trim();
 }return out
}
function terms(q){
 const s=q.toLowerCase().normalize('NFKC'),words=s.match(/[a-z0-9\p{L}]{2,}/gu)||[],out=[];
 for(const word of words){if(/[\u3400-\u9fff]/u.test(word)){const chars=[...word];for(let j=0;j<chars.length-1;j++)out.push(chars[j]+chars[j+1])}else if(!['what','when','where','which','with','have','does','this','that','about','please','tell','your','the','and','for','can','are','you'].includes(word))out.push(word)}
 return [...new Set(out)].slice(0,16)
}
export async function retrieveKnowledge(e,question){
 if(!e.DB)return [];
 const ts=terms(question);if(!ts.length)return [];
 // Search only published snapshots. Rank by title and passage overlap, cap context.
 const clauses=ts.map(()=>"(instr(lower(title),?)>0 OR instr(lower(body),?)>0)").join(' OR ');
 const binds=ts.flatMap(x=>[x,x]);
 const rows=(await e.DB.prepare('SELECT doc_id,seq,title,category,body FROM qing_knowledge_chunks WHERE '+clauses+' LIMIT 300').bind(...binds).all()).results||[];
 const rank=rows.filter(r=>!publicationIssue(r.title,r.body)).map(r=>({r,score:ts.reduce((n,t)=>n+(r.title.toLowerCase().includes(t)?4:0)+(r.body.toLowerCase().includes(t)?1:0),0)})).sort((a,b)=>b.score-a.score);
 return rank.slice(0,4).map(x=>({title:x.r.title,category:x.r.category,excerpt:x.r.body}))
}
export async function knowledgeApi(r,e,ctx){
 const owner=await ctx.staffSession(r,e);if(!owner)return ctx.bad('staff_login_required',401);
 // 老板/店长全权；营销可写知识草稿，发布/撤下/删除仅老板店长。
 if(!permitted(owner,'knowledge')&&!permitted(owner,'knowledge_draft'))return ctx.bad('staff_permission_denied',403);
 if(!e.DB)return ctx.bad('database_unavailable',503);
 const u=new URL(r.url),p=u.pathname,method=r.method;
 if(method==='POST'&&r.headers.get('origin')!==ctx.SITE)return ctx.bad('origin',403);
 if(p==='/api/operations/knowledge'&&method==='GET'){
  const rows=await e.DB.prepare('SELECT id,title,category,file_name,file_size,updated_at,revision,published_revision,published_at,length(body) AS text_length FROM qing_knowledge ORDER BY updated_at DESC LIMIT 200').all();
  return ctx.json({documents:rows.results||[],max_file_bytes:maxFile,max_text_chars:maxBody})
 }
 if(p==='/api/operations/knowledge/detail'&&method==='GET'){
  const id=u.searchParams.get('id');if(!idValid(id))return ctx.bad('invalid_id',400);
  const d=await e.DB.prepare('SELECT id,title,category,body,file_name,file_size,revision,published_revision,published_at FROM qing_knowledge WHERE id=?').bind(id).first();return d?ctx.json({document:d}):ctx.bad('not_found',404)
 }
 if(p==='/api/operations/knowledge/history'&&method==='GET'){
  const id=u.searchParams.get('id');if(!idValid(id))return ctx.bad('invalid_id',400);
  const d=await e.DB.prepare('SELECT id,revision,title,category,body,updated_at,updated_by FROM qing_knowledge WHERE id=?').bind(id).first();if(!d)return ctx.bad('not_found',404);
  const revs=await e.DB.prepare('SELECT revision,title,category,body,updated_at,updated_by FROM qing_knowledge_revisions WHERE doc_id=? ORDER BY revision DESC LIMIT 30').bind(id).all();
  return ctx.json({revisions:[d,...(revs.results||[]).filter(x=>x.revision!==d.revision)].sort((a,b)=>b.revision-a.revision)})
 }
 if(p==='/api/operations/knowledge/file'&&method==='GET'){if(!permitted(owner,'knowledge'))return ctx.bad('staff_permission_denied',403);
  const id=u.searchParams.get('id');if(!idValid(id))return ctx.bad('invalid_id',400);
  const d=await e.DB.prepare('SELECT file_key,file_name FROM qing_knowledge WHERE id=?').bind(id).first();if(!d?.file_key||!e.KB_FILES)return ctx.bad('not_found',404);
  const obj=await e.KB_FILES.get(d.file_key);if(!obj)return ctx.bad('not_found',404);
  return new Response(obj.body,{headers:{'content-type':'application/octet-stream','content-disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(d.file_name),'cache-control':'no-store','x-content-type-options':'nosniff'}})
 }
 if(p==='/api/operations/knowledge/save'&&method==='POST'){
  /* 草稿保存是写操作——须 knowledge_publish（老板/店长全权，v80 同级）或
     knowledge_draft（营销）；其余角色只有 'knowledge' 查看，不在此列。 */
  if(!permitted(owner,'knowledge_publish')&&!permitted(owner,'knowledge_draft'))return ctx.bad('staff_permission_denied',403);
  if(Number(r.headers.get('content-length')||0)>maxFile+100000)return ctx.bad('file_too_large',413);
  let form;try{form=await r.formData()}catch{return ctx.bad('invalid_request',400)}
  let id=form.get('id')||'',title=text(form.get('title'),120),category=form.get('category'),raw=form.get('body'),body=typeof raw==='string'?raw.trim():'';
  const rev=Number(form.get('revision')||0);
  if(!title||!categories.has(category)||body.length>maxBody)return ctx.bad('invalid_document',400);
  let doc=null;
  if(id){if(!idValid(id))return ctx.bad('invalid_id',400);doc=await e.DB.prepare('SELECT * FROM qing_knowledge WHERE id=?').bind(id).first();
   if(!doc&&rev!==0)return ctx.bad('not_found',404);
   if(doc&&doc.revision!==rev){if(doc.title===title&&doc.category===category&&doc.body===body)return ctx.json({id,revision:doc.revision,idempotent:true});return ctx.bad('revision_conflict',409)}
   if(!doc&&Number((await e.DB.prepare('SELECT COUNT(*) AS n FROM qing_knowledge').first())?.n)>=200)return ctx.bad('knowledge_limit',409);
  }else{
   if(Number((await e.DB.prepare('SELECT COUNT(*) AS n FROM qing_knowledge').first())?.n)>=200)return ctx.bad('knowledge_limit',409);id=crypto.randomUUID()
  }
  let fileKey=doc?.file_key||null,fileName=doc?.file_name||null,fileSize=doc?.file_size||null,newKey=null;
  const file=form.get('file');
  if(file&&typeof file!=='string'&&file.size){
   if(file.size>maxFile||!fileTypes.test(file.name))return ctx.bad('invalid_file',400);
   if(!e.KB_FILES)return ctx.bad('storage_unavailable',503);
   fileName=text(file.name,200);fileSize=file.size;newKey='knowledge/'+id+'/'+crypto.randomUUID();fileKey=newKey;
   await e.KB_FILES.put(newKey,await file.arrayBuffer(),{httpMetadata:{contentType:'application/octet-stream'}})
  }
  try{
   let result;if(doc)result=await e.DB.prepare('UPDATE qing_knowledge SET title=?,category=?,body=?,file_key=?,file_name=?,file_size=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? AND revision=?').bind(title,category,body,fileKey,fileName,fileSize,Date.now(),owner.id,id,rev).run();
   else result=await e.DB.prepare('INSERT INTO qing_knowledge(id,title,category,body,file_key,file_name,file_size,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?)').bind(id,title,category,body,fileKey,fileName,fileSize,Date.now(),owner.id).run();
   if(!(result.meta?.changes>=1)){if(newKey)/* D1 changes may include trigger rows */await e.KB_FILES.delete(newKey);return ctx.bad('revision_conflict',409)}
  }catch(err){if(newKey)await e.KB_FILES.delete(newKey);throw err}
  if(newKey&&doc?.file_key)try{await e.KB_FILES.delete(doc.file_key)}catch{}
  await logDiff(e,{staff:owner,module:'knowledge',entityType:'knowledge',entityId:id,objectLabel:title,action:doc?'knowledge_update':'knowledge_create'},
   [{field:'title',oldValue:doc?.title??null,newValue:title},
    {field:'category',oldValue:doc?.category??null,newValue:category},
    {field:'revision',oldValue:doc?rev:null,newValue:doc?rev+1:1}]);
  return ctx.json({id,revision:doc?rev+1:1})
 }
 if((p==='/api/operations/knowledge/publish'||p==='/api/operations/knowledge/unpublish')&&method==='POST'){if(!permitted(owner,'knowledge_publish'))return ctx.bad('staff_permission_denied',403);
  let x;try{x=await r.json()}catch{return ctx.bad('invalid_request',400)}
  if(!idValid(x?.id)||!Number.isInteger(x.revision))return ctx.bad('invalid_request',400);
  const d=await e.DB.prepare('SELECT * FROM qing_knowledge WHERE id=?').bind(x.id).first();
  if(!d)return ctx.bad('not_found',404);if(d.revision!==x.revision)return ctx.bad('revision_conflict',409);
  const on=p.endsWith('/publish');if(on&&!d.body.trim())return ctx.bad('empty_knowledge',400);
  if(on){
   const issue=publicationIssue(d.title,d.body);
   if(issue)return ctx.bad(issue,422);
  }
  const db=e.DB,ss=[];
  // Every operation checks the revision inside the transaction to avoid publishing a stale edit.
  ss.push(db.prepare('DELETE FROM qing_knowledge_chunks WHERE doc_id=? AND EXISTS(SELECT 1 FROM qing_knowledge WHERE id=? AND revision=?)').bind(d.id,d.id,d.revision));
  if(on)chunks(d.body).forEach((b,i)=>ss.push(db.prepare('INSERT INTO qing_knowledge_chunks(doc_id,seq,title,category,body) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM qing_knowledge WHERE id=? AND revision=?)').bind(d.id,i,d.title,d.category,b,d.id,d.revision)));
  ss.push(db.prepare('UPDATE qing_knowledge SET published_revision=?,published_at=? WHERE id=? AND revision=?').bind(on?d.revision:null,on?Date.now():null,d.id,d.revision));
  const rs=await db.batch(ss);if(rs.at(-1).meta?.changes!==1)return ctx.bad('revision_conflict',409);
  await logAudit(e,{staff:owner,module:'knowledge',entityType:'knowledge',entityId:d.id,objectLabel:d.title,
   action:on?'knowledge_publish':'knowledge_unpublish',field:'published_revision',
   oldValue:d.published_revision??null,newValue:on?d.revision:null});
  return ctx.json({ok:true,published:on})
 }
 if(p==='/api/operations/knowledge/delete'&&method==='POST'){if(!permitted(owner,'knowledge_publish'))return ctx.bad('staff_permission_denied',403);
  let x;try{x=await r.json()}catch{return ctx.bad('invalid_request',400)}
  if(!idValid(x?.id)||x.confirm!==true)return ctx.bad('confirmation_required',400);
  const d=await e.DB.prepare('SELECT id,file_key,title,published_revision FROM qing_knowledge WHERE id=?').bind(x.id).first();
  if(!d)return ctx.bad('not_found',404);
  await e.DB.batch([e.DB.prepare('DELETE FROM qing_knowledge_chunks WHERE doc_id=?').bind(d.id),e.DB.prepare('DELETE FROM qing_knowledge_revisions WHERE doc_id=?').bind(d.id),e.DB.prepare('DELETE FROM qing_knowledge WHERE id=?').bind(d.id)]);
  if(d.file_key&&e.KB_FILES)try{await e.KB_FILES.delete(d.file_key)}catch{}
  await logAudit(e,{staff:owner,module:'knowledge',entityType:'knowledge',entityId:d.id,objectLabel:d.title,
   action:'knowledge_delete',field:'status',oldValue:d.published_revision?'published':'draft',newValue:'deleted'});
  return ctx.json({ok:true,deleted:true})
 }
 return ctx.bad('not_found',404)
}
