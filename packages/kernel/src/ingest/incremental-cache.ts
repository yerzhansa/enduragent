import { sortKeys } from "../store/canonical-json.js";
import type { SqlStore } from "../store/ports.js";
import type { planBrickAdjacency } from "./brick-adjacency.js";
import type { Candidate } from "./canonical-pick.js";
import { dedupPairStates, type DedupCandidateSummary, type DedupPlan } from "./dedup.js";
import type { ClusterReport, ImportReportDeps } from "./import-report.js";

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} is absent`);
  return value;
}

export function candidateStart(session: {
  readonly summaries: readonly DedupCandidateSummary[];
}): readonly [number, string] {
  const first = present(
    [...session.summaries].sort(
      (a, b) => a.start_utc - b.start_utc || compareText(a.candidate_id, b.candidate_id),
    )[0],
    "session summary",
  );
  return [first.start_utc, first.candidate_id];
}

function artifactIdentity(candidate: Candidate): {
  readonly kind: "raw_file" | "source_record";
  readonly id: string;
} {
  return candidate.origin.kind === "file"
    ? { kind: "raw_file", id: candidate.origin.rawSha256 }
    : { kind: "source_record", id: candidate.origin.sourceRecordId };
}

export interface IncrementalCandidateCacheRow {
  readonly candidate_id: string;
  readonly artifact_kind: "raw_file" | "source_record";
  readonly artifact_id: string;
  readonly member_id: string;
  readonly source_kind: DedupCandidateSummary["source_kind"];
  readonly source_session_seq: number;
  readonly sport_family: string;
  readonly is_transition: 0 | 1;
  readonly start_utc: number;
  readonly duration_s: number;
  readonly distance_m: number | null;
  readonly file_id_manufacturer: string | null;
  readonly file_id_serial: number | null;
  readonly file_id_time_created_utc: number | null;
  readonly candidate_summary_json: string;
}

export function incrementalCandidateCacheRow(
  candidate: Candidate,
  summary: DedupCandidateSummary,
): IncrementalCandidateCacheRow {
  if (candidate.id !== summary.candidate_id) throw new Error("candidate cache identity mismatch");
  const artifact = artifactIdentity(candidate);
  return {
    candidate_id: summary.candidate_id,
    artifact_kind: artifact.kind,
    artifact_id: artifact.id,
    member_id: summary.member_id,
    source_kind: summary.source_kind,
    source_session_seq: summary.source_session_seq,
    sport_family: summary.sport_family,
    is_transition: summary.is_transition ? 1 : 0,
    start_utc: summary.start_utc,
    duration_s: summary.duration_s,
    distance_m: summary.distance_m,
    file_id_manufacturer: summary.file_id_manufacturer,
    file_id_serial: summary.file_id_serial,
    file_id_time_created_utc: summary.file_id_time_created_utc,
    candidate_summary_json: canonical(summary),
  };
}

export interface IncrementalSessionCacheRow {
  readonly session_group_id: string;
  readonly topology_signature_json: string;
  readonly candidate_ids_json: string;
  readonly summaries_json: string;
  readonly members_json: string;
  readonly edge_tiers_json: string;
}

export function incrementalSessionCacheRows(
  dedup: DedupPlan,
): readonly IncrementalSessionCacheRow[] {
  const summaryById = new Map(
    dedup.sessions
      .flatMap((session) => session.summaries)
      .map((summary) => [summary.candidate_id, summary]),
  );
  return dedup.sessions
    .map((session) => {
      const candidateIds = session.group.candidates
        .map((candidate) => candidate.id)
        .sort(compareText);
      return {
        session_group_id: session.group.id,
        topology_signature_json: sessionTopologySignature(session),
        candidate_ids_json: canonical(candidateIds),
        summaries_json: canonical(
          candidateIds.map((id) => present(summaryById.get(id), "candidate summary")),
        ),
        members_json: canonical([...session.members]),
        edge_tiers_json: canonical([...session.edge_tiers]),
      };
    })
    .sort((a, b) => compareText(a.session_group_id, b.session_group_id));
}

function sessionTopologySignature(session: DedupPlan["sessions"][number]): string {
  return canonical({
    candidate_ids: session.group.candidates.map((candidate) => candidate.id).sort(compareText),
    edge_tiers: [...session.edge_tiers],
    members: [...session.members],
    session_group_id: session.group.id,
  });
}

export interface IncrementalClusterTopology {
  readonly cluster_id: string;
  readonly workout_key: string;
  readonly topology_signature_json: string;
  readonly cluster_report_json: string;
  readonly session_group_ids: readonly string[];
}

export interface IncrementalClusterShape {
  readonly cluster_id: string;
  readonly workout_key: string;
  readonly topology_signature_json: string;
  readonly session_group_ids: readonly string[];
  readonly candidate_ids: readonly string[];
}

export async function buildIncrementalClusterShapes(
  dedup: DedupPlan,
  bricks: ReturnType<typeof planBrickAdjacency>,
  hashKey: ImportReportDeps["hashKey"],
): Promise<readonly IncrementalClusterShape[]> {
  const sessions = new Map(dedup.sessions.map((session) => [session.group.id, session]));
  const shapes: IncrementalClusterShape[] = [];
  for (const workout of bricks.workouts) {
    const orderedSessions = workout.session_group_ids
      .map((id) => present(sessions.get(id), "dedup session"))
      .sort((left, right) => {
        const [aStart, aId] = candidateStart(left),
          [bStart, bId] = candidateStart(right);
        return aStart - bStart || compareText(aId, bId);
      });
    const clusterId = present(workout.members[0], "cluster member");
    const workoutKey = await hashKey(["workout", clusterId]);
    const topology = {
      cluster_id: clusterId,
      edge_tiers: [...workout.edge_tiers],
      members: [...workout.members],
      sessions: orderedSessions.map((session, session_seq) => ({
        candidate_ids: session.group.candidates.map((candidate) => candidate.id).sort(compareText),
        edge_tiers: [...session.edge_tiers],
        members: [...session.members],
        session_group_id: session.group.id,
        session_seq,
      })),
      workout_key: workoutKey,
    };
    shapes.push({
      cluster_id: clusterId,
      workout_key: workoutKey,
      topology_signature_json: canonical(topology),
      session_group_ids: orderedSessions.map((session) => session.group.id),
      candidate_ids: orderedSessions
        .flatMap((session) => session.group.candidates.map((candidate) => candidate.id))
        .sort(compareText),
    });
  }
  return shapes.sort((a, b) => compareText(a.cluster_id, b.cluster_id));
}

export function buildIncrementalClusterTopologies(
  dedup: DedupPlan,
  bricks: ReturnType<typeof planBrickAdjacency>,
  clusterReports: readonly ClusterReport[],
): readonly IncrementalClusterTopology[] {
  const sessions = new Map(dedup.sessions.map((session) => [session.group.id, session]));
  const reports = new Map(clusterReports.map((report) => [report.cluster_id, report]));
  const result: IncrementalClusterTopology[] = [];
  for (const workout of bricks.workouts) {
    const orderedSessions = workout.session_group_ids
      .map((id) => present(sessions.get(id), "dedup session"))
      .sort((left, right) => {
        const [aStart, aId] = candidateStart(left),
          [bStart, bId] = candidateStart(right);
        return aStart - bStart || compareText(aId, bId);
      });
    const clusterId = present(workout.members[0], "cluster member");
    const report = reports.get(clusterId);
    if (report === undefined) continue;
    const topology = {
      cluster_id: clusterId,
      edge_tiers: [...workout.edge_tiers],
      members: [...workout.members],
      sessions: orderedSessions.map((session, session_seq) => ({
        candidate_ids: session.group.candidates.map((candidate) => candidate.id).sort(compareText),
        edge_tiers: [...session.edge_tiers],
        members: [...session.members],
        session_group_id: session.group.id,
        session_seq,
      })),
      workout_key: report.workout_key,
    };
    result.push({
      cluster_id: clusterId,
      workout_key: report.workout_key,
      topology_signature_json: canonical(topology),
      cluster_report_json: canonical(report),
      session_group_ids: orderedSessions.map((session) => session.group.id),
    });
  }
  return result.sort((a, b) => compareText(a.cluster_id, b.cluster_id));
}

export async function writeIncrementalCachesInTransaction(
  store: SqlStore,
  input: {
    readonly candidates: readonly Candidate[];
    readonly summaries: readonly DedupCandidateSummary[];
    readonly dedup: DedupPlan;
    readonly clusters: readonly IncrementalClusterTopology[];
  },
): Promise<void> {
  const candidateById = new Map(input.candidates.map((candidate) => [candidate.id, candidate]));
  const summaryById = new Map(input.summaries.map((summary) => [summary.candidate_id, summary]));
  for (const summary of [...input.summaries].sort((a, b) =>
    compareText(a.candidate_id, b.candidate_id),
  )) {
    const candidate = candidateById.get(summary.candidate_id);
    if (candidate === undefined) throw new Error("candidate cache identity is absent");
    const artifact = artifactIdentity(candidate);
    await store.run(
      `INSERT INTO ingest_candidate_index (
  candidate_id, artifact_kind, artifact_id, member_id, source_kind, source_session_seq,
  sport_family, is_transition, start_utc, duration_s, distance_m,
  file_id_manufacturer, file_id_serial, file_id_time_created_utc, candidate_summary_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        summary.candidate_id,
        artifact.kind,
        artifact.id,
        summary.member_id,
        summary.source_kind,
        summary.source_session_seq,
        summary.sport_family,
        summary.is_transition ? 1 : 0,
        summary.start_utc,
        summary.duration_s,
        summary.distance_m,
        summary.file_id_manufacturer,
        summary.file_id_serial,
        summary.file_id_time_created_utc,
        canonical(summary),
      ],
    );
  }
  for (const pair of dedupPairStates(input.dedup))
    await store.run(
      `INSERT INTO ingest_dedup_pair_state (
  candidate_a, candidate_b, edge_tier, threshold_near_miss_json, overlap_watchlist_json, confirm_queue_json
) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        pair.candidate_a,
        pair.candidate_b,
        pair.edge_tier,
        pair.threshold_near_miss === null ? null : canonical(pair.threshold_near_miss),
        pair.overlap_watchlist === null ? null : canonical(pair.overlap_watchlist),
        pair.confirm_queue === null ? null : canonical(pair.confirm_queue),
      ],
    );
  for (const session of input.dedup.sessions) {
    const candidateIds = session.group.candidates
      .map((candidate) => candidate.id)
      .sort(compareText);
    const summaries = candidateIds.map((id) => present(summaryById.get(id), "candidate summary"));
    await store.run(
      `INSERT INTO ingest_dedup_session_state (
  session_group_id, topology_signature_json, candidate_ids_json, summaries_json, members_json, edge_tiers_json
) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        session.group.id,
        sessionTopologySignature(session),
        canonical(candidateIds),
        canonical(summaries),
        canonical([...session.members]),
        canonical([...session.edge_tiers]),
      ],
    );
  }
  for (const cluster of input.clusters)
    await store.run(
      `INSERT INTO ingest_cluster_state (
  cluster_id, workout_key, topology_signature_json, cluster_report_json
) VALUES (?, ?, ?, ?)`,
      [
        cluster.cluster_id,
        cluster.workout_key,
        cluster.topology_signature_json,
        cluster.cluster_report_json,
      ],
    );
}
