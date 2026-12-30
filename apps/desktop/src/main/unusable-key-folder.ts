import type { Stats } from "node:fs";
import { lstat } from "node:fs/promises";
import { dirname } from "node:path";
import type { UnusableKeyFolder } from "@enduragent/coach-contract";
import { bindWindowsPrivateDirectory, WindowsPrivatePathPolicyError } from "@enduragent/core";
import { readCredentialEnvelopeDirectory } from "./credential-envelope-inventory.js";
import type { CredentialVault, CredentialWriteResult } from "./credential-vault.js";
import type { DesktopCredentialDeleteResult, DesktopCredentialId } from "./onboarding-ipc.js";

export type FindUnusableKeyFolder = () => Promise<UnusableKeyFolder | null>;

interface KeyFolders {
  readonly credentialRoot: string;
  readonly telegramRoot: string;
}

const PASSING_WINDOWS_FAILURES: ReadonlySet<string> = new Set(["sharing-violation", "io-failure"]);
const REFUSED_FOLDER_CODES: ReadonlySet<unknown> = new Set(["EACCES", "EPERM", "ENOTDIR"]);
const STORAGE_FAILURES: ReadonlySet<string> = new Set([
  "encryption-unavailable",
  "unsafe-backend",
  "storage-failed",
  "storage-uncertain",
]);
const KEY_NOT_SEEN: ReadonlySet<string> = new Set(["not-found", "managed-by-environment"]);

function ownFolder(metadata: Stats): boolean {
  return (
    metadata.isDirectory() &&
    (typeof process.getuid !== "function" || metadata.uid === process.getuid())
  );
}

function folderIsTheCause(error: unknown, platform: NodeJS.Platform): boolean {
  if (error instanceof WindowsPrivatePathPolicyError) {
    return !PASSING_WINDOWS_FAILURES.has(error.category);
  }
  if (error instanceof RangeError) return platform !== "win32";
  return error instanceof Error && "code" in error && REFUSED_FOLDER_CODES.has(error.code);
}

async function unusable(folder: string, platform: NodeJS.Platform): Promise<boolean> {
  let metadata: Stats;
  try {
    metadata = await lstat(folder);
  } catch {
    return false;
  }
  try {
    if (platform === "win32") bindWindowsPrivateDirectory(dirname(folder), folder);
    else if (!ownFolder(metadata)) return true;
    await readCredentialEnvelopeDirectory(folder);
    return false;
  } catch (error) {
    return folderIsTheCause(error, platform);
  }
}

export async function findUnusableKeyFolder(
  folders: KeyFolders,
  platform: NodeJS.Platform = process.platform,
): Promise<UnusableKeyFolder | null> {
  if (await unusable(folders.credentialRoot, platform)) return "key-folder-unusable";
  return (await unusable(folders.telegramRoot, platform)) ? "telegram-folder-unusable" : null;
}

export function unusableKeyFolderFinder(
  folders: KeyFolders,
  platform: NodeJS.Platform = process.platform,
): FindUnusableKeyFolder {
  return async () => {
    const folder = await findUnusableKeyFolder(folders, platform);
    return folder === "telegram-folder-unusable" && platform !== "darwin" ? null : folder;
  };
}

export function withNamedKeyFolder<Vault extends CredentialVault>(
  vault: Vault,
  find: FindUnusableKeyFolder,
): Vault {
  const named = async (result: CredentialWriteResult): Promise<CredentialWriteResult> => {
    if (result.status === "configured" || !STORAGE_FAILURES.has(result.reason)) return result;
    const folder = await find();
    return folder === null ? result : { slot: result.slot, status: "refused", reason: folder };
  };
  return {
    ...vault,
    writeCredential: async (input, behavior) => named(await vault.writeCredential(input, behavior)),
    runExclusiveMutation: (operation) =>
      vault.runExclusiveMutation((mutation) =>
        operation({
          ...mutation,
          writeCredential: async (input, behavior) =>
            named(await mutation.writeCredential(input, behavior)),
        }),
      ),
  };
}

export async function deleteResultWithKeyFolder(
  credential: DesktopCredentialId,
  result: DesktopCredentialDeleteResult,
  find: FindUnusableKeyFolder,
): Promise<DesktopCredentialDeleteResult> {
  if (result.status === "deleted") return result;
  const notSeen = KEY_NOT_SEEN.has(result.reason);
  if (!notSeen && !STORAGE_FAILURES.has(result.reason)) return result;
  const folder = await find();
  if (folder === null || (notSeen && folder !== "key-folder-unusable")) return result;
  return { credential, status: "refused", reason: folder };
}
