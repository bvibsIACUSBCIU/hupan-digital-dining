-- v55 Bot 通知重设计：个人通知偏好（语言 + 分类开关）。
-- 运行时 ensureNotifySchema 也会幂等补列，生产未迁移时代码可先行部署。
ALTER TABLE operation_staff ADD COLUMN prefs_json TEXT;
