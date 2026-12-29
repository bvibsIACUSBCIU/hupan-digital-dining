import {permitted} from './staff.js';
import {logAudit} from './audit.js';
import {queueAlert} from './notifications.js';
import manifest from '../client/assets/manifest.json' with {type:'json'};
const SYSTEM_IMAGES=[
 ...Object.values(manifest.menu||{}).map(x=>({value:x.src.replace('/assets/',''),label:x.nameZh||x.src,category:'menu'})),
 ...(manifest.venue||[]).map((x,i)=>({value:x.src.replace('/assets/',''),label:'餐厅环境 '+(i+1),category:'venue'})),
];
const SYSTEM_SET=new Set(SYSTEM_IMAGES.map(x=>x.value));
const UPLOAD_RE=/^upload\/[a-f0-9-]{36}\.(jpg|png|webp)$/;
const imageOk=v=>v===''||SYSTEM_SET.has(v)||UPLOAD_RE.test(v);
const imageUrl=(SITE,v)=>UPLOAD_RE.test(v)?SITE+'/api/marketing/image?key='+encodeURIComponent(v.slice(7)):SITE+'/assets/'+v;
async function sendPhotoFile(e,channel,photoUrl,caption,button){
 try{
  const img=await fetch(photoUrl);if(!img.ok)return null;
  const buf=await img.arrayBuffer();if(buf.byteLength>10000000)return null;
  const type=img.headers.get('content-type')||'image/jpeg';
  const form=new FormData();
  form.append('chat_id',channel);form.append('caption',caption);
  form.append('reply_markup',JSON.stringify(button));
  form.append('photo',new Blob([buf],{type}),'photo.'+(type.includes('png')?'png':type.includes('webp')?'webp':'jpg'));
  const r=await fetch('https://api.telegram.org/bot'+e.TELEGRAM_BOT_TOKEN+'/sendPhoto',{method:'POST',body:form,signal:AbortSignal.timeout(20000)});
  const j=await r.json();return j.ok?j.result:null;
 }catch{return null}
}
const CHANNEL_RE=/^@[a-zA-Z][a-zA-Z0-9_]{4,31}$/;
export const channel=e=>CHANNEL_RE.test(e.TELEGRAM_CHANNEL||'')?e.TELEGRAM_CHANNEL:null;
const TARGETS=['home','menu','reserve','ai','member','tea'];
export async function channelAccess(e,user,tg){
 const ch=channel(e);if(!ch||!user)return false;
 const result=await tg(e,'getChatMember',{chat_id:ch,user_id:Number(user.id)});
 return result?.status==='creator'||(result?.status==='administrator'&&result.can_post_messages===true);
}
export async function channelStatus(e,tg){
 const ch=channel(e);if(!ch)return {channel:null,ready:false};
 const bot=await tg(e,'getMe'),chat=await tg(e,'getChat',{chat_id:ch});
 if(!bot||chat?.type!=='channel')return {channel:ch,ready:false};
 const m=await tg(e,'getChatMember',{chat_id:ch,user_id:bot.id});
 return {channel:ch,ready:m?.status==='administrator'&&m.can_post_messages===true,title:chat.title,mainApp:bot.has_main_web_app===true,canPin:m?.status==='administrator'&&m.can_edit_messages===true};
}
export async function publishNavigation(e,ctx){
 const {json,bad,tg}=ctx;
 if(!e.DB)return bad('database_unavailable',503);
 const st=await channelStatus(e,tg);
 if(!st.ready)return bad('bot_needs_channel_post_permission',409);
 if(!st.canPin)return bad('bot_needs_edit_messages_permission_to_pin',409);
 if(!st.mainApp)return bad('main_mini_app_not_enabled',409);
 const ch=st.channel.toLowerCase();
 let previous=await e.DB.prepare('SELECT * FROM channel_navigation WHERE channel=?').bind(ch).first();
 if(previous?.message_id){
  const pinned=await tg(e,'pinChatMessage',{chat_id:st.channel,message_id:previous.message_id,disable_notification:true});
  return json({ok:!!pinned,message_id:previous.message_id,pinned:!!pinned,reused:true},pinned?200:502);
 }
 if(previous)return bad('navigation_delivery_uncertain_check_channel',409);
 const lock=await e.DB.prepare("INSERT OR IGNORE INTO channel_navigation(channel,state,updated_at) VALUES (?,'sending',?)").bind(ch,Date.now()).run();
 if(lock.meta?.changes!==1)return bad('already_processing',409);
 const bot=e.TELEGRAM_BOT_USERNAME.replace(/^@/,'');
 const link=target=>'https://t.me/'+bot+'?startapp='+target;
 const markup={inline_keyboard:[
 [{text:'Order online · 在线点餐',url:link('menu')},{text:'Qingci AI · 青瓷管家',url:link('ai')}],
 [{text:'Reserve · 预约餐桌',url:link('reserve')},{text:'Membership · 湖畔会员',url:link('member')}],
 [{text:'Afternoon tea · 下午茶',url:link('tea')},{text:'Discover · 探索湖畔',url:link('home')}]
 ]};
 const msg='HU PAN 湖畔 · Dubai\nWhere the East Meets the World.\n\n欢迎来到湖畔。探索东方餐饮文化、经典日料、精致茶饮与水岸雅集。选择下方入口浏览菜单、咨询青瓷管家或预约餐桌。\n\nWelcome to Hu Pan. Explore Eastern culinary culture, Japanese classics, tea and waterfront dining. Choose below to view the menu, speak with Qingci or plan your visit.\n\nThe digital service is currently in an interactive trial. Confirm prices, orders and bookings with the restaurant.\n目前数字服务处于体验阶段，价格、订单与预约以餐厅实际确认为准。';
 const posted=await tg(e,'sendMessage',{chat_id:st.channel,text:msg,reply_markup:markup,link_preview_options:{is_disabled:true},disable_notification:true});
 if(!posted?.message_id){await e.DB.prepare("UPDATE channel_navigation SET state='review',updated_at=? WHERE channel=?").bind(Date.now(),ch).run();return bad('navigation_delivery_uncertain_check_channel',502)}
 await e.DB.prepare("UPDATE channel_navigation SET state='published',message_id=?,updated_at=? WHERE channel=?").bind(posted.message_id,Date.now(),ch).run();
 const pinned=await tg(e,'pinChatMessage',{chat_id:st.channel,message_id:posted.message_id,disable_notification:true});
 if(pinned)await e.DB.prepare("UPDATE channel_navigation SET state='pinned',updated_at=? WHERE channel=?").bind(Date.now(),ch).run();
 return json({ok:!!pinned,message_id:posted.message_id,pinned:!!pinned},pinned?200:502);
}
export async function marketing(r,e,ctx){
 const {json,bad,tg,staffSession,SITE}=ctx,p=new URL(r.url).pathname;
 if(p==='/api/marketing/visit'&&r.method==='POST'){
  if(!e.DB||r.headers.get('origin')!==SITE)return bad('unavailable',403);
  try{const {id}=await r.json();if(typeof id==='string'&&/^[0-9a-f-]{36}$/.test(id))await e.DB.prepare("UPDATE campaigns SET visits=visits+1 WHERE id=? AND status='published'").bind(id).run();return json({ok:true})}catch{return bad('invalid_request')}
 }
 if(p==='/api/marketing/image'&&r.method==='GET'){
  const key=new URL(r.url).searchParams.get('key');
  if(!/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(key||'')||!e.KB_FILES)return bad('not_found',404);
  const item=await e.KB_FILES.get('marketing/'+key);if(!item)return bad('not_found',404);
  return new Response(item.body,{headers:{'content-type':key.endsWith('.png')?'image/png':key.endsWith('.webp')?'image/webp':'image/jpeg','cache-control':'public,max-age=86400','x-content-type-options':'nosniff'}});
 }
 if(!channel(e))return bad('channel_not_configured',503);
 if(!e.DB)return bad('database_unavailable',503);
 const user=await staffSession(r,e);if(!user)return bad('staff_login_required',401);
 if(!permitted(user,'marketing'))return bad('staff_permission_denied',403);
 if(r.method!=='GET'&&r.headers.get('origin')!==SITE)return bad('origin',403);
 if(p==='/api/marketing/navigation'&&r.method==='POST'){let x;try{x=await r.json()}catch{return bad('invalid_request')}if(x.confirm!==true)return bad('confirmation_required');return publishNavigation(e,ctx)}
 if(p==='/api/marketing/status'&&r.method==='GET')return json(await channelStatus(e,tg));
 if(p==='/api/marketing/images'&&r.method==='GET'){
  let uploads=[];
  if(e.KB_FILES){const listed=await e.KB_FILES.list({prefix:'marketing/',limit:200});uploads=(listed.objects||[]).map(o=>({value:'upload/'+o.key.slice(10),label:'已上传图片',category:'upload',url:'/api/marketing/image?key='+encodeURIComponent(o.key.slice(10))})).filter(x=>UPLOAD_RE.test(x.value))}
  if(uploads.length){const refs=await e.DB.prepare("SELECT image,COUNT(*) AS n FROM campaigns WHERE image LIKE 'upload/%' GROUP BY image").all();const byImage=new Map((refs.results||[]).map(x=>[x.image,x.n]));for(const u of uploads)u.refs=byImage.get(u.value)||0}
  return json({images:[...SYSTEM_IMAGES.map(x=>({...x,url:'/assets/'+x.value})),...uploads]});
 }
 if(p==='/api/marketing/image/delete'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  if(x.confirm!==true)return bad('confirmation_required');
  const key=String(x.key||'');
  if(!/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(key)||!e.KB_FILES)return bad('invalid_image');
  const value='upload/'+key;
  const refs=await e.DB.prepare('SELECT id,title,status FROM campaigns WHERE image=? ORDER BY created_at DESC').bind(value).all();
  if(refs.results?.length)return json({error:'image_referenced',campaigns:refs.results.map(c=>({id:c.id,title:c.title,status:c.status}))},409);
  const existing=await e.KB_FILES.get('marketing/'+key);if(!existing)return bad('not_found',404);
  await e.KB_FILES.delete('marketing/'+key);
  await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:key,objectLabel:'营销图片 '+key,action:'image_delete',field:'image',oldValue:key,newValue:null});
  return json({ok:true,deleted:true});
 }
 if(p==='/api/marketing/image'&&r.method==='POST'){
  if(!e.KB_FILES)return bad('storage_unavailable',503);
  const type=r.headers.get('content-type'),ext=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp'})[type];
  if(!ext||Number(r.headers.get('content-length')||0)>4000000)return bad('invalid_image');
  const buf=await r.arrayBuffer();if(buf.byteLength<12||buf.byteLength>4000000)return bad('invalid_image');
  const a=new Uint8Array(buf);
  if(ext==='jpg'&&!(a[0]===255&&a[1]===216)||ext==='png'&&!(a[0]===137&&a[1]===80&&a[2]===78&&a[3]===71)||ext==='webp'&&!(String.fromCharCode(...a.slice(0,4))==='RIFF'&&String.fromCharCode(...a.slice(8,12))==='WEBP'))return bad('invalid_image');
  const key=crypto.randomUUID()+'.'+ext;await e.KB_FILES.put('marketing/'+key,buf);await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:key,objectLabel:'营销图片 '+key,action:'image_upload',field:'image',oldValue:null,newValue:key});
  return json({value:'upload/'+key,url:'/api/marketing/image?key='+key},201);
 }
 if(p==='/api/marketing/campaigns'&&r.method==='GET'){const x=await e.DB.prepare('SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 200').all();return json({campaigns:x.results||[]})}
 if(p==='/api/marketing/campaigns'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  const title=String(x.title||'').trim(),body=String(x.body||'').trim(),image=String(x.image||''),target=String(x.target||'home');
  if(!title||title.length>100||!body||body.length>850||!imageOk(image)||!TARGETS.includes(target))return bad('invalid_campaign');
  if(typeof x.id==='string'){
   const before=await e.DB.prepare('SELECT title,status FROM campaigns WHERE id=?').bind(x.id).first();
   const result=await e.DB.prepare("UPDATE campaigns SET title=?,body=?,image=?,target=? WHERE id=? AND status='draft'").bind(title,body,image,target,x.id).run();
   if(result.meta?.changes===1)await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:x.id,objectLabel:title,action:'draft_update',field:'title',oldValue:before?.title??null,newValue:title});
   return result.meta?.changes===1?json({ok:true,id:x.id}):bad('not_draft',409);
  }
  const id=crypto.randomUUID();
  await e.DB.prepare("INSERT INTO campaigns(id,title,body,image,target,created_at) VALUES (?,?,?,?,?,?)").bind(id,title,body,image,target,Date.now()).run();
  await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:id,objectLabel:title,action:'draft_create',field:'status',oldValue:null,newValue:'draft'});
  return json({ok:true,id},201);
 }
 if(p==='/api/marketing/publish'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  if(x.confirm!==true||typeof x.id!=='string')return bad('confirmation_required');
  const st=await channelStatus(e,tg);if(!st.ready)return bad('bot_needs_channel_post_permission',409);
  const d=await e.DB.prepare('SELECT * FROM campaigns WHERE id=?').bind(x.id).first();if(!d||d.status!=='draft')return bad('not_draft',409);
  if(!imageOk(d.image)||!d.image&&false)return bad('campaign_image_unavailable',409);
  const lock=await e.DB.prepare("UPDATE campaigns SET status='sending' WHERE id=? AND status='draft'").bind(d.id).run();
  if(lock.meta?.changes!==1)return bad('already_processing',409);
  const link=st.mainApp?'https://t.me/'+e.TELEGRAM_BOT_USERNAME.replace(/^@/,'')+'?startapp=c_'+d.id+'_'+d.target:SITE+'/?view='+d.target+'&campaign='+d.id;
  const message=d.title+'\n\n'+d.body;
  const button={inline_keyboard:[[{text:'Explore Hu Pan · 探索湖畔',url:link}]]};
  const payload={chat_id:st.channel,reply_markup:button};
  const sent=d.image
   ?(await sendPhotoFile(e,st.channel,imageUrl(SITE,d.image),message,button))||await tg(e,'sendPhoto',{...payload,photo:imageUrl(SITE,d.image),caption:message})
   :await tg(e,'sendMessage',{...payload,text:message,link_preview_options:{is_disabled:true}});
  if(!sent?.message_id){
   // An uncertain delivery must not be retried automatically; review the channel first.
   await e.DB.prepare("UPDATE campaigns SET status='review' WHERE id=? AND status='sending'").bind(d.id).run();
   await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:d.id,objectLabel:d.title,action:'publish',field:'status',oldValue:'draft',newValue:'review',result:'failed',note:'delivery uncertain'});
   await queueAlert(e,ctx,'campaign',d.id+':'+Date.now(),'publish_failed',{title:d.title});
   return bad('delivery_uncertain_check_channel',502);
  }
  await e.DB.prepare("UPDATE campaigns SET status='published',message_id=?,published_at=? WHERE id=?").bind(sent.message_id,Date.now(),d.id).run();
  await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:d.id,objectLabel:d.title,action:'publish',field:'status',oldValue:'draft',newValue:'published',note:'message_id '+sent.message_id});
  await queueAlert(e,ctx,'campaign',d.id+':'+Date.now(),'published',{title:d.title});
  return json({ok:true,message_id:sent.message_id});
 }
 if(p==='/api/marketing/delete'&&r.method==='POST'){
  let x;try{x=await r.json()}catch{return bad('invalid_request')}
  if(x.confirm!==true)return bad('confirmation_required');
  const d=await e.DB.prepare('SELECT * FROM campaigns WHERE id=?').bind(String(x.id||'')).first();
  if(!d)return bad('not_found',404);
  const cleanup=async()=>{if(UPLOAD_RE.test(d.image||'')&&e.KB_FILES){const refs=await e.DB.prepare('SELECT COUNT(*) AS n FROM campaigns WHERE image=? AND id<>?').bind(d.image,d.id).first();if(!refs?.n)await e.KB_FILES.delete('marketing/'+d.image.slice(7)).catch(()=>{})}};
  if(d.status==='draft'){await e.DB.prepare("DELETE FROM campaigns WHERE id=? AND status='draft'").bind(d.id).run();await cleanup();
   await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:d.id,objectLabel:d.title,action:'delete',field:'status',oldValue:'draft',newValue:'deleted'});
   return json({ok:true,deleted:true})}
  if(d.status==='published'&&d.message_id){
   const removed=await tg(e,'deleteMessage',{chat_id:channel(e),message_id:d.message_id});
   if(removed){await e.DB.prepare('DELETE FROM campaigns WHERE id=?').bind(d.id).run();await cleanup();
    await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:d.id,objectLabel:d.title,action:'unpublish',field:'status',oldValue:'published',newValue:'deleted',note:'channel post deleted'});
    return json({ok:true,deleted:true,channel_deleted:true})}
   await e.DB.prepare("UPDATE campaigns SET status='unpublished' WHERE id=?").bind(d.id).run();
   await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:d.id,objectLabel:d.title,action:'unpublish',field:'status',oldValue:'published',newValue:'unpublished',result:'failed',note:'channel post needs manual delete'});
   return json({ok:true,deleted:false,channel_deleted:false,manual_delete_required:true,message_id:d.message_id});
  }
  if(d.status==='unpublished'){await e.DB.prepare('DELETE FROM campaigns WHERE id=?').bind(d.id).run();
   await logAudit(e,{staff:user,module:'marketing',entityType:'campaign',entityId:d.id,objectLabel:d.title,action:'delete',field:'status',oldValue:'unpublished',newValue:'deleted'});
   return json({ok:true,deleted:true,channel_deleted:false,manual_delete_required:!!d.message_id,message_id:d.message_id})}
  return bad('not_deletable',409);
 }
 return bad('not_found',404);
}
