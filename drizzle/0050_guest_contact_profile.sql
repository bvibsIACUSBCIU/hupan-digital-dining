-- v101 顾客资料持久化：在 guest_preferences 上扩展联系人/电话/默认配送地址。
-- 按登录身份（guest_accounts.user_id，含网页账户 web:* 与 Telegram 数字 id）存储，
-- 供本人外卖/自提结账预填；运行时另有 launch.js ensureGuestProfile 兜底补列，
-- 与迁移重复执行时以运行时 PRAGMA 检查为准（迁移本身按编号只跑一次）。
ALTER TABLE guest_preferences ADD COLUMN contact_name TEXT NOT NULL DEFAULT '';
ALTER TABLE guest_preferences ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE guest_preferences ADD COLUMN addr_area TEXT NOT NULL DEFAULT '';
ALTER TABLE guest_preferences ADD COLUMN addr_building TEXT NOT NULL DEFAULT '';
ALTER TABLE guest_preferences ADD COLUMN addr_floor TEXT NOT NULL DEFAULT '';
ALTER TABLE guest_preferences ADD COLUMN addr_unit TEXT NOT NULL DEFAULT '';
