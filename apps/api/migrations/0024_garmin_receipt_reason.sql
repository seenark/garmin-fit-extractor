-- A receipt keeps why it was not imported (failed, or skipped as unsupported) and the sync job that saw it.
-- Skipped rows from before this migration have no reason and are retried like failed ones.
ALTER TABLE garmin_activity_receipts RENAME COLUMN failure_reason TO reason;
ALTER TABLE garmin_activity_receipts RENAME COLUMN failure_job_id TO reason_job_id;
ALTER INDEX garmin_activity_receipts_failure_job RENAME TO garmin_activity_receipts_reason_job;
