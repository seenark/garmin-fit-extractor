-- Admin is a separate identity (env-configured), so its sessions do not reference users.
CREATE TABLE admin_sessions (
    token_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

-- One row per client IP: failures in the current 15-minute window and the lock deadline.
CREATE TABLE admin_login_attempts (
    ip TEXT PRIMARY KEY,
    failures INTEGER NOT NULL,
    window_started_at TEXT NOT NULL,
    locked_until TEXT
);

-- No FK to users: the audit trail must outlive an account deletion.
CREATE TABLE admin_audit_log (
    id TEXT PRIMARY KEY,
    admin_username TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_email TEXT NOT NULL,
    from_status TEXT NOT NULL,
    to_status TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX admin_audit_log_user_idx ON admin_audit_log (user_id, created_at);
