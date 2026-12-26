CREATE TABLE IF NOT EXISTS channel_navigation (
 channel TEXT PRIMARY KEY NOT NULL,
 state TEXT NOT NULL,
 message_id INTEGER,
 updated_at INTEGER NOT NULL
);
