CREATE TABLE shoes (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    brand TEXT NOT NULL CHECK (brand <> ''),
    model TEXT NOT NULL CHECK (model <> ''),
    nickname TEXT,
    size TEXT,
    starting_distance_meters DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (starting_distance_meters >= 0),
    retired_at TIMESTAMPTZ,
    photo BYTEA,
    photo_content_type TEXT CHECK (photo_content_type IN ('image/jpeg','image/webp')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (id, owner_id),
    CHECK ((photo IS NULL) = (photo_content_type IS NULL))
);
CREATE INDEX shoes_owner_idx ON shoes(owner_id, created_at, id);

CREATE TABLE shoe_usages (
    owner_id TEXT NOT NULL,
    activity_id TEXT NOT NULL,
    shoe_id TEXT NOT NULL,
    -- NULL = the whole activity, following its current distance.
    distance_meters DOUBLE PRECISION CHECK (distance_meters > 0),
    source TEXT NOT NULL CHECK (source IN ('Auto','Manual')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (activity_id, shoe_id),
    FOREIGN KEY (activity_id, owner_id) REFERENCES runs_activities(id, owner_id) ON DELETE CASCADE,
    FOREIGN KEY (shoe_id, owner_id) REFERENCES shoes(id, owner_id) ON DELETE CASCADE
);
CREATE INDEX shoe_usages_shoe_idx ON shoe_usages(shoe_id);

-- A whole-activity usage must be the activity's only usage.
CREATE FUNCTION shoe_usage_whole_exclusive() RETURNS trigger AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM shoe_usages u
        WHERE u.activity_id = NEW.activity_id AND u.shoe_id <> NEW.shoe_id
          AND (NEW.distance_meters IS NULL OR u.distance_meters IS NULL)
    ) THEN
        RAISE EXCEPTION 'whole-activity shoe usage must be the only usage' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER shoe_usages_whole_exclusive BEFORE INSERT OR UPDATE ON shoe_usages
    FOR EACH ROW EXECUTE FUNCTION shoe_usage_whole_exclusive();
