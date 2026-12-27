import type { UsageEventProperties } from "@enduragent/coach-contract";
import type { DesktopCredentialId } from "../onboarding/bridge";
import { recordUsage } from "../usage-events/record";

type RemovedCredential = UsageEventProperties<"credential_removed">["credential"];

function removed(credential: RemovedCredential): void {
  recordUsage({ name: "credential_removed", properties: { credential } });
}

function removedKind(credential: DesktopCredentialId): RemovedCredential {
  if (credential === "intervals-icu") return "intervals";
  return credential === "openai-codex" ? "chatgpt" : "ai-key";
}

export function credentialSettingsBridge(auth: EnduragentAuth) {
  return {
    loadStatuses: () => auth.credentialStatuses(),
    loadChatGptStatus: () => auth.chatgptStatus(),
    loadRecoveryStatus: () => auth.credentialRecoveryStatus(),
    retryCredentialRecovery: () => auth.retryCredentialRecovery(),
    retryFailedCredentials: () => auth.retryFailedCredentials(),
    resetAllCredentials: async () => {
      const result = await auth.resetAllCredentials();
      if (result.status === "reset") removed("all");
      return result;
    },
    loadClaudeCliStatus: () => auth.claudeCliStatus(),
    deleteCredential: async (value: Parameters<EnduragentAuth["deleteCredential"]>[0]) => {
      const result = await auth.deleteCredential(value);
      if (result.status === "deleted") removed(removedKind(value.credential));
      return result;
    },
  };
}
