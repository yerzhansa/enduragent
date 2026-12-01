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
  return () => {
    disposeReview();
    disposeCalendar();
  };
}

export function refreshOpenFtpQuestion(
  store: typeof useEnduragentStore,
  refresh: () => void,
): void {
  if (store.getState().chat.planCreation?.openQuestion?.kind === "ftp-question") refresh();
}

export function refreshOpenCalendarPage(store: typeof useEnduragentStore): void {
  const state = store.getState();
  if (state.activeView === "calendar") state.calendarActions?.refreshAfterSync();
  if (state.activeView === "activity-review") state.activityReviewActions?.refresh();
}
