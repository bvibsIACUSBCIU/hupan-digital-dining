import {permitted} from './staff.js';
import {revokeTableGuests} from './guest-access.js';
import {logAudit} from './audit.js';
import {queueAlert} from './notifications.js';
import {SEATING_TABLES,ZONE_LABELS} from './seating-data.js';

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

const policyOf=r=>r.policy_id?{
 id:r.policy_id,version:r.policy_version,minimumFils:r.policy_minimum,depositFils:r.policy_deposit,
 collectable:!!r.policy_collectable,forfeiture:r.policy_forfeiture}:null;

async function list(e,ctx,canConfigure){
 const {results}=await e.DB.prepare(`SELECT t.id,t.area,t.capacity,t.enabled,t.dining_id AS diningId,
  t.floor,t.zone,t.table_type AS type,t.capacity_min AS capacityMin,t.pos_x AS posX,t.pos_y AS posY,
  t.policy_id,p.version AS policy_version,p.minimum_fils AS policy_minimum,p.deposit_fils AS policy_deposit,
  p.deposit_collectable AS policy_collectable,p.forfeiture AS policy_forfeiture,
  ${version('t')} AS version,
  (SELECT count(*) FROM guest_orders WHERE dining_id=t.dining_id AND ${pending}) AS pending,
  (SELECT count(*) FROM guest_orders WHERE dining_id=t.dining_id) AS orders,
  (SELECT count(*) FROM guest_orders WHERE dining_id=t.dining_id AND status='ready' AND delivered_at IS NULL) AS ready,
  (SELECT min(created_at) FROM guest_orders WHERE dining_id=t.dining_id) AS since,
  (SELECT coalesce(sum(total_fils),0) FROM guest_orders WHERE dining_id=t.dining_id AND status NOT IN ('cancelled','rejected')) AS amount
  ${canConfigure?',t.code':''}
  FROM dining_tables t LEFT JOIN seating_policies p ON p.id=t.policy_id
  ORDER BY t.area,t.id COLLATE NOCASE`).all();
 const bot=typeof e.TELEGRAM_BOT_USERNAME==='string'?e.TELEGRAM_BOT_USERNAME.trim().replace(/^@/,''):'';
 return ctx.json({canConfigure,tables:results.map(({code,policy_version,policy_minimum,policy_deposit,policy_collectable,policy_forfeiture,...t})=>{
  t.capacityMax=t.capacity;
  t.policy=policyOf({policy_id:t.policy_id,policy_version,policy_minimum,policy_deposit,policy_collectable,policy_forfeiture});
  if(canConfigure&&t.enabled){
   const link=new URL('/',ctx.SITE);
   link.searchParams.set('table',code);
   t.url=link.href;
   if(/^[A-Za-z0-9_]{5,64}$/.test(bot))t.tgUrl='https://t.me/'+bot+'?startapp=t_'+code;
  }
  return t
 })})
}

/* Two-floor interactive map data: same live state as the list, grouped for
   rendering. Tables without canonical coordinates are listed under
   `unplaced` so nothing silently disappears from the floor plan. */
async function layout(e,ctx){
 const {results}=await e.DB.prepare(`SELECT t.id,t.area,t.capacity,t.enabled,t.dining_id AS diningId,
  t.floor,t.zone,t.table_type AS type,t.capacity_min AS capacityMin,t.pos_x AS posX,t.pos_y AS posY,
  t.policy_id,p.version AS policy_version,p.minimum_fils AS policy_minimum,p.deposit_fils AS policy_deposit,
  p.deposit_collectable AS policy_collectable,p.forfeiture AS policy_forfeiture,
  (SELECT count(*) FROM guest_orders WHERE dining_id=t.dining_id AND ${pending}) AS pending,
  (SELECT count(*) FROM guest_orders WHERE dining_id=t.dining_id) AS orders,
  (SELECT count(*) FROM guest_orders WHERE dining_id=t.dining_id AND status='ready' AND delivered_at IS NULL) AS ready
  FROM dining_tables t LEFT JOIN seating_policies p ON p.id=t.policy_id
  ORDER BY t.id COLLATE NOCASE`).all();
 const floors=new Map(),unplaced=[];
 for(const r of results){
  const t={id:r.id,area:r.area,type:r.type,zone:r.zone,capacityMin:r.capacityMin,capacityMax:r.capacity,
   posX:r.posX,posY:r.posY,enabled:!!r.enabled,diningId:r.diningId,pending:r.pending,orders:r.orders,ready:r.ready,
   state:!r.enabled?'disabled':r.ready>0?'ready':r.diningId?(r.orders>0&&!r.pending?'clear':'open'):'empty',
   policy:policyOf(r)};
  if(r.floor==null||r.posX==null||r.posY==null){unplaced.push(t);continue}
  if(!floors.has(r.floor))floors.set(r.floor,{floor:r.floor,zones:new Map()});
  const f=floors.get(r.floor),zname=r.zone||'';
  if(!f.zones.has(zname))f.zones.set(zname,{zone:zname,labels:ZONE_LABELS[zname]||null,tables:[]});
  f.zones.get(zname).tables.push(t);
 }
 return ctx.json({floors:[...floors.values()].map(f=>({...f,zones:[...f.zones.values()]})),unplaced})
}

/* ---- Canonical seating import & policies (Agent B) ---- */
const ZONES=new Set(Object.keys(ZONE_LABELS));
const TYPES=new Set(['hall','counter','terrace','private_room']);
const money=v=>v==null||(Number.isSafeInteger(v)&&v>=0);
const dubaiToday=()=>new Date(Date.now()+4*3600000).toISOString().slice(0,10);
const dubaiTime=()=>new Date(Date.now()+4*3600000).toISOString().slice(11,16);

function importRow(raw){
 if(!raw||typeof raw!=='object')return null;
 const id=raw.id??raw.table_id;
 const num=(v,lo,hi)=>typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi?v:null;
 const fils=v=>v==null?null:(typeof v==='number'&&Number.isFinite(v)&&v>=0?Math.round(v*100):NaN);
 const row={
  id,floor:raw.floor,zone:raw.zone,type:raw.type??raw.table_type,
  capacityMin:raw.capacityMin??raw.capacity_min,capacityMax:raw.capacityMax??raw.capacity_max??raw.capacity,
  posX:raw.posX??raw.pos_x,posY:raw.posY??raw.pos_y,
  minimumFils:fils(raw.minSpendAed??(raw.minimum_fils!=null?raw.minimum_fils/100:null)),
  depositFils:fils(raw.depositAed??(raw.deposit_fils!=null?raw.deposit_fils/100:null)),
  note:typeof raw.note==='string'?raw.note.slice(0,300):''
 };
 if(!validId(id)||![1,2].includes(row.floor)||!ZONES.has(row.zone)||!TYPES.has(row.type))return null;
 if(!Number.isInteger(row.capacityMin)||!Number.isInteger(row.capacityMax)||
   row.capacityMin<1||row.capacityMax>30||row.capacityMin>row.capacityMax)return null;
 if(row.posX!=null&&(row.posX=num(row.posX,0,100))===null)return null;
 if(row.posY!=null&&(row.posY=num(row.posY,0,100))===null)return null;
 if(Number.isNaN(row.minimumFils)||Number.isNaN(row.depositFils))return null;
 // Business rule: deposits only exist on private rooms (T59's hall-table
 // exception is unconfirmed, so its deposit stays null until the restaurant
 // decides). A deposit on any other type is a data conflict, never silently kept.
 if(row.depositFils>0&&row.type!=='private_room')return null;
 return row;
}

async function futureBooking(db,tableId){
 const today=dubaiToday(),now=dubaiTime();
 const row=await db.prepare(`SELECT 1 AS x FROM guest_reservations WHERE table_id=? COLLATE NOCASE
  AND status IN ('reviewed','completed') AND (date>? OR (date=? AND time>=?)) LIMIT 1`)
  .bind(tableId,today,today,now).first();
 return !!row;
}

async function importSeating(e,ctx,staff,x){
 const {bad,json}=ctx,db=e.DB;
 if(!x||typeof x!=='object')return bad('invalid_request');
 const dryRun=x.dryRun===true;
 const rawRows=x.canonical===true?SEATING_TABLES.map(t=>({
   id:t.id,floor:t.floor,zone:t.zone,type:t.type,capacityMin:t.capacityMin,capacityMax:t.capacityMax,
   posX:t.posX,posY:t.posY,minSpendAed:t.minSpendAed,depositAed:t.depositAed,
   note:t.note||''})):x.rows;
 if(!Array.isArray(rawRows)||!rawRows.length||rawRows.length>200)return bad('invalid_request');
 const results=[],counts={create:0,update:0,duplicate:0,skip:0,conflict:0};
 const batch=[];
 for(const raw of rawRows){
  const row=importRow(raw);
  if(!row){results.push({id:raw?.id??raw?.table_id??null,action:'conflict',reason:'invalid_row'});counts.conflict++;continue}
  const existing=await db.prepare(`SELECT id,enabled,dining_id,floor,zone,table_type,capacity,capacity_min,pos_x,pos_y,policy_id
   FROM dining_tables WHERE id=? COLLATE NOCASE`).bind(row.id).first();
  const policyWanted=row.minimumFils!=null||row.depositFils!=null;
  let policyAction='none';
  if(existing&&policyWanted){
   const cur=existing.policy_id?await db.prepare('SELECT minimum_fils,deposit_fils,deposit_collectable FROM seating_policies WHERE id=?').bind(existing.policy_id).first():null;
   const collectable=row.depositFils>0&&row.type==='private_room'?1:0;
   policyAction=cur&&cur.minimum_fils===row.minimumFils&&cur.deposit_fils===row.depositFils&&cur.deposit_collectable===collectable?'keep':'create';
  }else if(!existing&&policyWanted)policyAction='create';
  if(!existing){
   results.push({id:row.id,action:'create',policy:policyAction});counts.create++;
   if(!dryRun){
    batch.push(db.prepare(`INSERT INTO dining_tables(id,area,capacity,enabled,code,floor,zone,table_type,capacity_min,pos_x,pos_y)
     VALUES(?,?,?,1,?,?,?,?,?,?,?)`).bind(row.id,ZONE_LABELS[row.zone][0],row.capacityMax,newCode(),
     row.floor,row.zone,row.type,row.capacityMin,row.posX??null,row.posY??null));
    if(policyAction==='create')batch.push(...policyInsert(db,row,staff));
   }
   continue;
  }
  const same=existing.floor===row.floor&&existing.zone===row.zone&&existing.table_type===row.type&&
   existing.capacity===row.capacityMax&&existing.capacity_min===row.capacityMin&&
   (row.posX==null||existing.pos_x===row.posX)&&(row.posY==null||existing.pos_y===row.posY);
  if(!existing.enabled){
   if(same&&policyAction!=='create'){results.push({id:row.id,action:'duplicate'});counts.duplicate++}
   else{results.push({id:row.id,action:'skip',reason:'disabled'});counts.skip++}
   continue;
  }
  if(!same&&(existing.dining_id||await futureBooking(db,existing.id))){
   results.push({id:row.id,action:'conflict',reason:existing.dining_id?'in_use':'has_bookings'});counts.conflict++;continue;
  }
  if(same&&policyAction!=='create'){results.push({id:row.id,action:'duplicate'});counts.duplicate++;continue}
  results.push({id:row.id,action:same?'duplicate':'update',policy:policyAction});
  if(same)counts.duplicate++;else counts.update++;
  if(!dryRun){
   if(!same)batch.push(db.prepare(`UPDATE dining_tables SET area=?,capacity=?,floor=?,zone=?,table_type=?,capacity_min=?,pos_x=?,pos_y=?
    WHERE id=?`).bind(ZONE_LABELS[row.zone][0],row.capacityMax,row.floor,row.zone,row.type,row.capacityMin,
    row.posX??existing.pos_x,row.posY??existing.pos_y,existing.id));
   if(policyAction==='create')batch.push(...policyInsert(db,{...row,id:existing.id},staff));
  }
 }
 if(batch.length)await db.batch(batch);
 const runId=crypto.randomUUID();
 await db.prepare(`INSERT INTO seating_imports(run_id,actor,dry_run,created_count,updated_count,duplicate_count,skipped_count,conflict_count,detail_json,created_at)
  VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(runId,String(staff.id),dryRun?1:0,counts.create,counts.update,counts.duplicate,
  counts.skip,counts.conflict,JSON.stringify(results),Date.now()).run();
 await logAudit({DB:db},{staff,module:'table',entityType:'seating',entityId:runId,
  objectLabel:'座位导入 '+(dryRun?'预览':'执行'),action:'seating_import',field:'layout',
  oldValue:null,newValue:`create ${counts.create} / update ${counts.update} / duplicate ${counts.duplicate} / skip ${counts.skip} / conflict ${counts.conflict}`});
 return json({ok:true,dryRun,counts,rows:results});
}

function policyInsert(db,row,staff){
 const collectable=row.depositFils>0&&row.type==='private_room'?1:0;
 const note=row.note||'';
 const pid=crypto.randomUUID();
 /* v78 定版（Beta 2026-12-31）：可收订金一经支付不可取消、顾客违约不退，
    导入生成的可收订金政策 forfeiture 直接定版 'non_refundable'；无订金可收的桌保持 'undefined'。 */
 const forfeiture=collectable?'non_refundable':'undefined';
 return [
  db.prepare(`INSERT INTO seating_policies(id,table_id,version,minimum_fils,deposit_fils,deposit_collectable,forfeiture,status,note,created_by,created_at)
   SELECT ?,t.id,coalesce((SELECT max(version) FROM seating_policies WHERE table_id=t.id),0)+1,?,?,?,?, 'active',?,?,?
   FROM dining_tables t WHERE t.id=?
   ON CONFLICT(table_id,version) DO NOTHING`).bind(pid,row.minimumFils,row.depositFils,collectable,forfeiture,
    note,String(staff.id),Date.now(),row.id),
  db.prepare(`UPDATE seating_policies SET status='retired' WHERE table_id=? AND id<>? AND status='active'`).bind(row.id,pid),
  db.prepare('UPDATE dining_tables SET policy_id=? WHERE id=?').bind(pid,row.id)
 ];
}

async function listPolicies(e,ctx){
 const {results}=await e.DB.prepare(`SELECT p.id,p.table_id AS tableId,p.version,p.minimum_fils AS minimumFils,
  p.deposit_fils AS depositFils,p.deposit_collectable AS collectable,p.forfeiture,p.status,p.note,p.created_at AS createdAt,
  (t.policy_id=p.id) AS current FROM seating_policies p JOIN dining_tables t ON t.id=p.table_id
  ORDER BY p.table_id,p.version`).all();
 return ctx.json({policies:results.map(p=>({...p,collectable:!!p.collectable,current:!!p.current}))});
}

async function savePolicy(e,ctx,staff,x){
 const {bad,json}=ctx,db=e.DB;
 if(!x||typeof x!=='object'||!validId(x.tableId))return bad('invalid_request');
 const table=await db.prepare('SELECT id,table_type FROM dining_tables WHERE id=? COLLATE NOCASE').bind(x.tableId).first();
 if(!table)return bad('table_not_found',404);
 if(!money(x.minimumFils??null)||!money(x.depositFils??null))return bad('invalid_policy');
 const minimumFils=x.minimumFils??null,depositFils=x.depositFils??null;
 if(depositFils>0&&table.table_type!=='private_room')return bad('deposit_not_allowed');
 const collectable=x.collectable===true;
 if(collectable&&!(depositFils>0))return bad('invalid_policy');
 /* v78 定版（Beta 2026-12-31）：未显式指定时，可收订金默认 'non_refundable'
    （一经支付不可取消、顾客违约不退）；无订金可收时保持 'undefined'。 */
 const forfeiture=x.forfeiture??(collectable&&depositFils>0?'non_refundable':'undefined');
 if(!['undefined','non_refundable_late_cancel','non_refundable','refundable'].includes(forfeiture))return bad('invalid_policy');
 /* 守卫针对「偏离定版另定口径」：省略或接受定版 'non_refundable' 不算定义新口径；
    显式改成其他口径（可退/临时取消不退/未定）才需要高权限角色。 */
 if(x.forfeiture!==undefined&&forfeiture!=='non_refundable'&&staff.role!=='manager')return bad('staff_permission_denied',403);
 const activate=x.activate===true,status=activate?'active':'draft';
 const id=crypto.randomUUID();
 const [ins]=await db.batch([
  db.prepare(`INSERT INTO seating_policies(id,table_id,version,minimum_fils,deposit_fils,deposit_collectable,forfeiture,status,note,created_by,created_at)
   SELECT ?,?,coalesce((SELECT max(version) FROM seating_policies WHERE table_id=?),0)+1,?,?,?,?,?,?,?,?`)
   .bind(id,table.id,table.id,minimumFils,depositFils,collectable?1:0,forfeiture,status,
    typeof x.note==='string'?x.note.slice(0,300):'',String(staff.id),Date.now()),
  ...(activate?[
   db.prepare(`UPDATE seating_policies SET status='retired' WHERE table_id=? AND id<>? AND status='active'`).bind(table.id,id),
   db.prepare('UPDATE dining_tables SET policy_id=? WHERE id=?').bind(id,table.id)]:[])
 ]);
 if(!ins.meta.changes)return bad('table_conflict',409);
 const saved=await db.prepare('SELECT version FROM seating_policies WHERE id=?').bind(id).first();
 await logAudit({DB:db},{staff,module:'table',entityType:'table',entityId:table.id,
  objectLabel:'桌台 '+table.id,action:'seating_policy',field:'policy',
  oldValue:null,newValue:`v${saved.version} ${status} min ${minimumFils??'-'} dep ${depositFils??'-'}`});
 return json({ok:true,policyId:id,version:saved.version,status});
}

async function change(db,ctx,staff,action,x){
 const {bad,json}=ctx;
 const transfer=action==='move'||action==='merge';
 const details=action==='create'||action==='edit';
 if(!validId(x?.id)||action!=='create'&&!validVersion(x.version))return bad('invalid_request');
 if(transfer&&(!validId(x.toId)||x.toId===x.id||!validVersion(x.toVersion)))return bad('invalid_target');
 if(details&&(typeof x.area!=='string'||!x.area.trim()||x.area.trim().length>40||/[\u0000-\u001f]/.test(x.area)||
    !Number.isInteger(x.capacity)||x.capacity<1||x.capacity>30))return bad('invalid_table');
 // Canonical seating fields are optional on create/edit (legacy callers keep
 // working); when present they must be valid, and a seated table's identity
 // (floor/zone/type) cannot change mid-sitting.
 const canon={};
 if(details){
  if(x.floor!==undefined){if(![1,2].includes(x.floor))return bad('invalid_table');canon.floor=x.floor}
  if(x.zone!==undefined){if(x.zone!==null&&!ZONES.has(x.zone))return bad('invalid_table');canon.zone=x.zone}
  if(x.type!==undefined){if(x.type!==null&&!TYPES.has(x.type))return bad('invalid_table');canon.table_type=x.type}
  if(x.capacityMin!==undefined){if(!Number.isInteger(x.capacityMin)||x.capacityMin<1||x.capacityMin>x.capacity)return bad('invalid_table');canon.capacity_min=x.capacityMin}
  if(x.posX!==undefined){if(x.posX!==null&&(typeof x.posX!=='number'||x.posX<0||x.posX>100))return bad('invalid_table');canon.pos_x=x.posX}
  if(x.posY!==undefined){if(x.posY!==null&&(typeof x.posY!=='number'||x.posY<0||x.posY>100))return bad('invalid_table');canon.pos_y=x.posY}
 }
 const event=crypto.randomUUID(),actor=String(staff.id),now=Date.now();
 const before=action==='create'?null:await db.prepare('SELECT area,capacity,enabled,dining_id,floor,zone,table_type FROM dining_tables WHERE id=?').bind(x.id).first();
 if(action==='edit'&&before?.dining_id&&
   (('floor'in canon&&canon.floor!==before.floor)||('zone'in canon&&canon.zone!==before.zone)||
    ('table_type'in canon&&canon.table_type!==before.table_type)))return bad('table_conflict',409);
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
  batch.push(statement(`INSERT INTO dining_tables(id,area,capacity,enabled,code,floor,zone,table_type,capacity_min,pos_x,pos_y)
    SELECT table_id,area,capacity,1,?,?,?,?,?,?,? FROM dining_table_events WHERE event_id=?`,
    newCode(),canon.floor??null,canon.zone??null,canon.table_type??null,canon.capacity_min??null,
    canon.pos_x??null,canon.pos_y??null,event));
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
  if(action==='edit'){
   const cols=Object.keys(canon);
   update(x.id,'area=?,capacity=?'+cols.map(c=>`,${c}=?`).join(''),
    x.area.trim(),x.capacity,...cols.map(c=>canon[c]));
  }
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
 /* 总控接线（双保险）：清台/换桌/并桌成功后显式撤销源餐次的桌客凭证。
    resolveTableGuest 的 dining_id 校验本已使其失效，这里再落一次撤销记录，
    失败不影响桌台动作本身。 */
 if(service.includes(action)&&before?.dining_id)await revokeTableGuests({DB:db},{diningId:before.dining_id}).catch(()=>{});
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
 /* v78：老板只读可查看桌台列表/布局；一切写路径（POST）仍须 manage_orders。 */
 if(r.method==='GET'?!permitted(staff,'manage_orders')&&staff.role!=='owner':!permitted(staff,'manage_orders'))return bad('staff_permission_denied',403);
 const canConfigure=staff.role==='manager'; /* v78：桌台配置仅店长 */
 const canViewConfig=canConfigure||staff.role==='owner'; /* 老板只读：可看政策/历史，不可改 */
 if(p===root&&r.method==='GET')return list(e,ctx,canConfigure);
 if(p===root+'/layout'&&r.method==='GET')return layout(e,ctx);
 if(p===root+'/policies'&&r.method==='GET'){
  if(!canViewConfig)return bad('staff_permission_denied',403);
  return listPolicies(e,ctx);
 }
 if(p===root+'/history'&&r.method==='GET'){
  if(!canViewConfig)return bad('staff_permission_denied',403);
  const id=url.searchParams.get('id');
  if(!validId(id))return bad('invalid_request');
  const {results}=await e.DB.prepare(`SELECT seq,actor,action,table_id AS id,target_id AS toId,
   dining_id AS diningId,result_dining_id AS resultDiningId,area,capacity,created_at AS createdAt
   FROM dining_table_events WHERE table_id=? OR target_id=? ORDER BY seq DESC LIMIT 50`).bind(id,id).all();
  return json({events:results})
 }
 if(r.method!=='POST')return bad('method_not_allowed',405);
 if(p===root+'/import'||p===root+'/policy'){
  if(!canConfigure)return bad('staff_permission_denied',403);
  let body;
  try{body=await r.json()}catch{return bad('invalid_request')}
  return p===root+'/import'?importSeating(e,ctx,staff,body):savePolicy(e,ctx,staff,body);
 }
 const action=p.slice(root.length+1);
 if(!setup.includes(action)&&!service.includes(action))return bad('not_found',404);
 if(setup.includes(action)&&!canConfigure)return bad('staff_permission_denied',403);
 let body;
 try{body=await r.json()}catch{return bad('invalid_request')}
 return change(e.DB,ctx,staff,action,body)
}
