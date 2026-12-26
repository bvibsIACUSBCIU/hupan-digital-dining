CREATE TABLE IF NOT EXISTS guest_orders (
 id TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL,
 client_key TEXT NOT NULL,
 telegram_name TEXT NOT NULL,
 telegram_username TEXT NOT NULL,
 contact_name TEXT NOT NULL,
 phone TEXT NOT NULL,
 fulfil TEXT NOT NULL,
 address TEXT NOT NULL,
 preferred_time TEXT NOT NULL,
 notes TEXT NOT NULL,
 items_json TEXT NOT NULL,
 subtotal_fils INTEGER NOT NULL,
 fee_fils INTEGER NOT NULL,
 total_fils INTEGER NOT NULL,
 payment_method TEXT NOT NULL,
 payment_status TEXT NOT NULL DEFAULT 'not_collected',
 status TEXT NOT NULL DEFAULT 'submitted',
 source TEXT NOT NULL,
 campaign TEXT,
 session_id TEXT,
 staff_note TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 UNIQUE(user_id,client_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS guest_orders_user_created ON guest_orders(user_id,created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS guest_reservations (
 id TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL,
 client_key TEXT NOT NULL,
 telegram_name TEXT NOT NULL,
 telegram_username TEXT NOT NULL,
 contact_name TEXT NOT NULL,
 phone TEXT NOT NULL,
 date TEXT NOT NULL,
 time TEXT NOT NULL,
 guests INTEGER NOT NULL,
 occasion TEXT NOT NULL,
 budget_fils INTEGER,
 notes TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'submitted',
 source TEXT NOT NULL,
 campaign TEXT,
 session_id TEXT,
 staff_note TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 UNIQUE(user_id,client_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS guest_reservations_user_created ON guest_reservations(user_id,created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS operation_events (
 id TEXT PRIMARY KEY NOT NULL,
 entity_type TEXT NOT NULL,
 entity_id TEXT NOT NULL,
 state TEXT NOT NULL,
 actor TEXT NOT NULL,
 note TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS operation_events_entity ON operation_events(entity_type, entity_id, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS funnel_sessions (
 session_id TEXT NOT NULL,
 event TEXT NOT NULL,
 source TEXT NOT NULL,
 campaign TEXT,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(session_id,event)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS operation_staff (
 user_id TEXT PRIMARY KEY NOT NULL,
 subscribed INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
