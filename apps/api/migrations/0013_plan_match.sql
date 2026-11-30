-- Planned Workout <-> Run Activity matching.
-- local_date is the Activity's date in the runner's own clock: UTC start shifted by the FIT
-- local-timestamp offset. Rows imported before this migration have no recorded offset (0 = UTC date).
ALTER TABLE runs_activities
    ADD COLUMN local_utc_offset_seconds INTEGER NOT NULL DEFAULT 0 CHECK (abs(local_utc_offset_seconds) <= 86400),
    ADD COLUMN local_date DATE GENERATED ALWAYS AS (((start_order AT TIME ZONE 'UTC') + local_utc_offset_seconds * interval '1 second')::date) STORED;
CREATE INDEX runs_activities_owner_local_date_idx ON runs_activities(owner_id, local_date);

-- Deleting an Activity clears the match; one Activity matches at most one workout.
ALTER TABLE planned_workouts
    ADD FOREIGN KEY (matched_run_activity_id, owner_id) REFERENCES runs_activities(id, owner_id) ON DELETE SET NULL (matched_run_activity_id);
CREATE UNIQUE INDEX planned_workouts_matched_activity_idx ON planned_workouts(matched_run_activity_id) WHERE matched_run_activity_id IS NOT NULL;
