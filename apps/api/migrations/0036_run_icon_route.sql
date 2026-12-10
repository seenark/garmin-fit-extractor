-- Run icon route: a coordinate-free, ~32 point outline of the run in the unit square, computed
-- during processing from the same source as the Route Shape. NULL for runs without GPS and for
-- runs whose icon job has not run yet (desired_versions->>'iconRoute' tells which).
ALTER TABLE runs_activities ADD COLUMN icon_route JSONB;
ALTER TABLE runs_jobs DROP CONSTRAINT runs_jobs_stage_check;
ALTER TABLE runs_jobs ADD CONSTRAINT runs_jobs_stage_check CHECK(stage IN ('process','analysis','history','icon'));
