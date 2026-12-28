import { startRideRows } from "./activity-review/ride-rows-wiring";
import { startActivityReview } from "./activity-review/wiring";
import type { DesktopCoachClientProvider } from "./coach-client";
import type { useEnduragentStore } from "./state/store";
import { startCalendar } from "./calendar/wiring";

export function startCalendarPages(
  store: typeof useEnduragentStore,
  clients: DesktopCoachClientProvider,
): () => void {
  const disposeCalendar = startCalendar(store, clients);
  const disposeReview = startActivityReview(store, clients);
  const disposeRideRows = startRideRows(store, clients);
  return () => {
    disposeRideRows();
    disposeReview();
    disposeCalendar();
  };
}

export function refreshOpenCalendarPage(store: typeof useEnduragentStore): void {
  const state = store.getState();
  if (state.activeView === "calendar") state.calendarActions?.refreshAfterSync();
  if (state.activeView === "activity-review") state.activityReviewActions?.refresh();
}
