-- The zone source a user chose for run pages: the watch (device), their own edges (custom) or
-- percentages of the current Field-test Threshold LTHR (lthr). No row keeps the earlier rule:
-- custom edges when saved, otherwise the device.
CREATE TABLE user_hr_zone_source (
    owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('device', 'custom', 'lthr')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
