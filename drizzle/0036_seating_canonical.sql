-- Agent B (seating): canonical table identity on dining_tables.
-- Legacy rows keep NULL canonical fields until the seating import fills them;
-- `capacity` remains the maximum/standard seats, capacity_min the lower bound
-- of the flexible range (VIP-1 12-16, T59 12-15). pos_x/pos_y are schematic
-- floor-plan coordinates in percent of the floor canvas.
ALTER TABLE dining_tables ADD COLUMN floor INTEGER CHECK(floor IS NULL OR floor IN (1,2));
--> statement-breakpoint
ALTER TABLE dining_tables ADD COLUMN zone TEXT;
--> statement-breakpoint
ALTER TABLE dining_tables ADD COLUMN table_type TEXT
 CHECK(table_type IS NULL OR table_type IN ('hall','counter','terrace','private_room'));
--> statement-breakpoint
ALTER TABLE dining_tables ADD COLUMN capacity_min INTEGER
 CHECK(capacity_min IS NULL OR (capacity_min>=1 AND capacity_min<=30));
--> statement-breakpoint
ALTER TABLE dining_tables ADD COLUMN pos_x REAL CHECK(pos_x IS NULL OR (pos_x>=0 AND pos_x<=100));
--> statement-breakpoint
ALTER TABLE dining_tables ADD COLUMN pos_y REAL CHECK(pos_y IS NULL OR (pos_y>=0 AND pos_y<=100));
--> statement-breakpoint
ALTER TABLE dining_tables ADD COLUMN policy_id TEXT;
--> statement-breakpoint
CREATE INDEX dining_tables_floor_zone ON dining_tables(floor,zone);
