ALTER TABLE plan_reconciliation_job ADD COLUMN removed_workouts INTEGER
  CHECK (removed_workouts IS NULL OR removed_workouts >= 0);

ALTER TABLE plan_reconciliation_job ADD COLUMN kept_workouts INTEGER
  CHECK (kept_workouts IS NULL OR kept_workouts >= 0);
