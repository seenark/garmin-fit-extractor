-- A failed receipt keeps why it failed and which sync job saw it; a later success clears both.
ALTER TABLE garmin_activity_receipts ADD COLUMN failure_reason TEXT, ADD COLUMN failure_job_id UUID;
CREATE INDEX garmin_activity_receipts_failure_job ON garmin_activity_receipts(failure_job_id) WHERE failure_job_id IS NOT NULL;
