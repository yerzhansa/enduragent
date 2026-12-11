import type {
  AgentErrorKind,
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
    recheckBilling: boolean,
  ): { readonly snapshot: ChatQueueSnapshot; readonly refusal?: TurnRefusal };
  fail(
    chatId: string,
    claimId: string,
    failure: { readonly kind: AgentErrorKind; readonly accepted: boolean } | undefined,
  ): ChatQueueSnapshot;
}

export function createChatQueueHolds(
  ports: Pick<EngineHostPorts, "chatStore" | "aiAccess">,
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
  return {
    reconcile,
    beforeClaim(chatId, current, recheckBilling) {
      if (!configured())
        return { snapshot: reconcile(chatId, current), refusal: { kind: "no-ai" } };
      const reconciled = reconcile(chatId, current);
      const hold = reconciled.hold;
      if (hold?.kind === "no-ai" || (recheckBilling && hold?.errorKind === "billing")) {
        return { snapshot: setHold(chatId, null) };
      }
      if (hold?.kind === "ai-failed")
        return { snapshot: reconciled, refusal: { kind: "ai-failed" } };
      return { snapshot: reconciled };
    },
    fail(chatId, claimId, failure) {
      const errorKind =
        failure === undefined || failure.accepted ? null : heldTurnFailureKind(failure.kind);
      const route = identity();
      if (errorKind !== null && route !== null) {
        if (store.releaseChatQueueClaim === undefined) throw new Error(STORAGE_UNAVAILABLE);
        return store.releaseChatQueueClaim(chatId, claimId, {
          kind: "ai-failed",
          errorKind,
          provider: route.provider,
          access: route.access,
        });
      }
      if (store.requireChatQueueRetry === undefined) throw new Error(STORAGE_UNAVAILABLE);
      return store.requireChatQueueRetry(chatId, claimId);
    },
  };
}
