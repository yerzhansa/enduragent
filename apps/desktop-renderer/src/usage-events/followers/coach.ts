import {
  FREE_COACH_PROVIDER,
  usageEventModel,
  type UsageEventErrorPlace,
} from "@enduragent/coach-contract";
import { chatNotice } from "../../coach-chat/notice";
import { freeCoachView } from "../../free-coach/view";
import { languageDone } from "../../language";
import type { SavedModel } from "../../onboarding/bridge";
import { errorSection } from "../../onboarding/lanes";
import { signInFinished, type SignInResult } from "../../onboarding/sign-in-usage";
import { coachSetup, setupSurfaceOnScreen } from "../../state/onboarding-slice";
import type { EnduragentState, useEnduragentStore } from "../../state/store";
import type { UsageEventRecorder } from "../types";

type GoogleAnswer = NonNullable<EnduragentState["freeCoachFlows"]["signIn"]>["status"];

const GOOGLE_RESULTS: Readonly<Record<GoogleAnswer, SignInResult | null>> = {
  granted: "connected",
  rotated: "connected",
  noCredits: "no-credits",
  noCreditsKept: "no-credits",
  noCreditsUnchanged: "no-credits",
  paused: "paused",
  canceled: "canceled",
  "not-finished": "failed",
  "not-switched": "failed",
  "not-saved": "failed",
  failed: "failed",
  "rate-limited": "failed",
  unavailable: "failed",
  refused: "failed",
  reopened: null,
};

type Appearance = (shown: string | null, onScreen: boolean) => void;

function eachAppearance(record: () => void): Appearance {
  let last: string | null = null;
  return (shown, onScreen) => {
    if (shown === last) return;
    if (shown !== null && !onScreen) {
      last = null;
      return;
    }
    last = shown;
    if (shown !== null) record();
  };
}

function encryptedFiles(state: EnduragentState): ReadonlySet<string> | null {
  const composer = state.coachChat.state?.composer;
  if (composer == null) return null;
  return new Set(
    (composer.draft?.attachments ?? [])
      .filter((file) => file.status === "blocked" && file.reason === "encrypted_pdf")
      .map(({ attachmentId }) => attachmentId),
  );
}

function activeModel(state: EnduragentState): SavedModel | null | undefined {
  const { configuration, hasSuccessfulLoad, loading } = state.onboarding;
  return hasSuccessfulLoad && !loading ? (configuration?.active ?? null) : undefined;
}

type ErrorShown = readonly [shown: boolean, onScreen: boolean];

function errorsShown(state: EnduragentState) {
  const { coachChat, onboarding } = state;
  const { fixedError, chatGptRefusal, chatGptRuntimeState, chatGptCredentialState } =
    onboarding.wizard;
  const setup = coachSetup(state);
  const chat = state.activeView === "chat" && languageDone(state);
  const settings = state.activeView === "settings";
  const setupShown = setupSurfaceOnScreen(state) && (settings || chat);
  const aiShown = setupShown || (chat && setup.aiNeededCard !== null);
  const section = fixedError === null ? null : errorSection(fixedError, onboarding.lastCommit);
  const savedKeysFailed = section === "training" && fixedError === "runtime-unavailable";
  const freeCoach = freeCoachView(state);
  const googleRuns = freeCoach.signIn !== null || freeCoach.flows.running === "sign-in";
  const sendMark = coachChat.actions.send;
  return {
    open: [
      coachChat.state === null &&
        (coachChat.link === "failed" || coachChat.link === "wrong-version"),
      chat,
    ],
    history: [coachChat.state !== null && coachChat.older === "failed", chat],
    moved: [coachChat.state?.migration === "failed", chat],
    send: [sendMark !== undefined && sendMark !== "busy" && sendMark !== "too-long", chat],
    status: [onboarding.loadUnavailable, setupShown],
    openRouter: [onboarding.openRouter.signIn.phase === "failed", aiShown],
    chatGpt: [
      onboarding.draft?.provider.provider === "openai-codex" &&
        ((chatGptRefusal !== null && chatGptRefusal !== "cancelled") ||
          (chatGptCredentialState === "stored" && chatGptRuntimeState === "failed")),
      aiShown,
    ],
    intervals: [
      section === "training" && !savedKeysFailed && fixedError !== "training-data-required",
      settings || (setupShown && setup.setupCard?.trainingRow === true),
    ],
    save: [section === "provider" || savedKeysFailed, aiShown],
    freeCoach: [
      !googleRuns && freeCoach.flows.signIn !== null && freeCoach.lastFailure?.kind === "sign-in",
      settings || chat,
    ],
  } satisfies Record<string, ErrorShown>;
}

const ERROR_PLACES: Readonly<Record<keyof ReturnType<typeof errorsShown>, UsageEventErrorPlace>> = {
  open: "chat.open-failed",
  history: "chat.history-failed",
  moved: "chat.messages-not-moved",
  send: "chat.send-failed",
  status: "setup.status-failed",
  openRouter: "setup.sign-in-failed",
  chatGpt: "setup.sign-in-failed",
  intervals: "setup.sign-in-failed",
  save: "setup.save-failed",
  freeCoach: "free-coach.failed",
};

export function followCoachUsageEvents(
  store: typeof useEnduragentStore,
  recorder: UsageEventRecorder,
): () => void {
  const errors = Object.entries(ERROR_PLACES).map(([error, where]) => ({
    error: error as keyof typeof ERROR_PLACES,
    appears: eachAppearance(() => recorder.record({ name: "error_shown", properties: { where } })),
  }));
  let noticeLast: { kind: string; reply: string } | null = null;
  let flows = store.getState().freeCoachFlows;
  let encrypted = encryptedFiles(store.getState());
  let model = activeModel(store.getState());

  const followNotice = (state: EnduragentState): void => {
    const notice = chatNotice(state.coachChat, coachSetup(state));
    const next =
      notice === null
        ? null
        : { kind: notice.kind, reply: notice.kind === "stopped" ? notice.stopped.turnId : "" };
    if (next?.kind === noticeLast?.kind && next?.reply === noticeLast?.reply) return;
    const onScreen = state.activeView === "chat" && languageDone(state);
    noticeLast = onScreen ? next : null;
    if (onScreen && notice !== null)
      recorder.record({ name: "chat_notice_shown", properties: { kind: notice.kind } });
  };

  const followFreeCoach = (state: EnduragentState): void => {
    const next = state.freeCoachFlows;
    const before = flows;
    flows = next;
    if (next === before || next.running !== null) return;
    if (before.running === "sign-in" && next.signIn !== null) {
      const result = GOOGLE_RESULTS[next.signIn.status];
      if (result !== null) signInFinished("google", result);
    }
    if (before.running === "sign-out" && next.signOut?.status === "signed-out")
      recorder.record({ name: "free_coach_signed_out" });
  };

  const followFiles = (state: EnduragentState): void => {
    const next = encryptedFiles(state);
    if (next === null) return;
    if (encrypted !== null) {
      for (const file of next) {
        if (!encrypted.has(file))
          recorder.record({ name: "attachment_failed", properties: { reason: "password" } });
      }
    }
    encrypted = next;
  };

  const followModel = (state: EnduragentState): void => {
    const next = activeModel(state);
    if (next === undefined) return;
    if (
      model !== undefined &&
      next?.provider === FREE_COACH_PROVIDER &&
      model?.provider !== FREE_COACH_PROVIDER
    ) {
      const { provider, model: name, kind } = next;
      recorder.record({
        name: "model_changed",
        properties: { provider, model: usageEventModel(name, kind === "listed") },
      });
    }
    model = next;
  };

  const observe = (state: EnduragentState): void => {
    followNotice(state);
    followFreeCoach(state);
    followFiles(state);
    followModel(state);
    const shown = errorsShown(state);
    for (const { error, appears } of errors) {
      const [failed, onScreen] = shown[error];
      appears(failed ? error : null, onScreen);
    }
  };

  observe(store.getState());
  return store.subscribe(observe);
}
