-- Summary Card projection: what the Summary Range endpoint needs per run, computed during processing
-- (and by the icon backfill job) so the endpoint is one owner-scoped query and never decodes an archive.
-- {"elevationGainMeters", "routeShape", "frame", "covered"}; routeShape/frame are null without GPS.
-- NULL for runs whose projection has not run yet (desired_versions->>'iconRoute' tells which).
ALTER TABLE runs_activities ADD COLUMN summary_projection JSONB;
