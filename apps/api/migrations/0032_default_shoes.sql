-- run_type_id NULL = the general default.
CREATE TABLE default_shoes (
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    run_type_id TEXT,
    shoe_id TEXT NOT NULL,
    FOREIGN KEY (run_type_id, owner_id) REFERENCES run_types(id, owner_id) ON DELETE CASCADE,
    FOREIGN KEY (shoe_id, owner_id) REFERENCES shoes(id, owner_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX default_shoes_type_idx ON default_shoes(owner_id, run_type_id) WHERE run_type_id IS NOT NULL;
CREATE UNIQUE INDEX default_shoes_general_idx ON default_shoes(owner_id) WHERE run_type_id IS NULL;
CREATE INDEX default_shoes_shoe_idx ON default_shoes(shoe_id);

-- Non-NULL only for activities imported by a Garmin Sync (not backfill, not file upload): those get Auto Shoe Usages.
-- The value is the plan match the Auto choice was made for (workout id and Run Type, '' = unmatched); a different match recomputes it.
ALTER TABLE runs_activities ADD COLUMN auto_shoe_match TEXT;
