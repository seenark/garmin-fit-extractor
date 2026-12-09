-- CIMD replaces dynamic client registration (ADR 0014). Every existing grant belongs to a DCR
-- client (client_id "rg_..."), which no longer exists, so all grants are dropped; users reconnect once.
DROP TABLE oauth_clients;
DELETE FROM oauth_login_requests;
DELETE FROM oauth_authorization_codes;
DELETE FROM oauth_access_tokens;
DELETE FROM oauth_refresh_tokens;
