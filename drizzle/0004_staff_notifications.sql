CREATE TABLE IF NOT EXISTS staff_notification_log (
 recipient_id TEXT NOT NULL,
 entity_type TEXT NOT NULL,
 entity_id TEXT NOT NULL,
 event_state TEXT NOT NULL,
 delivery_state TEXT NOT NULL DEFAULT 'pending',
 telegram_message_id INTEGER,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(recipient_id,entity_type,entity_id,event_state)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS staff_notification_recipient ON staff_notification_log(recipient_id,created_at);
