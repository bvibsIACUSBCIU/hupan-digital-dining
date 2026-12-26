CREATE TABLE IF NOT EXISTS qing_usage (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL,
 source TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 day TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending',
 input_tokens INTEGER,
 output_tokens INTEGER,
 total_tokens INTEGER,
 model TEXT,
 error_code TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS qing_usage_day ON qing_usage(day,user_id);
