import type { ViewId } from "../app/views";
import { useEnduragentStore } from "../state/store";
import type { PlanController } from "./controller";

function showsPlanLibrary(view: ViewId): boolean {
  return view === "chat" || view === "calendar";
}

export function subscribePlanLibraryRefresh(controller: PlanController): () => void {
  return useEnduragentStore.subscribe((state, previousState) => {
    const creation = state.chat.planCreation;
    const previousCreation = previousState.chat.planCreation;
    const creationChanged =
      creation?.creationId !== previousCreation?.creationId ||
      creation?.version !== previousCreation?.version;
    const library = state.planLibrary.value;
    const creationNeedsRefresh =
      creationChanged &&
      (library === null ||
        creation?.creationId !== library.creation?.creationId ||
        creation?.version !== library.creation?.version);
    const opened =
      state.activeView !== previousState.activeView && showsPlanLibrary(state.activeView);
    if (opened || creationNeedsRefresh)
      void controller.refresh(
        opened || (creationNeedsRefresh && previousState.chat.planCreationLoaded),
      );
  });
}
