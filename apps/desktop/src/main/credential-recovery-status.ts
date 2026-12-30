import {
  desktopCredentialRecoveryFailureState,
  type DesktopCredentialEncryption,
} from "./desktop-credential-encryption.js";
import type { DesktopCredentialRecoveryStatus } from "./onboarding-ipc.js";
import type { FindUnusableKeyFolder } from "./unusable-key-folder.js";

export async function readCredentialRecoveryStatus(
  encryption: Pick<DesktopCredentialEncryption, "credentialRecoverySnapshot">,
  _findUnusableKeyFolder: FindUnusableKeyFolder,
): Promise<DesktopCredentialRecoveryStatus> {
  const snapshot = await encryption.credentialRecoverySnapshot();
  const selected = snapshot.selection;
  if (selected.status === "refused") {
    return { state: desktopCredentialRecoveryFailureState(selected.code) };
  }
  return {
    state: "ready",
    unverifiedEnvelopes: selected.status === "keychain" ? snapshot.unverifiedEnvelopes : 0,
  };
}
