-- v77 (Agent C) 身份与运营授权：员工附加授权档案、公共 iPad 桌客凭证、厨房档口映射覆盖。
-- 只追加新表，不改 0000–0025，也不给 staff_members 加列（保持存量位置式 INSERT 兼容）。
-- 附加档案独立成表：无档案行 = 无附加授权、未分配档口、review_state='legacy'（存量现状，不自动升降权）。
CREATE TABLE IF NOT EXISTS staff_access_profiles (
 user_id TEXT PRIMARY KEY NOT NULL,
 grants_json TEXT NOT NULL DEFAULT '[]',
 scope_json TEXT NOT NULL DEFAULT '{}',
 station TEXT NOT NULL DEFAULT '',
 review_state TEXT NOT NULL DEFAULT 'legacy',
 updated_at INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS table_guest_sessions (
 token_hash TEXT PRIMARY KEY NOT NULL,
 table_id TEXT NOT NULL,
 dining_id TEXT NOT NULL,
 issued_by TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 revoked_at INTEGER
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS table_guest_sessions_dining ON table_guest_sessions(dining_id, revoked_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS kitchen_station_map (
 category TEXT PRIMARY KEY NOT NULL,
 station TEXT NOT NULL,
 updated_by TEXT NOT NULL DEFAULT '',
 updated_at INTEGER NOT NULL DEFAULT 0
);
