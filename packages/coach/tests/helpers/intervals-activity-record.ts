import { canonicalJson } from "@enduragent/kernel/archive";
import type { SqlStore } from "@enduragent/kernel/store";

export const RIDE_FILE_SUMMARY = '{"developer_fields":[],"trigger":null}';

export async function seedIntervalsActivity(
  store: Pick<SqlStore, "run">,
  ride: {
    readonly sessionKey: string;
    readonly externalId: string;
    readonly startS: number;
    readonly activity: Readonly<Record<string, unknown>>;
  },
): Promise<void> {
  const artifact = `${ride.sessionKey.slice(0, 63)}a`;
  await store.run(
    "INSERT INTO source_artifact(artifact_key,source,lane,external_id,artifact_kind,archive_address,archive_rel_path,archive_epoch_s) VALUES(?,?,?,?,?,?,?,?)",
    [
      artifact,
      "intervals-icu",
      "activities",
      ride.externalId,
      "snapshot",
      "d".repeat(64),
      `1998/${artifact}.json.gz`,
      ride.startS,
    ],
  );
  await store.run(
    "INSERT INTO source_record(id,workout_key,session_key,source,external_id,raw_sha256,quality_rank,payload_json,artifact_key) VALUES(?,?,?,?,?,?,?,?,?)",
    [
      `${ride.sessionKey.slice(0, 63)}9`,
      ride.sessionKey,
      ride.sessionKey,
      "intervals-icu",
      ride.externalId,
      null,
      300,
      canonicalJson({
        activity: { id: ride.externalId, type: "Ride", ...ride.activity },
        concerns: {},
        dedup: { start_utc: ride.startS },
        schema_version: 1,
      }),
      artifact,
    ],
  );
}
