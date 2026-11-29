CREATE TABLE ride_file_read (
  activity_id TEXT PRIMARY KEY
    CHECK (
      length(activity_id) = 64
      AND activity_id = lower(activity_id)
      AND activity_id NOT GLOB '*[^0-9a-f]*'
    ),
  read_at_ms INTEGER NOT NULL CHECK (read_at_ms >= 0),
  outcome TEXT NOT NULL CHECK (outcome IN ('file','no-file'))
) STRICT;

CREATE TABLE ride_file_lap (
  activity_id TEXT NOT NULL REFERENCES ride_file_read(activity_id) ON DELETE CASCADE,
  lap_seq INTEGER NOT NULL CHECK (lap_seq >= 0),
  start_utc INTEGER NOT NULL CHECK (start_utc >= 0),
  elapsed_s INTEGER NOT NULL CHECK (elapsed_s BETWEEN 0 AND 31536000),
  timer_s INTEGER NOT NULL CHECK (timer_s BETWEEN 0 AND 31536000),
  PRIMARY KEY (activity_id, lap_seq)
) STRICT;

CREATE TRIGGER ride_file_lap_needs_file
BEFORE INSERT ON ride_file_lap
WHEN (SELECT outcome FROM ride_file_read WHERE activity_id = NEW.activity_id) = 'no-file'
BEGIN
  SELECT RAISE(ABORT, 'a ride with no original file has no laps');
END;
