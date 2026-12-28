import type { DesktopCoachClientProvider } from "../coach-client";
import type { EnduragentState, useEnduragentStore } from "../state/store";
import { createRideRowsController } from "./ride-rows-controller";
import { shownRideId } from "./wiring";

function waitingForFile(state: EnduragentState): boolean {
  return (
    state.rideReview.kind === "ready" && state.rideReview.review.blocked === "waiting-for-file"
  );
}

function ridesReadAgain(state: EnduragentState, previous: EnduragentState): boolean {
  return (
    state.activityReview.kind === "ready" &&
    previous.activityReview.kind === "ready" &&
    state.activityReview.read !== previous.activityReview.read
  );
}

export function startRideRows(
  store: typeof useEnduragentStore,
  clients: DesktopCoachClientProvider,
): () => void {
  const rows = createRideRowsController({
    read: async (activityId) =>
      (await clients.getClient()).call("plan.calendar", { action: "ride-rows", activityId }),
    publish: (next) => store.getState().setRideRows(next),
  });
  store.getState().bindRetryRideRows(() => void rows.retry());
  let shown: string | null = null;
  const dispose = store.subscribe((state, previous) => {
    const next = shownRideId(store.getState());
    if (next !== shown) {
      shown = next;
      void rows.show(next);
      return;
    }
    if (shown === null) return;
    const fileLanded =
      waitingForFile(previous) && state.rideReview.kind === "ready" && !waitingForFile(state);
    if (fileLanded || ridesReadAgain(state, previous)) void rows.refresh();
  });
  return () => {
    dispose();
    rows.dispose();
    store.getState().bindRetryRideRows(null);
  };
}
