import type { StateCreator } from "zustand";
import { setupFacts } from "../coach-chat/notice";
import { languageDone } from "../language";
import {
  coachSetupView,
  type CoachAiConnection,
  type CoachSignInProvider,
  type CoachSetupInputs,
  type CoachSetupView,
  type SetupStatus,
  type TrainingSource,
} from "../onboarding/coach-setup";
import {
  onboardingCredentialMutationActive,
  type OnboardingController,
  type OnboardingSurfaceState,
} from "../onboarding/controller";
import { createOnboardingState, toOnboardingCompletion } from "../onboarding/machine";
import { IDLE_OPENROUTER_SIGN_IN, openRouterSignInBusy } from "../onboarding/openrouter-sign-in";
import {
  credentialChangesBlocked,
  repairRequiredCredential,
} from "../settings/credential-controller";
import { IDLE_RIDE_IMPORT } from "./ride-import-slice";
import { nonTelegramSettingsMutationActive } from "./settings-slice";
import type { EnduragentState } from "./store";
import { usageSharingActive } from "./usage-slice";

export const CLOSED_ONBOARDING: OnboardingSurfaceState = Object.freeze({
  open: false,
  initialized: false,
  loading: true,
  loadUnavailable: false,
  hasSuccessfulLoad: false,
  wizard: createOnboardingState(),
  statuses: Object.freeze([]),
  configuration: null,
  draft: null,
  rideImport: IDLE_RIDE_IMPORT,
  focusSeq: 0,
  readiness: Object.freeze({ provider: false, trainingData: false }),
  lastCommit: null,
  actionStatus: null,
  intervalsSignIn: Object.freeze({ phase: "idle", athleteName: null }),
  openRouter: IDLE_OPENROUTER_SIGN_IN,
});

export const READY_ONBOARDING: OnboardingSurfaceState = Object.freeze({
  ...CLOSED_ONBOARDING,
  initialized: true,
  loading: false,
  hasSuccessfulLoad: true,
  readiness: Object.freeze({ provider: true, trainingData: true }),
});

export interface CoachSetupConnectedAt {
  readonly ai: number | null;
  readonly training: number | null;
}

const NOT_CONNECTED_THIS_SESSION: CoachSetupConnectedAt = Object.freeze({
  ai: null,
  training: null,
});

export const RIDES_CHIP_DISMISSED_KEY = "enduragent.desktop.ridesChipDismissed";

export interface OnboardingSlice {
  readonly onboarding: OnboardingSurfaceState;
  readonly onboardingActions: OnboardingController | null;
  readonly onboardingStartupSettled: boolean;
  readonly coachSetupConnectedAt: CoachSetupConnectedAt;
  readonly ridesChipDismissed: boolean;
  readonly coachAiChooserRequested: boolean;
  setOnboarding: (next: OnboardingSurfaceState) => void;
  bindOnboardingActions: (actions: OnboardingController | null) => void;
  setOnboardingStartupSettled: (settled: boolean) => void;
  dismissRidesChip: () => void;
  forgetCoachSetupReceipts: () => void;
  requestCoachAiChooser: () => void;
  consumeCoachAiChooserRequest: () => void;
}

export function setupStatus(state: Pick<EnduragentState, "onboarding">): SetupStatus {
  const surface = state.onboarding;
  if (!surface.initialized) return "checking";
  if (surface.hasSuccessfulLoad) return "loaded";
  return surface.loadUnavailable ? "unavailable" : "checking";
}

export function canType(state: Pick<EnduragentState, "settings">): boolean {
  return languageDone(state);
}

export function setupReady(state: Pick<EnduragentState, "onboarding" | "settings">): boolean {
  return (
    canType(state) &&
    setupStatus(state) === "loaded" &&
    state.onboarding.readiness.provider &&
    repairRequiredCredential(state.settings.credentials) === null
  );
}

export function heldAiRecheckDue(
  state: Pick<EnduragentState, "onboarding" | "chat" | "coachChat">,
  previous: Pick<EnduragentState, "onboarding" | "chat" | "coachChat">,
): boolean {
  const surface = state.onboarding;
  if (
    chatFacts(state).hold?.kind === "ai-failed" &&
    surface.openRouter.freeRoute?.inUse === true &&
    previous.onboarding.openRouter.freeRoute?.inUse !== true
  ) {
    return true;
  }
  return (
    chatFacts(state).hold?.kind === "ai-failed" &&
    previous.onboarding.wizard.busy &&
    !surface.wizard.busy &&
    surface.lastCommit === "provider" &&
    surface.wizard.fixedError === null &&
    surface.readiness.provider
  );
}

export function chatResumeDue(
  state: Pick<EnduragentState, "onboarding" | "settings" | "chat">,
  previous: Pick<EnduragentState, "onboarding" | "settings" | "chat">,
): boolean {
  if (!setupReady(state)) return false;
  if (!setupReady(previous)) return true;
  return state.onboarding !== previous.onboarding && state.chat.queueHold !== null;
}

function aiConnection(surface: OnboardingSurfaceState): CoachAiConnection {
  if (surface.readiness.provider) return "connected";
  const wizard = surface.wizard;
  const connecting =
    openRouterSignInBusy(surface.openRouter) ||
    wizard.chatGptLoginPhase !== "idle" ||
    wizard.chatGptRuntimeState === "activating" ||
    (wizard.busy && surface.lastCommit === "provider");
  return connecting ? "connecting" : "none";
}

export type CoachSignIn =
  | {
      readonly provider: CoachSignInProvider;
      readonly phase: "waiting-for-browser" | "completing-sign-in";
    }
  | { readonly provider: "openrouter"; readonly phase: "awaiting-code" };

export function coachSignIn(surface: OnboardingSurfaceState): CoachSignIn | null {
  const openRouter = surface.openRouter.signIn.phase;
  if (
    openRouter === "waiting-for-browser" ||
    openRouter === "completing-sign-in" ||
    openRouter === "awaiting-code"
  ) {
    return { provider: "openrouter", phase: openRouter };
  }
  const wizard = surface.wizard;
  if (wizard.chatGptLoginPhase === "waiting-for-browser") {
    return { provider: "chatgpt", phase: "waiting-for-browser" };
  }
  return wizard.chatGptLoginPhase === "completing-sign-in" ||
    wizard.chatGptRuntimeState === "activating"
    ? { provider: "chatgpt", phase: "completing-sign-in" }
    : null;
}

function trainingSource(surface: OnboardingSurfaceState): TrainingSource | null {
  if (!surface.readiness.trainingData) return null;
  return surface.wizard.credentialStatus["intervals-icu"] === "configured" ? "intervals" : "files";
}

type CoachSetupState = Pick<
  EnduragentState,
  | "onboarding"
  | "settings"
  | "coachSetupConnectedAt"
  | "ridesChipDismissed"
  | "usage"
  | "chat"
  | "coachChat"
>;

function conversationEmpty(chat: EnduragentState["chat"]): boolean {
  return (
    chat.hydrationStatus === "ready" &&
    !chat.hydrationHasEarlier &&
    chat.timeline.length === 0 &&
    chat.messages.length === 0 &&
    chat.queued.length === 0
  );
}

function freeModelBlocked(chat: EnduragentState["chat"]): boolean {
  return (
    chat.retryRequired !== null &&
    chat.messages.some((message) => message.errorNotice === "free-model-blocked")
  );
}

function chatFacts(
  state: Pick<EnduragentState, "chat" | "coachChat">,
): Pick<CoachSetupInputs, "hold" | "conversationEmpty" | "freeModelBlocked"> {
  if (state.coachChat.state !== null) return setupFacts(state.coachChat);
  return {
    hold: state.chat.queueHold,
    conversationEmpty: conversationEmpty(state.chat),
    freeModelBlocked: freeModelBlocked(state.chat),
  };
}

function coachSetupInputs(state: CoachSetupState): CoachSetupInputs {
  const surface = state.onboarding;
  return {
    languageDone: languageDone(state),
    setupStatus: setupStatus(state),
    ai: aiConnection(surface),
    aiProvider: surface.configuration?.active?.provider ?? null,
    training: trainingSource(surface),
    aiConnectedAtMs: state.coachSetupConnectedAt.ai,
    trainingConnectedAtMs: state.coachSetupConnectedAt.training,
    ridesChipDismissed: state.ridesChipDismissed,
    usageLine: usageSharingActive(state),
    signIn: coachSignIn(surface)?.provider ?? null,
    openRouter: surface.openRouter.freeRoute,
    ...chatFacts(state),
  };
}

let lastInputs: CoachSetupInputs | null = null;
let lastView: CoachSetupView | null = null;

function sameInputs(left: CoachSetupInputs, right: CoachSetupInputs): boolean {
  return (Object.keys(left) as (keyof CoachSetupInputs)[]).every((key) => left[key] === right[key]);
}

export function coachSetup(state: CoachSetupState): CoachSetupView {
  const inputs = coachSetupInputs(state);
  if (lastInputs !== null && lastView !== null && sameInputs(lastInputs, inputs)) return lastView;
  lastInputs = inputs;
  lastView = coachSetupView(inputs);
  return lastView;
}

export function coachAiChoicesShown(state: CoachSetupState): boolean {
  const view = coachSetup(state);
  return view.chooser === "setup-row" || view.aiNeededCard === "choose";
}

export function onboardingCredentialMutationsBlocked(
  state: Pick<EnduragentState, "settings">,
): boolean {
  return credentialChangesBlocked(
    state.settings.credentials,
    nonTelegramSettingsMutationActive(state.settings),
  );
}

export function setupSignInBlocked(
  state: Pick<EnduragentState, "onboarding" | "settings">,
): boolean {
  return (
    onboardingCredentialMutationActive(state.onboarding) ||
    onboardingCredentialMutationsBlocked(state)
  );
}

export function setupSurfaceOnScreen(
  state: CoachSetupState & Pick<EnduragentState, "activeView">,
): boolean {
  if (state.activeView === "settings") return true;
  return state.activeView === "chat" && coachSetup(state).setupCard !== null;
}

export function rideImportStatusSuppressed(
  state: CoachSetupState & Pick<EnduragentState, "activeView" | "rideImportSuppressed">,
): boolean {
  return state.rideImportSuppressed && setupSurfaceOnScreen(state);
}

export function intervalsConnectedNow(
  previous: OnboardingSurfaceState,
  next: OnboardingSurfaceState,
): boolean {
  const syncReady = (surface: OnboardingSurfaceState): boolean =>
    surface.hasSuccessfulLoad && toOnboardingCompletion(surface.wizard).requiresProviderSync;
  return !syncReady(previous) && syncReady(next);
}

export function nextConnectedAt(
  previous: OnboardingSurfaceState,
  next: OnboardingSurfaceState,
  current: CoachSetupConnectedAt,
  nowMs: number,
): CoachSetupConnectedAt {
  const stamp = (was: boolean, is: boolean, at: number | null): number | null => {
    if (!is) return null;
    if (was || !previous.hasSuccessfulLoad) return at;
    return at ?? nowMs;
  };
  const ai = stamp(previous.readiness.provider, next.readiness.provider, current.ai);
  const training = stamp(
    previous.readiness.trainingData,
    next.readiness.trainingData,
    current.training,
  );
  return ai === current.ai && training === current.training ? current : { ai, training };
}

function readRidesChipDismissed(): boolean {
  try {
    return globalThis.localStorage?.getItem(RIDES_CHIP_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function forgetRidesChipDismissed(): boolean {
  try {
    globalThis.localStorage?.removeItem(RIDES_CHIP_DISMISSED_KEY);
    return true;
  } catch {
    return false;
  }
}

function persistRidesChipDismissed(): boolean {
  try {
    globalThis.localStorage?.setItem(RIDES_CHIP_DISMISSED_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

export const createOnboardingSlice: StateCreator<EnduragentState, [], [], OnboardingSlice> = (
  set,
  get,
) => ({
  onboarding: CLOSED_ONBOARDING,
  onboardingActions: null,
  onboardingStartupSettled: false,
  coachSetupConnectedAt: NOT_CONNECTED_THIS_SESSION,
  ridesChipDismissed: readRidesChipDismissed(),
  coachAiChooserRequested: false,
  setOnboarding(next) {
    const state = get();
    const trainingRemoved =
      state.onboarding.hasSuccessfulLoad &&
      state.onboarding.readiness.trainingData &&
      next.hasSuccessfulLoad &&
      !next.readiness.trainingData;
    if (trainingRemoved) forgetRidesChipDismissed();
    set({
      onboarding: next,
      coachSetupConnectedAt: nextConnectedAt(
        state.onboarding,
        next,
        state.coachSetupConnectedAt,
        Date.now(),
      ),
      ...(trainingRemoved ? { ridesChipDismissed: false } : {}),
    });
  },
  bindOnboardingActions(actions) {
    set({ onboardingActions: actions });
  },
  setOnboardingStartupSettled(settled) {
    set({ onboardingStartupSettled: settled });
  },
  forgetCoachSetupReceipts() {
    set({ coachSetupConnectedAt: NOT_CONNECTED_THIS_SESSION });
  },
  dismissRidesChip() {
    persistRidesChipDismissed();
    set({ ridesChipDismissed: true });
  },
  requestCoachAiChooser() {
    get().setActiveView("chat");
    const state = get();
    if (state.activeView === "chat" && coachAiChoicesShown(state)) {
      set({ coachAiChooserRequested: true });
    }
  },
  consumeCoachAiChooserRequest() {
    if (get().coachAiChooserRequested) set({ coachAiChooserRequested: false });
  },
});
