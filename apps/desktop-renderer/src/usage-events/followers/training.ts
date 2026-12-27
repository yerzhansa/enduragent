import type { EnduragentState, useEnduragentStore } from "../../state/store";
import { intervalsPastedKeyRetired, intervalsSignInNeedsRenewal } from "../../state/sync-slice";
import { onSyncRunFinished } from "../../training-context/sync-runs";
import { createTrainingErrorWatch } from "../training-errors";
import type { UsageEventRecorder } from "../types";

function exportRefusedInSheet(state: EnduragentState): boolean {
  return (
    state.activeView === "calendar" &&
    state.calendarWorkout.kind === "open" &&
    state.trainingExport.status === "refused" &&
    state.trainingExport.target === "workout-archive"
  );
}

export function followTrainingUsageEvents(
  store: typeof useEnduragentStore,
  recorder: UsageEventRecorder,
): () => void {
  const watchErrors = createTrainingErrorWatch((where) =>
    recorder.record({ name: "error_shown", properties: { where } }),
  );
  watchErrors(store.getState());
  const unsubscribe = store.subscribe((state, previous) => {
    watchErrors(state);
    if (state.trainingExport !== previous.trainingExport && exportRefusedInSheet(state)) {
      recorder.record({ name: "error_shown", properties: { where: "export.failed" } });
    }
    if (state.calendarDetails.kind !== "closed" && previous.calendarDetails.kind === "closed") {
      recorder.record({ name: "plan_details_opened" });
    }
  });
  const unlisten = onSyncRunFinished(({ trigger, synced }) => {
    const state = store.getState();
    const signIn = intervalsSignInNeedsRenewal(state) || intervalsPastedKeyRetired(state);
    recorder.record({
      name: "sync_finished",
      properties: { trigger, result: synced ? "synced" : signIn ? "sign-in-needed" : "failed" },
    });
  });
  return () => {
    unsubscribe();
    unlisten();
  };
}
