-- The current Field-test Threshold when it is not simply the latest test. No row means latest-test.
-- A row is a recorded choice: average-of-two (values snapshot, test_activity_ids are the two tests),
-- manual (typed by the runner) or ai (set through MCP, reason required). Selections that reference
-- tests fall back to the latest remaining test when one of them is gone (resolved when read).
CREATE TABLE lt_current (
    owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('average-of-two', 'manual', 'ai')),
    lthr_bpm DOUBLE PRECISION,
    lt_pace_seconds_per_km DOUBLE PRECISION,
    reason TEXT,
    test_activity_ids TEXT[] NOT NULL DEFAULT '{}',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (lthr_bpm IS NOT NULL OR lt_pace_seconds_per_km IS NOT NULL),
    CHECK (source <> 'ai' OR reason IS NOT NULL)
);
