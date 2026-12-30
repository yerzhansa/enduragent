import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";

export interface IntervalsRide {
  readonly activityId: string;
  readonly providerActivityId: string;
}

export async function rideInApp(
  store: Pick<SqlStore, "get">,
  activityId: string,
): Promise<boolean> {
  const row = await store.get("SELECT 1 AS shown FROM session WHERE session_key = ?", [activityId]);
  return row !== undefined;
}

export async function saveIfRideInApp(
  store: SqlStore & Pick<MigratorStore, "transaction">,
  ride: IntervalsRide,
  save: () => Promise<unknown>,
): Promise<boolean> {
  return store.transaction(async () => {
    const row = await store.get(
      `SELECT 1 AS held FROM source_record
WHERE source = 'intervals-icu' AND external_id = ? AND session_key = ?`,
      [ride.providerActivityId, ride.activityId],
    );
    if (row === undefined) return false;
    await save();
    return true;
  });
}
