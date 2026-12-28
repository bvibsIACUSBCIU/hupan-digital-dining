CREATE TABLE IF NOT EXISTS guest_accounts (
  user_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS guest_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES guest_accounts(user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS guest_sessions_user ON guest_sessions(user_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS guest_sessions_expires ON guest_sessions(expires_at);
