export type SyncAskedFrom = "sidebar" | "coach-card" | "activity-review";

let from: SyncAskedFrom = "sidebar";

export function askSyncFrom(place: SyncAskedFrom, ask: () => void): void {
  const before = from;
  from = place;
  try {
    ask();
  } finally {
    from = before;
  }
}

export function syncAskedFrom(): SyncAskedFrom {
  return from;
}
