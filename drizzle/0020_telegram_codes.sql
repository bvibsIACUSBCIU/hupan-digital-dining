-- A user's latest code replaces the previous code for the same portal.
CREATE TABLE telegram_login_codes (
  user_id TEXT NOT NULL,
  portal TEXT NOT NULL CHECK (portal IN ('guest','staff')),
  digest TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  username TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id,portal)
);
--> statement-breakpoint
CREATE INDEX telegram_codes_expiry ON telegram_login_codes(expires_at);
