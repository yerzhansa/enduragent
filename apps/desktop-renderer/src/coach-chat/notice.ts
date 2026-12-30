import {
  FREE_COACH_PROVIDER,
  type AiFailedHold,
  type BuyCreditsPlacement,
  type ChatQueueHold,
  type ChatState,
  type FreeCoachView,
  type SendingState,
  type StoppedReply,
} from "@enduragent/coach-contract";
import type { CoachSetupInputs, CoachSetupView } from "../onboarding/coach-setup";
import { CHECK_AI, waitingMessages, type ChatSurface } from "./state";

export type ChatNotice =
  | { readonly kind: "free-coach-out"; readonly credits: number | null }
  | { readonly kind: "free-coach-other-device" }
  | { readonly kind: "key"; readonly problem: AiFailedHold }
  | { readonly kind: "spend-cap"; readonly capUsd: number; readonly waits: boolean }
  | {
      readonly kind: "stopped";
      readonly stopped: StoppedReply;
      readonly canRetry: boolean;
    }
  | {
      readonly kind: "ai-check";
      readonly status: "not-answering" | "unreachable" | "refused" | "checking";
      readonly provider: string;
    }
  | { readonly kind: "free-coach-held"; readonly submissionId: string | null }
  | { readonly kind: "free-model" }
  | { readonly kind: "free-coach-low"; readonly credits: number }
  | { readonly kind: "connecting" };

type SetupFacts = Pick<CoachSetupInputs, "hold" | "conversationEmpty" | "freeModelBlocked">;

const NO_AI: ChatQueueHold = { kind: "no-ai" };
const refusals = new WeakMap<SendingState, AiFailedHold>();

function holdOf(chat: ChatSurface): ChatQueueHold | null {
  const sending = chat.state?.sending;
  if (sending?.kind === "no-ai") return waitingMessages(chat).head === null ? null : NO_AI;
  if (sending?.kind !== "ai-refused") return null;
  const { failure, provider } = sending;
  const hold = refusals.get(sending) ?? {
    kind: "ai-failed",
    errorKind: failure,
    provider,
    access: "",
  };
  refusals.set(sending, hold);
  return hold;
}

export function setupFacts(chat: ChatSurface): SetupFacts {
  const { state } = chat;
  const { head, inFrame } = waitingMessages(chat);
  return {
    hold: holdOf(chat),
    conversationEmpty:
      state !== null &&
      state.reachedStart &&
      state.items.length + inFrame.length === 0 &&
      head === null &&
      state.reply === null &&
      state.stopped === null,
    freeModelBlocked: state?.stopped?.reason === "openrouter-free-data-policy",
  };
}

function freeCoachHold(sending: SendingState | undefined) {
  return sending?.kind === "ai-refused" && sending.provider === FREE_COACH_PROVIDER
    ? sending.failure
    : null;
}

function selectedFreeCoach(state: ChatState | null): FreeCoachView | null {
  return state?.freeCoach?.selected === true ? state.freeCoach : null;
}

function freeCoachKeyNotice(
  state: ChatState | null,
  hold: ReturnType<typeof freeCoachHold>,
): ChatNotice | null {
  const feed = selectedFreeCoach(state);
  if (hold === "billing" || feed?.state === "out-of-credits") {
    return { kind: "free-coach-out", credits: state?.freeCoach?.credits ?? null };
  }
  if (hold === "auth" || feed?.state === "other-device") return { kind: "free-coach-other-device" };
  return null;
}

function aiCheckNotice({ state, actions }: ChatSurface): ChatNotice | null {
  const check = state?.aiCheck;
  if (check == null) return null;
  const { status, provider } = check;
  switch (status) {
    case "not-answering":
    case "unreachable":
    case "refused":
      return { kind: "ai-check", status, provider };
    case "checking":
      return actions[CHECK_AI] === "busy" ? { kind: "ai-check", status, provider } : null;
    default:
      return null;
  }
}

const CAUSE_UNKNOWN: ReadonlySet<StoppedReply["reason"]> = new Set([
  "unknown",
  "app-closed",
  "detached",
]);

export function noticeTellsOfPart({ reason, partWritten, savedNote }: StoppedReply): boolean {
  if (reason === "stopped" || reason === "reply-cut") return true;
  return partWritten === true && (savedNote === true || CAUSE_UNKNOWN.has(reason));
}

export function chatNotice(
  chat: ChatSurface,
  setup: Pick<CoachSetupView, "keyNotice" | "freeModelInUse">,
): ChatNotice | null {
  const { link, state } = chat;
  const sending = state?.sending;
  const freeHold = freeCoachHold(sending);
  const freeCoachKey = freeCoachKeyNotice(state, freeHold);
  if (freeCoachKey !== null) return freeCoachKey;
  const { keyNotice } = setup;
  if (keyNotice !== null && keyNotice.provider !== FREE_COACH_PROVIDER) {
    return { kind: "key", problem: keyNotice };
  }
  if (state != null && state.stopped !== null) {
    const { stopped } = state;
    const canRetry = sending?.kind !== "no-ai" || stopped.reason === "not-saved";
    return { kind: "stopped", stopped, canRetry };
  }
  if (sending?.kind === "spend-cap") {
    return { kind: "spend-cap", capUsd: sending.capUsd, waits: true };
  }
  if (sending?.kind === "ready" && sending.capReachedUsd !== null) {
    return { kind: "spend-cap", capUsd: sending.capReachedUsd, waits: false };
  }
  const check = aiCheckNotice(chat);
  if (check !== null) return check;
  if (freeHold === "model" && state?.freeCoach?.modelUpdate !== "applying") {
    return {
      kind: "free-coach-held",
      submissionId: waitingMessages(chat).head?.submissionId ?? null,
    };
  }
  if (setup.freeModelInUse) return { kind: "free-model" };
  const feed = selectedFreeCoach(state);
  if (feed?.state === "low" && feed.credits !== null) {
    return { kind: "free-coach-low", credits: feed.credits };
  }
  return link === "lost" ? { kind: "connecting" } : null;
}

export function leavesRoomForDraftLine(
  notice: ChatNotice | null,
  buyCredits: BuyCreditsPlacement | null,
): boolean {
  if (notice === null) return true;
  if (notice.kind === "free-coach-low") return buyCredits !== "low_credits_notice";
  return notice.kind === "free-model" || notice.kind === "connecting";
}
