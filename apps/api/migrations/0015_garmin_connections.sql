-- One Garmin Personal API key per user. The key and the cached access token are AES-256-GCM ciphertext (AAD = owner id).
CREATE TABLE garmin_connections (
    owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    key_ciphertext BYTEA NOT NULL,
    key_nonce BYTEA NOT NULL,
    key_expires_on DATE NOT NULL,
    token_ciphertext BYTEA,
    token_nonce BYTEA,
    token_expires_at BIGINT,
    last_success_sync_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
