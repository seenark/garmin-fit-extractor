-- Privacy Consent: the Privacy Policy version a user accepted. Existing users stay NULL and must
-- accept before using the app. The default only covers rows inserted without the column (tests);
-- the callback and test-login always write it explicitly. Bump it in a new migration with PRIVACY_VERSION.
ALTER TABLE users
    ADD COLUMN privacy_version TEXT,
    ADD COLUMN privacy_accepted_at TEXT;
ALTER TABLE users ALTER COLUMN privacy_version SET DEFAULT '2026-12-06';
