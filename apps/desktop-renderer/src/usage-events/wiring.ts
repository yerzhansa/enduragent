import {
  FREE_COACH_PROVIDER,
  USAGE_EVENT_SIGN_IN_SERVICES,
  type LlmProvider,
  type UsageEventSignInService,
} from "@enduragent/coach-contract";
import type { ViewId } from "../app/views";
import { languageDone } from "../language";
import { coachSetup, coachSignIn } from "../state/onboarding-slice";
import type { EnduragentState, useEnduragentStore } from "../state/store";
import { followControlUse } from "./controls";
import { createUsageEventsController, type UsageEventsController } from "./controller";
import { followCoachUsageEvents } from "./followers/coach";
import { followSettingsUsageEvents } from "./followers/settings";
import { followTrainingUsageEvents } from "./followers/training";
import { bindUsageRecorder } from "./record";
import { createCoachTap } from "./taps/coach";
import { createSettingsTap } from "./taps/settings";
import { createTrainingTap } from "./taps/training";
import type { CoachCallObserver } from "./taps/types";
import type { UsageEventRecorder, UsageEventsBridge } from "./types";

interface ConnectionSnapshot {
  readonly provider: LlmProvider | null;
  readonly intervals: boolean;
}

function shownPage(state: EnduragentState): ViewId | null {
  return languageDone(state) ? state.activeView : null;
}

function openedReview(state: EnduragentState): string | null {
  const review = state.rideReview;
  return state.activeView === "activity-review" && review.kind === "ready"
    ? review.activityId
    : null;
}

function signInsRunning(state: EnduragentState): ReadonlySet<UsageEventSignInService> {
  const running = new Set<UsageEventSignInService>();
  if (coachSignIn(state.onboarding)?.provider === "openrouter") running.add("openrouter");
  if (state.onboarding.wizard.chatGptLoginPhase !== "idle") running.add("chatgpt");
  if (state.onboarding.intervalsSignIn.phase !== "idle") running.add("intervals");
  if (state.freeCoachFlows.running === "sign-in") running.add("google");
  return running;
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
  let freeOffered = false;
  let freeInUse: boolean | null = null;
  let setupShown = false;
  let signIns: ReadonlySet<UsageEventSignInService> = new Set();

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

    const setup = coachSetup(state);
    if (!setupShown && nextPage === "chat" && setup.setupCard?.status === "loaded") {
      setupShown = true;
      recorder.record({ name: "setup_shown" });
    }
    const runningSignIns = signInsRunning(state);
    for (const service of USAGE_EVENT_SIGN_IN_SERVICES) {
      if (runningSignIns.has(service) && !signIns.has(service)) {
        recorder.record({ name: "sign_in_started", properties: { service } });
      }
    }
    signIns = runningSignIns;

    const offered = setup.freeOffer !== null;
    if (offered && !freeOffered) recorder.record({ name: "free_model_offered" });
    freeOffered = offered;
    const inUse = state.onboarding.openRouter.freeRoute?.inUse ?? null;
    if (inUse === true && freeInUse === false) recorder.record({ name: "free_model_used" });
    if (inUse !== null) freeInUse = inUse;

    const next = connections(state);
    if (next === undefined) return;
    if (
      known !== undefined &&
      next.provider !== null &&
      next.provider !== FREE_COACH_PROVIDER &&
      next.provider !== known.provider
    ) {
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
): {
  readonly controller: UsageEventsController;
  readonly observers: readonly CoachCallObserver[];
  dispose(): void;
} {
  const controller = createUsageEventsController({
    bridge,
    publish: (next) => store.getState().setUsage(next),
  });
  store.getState().bindUsageActions(controller.actions);
  bindUsageRecorder(controller);
  void controller.start();
  const unfollow = [
    followUsageEvents(store, controller),
    followCoachUsageEvents(store, controller),
    followTrainingUsageEvents(store, controller),
    followSettingsUsageEvents(store, controller),
    followControlUse(document, controller),
  ];
  return {
    controller,
    observers: [
      createCoachTap(controller),
      createTrainingTap(controller),
      createSettingsTap(controller),
    ],
    dispose() {
      store.getState().bindUsageActions(null);
      bindUsageRecorder(null);
      for (const stop of unfollow) stop();
      controller.dispose();
    },
  };
}
