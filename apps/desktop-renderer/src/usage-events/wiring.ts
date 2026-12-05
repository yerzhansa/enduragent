import type { LlmProvider } from "@enduragent/coach-contract";
import type { ViewId } from "../app/views";
import { setupDisposition } from "../state/onboarding-slice";
import type { EnduragentState, useEnduragentStore } from "../state/store";
import { createUsageEventsController, type UsageEventsController } from "./controller";
import type { UsageEventRecorder, UsageEventsBridge } from "./types";

interface ConnectionSnapshot {
  readonly provider: LlmProvider | null;
  readonly intervals: boolean;
}

function shownPage(state: EnduragentState): ViewId | null {
  return setupDisposition(state) === "satisfied" ? state.activeView : null;
}

function openedReview(state: EnduragentState): string | null {
  const review = state.rideReview;
  return state.activeView === "activity-review" && review.kind === "ready"
    ? review.activityId
    : null;
}

function connections(state: EnduragentState): ConnectionSnapshot | undefined {
  const surface = state.onboarding;
  if (
    !state.onboardingStartupSettled ||
    !surface.hasSuccessfulLoad ||
    surface.loading ||
    surface.loadUnavailable
  ) {
    return undefined;
  }
  return {
    provider: surface.readiness.provider ? (surface.configuration?.active?.provider ?? null) : null,
    intervals: surface.wizard.credentialStatus["intervals-icu"] === "configured",
  };
}

export function followUsageEvents(
  store: typeof useEnduragentStore,
  recorder: UsageEventRecorder,
): () => void {
  let page: ViewId | null = null;
  let review: string | null = null;
  let known: ConnectionSnapshot | undefined;

  const observe = (state: EnduragentState): void => {
    const nextPage = shownPage(state);
    if (nextPage !== null && nextPage !== page) {
      recorder.record({ name: "page_opened", properties: { page: nextPage } });
    }
    page = nextPage;

    const nextReview = openedReview(state);
    if (nextReview !== null && nextReview !== review) {
      recorder.record({ name: "activity_review_opened" });
    }
    if (nextReview !== null || state.activeView !== "activity-review") review = nextReview;

    const next = connections(state);
    if (next === undefined) return;
    if (known !== undefined && next.provider !== null && next.provider !== known.provider) {
      recorder.record({ name: "provider_connected", properties: { provider: next.provider } });
    }
    if (known !== undefined && next.intervals && !known.intervals) {
      recorder.record({ name: "intervals_connected" });
    }
    known = next;
  };

  observe(store.getState());
  return store.subscribe((state) => observe(state));
}

export function startUsageEvents(
  store: typeof useEnduragentStore,
  bridge: UsageEventsBridge,
): { readonly controller: UsageEventsController; dispose(): void } {
  const controller = createUsageEventsController({
    bridge,
    publish: (next) => store.getState().setUsage(next),
    later: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  });
  store.getState().bindUsageActions(controller.actions);
  void controller.start();
  const unfollow = followUsageEvents(store, controller);
  return {
    controller,
    dispose() {
      store.getState().bindUsageActions(null);
      unfollow();
      controller.dispose();
    },
  };
}
