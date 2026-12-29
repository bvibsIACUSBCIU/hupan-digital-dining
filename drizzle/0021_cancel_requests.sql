CREATE TABLE IF NOT EXISTS cancel_requests(
 entity_type TEXT NOT NULL,
 entity_id TEXT NOT NULL,
 requested_at INTEGER NOT NULL,
 reason TEXT,
 PRIMARY KEY(entity_type,entity_id)
);
