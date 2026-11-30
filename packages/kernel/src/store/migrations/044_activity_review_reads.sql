ALTER TABLE activity_review ADD COLUMN verdict_from TEXT
  CHECK (verdict_from IS NULL OR verdict_from IN ('summary','file','laps'));
ALTER TABLE activity_review ADD COLUMN verdict_used_workout_note INTEGER
  CHECK (verdict_used_workout_note IS NULL OR verdict_used_workout_note IN (0,1));
ALTER TABLE activity_review ADD COLUMN earlier_from TEXT
  CHECK (earlier_from IS NULL OR earlier_from IN ('summary','file','laps'));
ALTER TABLE activity_review ADD COLUMN earlier_used_workout_note INTEGER
  CHECK (earlier_used_workout_note IS NULL OR earlier_used_workout_note IN (0,1));

CREATE TABLE ride_stream_check (
  activity_id TEXT PRIMARY KEY
    CHECK (
      length(activity_id) = 64
      AND activity_id = lower(activity_id)
      AND activity_id NOT GLOB '*[^0-9a-f]*'
    ),
  waited_at_ms INTEGER NOT NULL CHECK (waited_at_ms >= 0),
  answered_at_ms INTEGER CHECK (answered_at_ms IS NULL OR answered_at_ms >= 0)
) STRICT;
