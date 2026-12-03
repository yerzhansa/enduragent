import {
  holdsRideState,
  importArtifactsWithReport,
  invertSessionCandidates,
  readSessionCandidates,
  settleRideStateInTransaction,
} from "./dedup-rekey.js";
import type { ImportBatch, ImportReport, ImportReportDeps } from "./import-report.js";
import { importArtifactsIncrementally } from "./incremental-rekey.js";

export async function importArtifactsSettlingRides(
  batch: ImportBatch,
  deps: ImportReportDeps,
  path: "full" | "incremental",
): Promise<ImportReport> {
  const run = (runDeps: ImportReportDeps) =>
    path === "full"
      ? importArtifactsWithReport(batch, runDeps)
      : importArtifactsIncrementally(batch, runDeps);
  if (!(await holdsRideState(deps.store))) return run(deps);
  const before = await readSessionCandidates(deps.store, deps.hashKey);
  const finalize = deps.finalizeBatchInTransaction;
  const settling: ImportReportDeps = {
    ...deps,
    finalizeBatchInTransaction: async (store, result) => {
      const after = invertSessionCandidates(await readSessionCandidates(store, deps.hashKey));
      await settleRideStateInTransaction(store, before, after);
      await finalize?.(store, result);
    },
  };
  return run(settling);
}
