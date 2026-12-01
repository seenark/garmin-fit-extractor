-- A Field-test Threshold computed from one Run Activity (LT Test Run). One record per run; deleting
-- the Run Activity deletes it. The current value is the latest test by run date until a later
-- selection (average / manual / AI) is stored beside these records.
CREATE TABLE lt_field_tests (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_id TEXT NOT NULL,
    window_method TEXT NOT NULL,
    window_start_seconds DOUBLE PRECISION NOT NULL,
    window_end_seconds DOUBLE PRECISION NOT NULL,
    lthr_bpm DOUBLE PRECISION,
    lt_pace_seconds_per_km DOUBLE PRECISION,
    moving_seconds DOUBLE PRECISION NOT NULL,
    status TEXT NOT NULL,
    checks JSONB NOT NULL,
    note TEXT,
    confirmed BOOLEAN NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (activity_id, owner_id) REFERENCES runs_activities(id, owner_id) ON DELETE CASCADE,
    UNIQUE (owner_id, activity_id)
);
