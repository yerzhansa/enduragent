import type { ViewId } from "../app/views";
import { useEnduragentStore } from "../state/store";
import type { PlanController } from "./controller";

function showsPlanLibrary(view: ViewId): boolean {
  return view === "chat" || view === "calendar";
}

export function subscribePlanLibraryRefresh(controller: PlanController): () => void {
  return useEnduragentStore.subscribe((state, previousState) => {
    const opened =
      state.activeView !== previousState.activeView && showsPlanLibrary(state.activeView);
    if (opened) void controller.refresh(true);
  });
}
