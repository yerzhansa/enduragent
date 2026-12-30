import { intervalsCredentialKind } from "@enduragent/core";
import type { DesktopCredentialSlot } from "./credential-slots.js";
import type { CredentialRuntimeRefusal } from "./credential-vault.js";

export function retiredIntervalsKey(slot: DesktopCredentialSlot, value: string): boolean {
  return slot === "intervals-icu" && intervalsCredentialKind(value) === "api-key";
}

export function isSentAgainAfterReply(
  slot: DesktopCredentialSlot,
  refusal: CredentialRuntimeRefusal,
): boolean {
  return slot === "intervals-icu" && refusal.reason === "busy-replying";
}
