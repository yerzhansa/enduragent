import { createTrainingCoverageRepository, type SqlStore } from "@enduragent/kernel/store";

const DAY_MS = 24 * 60 * 60 * 1_000;
const CAPTURE_WINDOW_DAYS = 84;

type SyncStore = Pick<SqlStore, "get"> & {
  transaction<T>(work: () => Promise<T>): Promise<T>;
};

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export async function recordSuccessfulIntervalsSync(store: SyncStore, atMs: number): Promise<void> {
  const committedEpochSeconds = Math.floor(atMs / 1_000);
  await store.transaction(() =>
    createTrainingCoverageRepository().appendCommitInTransaction(store, {
      source: "intervals-icu",
      lane: "activities",
      authorityKind: "reference-capture",
      authorityId: `synthetic-capture-${committedEpochSeconds}`,
      calendarTimeZone: "UTC",
      coveredOldest: isoDay(atMs - CAPTURE_WINDOW_DAYS * DAY_MS),
      coveredNewest: isoDay(atMs - DAY_MS),
      committedEpochSeconds,
      gaps: { datedLocalDates: [], undatedCount: 0 },
    }),
  );
}
