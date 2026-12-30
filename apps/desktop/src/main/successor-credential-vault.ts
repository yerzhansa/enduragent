import type {
  SerializeCredentialEnvelopeMutation,
  SerializeCredentialMutation,
} from "./credential-envelope-lock.js";
import type { CredentialRuntimeApplication } from "./credential-runtime.js";
import {
  createCredentialVault,
  type CredentialEncryptionPort,
  type CredentialVault,
} from "./credential-vault.js";
import type { IntervalsSignInRetry } from "./intervals-sign-in-retry.js";
import { runtimeConfigurationForCredential } from "./onboarding-ipc.js";

export function createSuccessorCredentialVault(input: {
  readonly root: string;
  readonly encryption: CredentialEncryptionPort;
  readonly serializeCredentialMutation: SerializeCredentialMutation;
  readonly serializeEnvelopeMutation?: SerializeCredentialEnvelopeMutation;
  readonly credentials: Pick<
    CredentialRuntimeApplication,
    "applyExplicit" | "reapplyStoredCredential"
  >;
  readonly signInRetry: Pick<IntervalsSignInRetry, "observeFirstSend">;
}): Pick<CredentialVault, "reapplyConfigured" | "credentialStatuses"> {
  const { credentials, signInRetry, ...storage } = input;
  return createCredentialVault({
    ...storage,
    applyCredential: (slot, value) =>
      credentials.applyExplicit(runtimeConfigurationForCredential(slot, value)),
    reapplyCredential: (slot, value, stored) =>
      signInRetry.observeFirstSend(slot, () =>
        credentials.reapplyStoredCredential(slot, value, stored),
      ),
  });
}
