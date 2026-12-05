import { askCoach, startActivityReview } from "./activity-review/wiring";
import { createCoachCardActions, startTimelineRefresh } from "./chat/coach-card-actions";
import type { ChatController } from "./chat/controller-helpers";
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

export function startCoachCards(
  store: typeof useEnduragentStore,
  chat: Pick<ChatController, "timeline" | "applyPlanChange">,
): () => void {
  store.getState().bindCoachCardActions(
    createCoachCardActions({
      answer: (request) => window.enduragentAuth.answerCoachCard(request),
      refreshTimeline: () => chat.timeline.loadNewer(),
      cancelPlanChange: () => chat.applyPlanChange("cancel"),
      openRide: (activityId) => store.getState().activityReviewActions?.openRide(activityId),
      askCoach: (draft) => askCoach(store, draft),
      openCalendarWeek: (dateKey) => {
        store.getState().setActiveView("calendar");
        if (store.getState().activeView === "calendar")
          store.getState().calendarActions?.showWeekOf(dateKey);
      },
      signInAgain: () => store.getState().requestIntervalsSignIn(),
      syncNow: () => store.getState().syncActions?.request("pointer"),
    }),
  );
  const stopPolling = startTimelineRefresh({
    refresh: () => chat.timeline.loadNewer(),
    chatOnScreen: () => store.getState().activeView === "chat",
  });
  const stopFollowing = store.subscribe((state, previous) => {
    if (state.activeView === "chat" && previous.activeView !== "chat")
      void chat.timeline.loadNewer();
  });
  return () => {
    stopFollowing();
    stopPolling();
    store.getState().bindCoachCardActions(null);
  };
}
