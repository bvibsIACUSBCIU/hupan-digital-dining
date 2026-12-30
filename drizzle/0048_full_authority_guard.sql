-- v80 权限再定版（Beta 2026-12-31）：老板与店长完全同级、同为系统全部权限。
-- 数据库不变量随之放宽：0019 的 keep_enabled_owner（必须保留一位启用的老板）
-- 改为 keep_full_authority——必须保留至少一个启用的全权账号（owner 或 manager）。
-- 效果：老板↔店长互转、停用其中一位都允许（只要操作后仍剩至少一个启用的
-- 全权账号）；把最后一个全权账号降级/停用仍被触发器原子中止（错误串沿用
-- 'last_owner'，与服务端 409 口径及前端提示保持兼容）。
DROP TRIGGER IF EXISTS keep_enabled_owner;
--> statement-breakpoint
CREATE TRIGGER keep_full_authority BEFORE UPDATE OF role,enabled ON staff_members
 WHEN OLD.enabled=1 AND OLD.role IN ('owner','manager')
 AND (NEW.enabled<>1 OR NEW.role NOT IN ('owner','manager'))
 AND NOT EXISTS(SELECT 1 FROM staff_members WHERE enabled=1 AND role IN ('owner','manager') AND user_id<>OLD.user_id)
 BEGIN SELECT RAISE(ABORT,'last_owner'); END;
