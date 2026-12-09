CREATE TABLE run_types (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 50 AND name = btrim(name)),
    position INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (id, owner_id)
);
CREATE UNIQUE INDEX run_types_owner_name_idx ON run_types(owner_id, lower(name));
CREATE INDEX run_types_owner_position_idx ON run_types(owner_id, position, id);

ALTER TABLE planned_workouts ADD COLUMN run_type_id TEXT;
-- Deleting a Run Type clears it from workouts; the owner stays on the row.
ALTER TABLE planned_workouts
    ADD FOREIGN KEY (run_type_id, owner_id) REFERENCES run_types(id, owner_id) ON DELETE SET NULL (run_type_id);

CREATE FUNCTION seed_run_types(owner TEXT) RETURNS void AS $$
    INSERT INTO run_types(id, owner_id, name, position)
    SELECT gen_random_uuid()::text, owner, t.name, t.ord
    FROM unnest(ARRAY['Easy','Recovery','Long Run','Tempo','Interval','Hill','Race']) WITH ORDINALITY AS t(name, ord)
$$ LANGUAGE sql;

SELECT seed_run_types(id) FROM users;

-- Every way a user row is created gets the starter types.
CREATE FUNCTION users_seed_run_types() RETURNS trigger AS $$
BEGIN
    PERFORM seed_run_types(NEW.id);
    RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER users_seed_run_types AFTER INSERT ON users
    FOR EACH ROW EXECUTE FUNCTION users_seed_run_types();
