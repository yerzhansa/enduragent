ALTER TABLE plan_reconciliation_job ADD COLUMN last_error_reason TEXT
  CHECK (last_error_reason IS NULL OR last_error_reason IN ('no-answer','refused'));

ALTER TABLE plan_reconciliation_job ADD COLUMN last_failed_workouts INTEGER
  CHECK (last_failed_workouts IS NULL OR last_failed_workouts >= 0);

ALTER TABLE plan_reconciliation_job ADD COLUMN background_failed_at_ms INTEGER
  CHECK (background_failed_at_ms IS NULL OR background_failed_at_ms >= 0);
