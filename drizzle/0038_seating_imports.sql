-- Agent B (seating): audit record for seating imports (dry-run previews are
-- recorded too, flagged dry_run=1, so a preview can be reviewed afterwards).
CREATE TABLE seating_imports (
 run_id TEXT PRIMARY KEY NOT NULL,
 actor TEXT NOT NULL,
 dry_run INTEGER NOT NULL CHECK(dry_run IN (0,1)),
 created_count INTEGER NOT NULL,
 updated_count INTEGER NOT NULL,
 duplicate_count INTEGER NOT NULL,
 skipped_count INTEGER NOT NULL,
 conflict_count INTEGER NOT NULL,
 detail_json TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
