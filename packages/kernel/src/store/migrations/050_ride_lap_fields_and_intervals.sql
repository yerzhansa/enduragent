ALTER TABLE ride_file_read ADD COLUMN fields_kept INTEGER NOT NULL DEFAULT 0
  CHECK (fields_kept IN (0, 1));

ALTER TABLE ride_file_lap ADD COLUMN fields_json TEXT NOT NULL DEFAULT '{}'
  CHECK (json_valid(fields_json) AND json_type(fields_json) = 'object');

CREATE TABLE ride_interval_read (
  activity_id TEXT PRIMARY KEY
    CHECK (
      length(activity_id) = 64
      AND activity_id = lower(activity_id)
      AND activity_id NOT GLOB '*[^0-9a-f]*'
    ),
  read_at_ms INTEGER NOT NULL CHECK (read_at_ms >= 0),
  intervals_json TEXT NOT NULL
    CHECK (json_valid(intervals_json) AND json_type(intervals_json) = 'array')
) STRICT;
