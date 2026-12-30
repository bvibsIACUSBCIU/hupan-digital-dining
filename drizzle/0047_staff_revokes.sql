-- v78 权限模型（Beta 2026-12-31）：店长可在角色默认权限之上按人「收回」单项能力。
-- staff_access_profiles 增加 revokes_json（JSON 数组，能力 id）；effective =
-- (角色默认 ∪ grants) − revokes。运行时 ensureAccessSchema 有同义补列兜底。
ALTER TABLE staff_access_profiles ADD COLUMN revokes_json TEXT NOT NULL DEFAULT '[]';
