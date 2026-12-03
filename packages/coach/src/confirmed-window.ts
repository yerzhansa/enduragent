import type {
  UpstreamActivityWindow,
  UpstreamActivityWindowResult,
} from "@enduragent/kernel/ingest";
import type { NodeImportRuntime } from "@enduragent/kernel-node/ingest";
import type { ActivityCheckFailure, ActivityPresence } from "@enduragent/sync-intervals-icu";

export interface ConfirmedUpstreamWindow extends UpstreamActivityWindowResult {
  readonly unconfirmed: readonly ActivityCheckFailure[];
  readonly unlanded: number;
}

export async function reconcileConfirmedWindow(
  node: Pick<
    NodeImportRuntime,
    "planUpstreamWindow" | "importBatchWithReport" | "reconcileUpstreamWindow"
  >,
  confirmActivities: (externalIds: readonly string[]) => Promise<readonly ActivityPresence[]>,
  window: UpstreamActivityWindow,
): Promise<ConfirmedUpstreamWindow> {
  const { missing } = await node.planUpstreamWindow(window);
  const answers = missing.length === 0 ? [] : await confirmActivities(missing);
  const landed = answers.flatMap((answer) =>
    answer.kind === "present" && answer.platform !== null ? [answer.platform] : [],
  );
  let unlanded = answers.filter(
    (answer) => answer.kind === "present" && answer.platform === null,
  ).length;
  if (landed.length > 0) {
    try {
      await node.importBatchWithReport({ files: [], platform_records: landed });
    } catch {
      unlanded += landed.length;
    }
  }
  const kept = answers.flatMap((answer) => (answer.kind === "deleted" ? [] : [answer.externalId]));
  const result = await node.reconcileUpstreamWindow({
    ...window,
    presentExternalIds: [...window.presentExternalIds, ...kept],
  });
  return {
    ...result,
    unconfirmed: answers.flatMap((answer) =>
      answer.kind === "unconfirmed" ? [answer.reason] : [],
    ),
    unlanded,
  };
}
