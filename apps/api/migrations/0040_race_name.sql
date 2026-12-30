-- Race Name (ADR 0020): the runner's own name for a Race, kept on the run so it survives reprocessing and
-- goes with the run or the account. Existing rows stay empty.
ALTER TABLE runs_activities
    ADD COLUMN race_name TEXT,
    ADD COLUMN race_name_set_at TIMESTAMPTZ,
    ADD CONSTRAINT runs_activities_race_name_set CHECK ((race_name IS NULL) = (race_name_set_at IS NULL));
-- The shared-name lookup reads other owners' named runs on given dates.
CREATE INDEX runs_activities_race_name_date_idx ON runs_activities(local_date) WHERE race_name IS NOT NULL;

-- Privacy Policy 2026-12-30: Race Names are shared. Keeps the default in step with PRIVACY_VERSION.
-- Existing users keep their older privacy_version and re-accept once.
ALTER TABLE users ALTER COLUMN privacy_version SET DEFAULT '2026-12-30';
