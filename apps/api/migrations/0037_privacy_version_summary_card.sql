-- Privacy Policy 2026-12-10: Summary Card sharing text. Keeps the default in step with PRIVACY_VERSION.
-- Existing users keep their older privacy_version and re-accept once.
ALTER TABLE users ALTER COLUMN privacy_version SET DEFAULT '2026-12-10';
