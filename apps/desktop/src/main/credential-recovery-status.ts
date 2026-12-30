import {
  desktopCredentialRecoveryFailureState,
  type DesktopCredentialEncryption,
} from "./desktop-credential-encryption.js";
import type { DesktopCredentialRecoveryStatus } from "./onboarding-ipc.js";
import type { FindUnusableKeyFolder } from "./unusable-key-folder.js";

export async function readCredentialRecoveryStatus(
  encryption: Pick<DesktopCredentialEncryption, "credentialRecoverySnapshot">,
  findUnusableKeyFolder: FindUnusableKeyFolder,
): Promise<DesktopCredentialRecoveryStatus> {
  const { selection, unverifiedEnvelopes } = await encryption.credentialRecoverySnapshot();
  if (selection.status === "keychain") return { state: "ready", unverifiedEnvelopes };
  const state =
    selection.status === "refused" ? desktopCredentialRecoveryFailureState(selection.code) : null;
  if (state === "locked" || state === "missing") return { state };
  const folder = await findUnusableKeyFolder();
  if (folder !== null) return { state: "unavailable", folder };
  return state === null ? { state: "ready", unverifiedEnvelopes: 0 } : { state };
}
