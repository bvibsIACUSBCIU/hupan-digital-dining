CREATE TABLE IF NOT EXISTS qing_knowledge (
 id TEXT PRIMARY KEY NOT NULL,
 title TEXT NOT NULL,
 category TEXT NOT NULL,
 body TEXT NOT NULL DEFAULT '',
 file_key TEXT,
 file_name TEXT,
 file_size INTEGER,
 updated_at INTEGER NOT NULL,
 updated_by TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,
 published_revision INTEGER,
 published_at INTEGER
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS qing_knowledge_chunks (
 doc_id TEXT NOT NULL,
 seq INTEGER NOT NULL,
 title TEXT NOT NULL,
 category TEXT NOT NULL,
 body TEXT NOT NULL,
 PRIMARY KEY(doc_id,seq),
 FOREIGN KEY(doc_id) REFERENCES qing_knowledge(id)
);
