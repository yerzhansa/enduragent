import type { DedupConfirmationRow } from "../store/ports.js";
import { planBrickAdjacency, type SportSettingInput } from "./brick-adjacency.js";
import type { Candidate } from "./canonical-pick.js";
import { planDedup, type DedupCandidateSummary, type DedupPlan } from "./dedup.js";
import type {
  ClusterReport,
  ImportReportDeps,
  PlannedCluster,
  PlannedLogicalSession,
  PreparedRepairEvent,
} from "./import-report.js";
import {
  buildIncrementalClusterTopologies,
  candidateStart,
  type IncrementalClusterTopology,
} from "./incremental-cache.js";

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} is absent`);
  return value;
}

function repairEventsForSession(
  pick: ReturnType<ImportReportDeps["canonicalPick"]>,
  eventsByCandidate: ReadonlyMap<string, readonly PreparedRepairEvent[]>,
): PreparedRepairEvent[] {
  const result: PreparedRepairEvent[] = [];
  for (const winner of pick.winners) {
    if (!winner.concern.startsWith("stream:")) continue;
    const channel = winner.concern.slice(7);
    for (const event of eventsByCandidate.get(winner.candidateId) ?? [])
      if (event.channel === channel) result.push(event);
  }
  return result.sort((a, b) => compareText(a.channel, b.channel) || compareText(a.fixer, b.fixer));
}

export interface ClusterPlanningResult {
  readonly dedup: DedupPlan;
  readonly bricks: ReturnType<typeof planBrickAdjacency>;
  readonly planned: readonly PlannedCluster[];
  readonly clusterReports: readonly ClusterReport[];
  readonly finalKeyByCandidate: ReadonlyMap<
    string,
    { readonly workout: string; readonly session: string }
  >;
  readonly incrementalClusters: readonly IncrementalClusterTopology[];
}

export async function planClusters(
  input: {
    readonly candidates: readonly Candidate[];
    readonly summaries: readonly DedupCandidateSummary[];
    readonly confirmations: readonly DedupConfirmationRow[];
    readonly settings: readonly SportSettingInput[];
    readonly eventsByCandidate: ReadonlyMap<string, readonly PreparedRepairEvent[]>;
    readonly materializeClusterIds?: ReadonlySet<string>;
    readonly dedup?: DedupPlan;
  },
  deps: Pick<ImportReportDeps, "hashKey" | "canonicalPick">,
): Promise<ClusterPlanningResult> {
  const dedup = input.dedup ?? planDedup(input.candidates, input.summaries, input.confirmations);
  const bricks = planBrickAdjacency(dedup, input.settings);
  const sessionById = new Map(dedup.sessions.map((session) => [session.group.id, session]));
  const planned: PlannedCluster[] = [];
  const clusterReports: ClusterReport[] = [];
  const finalKeyByCandidate = new Map<string, { workout: string; session: string }>();
  for (const workout of bricks.workouts) {
    const sessions = workout.session_group_ids
      .map((id) => present(sessionById.get(id), "dedup session"))
      .sort((left, right) => {
        const [aStart, aId] = candidateStart(left),
          [bStart, bId] = candidateStart(right);
        return aStart - bStart || compareText(aId, bId);
      });
    const clusterId = present(workout.members[0], "cluster member");
    if (input.materializeClusterIds !== undefined && !input.materializeClusterIds.has(clusterId))
      continue;
    const workoutKey = await deps.hashKey(["workout", clusterId]);
    const plannedSessions: PlannedLogicalSession[] = [];
    const canonicalSources: ClusterReport["canonical_sources"][number][] = [];
    for (let index = 0; index < sessions.length; index += 1) {
      const session = present(sessions[index], "planned session"),
        pick = deps.canonicalPick(session.group);
      if (pick.materialization.status !== "ready")
        throw new Error("logical session is not materializable");
      const sessionKey = await deps.hashKey(["session", workoutKey, index]);
      for (const candidate of session.group.candidates)
        finalKeyByCandidate.set(candidate.id, { workout: workoutKey, session: sessionKey });
      for (const winner of pick.winners)
        canonicalSources.push({
          concern: `${index}:${winner.concern}`,
          candidate_id: winner.candidateId,
          rank: winner.rank,
        });
      plannedSessions.push({
        session_seq: index,
        group: session.group,
        pick,
        repair_events: repairEventsForSession(pick, input.eventsByCandidate),
      });
    }
    planned.push({ cluster_id: clusterId, workout_key: workoutKey, sessions: plannedSessions });
    clusterReports.push({
      cluster_id: clusterId,
      workout_key: workoutKey,
      members: workout.members,
      edge_tiers: workout.edge_tiers,
      canonical_sources: canonicalSources.sort(
        (a, b) => compareText(a.concern, b.concern) || compareText(a.candidate_id, b.candidate_id),
      ),
    });
  }
  planned.sort((a, b) => compareText(a.cluster_id, b.cluster_id));
  clusterReports.sort((a, b) => compareText(a.cluster_id, b.cluster_id));
  return {
    dedup,
    bricks,
    planned,
    clusterReports,
    finalKeyByCandidate,
    incrementalClusters: buildIncrementalClusterTopologies(dedup, bricks, clusterReports),
  };
}
