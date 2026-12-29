import {isManagerRole,permitted} from './staff.js';

/* v54 操作日志（角色化重设计第 3 步）：全角色编辑行为统一记录在 operation_events
   一张表（复用既有订单事件表，不另建审计表，避免双写不一致）。旧列
   entity_type/entity_id/state/actor/note/created_at 保持原义，新增列补齐
   角色/模块/对象/字段级旧值→新值/来源/结果/敏感标记。订单流转由触发器
   service_submit/service_progress 直接写富化行；其余模块经 logAudit 写入。
   日志只增不删：本模块不提供任何修改/删除入口，查看仅老板/店长。
   迁移 drizzle/0023_operation_log.sql 做正式 schema + 历史回填；生产未跑迁移时
   ensureAudit 按 cancel_requests 的先例运行时幂等补齐（先把触发器换成显式列名
   版本再加列，避免加列瞬间旧触发器的位置式 INSERT 失败）。 */

const COLUMNS=[
 ['actor_role','TEXT'],['actor_label','TEXT'],['module','TEXT'],['action','TEXT'],
 ['object_label','TEXT'],['field','TEXT'],['old_value','TEXT'],['new_value','TEXT'],
 ['source','TEXT'],['result','TEXT'],['sensitive','INTEGER NOT NULL DEFAULT 0']
];
const MARKER='operation_events_audit_idx';
/* 敏感操作（红标+置顶筛选）：退款、改价、取消审批、收款更正。 */
export const SENSITIVE_ACTIONS=new Set(['refund','price','cancel_approve','cancel_reject','correct']);
export const aed=fils=>fils==null?'':'AED '+(Number(fils)/100).toFixed(2);
const str=(v,max=500)=>v==null?null:String(v).slice(0,max);

/* 触发器分两版：PLAIN 只用旧列（加列前后都能跑），RICH 写富化列。 */
const TRIGGER_PLAIN_STMTS=[`
DROP TRIGGER IF EXISTS service_submit`,
`CREATE TRIGGER service_submit AFTER INSERT ON guest_orders WHEN NEW.service_day IS NOT NULL BEGIN
 INSERT INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at)
 VALUES (lower(hex(randomblob(16))),'order',NEW.id,'submitted',COALESCE('staff:'||NEW.entered_by,'guest'),'',NEW.created_at);
END`,
`DROP TRIGGER IF EXISTS service_progress`,
`CREATE TRIGGER service_progress AFTER UPDATE OF last_action ON guest_orders BEGIN
 INSERT INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at)
 VALUES (lower(hex(randomblob(16))),'order',NEW.id,NEW.last_action,NEW.last_actor,
  CASE WHEN NEW.last_action='preparing' THEN NEW.pos_ref ELSE NEW.staff_note END,NEW.updated_at);
END;`];
export const TRIGGER_RICH_STMTS=[`
DROP TRIGGER IF EXISTS service_submit`,
`CREATE TRIGGER service_submit AFTER INSERT ON guest_orders WHEN NEW.service_day IS NOT NULL BEGIN
 INSERT INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
  actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
 VALUES (lower(hex(randomblob(16))),'order',NEW.id,'submitted',COALESCE('staff:'||NEW.entered_by,'guest'),'',NEW.created_at,
  (SELECT role FROM staff_members WHERE user_id=NEW.entered_by),
  (SELECT label FROM staff_members WHERE user_id=NEW.entered_by),
  'order','submitted',NEW.id||COALESCE(' · '||NEW.table_id||'桌',''),'status',NULL,'submitted',
  CASE WHEN NEW.entered_by IS NOT NULL THEN 'backend' ELSE 'miniapp' END,'ok',0);
END`,
`DROP TRIGGER IF EXISTS service_progress`,
`CREATE TRIGGER service_progress AFTER UPDATE OF last_action ON guest_orders BEGIN
 INSERT INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
  actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
 VALUES (lower(hex(randomblob(16))),'order',NEW.id,NEW.last_action,NEW.last_actor,
  CASE WHEN NEW.last_action='preparing' THEN NEW.pos_ref ELSE NEW.staff_note END,NEW.updated_at,
  (SELECT role FROM staff_members WHERE user_id=substr(NEW.last_actor,7)),
  (SELECT label FROM staff_members WHERE user_id=substr(NEW.last_actor,7)),
  'order',NEW.last_action,NEW.id||COALESCE(' · '||NEW.table_id||'桌',''),'status',OLD.status,NEW.status,
  CASE WHEN NEW.last_actor='guest' THEN 'miniapp' ELSE 'backend' END,'ok',
  CASE WHEN NEW.last_action IN ('cancel_approve','cancel_reject') THEN 1 ELSE 0 END);
END;`];
/* 历史回填：桌台/员工/菜单旧日志并入同一张表（确定性 id，INSERT OR IGNORE 幂等）。
   回填后新记录只写 operation_events，旧表保留给各自页面。 */
export const BACKFILL_STMTS=[`
INSERT OR IGNORE INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
 actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
SELECT 'legacy-table-'||seq,'table',table_id,action,'staff:'||actor,'',created_at,
 (SELECT role FROM staff_members WHERE user_id=dining_table_events.actor),
 (SELECT label FROM staff_members WHERE user_id=dining_table_events.actor),
 'table',action,'桌台 '||table_id||COALESCE(' → '||target_id,''),'status',NULL,action,'backend','ok',0
FROM dining_table_events`,
`INSERT OR IGNORE INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
 actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
SELECT 'legacy-staff-'||id,'staff',target,action,'staff:'||actor,'',created_at,
 (SELECT role FROM staff_members WHERE user_id=staff_access_log.actor),
 (SELECT label FROM staff_members WHERE user_id=staff_access_log.actor),
 CASE WHEN action IN ('login','logout') THEN 'auth' ELSE 'staff' END,action,target,NULL,NULL,NULL,'backend','ok',0
FROM staff_access_log`,
`INSERT OR IGNORE INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
 actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
SELECT 'legacy-menu-'||id,'product',product_id,action,
 CASE WHEN actor='system' THEN 'system' ELSE 'staff:'||actor END,'',changed_at,
 (SELECT role FROM staff_members WHERE user_id=menu_history.actor),
 (SELECT label FROM staff_members WHERE user_id=menu_history.actor),
 'menu',action,COALESCE(json_extract(after_json,'$.nameZh'),product_id),
 CASE WHEN action='price' THEN 'priceFils' ELSE 'approved' END,
 CASE WHEN action='price' THEN CAST(json_extract(before_json,'$.priceFils') AS TEXT)
      ELSE CAST(json_extract(before_json,'$.approved') AS TEXT) END,
 CASE WHEN action='price' THEN CAST(json_extract(after_json,'$.priceFils') AS TEXT)
      ELSE CAST(json_extract(after_json,'$.approved') AS TEXT) END,
 'backend','ok',CASE WHEN action='price' THEN 1 ELSE 0 END
FROM menu_history;`,
`UPDATE operation_events SET
 module=CASE entity_type WHEN 'schedule' THEN 'settings' ELSE entity_type END,
 action=state,object_label=COALESCE(object_label,entity_id),
 source=CASE actor WHEN 'guest' THEN 'miniapp' ELSE 'backend' END,result='ok',
 sensitive=CASE WHEN state IN ('cancel_approve','cancel_reject') THEN 1 ELSE sensitive END,
 actor_role=COALESCE(actor_role,(SELECT role FROM staff_members WHERE user_id=substr(actor,7))),
 actor_label=COALESCE(actor_label,(SELECT label FROM staff_members WHERE user_id=substr(actor,7)))
WHERE module IS NULL;`];
const INDEX_STMTS=[`
CREATE INDEX IF NOT EXISTS ${MARKER} ON operation_events(module,created_at)`,
`CREATE INDEX IF NOT EXISTS operation_events_actor ON operation_events(actor,created_at)`,
`CREATE INDEX IF NOT EXISTS operation_events_sensitive ON operation_events(sensitive,created_at);`];

const ensured=new WeakSet();
export async function ensureAudit(e){
 const db=e?.DB;if(!db||ensured.has(db))return;
 try{
  const marker=await db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name=?").bind(MARKER).first();
  if(marker){ensured.add(db);return}
  for(const sql of TRIGGER_PLAIN_STMTS)await db.prepare(sql).run();
  for(const [name,type] of COLUMNS){
   try{await db.prepare(`ALTER TABLE operation_events ADD COLUMN ${name} ${type}`).run()}
   catch(err){if(!/duplicate column/i.test(String(err?.message||err)))throw err}
  }
  for(const sql of [...INDEX_STMTS,...TRIGGER_RICH_STMTS,...BACKFILL_STMTS])
   await db.prepare(sql).run();
  ensured.add(db);
 }catch{/* 补齐失败不阻断业务；下次调用重试（marker 未建时不会误判完成） */}
}

/* 写一条操作日志。staff 为员工会话对象时 actor 存 staff:<id> 并带角色/姓名；
   顾客动作传 actor:'guest'、role:'guest'。审计失败不回滚业务（与既有
   tracePosChange 一致），但正常路径必须落库，测试覆盖。 */
export async function logAudit(e,{staff=null,actor=null,role=null,label=null,module,entityType,entityId,
 objectLabel=null,action,field=null,oldValue=null,newValue=null,source='backend',result='ok',note='',sensitive=null}={}){
 try{
  await ensureAudit(e);
  const who=staff?'staff:'+staff.id:(actor||'guest');
  await e.DB.prepare(`INSERT INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
   actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
   .bind(crypto.randomUUID(),entityType||module||'misc',str(entityId,200)||'',action,who,str(note,500)||'',Date.now(),
    staff?staff.role:role,staff?(staff.label||staff.name||null):label,module||entityType,action,
    str(objectLabel,300),str(field,80),str(oldValue),str(newValue),source,result,
    sensitive==null?(SENSITIVE_ACTIONS.has(action)?1:0):(sensitive?1:0)).run();
 }catch{}
}
/* 字段级 diff 批量记录：changes=[{field,oldValue,newValue,action?,sensitive?}] */
export async function logDiff(e,base,changes){
 for(const c of changes){
  if(String(c.oldValue??'')===String(c.newValue??''))continue;
  await logAudit(e,{...base,action:c.action||base.action,field:c.field,
   oldValue:c.oldValue,newValue:c.newValue,sensitive:c.sensitive});
 }
}

const MODULES=['order','reservation','settlement','table','menu','settings','staff','auth','marketing','knowledge','coupon'];
function filters(url){
 const q=url.searchParams,clauses=[],args=[];
 const eq=(col,param)=>{const v=q.get(param);if(v){clauses.push(col+'=?');args.push(v.slice(0,200))}};
 eq('actor','actor');eq('actor_role','role');eq('module','module');
 const object=q.get('object');
 if(object){clauses.push('(entity_id LIKE ? OR object_label LIKE ?)');args.push('%'+object.slice(0,100)+'%','%'+object.slice(0,100)+'%')}
 const keyword=q.get('q');
 if(keyword){
  const like='%'+keyword.slice(0,100)+'%';
  clauses.push('(actor LIKE ? OR actor_label LIKE ? OR object_label LIKE ? OR entity_id LIKE ? OR action LIKE ? OR field LIKE ? OR old_value LIKE ? OR new_value LIKE ? OR note LIKE ?)');
  args.push(...Array(9).fill(like));
 }
 const from=Number(q.get('from')),to=Number(q.get('to'));
 if(Number.isFinite(from)&&from>0){clauses.push('created_at>=?');args.push(from)}
 if(Number.isFinite(to)&&to>0){clauses.push('created_at<=?');args.push(to)}
 if(q.get('sensitive')==='1')clauses.push('sensitive=1');
 return {where:clauses.length?'WHERE '+clauses.join(' AND '):'',args,pin:q.get('pin')==='1'||q.get('sensitive')==='1'};
}
const dubaiTime=ms=>new Date(ms+4*3600000).toISOString().slice(0,19).replace('T',' ');
function csv(rows){
 const field=v=>{
  let s=String(v??'');
  if(/^\s*[=+@-]|^[\t\r\n]/.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
 };
 const head=['dubai_time','actor','actor_label','actor_role','module','action','object','entity_type','entity_id','field','old_value','new_value','source','result','sensitive','note'];
 const lines=[head.join(',')];
 for(const r of rows)lines.push([dubaiTime(r.created_at),r.actor,r.actor_label,r.actor_role,r.module,r.action,
  r.object_label,r.entity_type,r.entity_id,r.field,r.old_value,r.new_value,r.source,r.result,r.sensitive,r.note].map(field).join(','));
 return new Response('\uFEFF'+lines.join('\r\n')+'\r\n',{headers:{
  'content-type':'text/csv; charset=utf-8','cache-control':'no-store',
  'content-disposition':'attachment; filename="hupan-operation-log.csv"'}});
}

/* 日志查询/导出：仅老板/店长；员工与未登录一律拒绝；无写入口（只增不删）。 */
export async function auditApi(r,e,ctx){
 const {json,bad}=ctx,url=new URL(r.url),p=url.pathname;
 if(!e.DB)return bad('database_unavailable',503);
 if(r.method!=='GET')return bad('method_not_allowed',405);
 const staff=await ctx.staffSession(r,e);
 if(!staff)return bad('staff_login_required',401);
 if(!isManagerRole(staff.role)||!permitted(staff,'reports'))return bad('staff_permission_denied',403);
 await ensureAudit(e);
 const {where,args,pin}=filters(url);
 const order=(pin?'sensitive DESC,':'')+'created_at DESC,id DESC';
 const cols=`id,entity_type,entity_id,state,actor,note,created_at,actor_role,actor_label,
  COALESCE(module,entity_type) AS module,COALESCE(action,state) AS action,object_label,
  field,old_value,new_value,COALESCE(source,'backend') AS source,COALESCE(result,'ok') AS result,sensitive`;
 if(p==='/api/operations/audit/export'){
  const {results}=await e.DB.prepare(`SELECT ${cols} FROM operation_events ${where} ORDER BY ${order} LIMIT 5000`).bind(...args).all();
  return csv(results||[]);
 }
 if(p!=='/api/operations/audit')return bad('not_found',404);
 const limit=Math.max(1,Math.min(200,Number.parseInt(url.searchParams.get('limit')||'100',10)||100));
 const offset=Math.max(0,Math.min(100000,Number.parseInt(url.searchParams.get('offset')||'0',10)||0));
 const [page,total,actors]=await Promise.all([
  e.DB.prepare(`SELECT ${cols} FROM operation_events ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...args,limit,offset).all(),
  e.DB.prepare(`SELECT COUNT(*) AS n FROM operation_events ${where}`).bind(...args).first(),
  e.DB.prepare(`SELECT actor,MAX(actor_role) AS role,MAX(actor_label) AS label,COUNT(*) AS n
   FROM operation_events GROUP BY actor ORDER BY n DESC LIMIT 100`).all()
 ]);
 return json({events:(page.results||[]).map(r=>({...r,dubai_time:dubaiTime(r.created_at)})),
  total:total?.n||0,limit,offset,actors:actors.results||[],modules:MODULES});
}
