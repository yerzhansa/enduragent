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
