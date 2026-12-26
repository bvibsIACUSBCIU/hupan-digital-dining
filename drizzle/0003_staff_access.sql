CREATE TABLE IF NOT EXISTS staff_members (
 user_id TEXT PRIMARY KEY NOT NULL,
 role TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1,
 label TEXT NOT NULL DEFAULT '',
 telegram_name TEXT NOT NULL DEFAULT '',
 telegram_username TEXT NOT NULL DEFAULT '',
 added_by TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS staff_challenges (
 id TEXT PRIMARY KEY NOT NULL,
 browser_hash TEXT NOT NULL,
 code TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending',
 user_id TEXT,
 expires_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS staff_sessions (
 token_hash TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS staff_sessions_user ON staff_sessions(user_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS staff_access_log (
 id TEXT PRIMARY KEY NOT NULL,
 actor TEXT NOT NULL,
 action TEXT NOT NULL,
 target TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
