import { constants } from "node:fs";
import { open } from "node:fs/promises";
import type { CredentialEnvelopeRoots } from "./credential-envelope-inventory.js";
import { CREDENTIAL_DIRECTORY_MODE } from "./credential-vault.js";
import { permissions } from "./credential-vault-files.js";
import { LEGACY_TELEGRAM_DIRECTORY_MODE } from "./legacy-telegram-files.js";

async function restoreFolderMode(folder: string, expectedMode: number): Promise<void> {
  const flags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  const handle = await open(folder, flags);
  try {
    const opened = await handle.stat();
    if (!opened.isDirectory() || opened.uid !== process.getuid?.()) return;
    if (permissions(opened.mode) !== expectedMode) await handle.chmod(expectedMode);
  } finally {
    await handle.close();
  }
}

export async function restoreCredentialFolderModes(
  roots: Pick<CredentialEnvelopeRoots, "credentialRoot" | "telegramRoot">,
  platform: NodeJS.Platform,
): Promise<void> {
  if (platform === "win32") return;
  await Promise.allSettled([
    restoreFolderMode(roots.credentialRoot, CREDENTIAL_DIRECTORY_MODE),
    restoreFolderMode(roots.telegramRoot, LEGACY_TELEGRAM_DIRECTORY_MODE),
  ]);
}
