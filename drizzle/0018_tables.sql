-- Each successful change advances the version of every table it touches.
-- Keep the dining lineage but never store reusable QR codes here.
CREATE TABLE dining_table_events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 event_id TEXT NOT NULL UNIQUE,
 actor TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('create','edit','open','clear','move','merge','rotate','disable','enable')),
 table_id TEXT NOT NULL,
 target_id TEXT,
 dining_id TEXT,
 result_dining_id TEXT,
 area TEXT NOT NULL,
 capacity INTEGER NOT NULL,
 created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX table_event_source ON dining_table_events(table_id,seq);
--> statement-breakpoint
CREATE INDEX table_event_target ON dining_table_events(target_id,seq);
