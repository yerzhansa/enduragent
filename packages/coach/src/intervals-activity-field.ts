export type IntervalsActivityFieldKind = "number" | "array";

const FIELD = /^[a-z][a-z0-9_]*$/u;
const SESSION_KEY_COLUMN = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/u;
const JSON_TYPES: Readonly<Record<IntervalsActivityFieldKind, string>> = {
  number: "'integer','real'",
  array: "'array'",
};

export function intervalsActivityField(
  sessionKeyColumn: string,
  field: string,
  kind: IntervalsActivityFieldKind,
): string {
  if (!SESSION_KEY_COLUMN.test(sessionKeyColumn)) {
    throw new TypeError("Invalid session key column");
  }
  if (!FIELD.test(field)) throw new TypeError("Invalid intervals.icu activity field");
  const path = `'$.activity.${field}'`;
  const value = `CASE WHEN json_valid(r.payload_json) THEN
      CASE WHEN json_type(r.payload_json, ${path}) IN (${JSON_TYPES[kind]})
        THEN json_extract(r.payload_json, ${path}) END
    END`;
  return `(SELECT ${value}
  FROM source_record sr
  JOIN source_record_current c ON c.source_record_id = sr.id
  JOIN source_record_revision r
    ON r.source_record_id = c.source_record_id AND r.revision_id = c.revision_id
  JOIN source_artifact a ON a.artifact_key = r.artifact_key
  WHERE sr.session_key = ${sessionKeyColumn}
    AND sr.source = 'intervals-icu'
    AND a.source = 'intervals-icu'
    AND a.lane = 'activities'
    AND a.external_id = sr.external_id
  ORDER BY sr.id COLLATE BINARY
  LIMIT 1)`;
}
