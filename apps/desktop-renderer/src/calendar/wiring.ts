import type { DesktopCoachClientProvider } from "../coach-client";
import { rendererPlatformProjection } from "../platform-copy";
import type { useEnduragentStore } from "../state/store";
import { recordUsage } from "../usage-events/record";
import { opensCalendarAfterActivate } from "./approval";
import { createApproveController, SENDING_POLL_MS } from "./approve-controller";
import { createChangeController, type ChangeSheetState } from "./change-controller";
import { createCleanupController } from "./cleanup-controller";
import { createDetailsController, detailsEnding } from "./details-controller";
import { startLifeHappened } from "./life-happened-wiring";
import { createMoveController } from "./move-controller";
import { createCalendarController } from "./controller";
import { createCalendarSettingsController } from "./settings-controller";
import { createCustomWorkoutController, heldWorkout } from "./custom-workout-controller";
import { localTodayDateKey } from "./dates";
import {
  createWorkoutNoteController,
  withWorkoutNote,
  WORKOUT_NOTE_SAVE_DELAY_MS,
} from "./note-controller";
import { createWorkoutCardController } from "./workout-card-controller";
import { createWorkoutOpener } from "./workout-opener";

function chatSending(state: ReturnType<typeof useEnduragentStore.getState>): boolean {
  return state.coachChat.state?.workout?.state.kind === "sending";
}

function changeShows(state: ChangeSheetState, planWorkoutId: string): boolean {
  switch (state.kind) {
    case "closed":
      return false;
    case "loading":
    case "unavailable":
      return state.planWorkoutId === planWorkoutId;
    default:
      return state.detail.planWorkoutId === planWorkoutId;
  }
}

function sheetOpened(
  state: ReturnType<typeof useEnduragentStore.getState>,
  previous: ReturnType<typeof useEnduragentStore.getState>,
): boolean {
  const custom = state.calendarCustomWorkout;
  const before = previous.calendarCustomWorkout;
  if (custom.kind === "open" && (before.kind !== "open" || before.eventId !== custom.eventId))
    return true;
  return (["calendarWorkout", "calendarDetails", "calendarChange", "calendarMove"] as const).some(
    (sheet) => previous[sheet].kind === "closed" && state[sheet].kind !== "closed",
  );
}

export function startCalendar(
  store: typeof useEnduragentStore,
  clients: DesktopCoachClientProvider,
): () => void {
  const controller = createCalendarController({
    read: async (request) =>
      (await clients.getClient()).call("plan.calendar", { action: "read", ...request }),
    readCustom: async (days) =>
      (await clients.getClient()).call("custom_workouts", { action: "read", ...days }),
    firstDayOfWeek: () => rendererPlatformProjection().firstDayOfWeek,
    localTodayDateKey: () => localTodayDateKey(),
    publish: (next) => {
      store.getState().setCalendar(next);
      if (next.kind === "ready") {
        approve.observe(next.read, next.refresh);
        cleanup.observe(next.read, next.refresh);
        lifeHappened.observe(next.read);
      }
      opener.observe(next);
    },
  });
  const lifeHappened = startLifeHappened(store, clients, () => controller.refresh());
  const sendAgain = async () =>
    (await clients.getClient()).call("plan.calendar", { action: "send-again" });
  const later = (run: () => void) => {
    const timer = setTimeout(run, SENDING_POLL_MS);
    return () => clearTimeout(timer);
  };
  const cleanup = createCleanupController({
    sendAgain,
    refresh: () => void controller.refresh(),
    later: (delayMs, run) => {
      const timer = setTimeout(run, delayMs);
      return () => clearTimeout(timer);
    },
    publish: (next) => store.getState().setCalendarCleanup(next),
  });
  const approve = createApproveController({
    approve: async ({ planId, scope, ticked, ftp }) =>
      (await clients.getClient()).call("plan.calendar", {
        action: "approve-weeks",
        planId,
        scope,
        ticked: [...ticked],
        ...(ftp === undefined ? {} : { ftp }),
      }),
    readStartFtp: async (planId) =>
      (await clients.getClient()).call("plan.calendar", { action: "read-start-ftp", planId }),
    sendAgain,
    leftRemoval: () => cleanup.keepShowing(),
    libraryChanged: () => void store.getState().planLibraryActions?.refresh(),
    refresh: () => void controller.refresh(),
    later,
    publish: (next) => store.getState().setCalendarApproval(next),
  });
  store.getState().bindCalendarCleanupActions({
    retry: () => void cleanup.retry(),
    windowShown: (visible) => cleanup.windowShown(visible),
  });
  const settings = createCalendarSettingsController({
    readSettings: async () =>
      (await clients.getClient()).call("plan.calendar", { action: "read-settings" }),
    saveSettings: async (weekDelivery) =>
      (await clients.getClient()).call("plan.calendar", { action: "save-settings", weekDelivery }),
    readStartAtLogin: () => window.enduragentAuth.readStartAtLogin(),
    setStartAtLogin: (enabled) => window.enduragentAuth.setStartAtLogin(enabled),
    publish: (next) => store.getState().setCalendarSettings(next),
  });
  store.getState().bindCalendarApproveActions({
    open: (scope) => {
      opener.cancel();
      approve.open(scope);
    },
    setRemoveChanges: (remove) => approve.setRemoveChanges(remove),
    approve: () => void approve.approve(),
    notNow: () => approve.notNow(),
    retry: () => void approve.retry(),
    sendByFeel: () => void approve.sendByFeel(),
    connect: () => store.getState().setActiveView("settings"),
  });
  const change = createChangeController({
    call: async (request) => (await clients.getClient()).call("plan.calendar", request),
    refresh: () => void controller.refresh(),
    planChanged: () => void store.getState().planLibraryActions?.refresh(),
    publish: (next) => store.getState().setCalendarChange(next),
  });
  store.getState().bindCalendarChangeActions({
    open: (planId, planWorkoutId) => {
      opener.cancel();
      if (!changeShows(store.getState().calendarChange, planWorkoutId)) {
        recordUsage({ name: "workout_opened", properties: { kind: "changed" } });
      }
      void change.open(planId, planWorkoutId);
    },
    keep: () => void change.keep(),
    putBack: () => void change.putBack(),
    close: () => change.close(),
  });
  const move = createMoveController({
    call: async (request) => (await clients.getClient()).call("plan.calendar", request),
    refresh: () => void controller.refresh(),
    publish: (next) => store.getState().setCalendarMove(next),
  });
  store.getState().bindCalendarMoveActions({
    request: (planId, workoutId, toDateKey, swap) => {
      opener.cancel();
      move.request(planId, workoutId, toDateKey, swap);
    },
    setSwap: (swap) => move.setSwap(swap),
    confirm: (canSwap) => void move.confirm(canSwap),
    cancel: () => move.cancel(),
  });
  const details = createDetailsController({
    call: async (request) => (await clients.getClient()).call("plan.calendar", request),
    closePlan: async (request) => (await clients.getClient()).call("plan.close", request),
    newCommandId: () => globalThis.crypto.randomUUID(),
    ended: () => {
      void controller.refresh();
      void store.getState().planLibraryActions?.refresh();
    },
    publish: (next) => store.getState().setCalendarDetails(next),
  });
  store.getState().bindCalendarDetailsActions({
    open: (planId) => {
      opener.cancel();
      void details.open(planId);
    },
    close: () => details.close(),
    startEnd: () => details.startEnd(),
    setRemoveChanges: (remove) => details.setRemoveChanges(remove),
    cancelEnd: () => details.cancelEnd(),
    confirmEnd: () => void details.confirmEnd(),
    replace: () => {
      if (detailsEnding(store.getState().calendarDetails)) return;
      details.close();
      recordUsage({ name: "plan_replace_started" });
      store.getState().setActiveView("chat");
      store.getState().coachChatActions?.startPlanCreation();
    },
  });
  const workout = createWorkoutCardController({
    prefillComposer: (text) => store.getState().requestComposerPrefill(text),
    openChangeInChat: () => {
      const library = store.getState().planLibraryActions;
      if (library === null) store.getState().setActiveView("chat");
      else library.changeInChat();
    },
    publish: (next) => store.getState().setCalendarWorkout(next),
  });
  const note = createWorkoutNoteController({
    save: async (request) =>
      (await clients.getClient()).call("plan.calendar", {
        action: "save-workout-note",
        ...request,
      }),
    saved: (saved) => controller.update((read) => withWorkoutNote(read, saved)),
    refresh: () => void controller.refresh(),
    later: (run) => {
      const timer = setTimeout(run, WORKOUT_NOTE_SAVE_DELAY_MS);
      return () => clearTimeout(timer);
    },
    publish: (next) => store.getState().setCalendarWorkoutNote(next),
  });
  store.getState().bindCalendarWorkoutNoteActions({
    type: (planId, workoutId, text) => note.type(planId, workoutId, text),
    blur: () => note.blur(),
    retry: () => note.retry(),
    flush: () => note.flush(),
  });
  const custom = createCustomWorkoutController({
    call: async (request) => (await clients.getClient()).call("custom_workouts", request),
    find: (eventId) => {
      const shown = store.getState().calendar;
      return shown.kind === "ready" && shown.custom !== undefined && shown.custom.kind !== "loading"
        ? shown.custom.workouts.find((workout) => workout.eventId === eventId)
        : undefined;
    },
    customSeq: () => controller.customSeq(),
    opened: (workout, seenSeq) => controller.opened(workout, seenSeq),
    refresh: () => void controller.refresh(),
    askInChat: (draft) => {
      store.getState().requestComposerPrefill(draft);
      store.getState().setActiveView("chat");
    },
    publish: (next) => store.getState().setCalendarCustomWorkout(next),
  });
  store.getState().bindCalendarCustomWorkoutActions({
    showInCalendar: (date, name) => {
      const dateKey = Number(date.replaceAll("-", ""));
      const cleared = clearSheets();
      const held = heldWorkout(store.getState().calendarCustomWorkout) !== undefined;
      store.getState().setCalendarCustomMark(!cleared && held ? { name, dateKey } : null);
      opener.request({ customName: name, dateKey, show: cleared ? "sheet" : "week" });
      if (store.getState().activeView === "calendar") void controller.refresh();
      else store.getState().setActiveView("calendar");
    },
    open: (eventId) => {
      opener.cancel();
      custom.close();
      if (clearSheets()) custom.open(eventId);
    },
    close: () => custom.close(),
    keep: () => custom.keep(),
    restore: () => custom.restore(),
    startRemove: () => custom.startRemove(),
    cancelRemove: () => custom.cancelRemove(),
    confirmRemove: () => custom.confirmRemove(),
    askCoach: (draft) => custom.askCoach(draft),
  });
  store.getState().bindCalendarWorkoutActions({
    open: (planId, workoutId) => {
      opener.cancel();
      custom.close();
      note.sheetOpen(workoutId);
      const shown = store.getState().calendarWorkout;
      if (shown.kind !== "open" || shown.workoutId !== workoutId) {
        recordUsage({ name: "workout_opened", properties: { kind: "planned" } });
      }
      workout.open(planId, workoutId);
    },
    close: () => {
      note.sheetOpen(null);
      workout.close();
    },
    askCoach: (draft) => {
      note.sheetOpen(null);
      workout.askCoach(draft);
    },
  });
  const opener = createWorkoutOpener({
    showWeekOf: (dateKey) => void controller.showWeekOf(dateKey),
    openCard: (planId, planWorkoutId) => {
      note.sheetOpen(planWorkoutId);
      workout.open(planId, planWorkoutId);
    },
    openChange: (planId, planWorkoutId) => void change.open(planId, planWorkoutId),
    openCustom: (eventId) => custom.open(eventId),
  });
  const clearSheets = (keep: "details" | null = null): boolean => {
    if (heldWorkout(store.getState().calendarCustomWorkout) !== undefined) return false;
    note.sheetOpen(null);
    workout.close();
    custom.close();
    const state = store.getState();
    if (
      state.calendarChange.kind === "working" ||
      state.calendarMove.kind === "moving" ||
      detailsEnding(state.calendarDetails)
    ) {
      return false;
    }
    if (keep !== "details") details.close();
    change.close();
    move.cancel();
    return true;
  };
  const unmark = (): void => store.getState().setCalendarCustomMark(null);
  const clearFor = (keep: "details" | null): boolean => {
    opener.cancel();
    return clearSheets(keep);
  };
  store.getState().bindCalendarSettingsActions({
    load: () => void settings.load(),
    setWeekDelivery: (value) => void settings.setWeekDelivery(value),
    setStartAtLogin: (enabled) => void settings.setStartAtLogin(enabled),
  });
  store.getState().bindCalendarActions({
    refresh: () => void controller.refresh(),
    refreshAfterSync: () => void controller.refreshAfterSync(),
    previous: () => {
      opener.cancel();
      unmark();
      void controller.previous();
    },
    next: () => {
      opener.cancel();
      unmark();
      void controller.next();
    },
    today: () => {
      opener.cancel();
      unmark();
      void controller.today();
    },
    showWeekOf: (dateKey) => {
      opener.cancel();
      unmark();
      void controller.showWeekOf(dateKey);
    },
    openThisWeek: () => {
      clearFor(null);
      unmark();
      if (store.getState().activeView === "calendar") void controller.today();
      else store.getState().setActiveView("calendar");
    },
    openDetails: (planId) => {
      if (clearFor("details")) void details.open(planId);
      store.getState().setActiveView("calendar");
    },
    openWorkout: (planWorkoutId, dateKey) => {
      opener.request({ planWorkoutId, dateKey, show: clearFor(null) ? "sheet" : "week" });
      if (store.getState().activeView === "calendar") void controller.refresh();
      else store.getState().setActiveView("calendar");
    },
  });
  if (store.getState().activeView === "calendar") cleanup.pageOpened();
  const dispose = store.subscribe((state, previousState) => {
    if (state.activeView === "calendar" && previousState.activeView !== "calendar") {
      approve.pageOpened();
      cleanup.pageOpened();
      void controller.open();
    }
    if (state.activeView !== "calendar" && previousState.activeView === "calendar") {
      opener.cancel();
      cleanup.pageClosed();
    }
    if (state.calendarCustomMark !== null && sheetOpened(state, previousState)) unmark();
    if (
      state.activeView === "calendar" &&
      previousState.activeView === "calendar" &&
      chatSending(previousState) &&
      !chatSending(state)
    ) {
      void controller.refresh();
    }
    const before = previousState.planLibrary.value;
    const activated = state.planLibrary.value?.active;
    if (
      before !== null &&
      activated != null &&
      opensCalendarAfterActivate(before.active, activated) &&
      state.activeView === "chat"
    ) {
      queueMicrotask(() => {
        if (store.getState().activeView === "chat") store.getState().setActiveView("calendar");
      });
    }
  });
  return () => {
    dispose();
    approve.dispose();
    cleanup.dispose();
    note.dispose();
    lifeHappened.dispose();
    store.getState().bindCalendarActions(null);
    store.getState().bindCalendarApproveActions(null);
    store.getState().bindCalendarCleanupActions(null);
    store.getState().bindCalendarSettingsActions(null);
    store.getState().bindCalendarChangeActions(null);
    store.getState().bindCalendarMoveActions(null);
    store.getState().bindCalendarDetailsActions(null);
    store.getState().bindCalendarWorkoutActions(null);
    store.getState().bindCalendarWorkoutNoteActions(null);
    store.getState().bindCalendarCustomWorkoutActions(null);
  };
}
