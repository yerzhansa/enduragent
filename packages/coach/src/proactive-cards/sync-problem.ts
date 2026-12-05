import { SYNC_PROBLEM_CARD_PREFIX, syncProblemCardId } from "@enduragent/coach-contract";
import { createPlanWorkoutMatchRepository } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import type { CoachCards } from "../coach-timeline/cards.js";

export const SYNC_PROBLEM_STALE_MS = 24 * 60 * 60_000;

export interface SyncProblemDeps {
  readonly store: SqlStore;
  readonly cards: CoachCards;
  readonly now: () => number;
  readonly credentialRejected: () => boolean;
}

export interface SyncProblems {
  failed(): Promise<void>;
  succeeded(): Promise<void>;
}

export function createSyncProblems(deps: SyncProblemDeps): SyncProblems {
  return {
    async failed() {
      if ((await deps.cards.openCard(SYNC_PROBLEM_CARD_PREFIX)) !== null) return;
      const rejected = deps.credentialRejected();
      const { lastSuccessfulSyncAtMs } = await createPlanWorkoutMatchRepository(
        deps.store,
      ).readSyncStatus();
      const now = deps.now();
      const stale =
        lastSuccessfulSyncAtMs !== null && now - lastSuccessfulSyncAtMs > SYNC_PROBLEM_STALE_MS;
      if (!rejected && !stale) return;
      await deps.cards.post(syncProblemCardId(now), {
        cardType: "sync-problem",
        cause: rejected ? "sign-in-rejected" : "not-syncing",
        lastGoodSyncAt:
          lastSuccessfulSyncAtMs === null ? null : new Date(lastSuccessfulSyncAtMs).toISOString(),
      });
    },
    async succeeded() {
      const open = await deps.cards.openCard(SYNC_PROBLEM_CARD_PREFIX);
      if (open !== null) await deps.cards.resolve(open, { answer: "synced-again" });
    },
  };
}
