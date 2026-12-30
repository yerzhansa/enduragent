import type { CredentialRuntimeState, CredentialSlotStatus } from "./credential-vault.js";

export type ShownRuntimeState = CredentialRuntimeState | "waiting";

export function shownRuntimeState(
  status: Pick<CredentialSlotStatus, "slot" | "runtimeState">,
  signInWaitsForReply: boolean,
): ShownRuntimeState | null {
  return status.slot === "intervals-icu" && status.runtimeState === "failed" && signInWaitsForReply
    ? "waiting"
    : status.runtimeState;
}
