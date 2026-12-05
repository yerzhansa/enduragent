CREATE TABLE coach_timeline_entry (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  id             TEXT NOT NULL UNIQUE,
  chat_id        TEXT NOT NULL CHECK (chat_id = 'desktop'),
  kind           TEXT NOT NULL CHECK (kind IN (
                   'turn', 'turn-interrupted',
                   'decision-requested', 'decision-answered', 'decision-skipped',
                   'decision-abandoned', 'decision-continuation-completed',
                   'card', 'card-resolved',
                   'legacy-boundary')),
  occurred_at_ms INTEGER NOT NULL,
  local_day      TEXT NOT NULL CHECK (local_day GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  display_json   TEXT NOT NULL,
  model_json     TEXT,
  model_tokens   INTEGER NOT NULL DEFAULT 0,
  source         TEXT NOT NULL CHECK (source IN ('live', 'migrated'))
) STRICT;
CREATE INDEX idx_coach_timeline_order ON coach_timeline_entry (chat_id, occurred_at_ms, seq);
CREATE INDEX idx_coach_timeline_day   ON coach_timeline_entry (chat_id, local_day, seq);

CREATE TRIGGER coach_timeline_entry_no_update BEFORE UPDATE ON coach_timeline_entry
BEGIN SELECT RAISE(ABORT, 'coach timeline is append-only'); END;

CREATE TABLE coach_timeline_erasure (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  before_ms    INTEGER NOT NULL,
  through_seq  INTEGER NOT NULL CHECK (through_seq >= 0),
  scope        TEXT NOT NULL CHECK (scope IN ('older-than-90-days', 'older-than-1-year', 'everything')),
  erased_at_ms INTEGER NOT NULL
) STRICT;
CREATE TRIGGER coach_timeline_entry_guarded_delete BEFORE DELETE ON coach_timeline_entry
WHEN NOT EXISTS (SELECT 1 FROM coach_timeline_erasure WHERE OLD.occurred_at_ms < before_ms AND OLD.seq <= through_seq)
BEGIN SELECT RAISE(ABORT, 'delete only through Delete history'); END;

CREATE TABLE coach_context_episode (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id        TEXT NOT NULL CHECK (chat_id = 'desktop'),
  first_seq      INTEGER NOT NULL,
  last_seq       INTEGER NOT NULL CHECK (last_seq >= first_seq),
  first_day      TEXT NOT NULL,
  last_day       TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('summary', 'digest', 'carried')),
  text           TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
  text_tokens    INTEGER NOT NULL,
  tokens_before  INTEGER NOT NULL,
  model          TEXT,
  prompt_version INTEGER NOT NULL,
  created_at_ms  INTEGER NOT NULL,
  UNIQUE (chat_id, first_seq)
) STRICT;

CREATE TABLE coach_context_state (
  chat_id              TEXT PRIMARY KEY CHECK (chat_id = 'desktop'),
  origin_seq           INTEGER NOT NULL,
  flushed_through_seq  INTEGER NOT NULL,
  updated_at_ms        INTEGER NOT NULL
) STRICT;

CREATE TABLE coach_timeline_migration (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  status          TEXT NOT NULL CHECK (status IN ('done', 'failed', 'empty')),
  source_sha256   TEXT,
  source_bytes    INTEGER NOT NULL,
  turns_in_source INTEGER NOT NULL,
  entries_written INTEGER NOT NULL,
  failure_code    TEXT,
  attempted_at_ms INTEGER NOT NULL
) STRICT;
