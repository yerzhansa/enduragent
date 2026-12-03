CREATE TABLE source_record_retirement (
  source_record_id TEXT PRIMARY KEY
    REFERENCES source_record(id) ON DELETE RESTRICT,
  window_oldest TEXT NOT NULL
    CHECK (window_oldest GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  window_newest TEXT NOT NULL
    CHECK (
      window_newest GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
      AND window_newest >= window_oldest
    ),
  retired_at_ms INTEGER NOT NULL CHECK (retired_at_ms >= 0)
) STRICT;

CREATE TABLE parked_ride_review (
  parking_key TEXT PRIMARY KEY
    CHECK (
      length(parking_key) = 64
      AND parking_key = lower(parking_key)
      AND parking_key NOT GLOB '*[^0-9a-f]*'
    ),
  origin_key TEXT NOT NULL
    CHECK (
      length(origin_key) = 64
      AND origin_key = lower(origin_key)
      AND origin_key NOT GLOB '*[^0-9a-f]*'
    ),
  candidate_ids_json TEXT NOT NULL
    CHECK (json_valid(candidate_ids_json) AND json_type(candidate_ids_json) = 'array')
) STRICT;
