-- Per-user HR zone edges (bpm, ascending). They override device-recorded zones in run detail.
CREATE TABLE user_hr_zones (
    owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    boundaries_bpm INTEGER[] NOT NULL CHECK (cardinality(boundaries_bpm) BETWEEN 2 AND 8),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
