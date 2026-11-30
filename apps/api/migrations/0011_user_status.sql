-- Existing users predate approval and stay Approved; new rows default to Pending.
ALTER TABLE users
    ADD COLUMN status TEXT NOT NULL DEFAULT 'Approved'
    CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Suspended'));
ALTER TABLE users ALTER COLUMN status SET DEFAULT 'Pending';
