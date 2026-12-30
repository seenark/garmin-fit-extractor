-- Race Event library, Race Entry, Medal Cabinet and their files (ADR 0022, ADR 0023).

-- Images any signed-in runner may see: event covers and cabinet pictures. The bytes live in the file store
-- under images/<id>. A row nothing refers to is pruned a day after it was uploaded.
CREATE TABLE race_images (
    id TEXT PRIMARY KEY,
    uploader_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
    width INTEGER NOT NULL CHECK (width > 0),
    height INTEGER NOT NULL CHECK (height > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE race_events (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    first_date DATE NOT NULL,
    last_date DATE NOT NULL,
    -- ISO 3166-2 code of a Thai province ("TH-20"), or a country and city abroad.
    province TEXT,
    country TEXT,
    city TEXT,
    venue TEXT,
    pin_lat DOUBLE PRECISION CHECK (pin_lat BETWEEN -90 AND 90),
    pin_lon DOUBLE PRECISION CHECK (pin_lon BETWEEN -180 AND 180),
    surface TEXT CHECK (surface IN ('road', 'trail')),
    link TEXT,
    cover_id TEXT REFERENCES race_images(id),
    -- NULL once the runner deleted their account, and for events the Admin added.
    added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    -- Added by the Test Account: only it sees the event.
    test_only BOOLEAN NOT NULL DEFAULT false,
    hidden_at TIMESTAMPTZ,
    merged_into TEXT REFERENCES race_events(id) ON DELETE CASCADE,
    -- Counts changes: a write names the version it read.
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (first_date <= last_date AND last_date - first_date < 14),
    CHECK ((province IS NOT NULL AND country IS NULL AND city IS NULL)
        OR (province IS NULL AND country IS NOT NULL AND city IS NOT NULL)),
    CHECK ((pin_lat IS NULL) = (pin_lon IS NULL)),
    CHECK (merged_into IS NULL OR merged_into <> id)
);
CREATE INDEX race_events_dates_idx ON race_events(first_date, last_date);
CREATE INDEX race_events_merged_idx ON race_events(merged_into) WHERE merged_into IS NOT NULL;
CREATE INDEX race_events_cover_idx ON race_events(cover_id) WHERE cover_id IS NOT NULL;

CREATE TABLE race_distances (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES race_events(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    meters INTEGER NOT NULL CHECK (meters BETWEEN 500 AND 500000),
    name TEXT CHECK (char_length(name) BETWEEN 1 AND 50),
    start_date DATE,
    -- Local wall clock, HH:MM.
    start_time TEXT CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    UNIQUE (id, event_id)
);
CREATE INDEX race_distances_event_idx ON race_distances(event_id, position);

CREATE TABLE race_event_proposals (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES race_events(id) ON DELETE CASCADE,
    proposer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN ('edit', 'delete')),
    -- Only the changed fields, named as in the API.
    changes JSONB NOT NULL,
    cover_id TEXT REFERENCES race_images(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'replaced')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ,
    CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX race_event_proposals_pending_idx ON race_event_proposals(event_id, proposer_id) WHERE status = 'pending';
CREATE INDEX race_event_proposals_queue_idx ON race_event_proposals(created_at) WHERE status = 'pending';

-- One row per change. The snapshot is the whole event after it, so any row can be restored.
CREATE TABLE race_event_history (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES race_events(id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('added', 'edited', 'hidden', 'restored', 'merged', 'reverted')),
    actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    by_admin BOOLEAN NOT NULL DEFAULT false,
    snapshot JSONB NOT NULL,
    cover_id TEXT REFERENCES race_images(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX race_event_history_event_idx ON race_event_history(event_id, created_at DESC);

CREATE TABLE race_entries (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_id TEXT NOT NULL REFERENCES race_events(id),
    distance_id TEXT,
    -- The run its owner confirmed.
    activity_id TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'finished', 'dnf', 'dns')),
    -- What confirming a run did here by itself, undone when the run is moved or unlinked: made the whole entry, or only
    -- set it to finished. NULL once the runner has said something about the race.
    made_by_link TEXT CHECK (made_by_link IN ('entry', 'status')),
    bib TEXT CHECK (char_length(bib) BETWEEN 1 AND 20),
    official_time_seconds INTEGER CHECK (official_time_seconds BETWEEN 1 AND 604800),
    rank_overall INTEGER CHECK (rank_overall > 0),
    rank_gender INTEGER CHECK (rank_gender > 0),
    rank_age_group INTEGER CHECK (rank_age_group > 0),
    is_public BOOLEAN NOT NULL DEFAULT true,
    show_bib BOOLEAN NOT NULL DEFAULT false,
    show_before_race BOOLEAN NOT NULL DEFAULT false,
    cover_file_id TEXT,
    -- The last change another runner could see; the race day itself is added when read.
    public_changed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (owner_id, event_id),
    UNIQUE (id, owner_id),
    -- Deferred so that a merge can move a distance and the entries on it in one transaction.
    FOREIGN KEY (distance_id, event_id) REFERENCES race_distances(id, event_id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (activity_id, owner_id) REFERENCES runs_activities(id, owner_id) ON DELETE SET NULL (activity_id)
);
CREATE INDEX race_entries_event_idx ON race_entries(event_id);
CREATE INDEX race_entries_distance_idx ON race_entries(distance_id) WHERE activity_id IS NOT NULL;

-- Events a runner said a run is not. Any row also ends automatic choices for that run, so a row outlives its event.
CREATE TABLE race_rejections (
    activity_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    PRIMARY KEY (activity_id, event_id),
    FOREIGN KEY (activity_id, owner_id) REFERENCES runs_activities(id, owner_id) ON DELETE CASCADE
);

-- Files of a Race Entry. Bytes live in the file store: files/<id>/original, and files/<id>/copy for others to see.
CREATE TABLE race_files (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('photo', 'certificate', 'document')),
    is_public BOOLEAN NOT NULL,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
    content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf')),
    size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
    -- 0 when there is no copy: a PDF, or a HEIC nobody could convert.
    copy_size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (copy_size_bytes >= 0),
    width INTEGER,
    height INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (id, entry_id),
    FOREIGN KEY (entry_id, owner_id) REFERENCES race_entries(id, owner_id) ON DELETE CASCADE
);
CREATE INDEX race_files_entry_idx ON race_files(entry_id, created_at);
CREATE INDEX race_files_owner_idx ON race_files(owner_id);
-- Deferred so that a merge can move an entry's files and its cover in one transaction.
ALTER TABLE race_entries ADD FOREIGN KEY (cover_file_id, id) REFERENCES race_files(id, entry_id)
    ON DELETE SET NULL (cover_file_id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE race_cabinets (
    -- The id in links; never the user id.
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    -- Nobody else sees the cabinet until it has a name.
    name TEXT CHECK (char_length(name) BETWEEN 2 AND 40),
    is_public BOOLEAN NOT NULL DEFAULT true,
    picture_id TEXT REFERENCES race_images(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A picture goes as soon as its cabinet drops it, whether replaced, removed or deleted with the account.
CREATE FUNCTION race_cabinets_picture() RETURNS trigger AS $$
BEGIN
    IF OLD.picture_id IS NOT NULL AND (TG_OP = 'DELETE' OR NEW.picture_id IS DISTINCT FROM OLD.picture_id) THEN
        DELETE FROM race_images i WHERE i.id = OLD.picture_id
            AND NOT EXISTS (SELECT 1 FROM race_events e WHERE e.cover_id = i.id)
            AND NOT EXISTS (SELECT 1 FROM race_event_proposals p WHERE p.cover_id = i.id)
            AND NOT EXISTS (SELECT 1 FROM race_event_history h WHERE h.cover_id = i.id)
            AND NOT EXISTS (SELECT 1 FROM race_cabinets c WHERE c.picture_id = i.id AND c.id <> OLD.id);
    END IF;
    RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER race_cabinets_picture AFTER UPDATE OF picture_id OR DELETE ON race_cabinets
    FOR EACH ROW EXECUTE FUNCTION race_cabinets_picture();

-- Single-use links that let an AI send one file. Only the hash of the token is kept.
CREATE TABLE race_upload_links (
    token_hash TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target TEXT NOT NULL CHECK (target IN ('entry_file', 'event_cover', 'cabinet_picture')),
    entry_id TEXT REFERENCES race_entries(id) ON DELETE CASCADE,
    event_id TEXT REFERENCES race_events(id) ON DELETE CASCADE,
    category TEXT CHECK (category IN ('photo', 'certificate', 'document')),
    expires_at TIMESTAMPTZ NOT NULL,
    CHECK ((target = 'entry_file') = (entry_id IS NOT NULL AND category IS NOT NULL)),
    CHECK ((target = 'event_cover') = (event_id IS NOT NULL))
);

-- Objects whose row is gone. Written in the same transaction as the delete, whatever caused it (a file, an entry,
-- an account), so a crash never leaves bytes behind unnoticed; a worker removes them from the store.
CREATE TABLE race_store_trash (
    object_key TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE FUNCTION race_files_trash() RETURNS trigger AS $$
BEGIN
    INSERT INTO race_store_trash(object_key)
    VALUES ('files/' || OLD.id || '/original'), ('files/' || OLD.id || '/copy') ON CONFLICT DO NOTHING;
    RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER race_files_trash AFTER DELETE ON race_files FOR EACH ROW EXECUTE FUNCTION race_files_trash();
CREATE FUNCTION race_images_trash() RETURNS trigger AS $$
BEGIN
    INSERT INTO race_store_trash(object_key) VALUES ('images/' || OLD.id) ON CONFLICT DO NOTHING;
    RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER race_images_trash AFTER DELETE ON race_images FOR EACH ROW EXECUTE FUNCTION race_images_trash();

-- A Race Editor looks after the library. Only the Admin sets this.
ALTER TABLE users ADD COLUMN race_editor BOOLEAN NOT NULL DEFAULT false;

-- Race Names start over: a typed name now belongs to its owner only, and is no longer lent to other runners.
UPDATE runs_activities SET race_name = NULL, race_name_set_at = NULL WHERE race_name IS NOT NULL;
ALTER TABLE runs_activities DROP CONSTRAINT runs_activities_race_name_set;
DROP INDEX runs_activities_race_name_date_idx;
ALTER TABLE runs_activities DROP COLUMN race_name_set_at;

-- Privacy Policy 2026-12-31: race library, start points, race files and cabinets. Keeps the default in step with
-- PRIVACY_VERSION; existing users keep their older version and accept once.
ALTER TABLE users ALTER COLUMN privacy_version SET DEFAULT '2026-12-31';
