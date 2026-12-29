-- v54 操作日志：扩展 operation_events（角色/模块/对象/字段级旧新值/来源/结果/敏感），
-- 富化订单触发器，回填桌台/员工/菜单历史日志。运行时 ensureAudit 可幂等补齐同一 schema，
-- 本迁移为正式记录；两者以 operation_events_audit_idx 索引为完成标记。
ALTER TABLE operation_events ADD COLUMN actor_role TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN actor_label TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN module TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN action TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN object_label TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN field TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN old_value TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN new_value TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN source TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN result TEXT;
--> statement-breakpoint
ALTER TABLE operation_events ADD COLUMN sensitive INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS operation_events_audit_idx ON operation_events(module,created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS operation_events_actor ON operation_events(actor,created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS operation_events_sensitive ON operation_events(sensitive,created_at);
--> statement-breakpoint
DROP TRIGGER IF EXISTS service_submit;
--> statement-breakpoint
CREATE TRIGGER service_submit AFTER INSERT ON guest_orders WHEN NEW.service_day IS NOT NULL BEGIN
 INSERT INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
  actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
 VALUES (lower(hex(randomblob(16))),'order',NEW.id,'submitted',COALESCE('staff:'||NEW.entered_by,'guest'),'',NEW.created_at,
  (SELECT role FROM staff_members WHERE user_id=NEW.entered_by),
  (SELECT label FROM staff_members WHERE user_id=NEW.entered_by),
  'order','submitted',NEW.id||COALESCE(' · '||NEW.table_id||'桌',''),'status',NULL,'submitted',
  CASE WHEN NEW.entered_by IS NOT NULL THEN 'backend' ELSE 'miniapp' END,'ok',0);
END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS service_progress;
--> statement-breakpoint
CREATE TRIGGER service_progress AFTER UPDATE OF last_action ON guest_orders BEGIN
 INSERT INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
  actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
 VALUES (lower(hex(randomblob(16))),'order',NEW.id,NEW.last_action,NEW.last_actor,
  CASE WHEN NEW.last_action='preparing' THEN NEW.pos_ref ELSE NEW.staff_note END,NEW.updated_at,
  (SELECT role FROM staff_members WHERE user_id=substr(NEW.last_actor,7)),
  (SELECT label FROM staff_members WHERE user_id=substr(NEW.last_actor,7)),
  'order',NEW.last_action,NEW.id||COALESCE(' · '||NEW.table_id||'桌',''),'status',OLD.status,NEW.status,
  CASE WHEN NEW.last_actor='guest' THEN 'miniapp' ELSE 'backend' END,'ok',
  CASE WHEN NEW.last_action IN ('cancel_approve','cancel_reject') THEN 1 ELSE 0 END);
END;
--> statement-breakpoint
INSERT OR IGNORE INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
 actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
SELECT 'legacy-table-'||seq,'table',table_id,action,'staff:'||actor,'',created_at,
 (SELECT role FROM staff_members WHERE user_id=dining_table_events.actor),
 (SELECT label FROM staff_members WHERE user_id=dining_table_events.actor),
 'table',action,'桌台 '||table_id||COALESCE(' → '||target_id,''),'status',NULL,action,'backend','ok',0
FROM dining_table_events;
--> statement-breakpoint
INSERT OR IGNORE INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
 actor_role,actor_label,module,action,object_label,field,old_value,new_value,source,result,sensitive)
SELECT 'legacy-staff-'||id,'staff',target,action,'staff:'||actor,'',created_at,
 (SELECT role FROM staff_members WHERE user_id=staff_access_log.actor),
 (SELECT label FROM staff_members WHERE user_id=staff_access_log.actor),
 CASE WHEN action IN ('login','logout') THEN 'auth' ELSE 'staff' END,action,target,NULL,NULL,NULL,'backend','ok',0
FROM staff_access_log;
--> statement-breakpoint
INSERT OR IGNORE INTO operation_events(id,entity_type,entity_id,state,actor,note,created_at,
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
FROM menu_history;
--> statement-breakpoint
UPDATE operation_events SET
 module=CASE entity_type WHEN 'schedule' THEN 'settings' ELSE entity_type END,
 action=state,object_label=COALESCE(object_label,entity_id),
 source=CASE actor WHEN 'guest' THEN 'miniapp' ELSE 'backend' END,result='ok',
 sensitive=CASE WHEN state IN ('cancel_approve','cancel_reject') THEN 1 ELSE sensitive END,
 actor_role=COALESCE(actor_role,(SELECT role FROM staff_members WHERE user_id=substr(actor,7))),
 actor_label=COALESCE(actor_label,(SELECT label FROM staff_members WHERE user_id=substr(actor,7)))
WHERE module IS NULL;
