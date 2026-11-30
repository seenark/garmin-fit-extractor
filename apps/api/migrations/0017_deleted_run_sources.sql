-- Original FIT SHA-256 of every deleted Run Activity. Garmin sync refuses these; a manual upload clears the entry.
CREATE TABLE runs_deleted_sources (
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sha256 BYTEA NOT NULL CHECK (octet_length(sha256)=32),
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, sha256)
);
