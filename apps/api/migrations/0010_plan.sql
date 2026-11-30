CREATE TABLE planned_workouts (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('Run','Strength','Rest')),
    slot TEXT,
    title TEXT NOT NULL CHECK (title <> ''),
    target_duration_seconds INTEGER CHECK (target_duration_seconds > 0),
    target_distance_meters INTEGER CHECK (target_distance_meters > 0),
    intensity TEXT,
    notes TEXT,
    author TEXT NOT NULL CHECK (author IN ('User','AI')),
    completed_manually BOOLEAN NOT NULL DEFAULT false CHECK (kind = 'Strength' OR NOT completed_manually),
    -- Matching logic lands in the Run-matching ticket; columns exist now.
    matched_run_activity_id TEXT,
    match_source TEXT NOT NULL DEFAULT 'None' CHECK (match_source IN ('Auto','Manual','None')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX planned_workouts_owner_date_idx ON planned_workouts(owner_id, date);

CREATE TABLE training_phases (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (name <> ''),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    notes TEXT,
    author TEXT NOT NULL CHECK (author IN ('User','AI')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (start_date <= end_date)
);
CREATE INDEX training_phases_owner_range_idx ON training_phases(owner_id, start_date, end_date);
