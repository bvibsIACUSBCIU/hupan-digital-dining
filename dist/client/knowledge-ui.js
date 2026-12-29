'use strict';
let kbDocs=[],kbCurrent=null,kbBusy=false,kbDirty=false,kbExtracting=false,kbExtraction=0;
const kbCats={menu:['菜品与菜单','Menu & dishes'],culture:['东方文化','Oriental culture'],tea:['茶饮与咖啡','Tea & coffee'],brand:['品牌与服务','Brand & service'],member:['会员与营销','Membership & marketing'],service:['客户常见问题','Customer FAQ']};
const kbCategoryName=x=>kbCats[x]?.[lang==='zh'?0:1]||x;
const kbState=d=>d.published_revision==null?t('草稿','Draft'):d.revision===d.published_revision?t('已发布','Published'):t('有未发布更改','Unpublished edits');
function kbMessage(x){$('kbStatus').textContent=x}
function kbError(x){return ({
 private_email:t('标题或正文疑似包含邮箱，请移除后再发布。','Remove possible email addresses from the title or text before publishing.'),
 private_phone:t('标题或正文疑似包含私人号码，请移除后再发布。','Remove possible private numbers before publishing.'),
 private_identifier:t('标题或正文疑似包含订单或客户编号，请移除后再发布。','Remove order or guest identifiers before publishing.'),
 revision_conflict:t('资料已被其他人更新，已为你重新载入最新版，请核对后再保存。','Updated elsewhere; latest version reloaded. Review, then save again.'),empty_knowledge:t('请先补充可检索文字。','Add searchable text before publishing.'),invalid_file:t('文件格式不支持或超过8 MB。','Unsupported file or exceeds 8 MB.'),knowledge_limit:t('资料数量已达到上限。','Document limit reached.'),storage_unavailable:t('原始文件存储暂不可用。','Original file storage unavailable.')})[x]||reason(x)}
function kbButtons(){const lock=kbBusy||kbExtracting,pub=window.kbCanPublish!==false;$('kbSave').disabled=lock;$('kbPublish').hidden=!pub;$('kbUnpublish').hidden=!pub;$('kbPublish').disabled=lock||!kbCurrent||kbDirty||!$('kbBody').value.trim();$('kbUnpublish').disabled=lock||!kbCurrent||kbCurrent.published_revision==null}
function kbUpdateCount(){$('kbCount').textContent=$('kbBody').value.length.toLocaleString()+' / 18,000';kbButtons()}
window.kbRender=()=>{
 $('kbSummary').innerHTML=[['资料总数','Documents',kbDocs.length],['已发布','Published',kbDocs.filter(d=>d.published_revision!=null).length],['待发布','Needs review',kbDocs.filter(d=>d.published_revision!==d.revision).length]].map(([a,b,n])=>'<div><strong>'+n+'</strong><small>'+t(a,b)+'</small></div>').join('');
 $('kbList').innerHTML=kbDocs.length?kbDocs.map(d=>'<button type="button" class="kb-doc '+(d.id===kbCurrent?.id?'selected':'')+'" data-kb-id="'+esc(d.id)+'"><b>'+esc(d.title)+'</b><small>'+esc(kbCategoryName(d.category))+' · '+esc(kbState(d))+'</small><small>'+esc(d.file_name||t('文字资料','Text document'))+'</small></button>').join(''):'<p class="note">'+t('暂无资料，上传第一份菜单或品牌文档。','No documents. Upload the first menu or brand document.')+'</p>';
 $('kbEditorTitle').textContent=kbCurrent?t('编辑知识资料','Edit knowledge document'):t('新增知识资料','New knowledge document');
 kbUpdateCount()
};
window.kbLoad=async()=>{try{const j=await api('knowledge');kbDocs=j.documents||[];window.kbRender()}catch(e){kbMessage(kbError(e.message))}};
async function kbSafeLeave(){return !kbDirty||await hpConfirm(t('尚有未保存内容，确定离开吗？','Discard unsaved edits?'))}
function kbFill(d=null){
 kbExtraction++;kbExtracting=false;$('kbHistoryList').replaceChildren();$('kbHistory').disabled=!d;kbCurrent=d;kbDirty=false;$('kbTitle').value=d?.title||'';$('kbCategory').value=d?.category||'menu';$('kbBody').value=d?.body||'';$('kbFile').value='';
 $('kbFileNote').textContent=d?.file_name?t('已保存原件：','Saved original: ')+d.file_name:t('支持 PDF、Word (.docx)、Excel (.xlsx)、文本与图片。图片和扫描件需手动填写内容。','PDF, Word (.docx), Excel (.xlsx), text and images. Images and scanned documents need manual text.');
 $('kbDownload').hidden=!d?.file_name;if(d?.file_name)$('kbDownload').href='/api/operations/knowledge/file?id='+encodeURIComponent(d.id);
 kbMessage('');window.kbRender()
}
async function kbOpen(id){const j=await api('knowledge/detail?id='+encodeURIComponent(id));kbFill(j.document)}
$('kbList').onclick=async e=>{const b=e.target.closest('[data-kb-id]');if(!b||kbBusy||!await kbSafeLeave())return;try{await kbOpen(b.dataset.kbId)}catch(e){kbMessage(kbError(e.message))}};
$('kbNew').onclick=async()=>{if(!kbBusy&&await kbSafeLeave())kbFill()};
$('kbRefresh').onclick=window.kbLoad;
['kbTitle','kbBody','kbCategory'].forEach(id=>$(id).addEventListener('input',()=>{kbDirty=true;kbUpdateCount()}));
$('kbFile').onchange=async()=>{
 const f=$('kbFile').files[0];if(!f)return;const token=++kbExtraction;
 if(f.size>8*1024*1024){$('kbFile').value='';kbMessage(t('文件超过8 MB。','File exceeds 8 MB.'));return}
 kbDirty=true;kbExtracting=true;kbButtons();
 $('kbFileNote').textContent=t('正在提取文字：','Extracting text: ')+f.name;
 try{let extracted=await extractKnowledgeFile(f);if(token!==kbExtraction)return;if(extracted.length>18000)throw Error('too_long');if(extracted.trim()){if(!$('kbBody').value.trim()||await hpConfirm(t('替换编辑区现有文字？','Replace current editor text?')))$('kbBody').value=extracted.trim();$('kbFileNote').textContent=t('已提取文字，请核对后保存草稿。','Text extracted. Review before saving.')}else $('kbFileNote').textContent=t('未识别到文字，原件可保存；请手动录入可检索内容。','No readable text. Save original and enter searchable text manually.')}
 catch(err){if(token===kbExtraction)$('kbFileNote').textContent=err.message==='too_long'?t('文档过长，请分成多份或摘录关键内容。原件仍可保存。','Document too long. Split it or extract key points. Original can still be saved.'):t('未能提取文字，原件仍可保存；请手动补充内容。','Text extraction failed. Original can still be saved; add text manually.')}
 finally{if(token===kbExtraction){kbExtracting=false;kbUpdateCount()}}
};
$('kbForm').onsubmit=async e=>{
 e.preventDefault();if(kbBusy||kbExtracting)return;kbBusy=true;kbButtons();kbMessage(t('正在保存…','Saving…'));
 try{const f=new FormData();if(!kbCurrent)kbCurrent={id:crypto.randomUUID(),revision:0,title:'',category:'menu',body:'',published_revision:null};f.set('id',kbCurrent.id);f.set('revision',String(kbCurrent.revision));f.set('title',$('kbTitle').value);f.set('category',$('kbCategory').value);f.set('body',$('kbBody').value);if($('kbFile').files[0])f.set('file',$('kbFile').files[0]);
 const r=await fetch('/api/operations/knowledge/save',{method:'POST',body:f});const j=await r.json();if(!r.ok)throw Error(j.error);await kbOpen(j.id);await window.kbLoad();kbMessage(t('草稿已保存 ✓ ','Draft saved ✓ ')+new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Dubai'})+t('，审核发布后青瓷才会使用。',' Dubai time. Publish after review to make it available to Qingci.'))}
 catch(e){if(e.message==='revision_conflict'&&kbCurrent){try{await kbOpen(kbCurrent.id);await window.kbLoad()}catch{}}kbMessage(kbError(e.message))}finally{kbBusy=false;kbButtons()}
};
async function kbPublish(on){
 if(!kbCurrent||kbBusy||on&&kbDirty)return;
 if(!await hpConfirm(on?t('确认内容准确且可向客户公开？发布后青瓷将检索这些文字。','Confirm that this is accurate and safe for customer-facing use?'):t('确定撤下已发布内容？','Remove this content from Qingci retrieval?')))return;
 kbBusy=true;kbButtons();try{await api('knowledge/'+(on?'publish':'unpublish'),{id:kbCurrent.id,revision:kbCurrent.revision});if(!kbDirty)await kbOpen(kbCurrent.id);else{kbCurrent.published_revision=null;kbCurrent.published_at=null}await window.kbLoad();kbMessage(on?t('已发布，青瓷现在可检索相关知识。','Published. Qingci can now retrieve this knowledge.'):t('已撤下，青瓷不再检索。','Unpublished; no longer retrievable.'))}catch(e){kbMessage(kbError(e.message))}finally{kbBusy=false;kbButtons()}
}
$('kbPublish').onclick=()=>kbPublish(true);$('kbUnpublish').onclick=()=>kbPublish(false);
if(window.kbOwner&&location.hash==='#knowledge')window.kbLoad()

$('kbHistory').onclick=async()=>{if(!kbCurrent)return;try{const x=await api('knowledge/history?id='+encodeURIComponent(kbCurrent.id));const out=$('kbHistoryList');out.replaceChildren();for(const v of x.revisions||[]){const el=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('p'),restore=document.createElement('button');summary.textContent='V'+v.revision+' · '+date(v.updated_at)+' · '+v.title;body.textContent=v.body;body.style.whiteSpace='pre-wrap';restore.type='button';restore.className='tertiary';restore.textContent=t('将此文字载入草稿','Load this text into draft');restore.onclick=async()=>{if(!await kbSafeLeave())return;$('kbTitle').value=v.title;$('kbCategory').value=v.category;$('kbBody').value=v.body;kbDirty=true;kbUpdateCount();kbMessage(t('历史文字已载入，保存为新版本后审核发布。','Historical text loaded. Save as a new revision and publish after review.'))};el.append(summary,body,restore);out.append(el)}}catch(e){kbMessage(kbError(e.message))}};

(function(){const b=document.createElement('button');b.type='button';b.id='kbDelete';b.className='tertiary danger';b.textContent=t('删除资料','Delete document');
$('kbUnpublish').after(b);
const sync=()=>{b.hidden=window.kbCanPublish===false;b.disabled=kbBusy||!kbCurrent};setInterval(sync,800);sync();
b.onclick=async()=>{if(!kbCurrent||kbBusy)return;const title=kbCurrent.title;
 if(!await hpConfirm(t('确定删除资料「'+title+'」？已发布内容将同时撤下，原件与历史版本一并删除，不可恢复。','Delete "'+title+'"? Published content, the original file and history will be removed permanently.'),{confirmText:t('确认删除','Delete')}))return;
 kbBusy=true;kbButtons();try{await api('knowledge/delete',{id:kbCurrent.id,confirm:true});kbFill();await window.kbLoad();kbMessage(t('资料「'+title+'」已删除。','Document "'+title+'" deleted.'))}catch(e){kbMessage(kbError(e.message))}finally{kbBusy=false;kbButtons()}};})();
