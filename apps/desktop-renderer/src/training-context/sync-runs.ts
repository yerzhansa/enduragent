import type { SyncAskedFrom } from "./sync-asked-from";

export type SyncTrigger = SyncAskedFrom | "auto";

export interface FinishedSyncRun {
  readonly trigger: SyncTrigger;
  readonly synced: boolean;
}

const listeners = new Set<(run: FinishedSyncRun) => void>();

export function onSyncRunFinished(listener: (run: FinishedSyncRun) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function syncRunFinished(run: FinishedSyncRun): void {
  for (const listener of listeners) listener(run);
}
