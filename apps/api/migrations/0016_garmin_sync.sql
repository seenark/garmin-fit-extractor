-- One Garmin sync job per owner at a time (unique partial index); heartbeat_at is the crash-recovery lease.
CREATE TABLE garmin_sync_jobs (
    id UUID PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('incremental','backfill')),
    range_from DATE NOT NULL,
    range_to DATE NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued','running','succeeded','partial','failed')),
    found INTEGER NOT NULL DEFAULT 0,
    imported INTEGER NOT NULL DEFAULT 0,
    duplicate INTEGER NOT NULL DEFAULT 0,
    unsupported INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX garmin_sync_jobs_one_active ON garmin_sync_jobs(owner_id) WHERE state IN ('queued','running');
CREATE INDEX garmin_sync_jobs_latest ON garmin_sync_jobs(owner_id, created_at DESC);

-- No FK to runs_activities: a deleted Run Activity keeps its receipt so it is not imported again.
CREATE TABLE garmin_activity_receipts (
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    garmin_activity_id BIGINT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('imported','duplicate','skipped_unsupported','failed')),
    run_activity_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, garmin_activity_id)
);
