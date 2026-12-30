import { sortKeys, type SqlStore } from "@enduragent/kernel/store";

interface CanonicalSource {
  readonly concern: string;
  readonly candidate_id: string;
  readonly rank: number;
}

interface ClusterReport {
  readonly canonical_sources: readonly CanonicalSource[];
}

const DAY = "session.local_date_key";
const START = "session.start_utc";

function sourceOf(report: ClusterReport, concern: string): CanonicalSource | undefined {
  return report.canonical_sources.find((source) => source.concern === concern);
}

/**
 * Stores each ride day the way desktop 0.17.0 did: a FIT file gave the day also when it has no local
 * time, and then the day is the one in UTC. Returns the keys of the rides whose day this moved.
 */
export async function storeRideDaysLikeDesktop0170(store: SqlStore): Promise<readonly string[]> {
  const moved: string[] = [];
  const clusters = await store.all(
    "SELECT cluster_id, workout_key, cluster_report_json FROM ingest_cluster_state",
  );
  for (const cluster of clusters) {
    let report = JSON.parse(String(cluster.cluster_report_json)) as ClusterReport;
    const sessions = await store.all(
      `SELECT session_key, session_seq, local_date_key,
  CAST(strftime('%Y%m%d', start_utc, 'unixepoch') AS INTEGER) AS utc_day
FROM session WHERE workout_key = ? AND tz_offset_s IS NULL`,
      [String(cluster.workout_key)],
    );
    for (const session of sessions) {
      const seq = String(session.session_seq);
      const file = sourceOf(report, `${seq}:${START}`);
      if (file?.candidate_id.startsWith("fit:") !== true) continue;
      report = {
        ...report,
        canonical_sources: report.canonical_sources.map((source) =>
          source.concern === `${seq}:${DAY}` ? { ...file, concern: source.concern } : source,
        ),
      };
      if (session.utc_day === session.local_date_key) continue;
      await store.run("UPDATE session SET local_date_key = ? WHERE session_key = ?", [
        Number(session.utc_day),
        String(session.session_key),
      ]);
      moved.push(String(session.session_key));
    }
    await store.run(
      "UPDATE ingest_cluster_state SET cluster_report_json = ? WHERE cluster_id = ?",
      [JSON.stringify(sortKeys(report)), String(cluster.cluster_id)],
    );
  }
  return moved.sort();
}
