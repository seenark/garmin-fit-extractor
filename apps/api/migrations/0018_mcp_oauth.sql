-- MCP authorization: dynamic client registration (RFC 7591), PKCE, and RFC 8707 resource binding.
-- Grants issued before this migration have no PKCE challenge or resource; they cannot be honoured.
DELETE FROM oauth_login_requests;
DELETE FROM oauth_authorization_codes;
DELETE FROM oauth_access_tokens;
DELETE FROM oauth_refresh_tokens;

CREATE TABLE oauth_clients (
    client_id TEXT PRIMARY KEY,
    client_name TEXT NOT NULL,
    redirect_uris TEXT[] NOT NULL,
    created_at TEXT NOT NULL
);

ALTER TABLE oauth_login_requests
    ADD COLUMN code_challenge TEXT NOT NULL,
    ADD COLUMN resource TEXT NOT NULL;
ALTER TABLE oauth_authorization_codes
    ADD COLUMN code_challenge TEXT NOT NULL,
    ADD COLUMN resource TEXT NOT NULL;
ALTER TABLE oauth_access_tokens ADD COLUMN resource TEXT NOT NULL;
ALTER TABLE oauth_refresh_tokens ADD COLUMN resource TEXT NOT NULL;
