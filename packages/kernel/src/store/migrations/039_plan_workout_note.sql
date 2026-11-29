CREATE TABLE plan_workout_note (
  plan_workout_id TEXT PRIMARY KEY REFERENCES plan_workout(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 500),
  saved_at_ms INTEGER NOT NULL CHECK (saved_at_ms >= 0)
) STRICT;
