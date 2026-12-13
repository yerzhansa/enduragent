import type { PlanCalendarRideDecision } from "@enduragent/coach-contract";
import type { DesktopCoachClientProvider } from "../coach-client";
import { localTodayDateKey } from "../calendar/dates";
import { planChangePendingCheck, planChangePendingInLibrary } from "../plan/plan-change-view";
import { setManualSyncFocusTarget } from "../state/manual-sync-focus";
import { setupReady } from "../state/onboarding-slice";
import type { EnduragentState, useEnduragentStore } from "../state/store";
import { createActivityReviewController } from "./controller";
import { createFtpController, ftpHistorySignature } from "./ftp-controller";
import { createRideDetailController, readingLaps } from "./ride-detail-controller";
import { createRideReviewController } from "./review-controller";
import { selectedRide } from "./rides";

const POLL_MS = 1_500;
const WAITING_READ_MS = 60_000;

function shownRideId(state: EnduragentState): string | null {
  if (state.activeView !== "activity-review" || state.activityReview.kind !== "ready") return null;
  return (
    selectedRide(state.activityReview.read, state.activityReview.selectedId)?.activityId ?? null
  );
}

export function askCoach(store: typeof useEnduragentStore, draft: string): void {
  const state = store.getState();
  if (
    (state.planChange.textRouting || planChangePendingInLibrary(state.planLibrary.value)) &&
    !state.planChange.busy &&
    planChangePendingCheck(state.planChange, state.planLibrary.value) === null
  ) {
    state.chatActions?.closePlanChange();
  }
  store.getState().requestComposerPrefill(draft);
  store.getState().setActiveView("chat");
}

export function startActivityReview(
  store: typeof useEnduragentStore,
  clients: DesktopCoachClientProvider,
): () => void {
  const controller = createActivityReviewController({
    read: async (range) =>
      (await clients.getClient()).call("plan.calendar", { action: "rides", ...range }),
    decide: async (request) =>
      (await clients.getClient()).call("plan.calendar", { action: "decide-ride", ...request }),
    localTodayDateKey: () => localTodayDateKey(),
    publish: (next) => store.getState().setActivityReview(next),
  });
  const review = createRideReviewController({
    read: async (activityId) =>
      (await clients.getClient()).call("plan.calendar", { action: "read-review", activityId }),
    write: async (request) =>
      (await clients.getClient()).call("plan.calendar", { action: "write-verdict", ...request }),
    saveNote: async (request) =>
      (await clients.getClient()).call("plan.calendar", { action: "save-note", ...request }),
    check: async (activityId) =>
      (await clients.getClient()).call("plan.calendar", { action: "check-file", activityId }),
    later: (run) => {
      const timer = setTimeout(run, POLL_MS);
      return () => clearTimeout(timer);
    },
    whileWaiting: (run) => {
      const timer = setTimeout(run, WAITING_READ_MS);
      return () => clearTimeout(timer);
    },
    publish: (next) => {
      store.getState().setRideReview(next);
      const waiting = next.kind === "ready" && next.review.blocked === "waiting-for-file";
      const fileLanded = waitedForFile && !waiting && next.kind === "ready";
      waitedForFile = waiting;
      if (!fileLanded) return;
      void detail.refresh();
      void ftp.load();
    },
  });
  let waitedForFile = false;
  let lapsReadingFor: string | null = null;
  const detail = createRideDetailController({
    read: async (request) =>
      (await clients.getClient()).call("plan.calendar", { action: "ride-plan-detail", ...request }),
    later: (run) => {
      const timer = setTimeout(run, POLL_MS);
      return () => clearTimeout(timer);
    },
    publish: (next) => {
      store.getState().setRideDetail(next);
      const reading = next.kind === "ready" && readingLaps(next.detail) ? next.activityId : null;
      const lapsLanded =
        next.kind === "ready" && reading === null && lapsReadingFor === next.activityId;
      lapsReadingFor = reading;
      if (!lapsLanded) return;
      void review.refresh();
      void ftp.load();
    },
  });
  const refreshRides = (): void => {
    void controller.refresh();
    void detail.refresh();
  };
  let lastFtpHistory: string | null = null;
  const ftp = createFtpController({
    read: async () => (await clients.getClient()).call("plan.calendar", { action: "ftp" }),
    answer: async (request) =>
      (await clients.getClient()).call("plan.calendar", { action: "ftp-answer", ...request }),
    publish: (next) => {
      store.getState().setFtpPanel(next);
      if (next.kind === "ready") {
        const signature = ftpHistorySignature(next.read);
        const changed = lastFtpHistory !== null && lastFtpHistory !== signature;
        lastFtpHistory = signature;
        if (changed && next.notice !== "written") refreshRides();
      }
    },
    written: () => {
      refreshRides();
      store.getState().syncActions?.refreshQuietly();
    },
  });
  store.getState().bindFtpActions({
    open: () => ftp.open(),
    close: () => ftp.close(),
    answer: (answer) => void ftp.answer(answer),
    planTest: (request) => {
      ftp.close();
      askCoach(store, request);
    },
  });
  const decide = (decision: PlanCalendarRideDecision): void => {
    void controller.decide(decision).then(() => {
      void review.refresh();
      void detail.reopen();
      void ftp.load();
    });
  };
  let opening: string | null = null;
  store.getState().bindActivityReviewActions({
    openRide: (activityId) => {
      if (store.getState().activeView === "activity-review") {
        controller.select(activityId);
        return;
      }
      opening = activityId;
      store.getState().setActiveView("activity-review");
      opening = null;
    },
    refresh: () => {
      refreshRides();
      void review.refresh();
      void ftp.load();
    },
    select: (activityId) => controller.select(activityId),
    change: () => controller.change(),
    otherDay: () => controller.otherDay(),
    closeChoices: () => controller.closeChoices(),
    confirm: (planWorkoutId) => decide({ kind: "confirm", planWorkoutId }),
    extra: () => decide({ kind: "extra" }),
    rematch: (planWorkoutId) => decide({ kind: "rematch", planWorkoutId }),
    showInCalendar: (dateKey) => {
      store.getState().setActiveView("calendar");
      store.getState().calendarActions?.showWeekOf(dateKey);
    },
    writeAgain: () => void review.writeAgain(),
    saveNote: (text) => void review.saveNote(text),
    askCoach: (draft) => askCoach(store, draft),
    checkNow: () => {
      setManualSyncFocusTarget(null);
      store.getState().syncActions?.request("pointer");
      void review.check();
    },
  });
  let shown: string | null = null;
  const dispose = store.subscribe((state, previous) => {
    const entered =
      state.activeView === "activity-review" && previous.activeView !== "activity-review";
    if (
      entered ||
      (state.activeView !== previous.activeView && previous.activeView === "activity-review")
    ) {
      ftp.close();
    }
    if (entered) {
      void controller.open(opening);
      void ftp.load();
    }
    const next = shownRideId(store.getState());
    if (next === shown) {
      if (shown !== null && setupReady(state) && !setupReady(previous)) void review.refresh();
      return;
    }
    shown = next;
    void review.show(next);
    void detail.show(next);
  });
  return () => {
    dispose();
    review.dispose();
    detail.dispose();
    store.getState().bindActivityReviewActions(null);
    store.getState().bindFtpActions(null);
  };
}
