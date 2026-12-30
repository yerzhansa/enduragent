import type { MigratorStore } from "../store/migrator.js";
import type { Row, SqlStore } from "../store/ports.js";
import { knownDayFirst, type RideDaySource } from "./canonical-pick.js";

// MATERIALIZED keeps the large payloads out of the grouping, which makes this three times as fast.
const RIDES_LISTED_ON_ANOTHER_DAY = `WITH listed AS MATERIALIZED (
  SELECT sr.session_key, json_extract(r.payload_json, '$.concerns."session.local_date_key"') AS day
  FROM source_record AS sr
  JOIN source_record_current AS c ON c.source_record_id = sr.id
  JOIN source_record_revision AS r
    ON r.source_record_id = c.source_record_id AND r.revision_id = c.revision_id
  WHERE sr.source = 'intervals-icu'
)
SELECT
  s.session_key, s.local_date_key AS stored_day, s.tz_offset_s,
  MIN(listed.day) AS first_listed_day, MAX(listed.day) AS last_listed_day
FROM listed
JOIN session AS s ON s.session_key = listed.session_key
GROUP BY s.session_key
HAVING first_listed_day <> stored_day OR last_listed_day <> stored_day
ORDER BY s.session_key`;

const DAY_OF_RIDE =
  "(SELECT s.local_date_key FROM session AS s WHERE s.session_key = plan_workout_match.activity_id)";

function daySource(
  kind: RideDaySource["origin"]["kind"],
  day: number,
  offsetS: number | null,
): RideDaySource & { readonly day: number } {
  return {
    origin: { kind },
    concerns: offsetS === null ? {} : { "session.tz_offset_s": offsetS },
    day,
  };
}

function numberIn(row: Row, key: string): number {
  const value = row[key];
  if (typeof value !== "number") throw new TypeError("a ride day in the store is invalid");
  return value;
}

function dayToStore(row: Row): number {
  const stored = numberIn(row, "stored_day");
  const listed = numberIn(row, "first_listed_day");
  if (listed !== numberIn(row, "last_listed_day")) return stored;
  const offsetS = row.tz_offset_s === null ? null : numberIn(row, "tz_offset_s");
  const known = knownDayFirst([
    daySource("file", stored, offsetS),
    daySource("platform", listed, null),
  ]);
  return known?.day ?? stored;
}

export async function moveMatchesToRideDaysInTransaction(store: SqlStore): Promise<void> {
  await store.run(`DELETE FROM plan_workout_match
WHERE decision = 'suggested' AND activity_date_key <> ${DAY_OF_RIDE}`);
  await store.run(`UPDATE plan_workout_match SET activity_date_key = ${DAY_OF_RIDE}
WHERE activity_date_key <> ${DAY_OF_RIDE}`);
}

/**
 * Up to desktop 0.17.0 a file without a local time gave its ride the day in UTC, also when
 * intervals.icu named another day. An import never looks at such a ride again until something about
 * it changes, so this puts it on the day that an import would give it now.
 */
export async function correctStoredRideDays(
  store: SqlStore & Pick<MigratorStore, "transaction">,
): Promise<number> {
  return store.transaction(async () => {
    let corrected = 0;
    for (const row of await store.all(RIDES_LISTED_ON_ANOTHER_DAY)) {
      const stored = numberIn(row, "stored_day");
      const day = dayToStore(row);
      if (day === stored) continue;
      await store.run("UPDATE session SET local_date_key = ? WHERE session_key = ?", [
        day,
        String(row.session_key),
      ]);
      await store.run(
        "DELETE FROM metric_snapshot WHERE scope_kind = 'date' AND scope_id IN (?, ?)",
        [String(stored), String(day)],
      );
      corrected += 1;
    }
    await moveMatchesToRideDaysInTransaction(store);
    return corrected;
  });
}
