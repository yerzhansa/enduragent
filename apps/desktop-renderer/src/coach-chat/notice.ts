import type {
  AiFailedHold,
  ChatQueueHold,
  SendingState,
  StoppedReply,
} from "@enduragent/coach-contract";
import type { CoachSetupInputs, CoachSetupView } from "../onboarding/coach-setup";
import { waitingMessages, type ChatSurface } from "./state";

export type ChatNotice =
  | { readonly kind: "key"; readonly problem: AiFailedHold }
  | { readonly kind: "spend-cap"; readonly capUsd: number; readonly waits: boolean }
  | {
      readonly kind: "stopped";
      readonly stopped: StoppedReply;
      readonly canRetry: boolean;
      readonly kept: boolean;
    }
  | { readonly kind: "free-model" }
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

export function chatNotice(
  { link, state }: ChatSurface,
  setup: Pick<CoachSetupView, "keyNotice" | "freeModelInUse">,
): ChatNotice | null {
  const sending = state?.sending;
  if (setup.keyNotice !== null) return { kind: "key", problem: setup.keyNotice };
  if (sending?.kind === "spend-cap") {
    return { kind: "spend-cap", capUsd: sending.capUsd, waits: true };
  }
  if (sending?.kind === "ready" && sending.capReachedUsd !== null) {
    return { kind: "spend-cap", capUsd: sending.capReachedUsd, waits: false };
  }
  if (state != null && state.stopped !== null) {
    const { stopped, items } = state;
    const canRetry = sending?.kind !== "no-ai" || stopped.reason === "not-saved";
    // A stored part of a cut-off turn can only come from Stop: streamed text is saved by Stop or a finished reply.
    const kept = items.some(
      ({ entry }) =>
        entry.kind === "turn" && entry.turnId === stopped.turnId && entry.coachText !== "",
    );
    return { kind: "stopped", stopped, canRetry, kept };
  }
  if (setup.freeModelInUse) return { kind: "free-model" };
  return link === "lost" ? { kind: "connecting" } : null;
}
