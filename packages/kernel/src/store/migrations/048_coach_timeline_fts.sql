CREATE VIRTUAL TABLE coach_timeline_fts USING fts5(
  text,
  content='',
  contentless_delete=1,
  tokenize='unicode61 remove_diacritics 2'
);

CREATE VIEW coach_timeline_search_text AS
SELECT
  seq,
  local_day,
  occurred_at_ms,
  trim(
    coalesce(json_extract(display_json, '$.athleteText'), '') || char(10) ||
    coalesce(json_extract(display_json, '$.question'), '') || char(10) ||
    coalesce(json_extract(display_json, '$.answer.text'), '') || char(10) ||
    coalesce(json_extract(display_json, '$.consequence'), '') || char(10) ||
    coalesce(json_extract(display_json, '$.coachText'), ''),
    char(10) || ' '
  ) AS text
FROM coach_timeline_entry
WHERE chat_id = 'desktop' AND kind <> 'legacy-boundary';

CREATE TRIGGER coach_timeline_entry_fts_insert AFTER INSERT ON coach_timeline_entry
BEGIN
  INSERT INTO coach_timeline_fts (rowid, text)
  SELECT seq, text FROM coach_timeline_search_text WHERE seq = NEW.seq AND text <> '';
END;

CREATE TRIGGER coach_timeline_entry_fts_delete AFTER DELETE ON coach_timeline_entry
BEGIN
  DELETE FROM coach_timeline_fts WHERE rowid = OLD.seq;
END;

INSERT INTO coach_timeline_fts (rowid, text)
SELECT seq, text FROM coach_timeline_search_text WHERE text <> '';
