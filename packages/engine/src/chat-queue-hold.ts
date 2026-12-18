import type {
  AgentErrorKind,
  AiFailedHold,
  ChatQueueHold,
  ChatQueueSnapshot,
  TurnRefusal,
} from "@enduragent/coach-contract";
import type { EngineHostPorts } from "./host-ports.js";
import { heldTurnFailureKind } from "./turn-failure-kind.js";

const NO_AI_HOLD: ChatQueueHold = { kind: "no-ai" };
const STORAGE_UNAVAILABLE = "Durable chat queue storage is unavailable.";

export interface ChatQueueHolds {
  reconcile(chatId: string, current: ChatQueueSnapshot): ChatQueueSnapshot;
  beforeClaim(
    chatId: string,
    current: ChatQueueSnapshot,
    recheck: boolean,
  ): { readonly snapshot: ChatQueueSnapshot; readonly refusal?: TurnRefusal };
  refusal(run: TurnRun): AiFailedHold | null;
  fail(chatId: string, claimId: string, hold: AiFailedHold | null): ChatQueueSnapshot;
}

export interface TurnRun {
  interrupted: boolean;
  accepted: boolean;
  failedKind: AgentErrorKind | undefined;
}

export function createChatQueueHolds(
  ports: Pick<EngineHostPorts, "chatStore" | "aiAccess" | "freeCoach">,
): ChatQueueHolds {
  const store = ports.chatStore;
  const configured = (): boolean => ports.aiAccess?.configured() ?? true;
  const identity = () => ports.aiAccess?.identity?.() ?? null;
  const setHold = (chatId: string, hold: ChatQueueHold | null): ChatQueueSnapshot => {
    if (store.setChatQueueHold === undefined) throw new Error(STORAGE_UNAVAILABLE);
    return store.setChatQueueHold(chatId, hold);
  };
  const reconcile = (chatId: string, current: ChatQueueSnapshot): ChatQueueSnapshot => {
    const hold = current.hold;
    if (!configured()) return hold?.kind === "no-ai" ? current : setHold(chatId, NO_AI_HOLD);
    if (hold?.kind === "ai-failed" && hold.access !== identity()?.access) {
      return setHold(chatId, null);
    }
    return current;
  };
  const blocked = (chatId: string, snapshot: ChatQueueSnapshot) => {
    const errorKind = ports.freeCoach?.blockedHold() ?? null;
    const route = identity();
    if (errorKind === null || route === null) return { snapshot };
    const hold = { kind: "ai-failed" as const, errorKind, ...route };
    return { snapshot: setHold(chatId, hold), refusal: { kind: "ai-failed" as const } };
  };
  return {
    reconcile,
    beforeClaim(chatId, current, recheck) {
      if (!configured())
        return { snapshot: reconcile(chatId, current), refusal: { kind: "no-ai" } };
      const reconciled = reconcile(chatId, current);
      const hold = reconciled.hold;
      if (hold?.kind === "no-ai" || (recheck && hold !== undefined)) {
        return blocked(chatId, setHold(chatId, null));
      }
      if (hold?.kind === "ai-failed")
        return { snapshot: reconciled, refusal: { kind: "ai-failed" } };
      return blocked(chatId, reconciled);
    },
    refusal({ failedKind, accepted }) {
      const errorKind =
        failedKind === undefined || accepted ? null : heldTurnFailureKind(failedKind);
      const route = identity();
      if (errorKind === null || route === null) return null;
      return { kind: "ai-failed", errorKind, provider: route.provider, access: route.access };
    },
    fail(chatId, claimId, hold) {
      if (hold !== null) {
        if (store.releaseChatQueueClaim === undefined) throw new Error(STORAGE_UNAVAILABLE);
        return store.releaseChatQueueClaim(chatId, claimId, hold);
      }
      if (store.requireChatQueueRetry === undefined) throw new Error(STORAGE_UNAVAILABLE);
      return store.requireChatQueueRetry(chatId, claimId);
    },
  };
}
