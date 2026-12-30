import type { UnusableKeyFolder } from "@enduragent/coach-contract";
import type { CredentialEnvelopeRoots } from "./credential-envelope-inventory.js";
import type { CredentialVault } from "./credential-vault.js";

export type FindUnusableKeyFolder = () => Promise<UnusableKeyFolder | null>;

export function unusableKeyFolderFinder(
  _roots: Pick<CredentialEnvelopeRoots, "credentialRoot" | "telegramRoot">,
  _platform: NodeJS.Platform = process.platform,
): FindUnusableKeyFolder {
  return async () => null;
}

export function withNamedKeyFolder<Vault extends CredentialVault>(
  vault: Vault,
  _find: FindUnusableKeyFolder,
): Vault {
  return vault;
}
