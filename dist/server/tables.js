import {permitted} from './staff.js';
import {logAudit} from './audit.js';
import {queueAlert} from './notifications.js';

const root='/api/operations/tables';
const setup=['create','edit','rotate','disable','enable'];
const service=['open','clear','move','merge'];
const pending="status NOT IN ('completed','cancelled','rejected')";
const version=alias=>`max(
 coalesce((SELECT max(seq) FROM dining_table_events WHERE table_id=${alias}.id),0),
 coalesce((SELECT max(seq) FROM dining_table_events WHERE target_id=${alias}.id),0))`;
const validVersion=v=>Number.isSafeInteger(v)&&v>=0;
const validId=id=>typeof id==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,23}$/u.test(id)&&id===id.trim();
const newCode=()=>crypto.randomUUID().replaceAll('-','');

async function lookup(r,e,ctx,url){
 if(r.method!=='GET')return ctx.bad('method_not_allowed',405);
 const code=url.searchParams.get('code');
 if(!code||code.length>128||url.searchParams.getAll('code').length!==1)return ctx.bad('invalid_table_code');
 const row=await e.DB.prepare('SELECT id,area,dining_id FROM dining_tables WHERE enabled=1 AND code=?').bind(code).first();
 if(!row)return ctx.bad('table_not_found',404);
 const data={id:row.id,area:row.area,open:!!row.dining_id};
 if((await ctx.session(r,e))?.id)data.diningId=row.dining_id;
 return ctx.json(data)
}

async function list(e,ctx,canConfigure){
 const {results}=await e.DB.prepare(`SELECT t.id,t.area,t.capacity,t.enabled,t.dining_id AS diningId,
  ${version('t')} AS version,
  (SELECT count(*) FROM guest_orders WHERE dining_id=t.dining_id AND ${pending}) AS pending,
  (SELECT count(*) FROM guest_orders WHERE dining_id=t.dining_id) AS orders,
  (SELECT count(*) FROM guest_orders WHERE dining_id=t.dining_id AND status='ready' AND delivered_at IS NULL) AS ready,
  (SELECT min(created_at) FROM guest_orders WHERE dining_id=t.dining_id) AS since,
  (SELECT coalesce(sum(total_fils),0) FROM guest_orders WHERE dining_id=t.dining_id AND status NOT IN ('cancelled','rejected')) AS amount
  ${canConfigure?',t.code':''}
  FROM dining_tables t ORDER BY t.area,t.id COLLATE NOCASE`).all();
 const bot=typeof e.TELEGRAM_BOT_USERNAME==='string'?e.TELEGRAM_BOT_USERNAME.trim().replace(/^@/,''):'';
 return ctx.json({canConfigure,tables:results.map(({code,...t})=>{
  if(canConfigure&&t.enabled){
   const link=new URL('/',ctx.SITE);
   link.searchParams.set('table',code);
   t.url=link.href;
   if(/^[A-Za-z0-9_]{5,64}$/.test(bot))t.tgUrl='https://t.me/'+bot+'?startapp=t_'+code;
  }
  return t
 })})
}

async function change(db,ctx,staff,action,x){
 const {bad,json}=ctx;
 const transfer=action==='move'||action==='merge';
 const details=action==='create'||action==='edit';
 if(!validId(x?.id)||action!=='create'&&!validVersion(x.version))return bad('invalid_request');
 if(transfer&&(!validId(x.toId)||x.toId===x.id||!validVersion(x.toVersion)))return bad('invalid_target');
 if(details&&(typeof x.area!=='string'||!x.area.trim()||x.area.trim().length>40||/[\u0000-\u001f]/.test(x.area)||
    !Number.isInteger(x.capacity)||x.capacity<1||x.capacity>30))return bad('invalid_table');
 const event=crypto.randomUUID(),actor=String(staff.id),now=Date.now();
 const before=action==='create'?null:await db.prepare('SELECT area,capacity,enabled,dining_id FROM dining_tables WHERE id=?').bind(x.id).first();
 const statement=(sql,...args)=>db.prepare(sql).bind(...args);
 const audit=`INSERT INTO dining_table_events
  (event_id,actor,action,created_at,table_id,target_id,dining_id,result_dining_id,area,capacity)`;
 // D1 executes a batch in one transaction. Only the request that inserted this
 // event can mutate rows. A failed statement also rolls back the audit entry.
 const accepted='EXISTS (SELECT 1 FROM dining_table_events WHERE event_id=?)';
 const batch=[];
 if(action==='create'){
  batch.push(statement(`${audit} SELECT ?,?,?,?, ?,NULL,NULL,NULL,?,?
    WHERE NOT EXISTS (SELECT 1 FROM dining_tables WHERE id=? COLLATE NOCASE)`,
    event,actor,action,now,x.id,x.area.trim(),x.capacity,x.id));
  batch.push(statement(`INSERT INTO dining_tables(id,area,capacity,enabled,code)
    SELECT table_id,area,capacity,1,? FROM dining_table_events WHERE event_id=?`,newCode(),event));
 }else{
  const guards={
   open:'t.enabled=1 AND t.dining_id IS NULL',
   clear:`t.dining_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM guest_orders WHERE dining_id=t.dining_id AND ${pending})`,
   move:'t.dining_id IS NOT NULL AND dest.enabled=1 AND dest.dining_id IS NULL',
   merge:'t.dining_id IS NOT NULL AND dest.enabled=1 AND dest.dining_id IS NOT NULL',
   rotate:'t.enabled=1',disable:'t.enabled=1',enable:'t.enabled=0',edit:'1'
  };
  // Fresh on a move too, so A → B → A cannot revive a stale cart.
  const next=action==='open'||action==='move'?crypto.randomUUID():null;
  const result=next?'?':action==='clear'?'NULL':action==='merge'?'dest.dining_id':'t.dining_id';
  batch.push(statement(`${audit} SELECT ?,?,?,?, t.id,${transfer?'dest.id':'NULL'},t.dining_id,${result},
    ${details?'?,?':'t.area,t.capacity'} FROM dining_tables t
    ${transfer?`JOIN dining_tables dest ON dest.id=? AND ${version('dest')}=?`:''}
    WHERE t.id=? AND ${version('t')}=? AND ${guards[action]}`,
    event,actor,action,now,...(next?[next]:[]),...(details?[x.area.trim(),x.capacity]:[]),
    ...(transfer?[x.toId,x.toVersion]:[]),x.id,x.version));
  const update=(id,set,...args)=>batch.push(statement(
    `UPDATE dining_tables SET ${set} WHERE id=? AND ${accepted}`,...args,id,event));
  if(action==='edit')update(x.id,'area=?,capacity=?',x.area.trim(),x.capacity);
  else if(action==='rotate')update(x.id,'code=?',newCode());
  else if(action==='disable')update(x.id,'enabled=0,code=?',newCode());
  else if(action==='enable')update(x.id,'enabled=1');
  else if(action==='open')update(x.id,'dining_id=?',next);
  else {
   update(x.id,'dining_id=NULL');
   if(transfer){
    if(action==='move')update(x.toId,'dining_id=?',next);
    // Include finished batches from this sitting only. Prior visits and
    // order ownership, POS references, status, payments and prices stay intact.
    batch.push(statement(`UPDATE guest_orders SET table_id=?,
      dining_id=(SELECT result_dining_id FROM dining_table_events WHERE event_id=?)
      WHERE table_id=? AND dining_id=(SELECT dining_id FROM dining_table_events WHERE event_id=?)`,
      x.toId,event,x.id,event));
   }
  }
 }
 let log;
 try{[log]=await db.batch(batch)}catch(err){
  if(String(err).includes('active_booking_conflict'))return bad('active_booking_conflict',409);
  throw err;
 }
 if(log.meta.changes!==1)return bad(action==='create'?'table_exists':'table_conflict',409);
 const stateOf=t=>!t?null:!t.enabled?'disabled':t.dining_id?'occupied':'empty';
 await logAudit({DB:db},{staff,module:'table',entityType:'table',entityId:x.id,
  objectLabel:'桌台 '+x.id+(transfer?' → '+x.toId:''),
  action:'table_'+action,
  field:details?'area/capacity':action==='rotate'?'code':'status',
  oldValue:details&&before?before.area+'/'+before.capacity:stateOf(before),
  newValue:details?x.area.trim()+'/'+x.capacity
   :action==='open'||action==='move'?'occupied':action==='clear'?'empty'
   :action==='merge'?'merged into '+x.toId:action==='disable'?'disabled'
   :action==='enable'?'empty':action==='rotate'?'rotated':action});
 if(action==='clear'&&before?.dining_id)await queueAlert({DB:db},ctx,'table',x.id+':'+before.dining_id,'cleared',{id:x.id});
 return json({ok:true})
}

export async function tablesApi(r,e,ctx){
 const {bad,json}=ctx,url=new URL(r.url),p=url.pathname;
 if(!e.DB)return bad('database_unavailable',503);
 if(p==='/api/commerce/table')return lookup(r,e,ctx,url);
 if(p!==root&&!p.startsWith(root+'/'))return bad('not_found',404);
 if(r.method==='POST'&&(!ctx.SITE||r.headers.get('origin')!==ctx.SITE))return bad('origin',403);
 const staff=await ctx.staffSession(r,e);
 if(!staff?.id)return bad('staff_login_required',401);
 if(!permitted(staff,'manage_orders'))return bad('staff_permission_denied',403);
 const canConfigure=['owner','manager'].includes(staff.role);
 if(p===root&&r.method==='GET')return list(e,ctx,canConfigure);
 if(p===root+'/history'&&r.method==='GET'){
  if(!canConfigure)return bad('staff_permission_denied',403);
  const id=url.searchParams.get('id');
  if(!validId(id))return bad('invalid_request');
  const {results}=await e.DB.prepare(`SELECT seq,actor,action,table_id AS id,target_id AS toId,
   dining_id AS diningId,result_dining_id AS resultDiningId,area,capacity,created_at AS createdAt
   FROM dining_table_events WHERE table_id=? OR target_id=? ORDER BY seq DESC LIMIT 50`).bind(id,id).all();
  return json({events:results})
 }
 if(r.method!=='POST')return bad('method_not_allowed',405);
 const action=p.slice(root.length+1);
 if(!setup.includes(action)&&!service.includes(action))return bad('not_found',404);
 if(setup.includes(action)&&!canConfigure)return bad('staff_permission_denied',403);
 let body;
 try{body=await r.json()}catch{return bad('invalid_request')}
 return change(e.DB,ctx,staff,action,body)
}
