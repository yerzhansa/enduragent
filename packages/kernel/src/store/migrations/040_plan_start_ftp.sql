ALTER TABLE ftp_accepted RENAME TO ftp_accepted_v38;

CREATE TABLE ftp_accepted (
  id TEXT PRIMARY KEY
    CHECK (
      length(id) = 26
      AND id NOT GLOB '*[^0123456789ABCDEFGHJKMNPQRSTVWXYZ]*'
    ),
  athlete_id TEXT NOT NULL CHECK (length(athlete_id) BETWEEN 1 AND 128),
  watts INTEGER NOT NULL CHECK (watts BETWEEN 1 AND 9999),
  previous_watts INTEGER CHECK (previous_watts IS NULL OR previous_watts BETWEEN 1 AND 9999),
  basis TEXT NOT NULL
    CHECK (basis IN ('planned-test','drift','plan-estimate','plan-typed')),
  set_at_ms INTEGER NOT NULL CHECK (set_at_ms >= 0),
  icu_updated_ms INTEGER CHECK (icu_updated_ms IS NULL OR icu_updated_ms >= 0),
  written_at_ms INTEGER NOT NULL CHECK (written_at_ms >= 0)
) STRICT;

INSERT INTO ftp_accepted (
  id, athlete_id, watts, previous_watts, basis, set_at_ms, icu_updated_ms, written_at_ms
)
SELECT id, athlete_id, watts, previous_watts, basis, set_at_ms, icu_updated_ms, written_at_ms
FROM ftp_accepted_v38
ORDER BY set_at_ms, id;

DROP TABLE ftp_accepted_v38;

CREATE INDEX idx_ftp_accepted_set ON ftp_accepted (set_at_ms, id);

CREATE TABLE plan_start_ftp (
  plan_id TEXT PRIMARY KEY REFERENCES planning_plan(plan_id) ON DELETE CASCADE,
  outcome TEXT NOT NULL CHECK (outcome IN ('attempted','written','icu-has','by-feel')),
  watts INTEGER CHECK (watts IS NULL OR watts BETWEEN 1 AND 9999),
  decided_at_ms INTEGER NOT NULL CHECK (decided_at_ms >= 0),
  CHECK ((outcome = 'by-feel') = (watts IS NULL))
) STRICT;
