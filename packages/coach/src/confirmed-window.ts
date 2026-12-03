import type { UpstreamActivityList, UpstreamActivityWindowResult } from "@enduragent/kernel/ingest";
import type { NodeImportRuntime } from "@enduragent/kernel-node/ingest";
import type { ActivityCheckFailure, ActivityPresence } from "@enduragent/sync-intervals-icu";

export const MAX_ACTIVITY_CHECKS = 8;

export interface ReconciledUpstreamWindow extends UpstreamActivityWindowResult {
  readonly kind: "reconciled";
  readonly deferred: number;
  readonly unconfirmed: readonly ActivityCheckFailure[];
  readonly unlanded: number;
}

export interface FailedUpstreamWindow {
  readonly kind: "failed";
  readonly reason: string;
}

export type ConfirmedUpstreamWindow = ReconciledUpstreamWindow | FailedUpstreamWindow;

export interface UpstreamCaptureWindow extends UpstreamActivityList {
  readonly retiredAtMs: number;
}

function rotationStart(retiredAtMs: number, size: number): number {
  let mixed = Math.floor(retiredAtMs / 1_000) >>> 0;
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x45d9f3b);
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x45d9f3b);
  return ((mixed ^ (mixed >>> 16)) >>> 0) % size;
}

export function activityChecks(missing: readonly string[], retiredAtMs: number): string[] {
  if (missing.length === 0) return [];
  const start = rotationStart(retiredAtMs, missing.length);
  return [...missing.slice(start), ...missing.slice(0, start)].slice(0, MAX_ACTIVITY_CHECKS);
}

async function landPresentRides(
  node: Pick<NodeImportRuntime, "importBatchWithReport">,
  answers: readonly ActivityPresence[],
): Promise<number> {
  const landed = answers.flatMap((answer) =>
    answer.kind === "present" && answer.platform !== null ? [answer.platform] : [],
  );
  const unlanded = answers.filter(
    (answer) => answer.kind === "present" && answer.platform === null,
  ).length;
  if (landed.length === 0) return unlanded;
  try {
    await node.importBatchWithReport({ files: [], platform_records: landed });
    return unlanded;
  } catch {
    return unlanded + landed.length;
  }
}

export async function reconcileConfirmedWindow(
  node: Pick<
    NodeImportRuntime,
    "missingFromUpstreamList" | "importBatchWithReport" | "reconcileUpstreamWindow"
  >,
  confirmActivities: (externalIds: readonly string[]) => Promise<readonly ActivityPresence[]>,
  window: UpstreamCaptureWindow,
): Promise<ConfirmedUpstreamWindow> {
  try {
    const missing = await node.missingFromUpstreamList(window);
    const checks = activityChecks(missing, window.retiredAtMs);
    const answers = checks.length === 0 ? [] : await confirmActivities(checks);
    const unlanded = await landPresentRides(node, answers);
    const deletedExternalIds = answers.flatMap((answer) =>
      answer.kind === "deleted" ? [answer.externalId] : [],
    );
    const result = await node.reconcileUpstreamWindow({ ...window, deletedExternalIds });
    return {
      kind: "reconciled",
      ...result,
      deferred: missing.length - checks.length,
      unconfirmed: answers.flatMap((answer) =>
        answer.kind === "unconfirmed" ? [answer.reason] : [],
      ),
      unlanded,
    };
  } catch (error) {
    return { kind: "failed", reason: error instanceof Error ? error.name : "unknown" };
  }
}
