import type { useEnduragentStore } from "../state/store";
import { usageSharingActive } from "../state/usage-slice";
import type { UsageEventRecorder } from "../usage-events/types";
import { connectFreeCoachBridge, type FreeCoachBridge } from "./bridge";
import { createBuyCreditsRecorder } from "./buy-credits";
import { createFreeCoachController } from "./controller";
import { freeCoachView } from "./view";

export function startFreeCoach(
  store: typeof useEnduragentStore,
  source: Partial<FreeCoachBridge>,
  recorder: UsageEventRecorder,
): () => void {
  const controller = createFreeCoachController({
    bridge: connectFreeCoachBridge(source),
    read: () => freeCoachView(store.getState()),
    publish: (flows) => store.getState().setFreeCoachFlows(flows),
    openAiChoice: () => {
      const state = store.getState();
      state.requestFreeCoachOwnAi();
      if (state.activeView !== "settings") state.requestCoachAiChooser();
    },
    recordBuyCredits: createBuyCreditsRecorder({
      sharing: () => usageSharingActive(store.getState()),
      recorder,
    }),
    aiChanged: () => {
      void store.getState().onboardingActions?.refresh(false);
    },
  });
  store.getState().bindFreeCoachActions(controller.actions);
  void controller.start();
  return () => {
    store.getState().bindFreeCoachActions(null);
    controller.dispose();
  };
}
