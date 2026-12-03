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
  const planCreation = store.getState().chat.planCreation;
  if (
    planCreation?.openQuestion?.kind === "ftp-question" ||
    planCreation?.answeredSummaries.some((summary) => summary.answerKey === "ftp") === true
  ) {
    refresh();
  }
}

export function refreshOpenCalendarPage(store: typeof useEnduragentStore): void {
  const state = store.getState();
  if (state.activeView === "calendar") state.calendarActions?.refreshAfterSync();
  if (state.activeView === "activity-review") state.activityReviewActions?.refresh();
}
