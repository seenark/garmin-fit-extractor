-- A Run Activity's own Run Type; NULL = fall back to the matched Planned Workout's Run Type.
ALTER TABLE runs_activities ADD COLUMN run_type_id TEXT;
ALTER TABLE runs_activities ADD COLUMN run_type_source TEXT CHECK (run_type_source IN ('user', 'ai'));
-- Deleting a Run Type clears the reference; the owner stays on the row.
ALTER TABLE runs_activities
    ADD FOREIGN KEY (run_type_id, owner_id) REFERENCES run_types(id, owner_id) ON DELETE SET NULL (run_type_id);
CREATE INDEX runs_activities_run_type_idx ON runs_activities(run_type_id) WHERE run_type_id IS NOT NULL;

-- The source never outlives the reference (the foreign key action only nulls run_type_id).
CREATE FUNCTION runs_activities_run_type_source() RETURNS trigger AS $$
BEGIN
    IF NEW.run_type_id IS NULL THEN
        NEW.run_type_source := NULL;
    END IF;
    RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER runs_activities_run_type_source BEFORE UPDATE OF run_type_id ON runs_activities
    FOR EACH ROW EXECUTE FUNCTION runs_activities_run_type_source();
