import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  type BigIntStats,
} from "node:fs";
import { join } from "node:path";
import type { SerializeCredentialEnvelopeMutation } from "./credential-envelope-lock.js";
import { syncDirectory } from "./durable-atomic-replace.js";
import {
  isDesktopSendersList,
  isLegacyTelegramHomeFile,
  LEGACY_ACCESS_RESET_FILE_NAME,
  LEGACY_ALLOWED_SENDERS_FILE_NAME,
  LEGACY_TELEGRAM_PROFILE_FILE_NAME,
  legacyTelegramAppFile,
} from "./legacy-telegram-files.js";

const MAXIMUM_SENDERS_LIST_BYTES = 1_048_576n;
const COMMAND_MENUS_FOLDER_NAME = "telegram-command-menus";
const BOT_MENUS_FOLDER_NAME = /^[0-9a-f]{64}$/;
const MENU_FILE_NAME = /^(?:default|[a-z]{2}|chat-\d+)\.sha256$/;
const USAGE_SESSION_FILE_NAME = /^usage-session-telegram-desktop\.json(?:\.tmp\.[0-9a-f]{8})?$/;

export interface LegacyTelegramCleanupInput {
  readonly telegramRoot: string;
  readonly athleteHome: string;
  readonly serializeEnvelopeMutation: SerializeCredentialEnvelopeMutation;
  readonly platform?: NodeJS.Platform;
  readonly unlinkFile?: (path: string) => void;
  readonly syncDirectory?: (root: string) => Promise<void>;
  readonly report?: (line: string) => void;
}

interface Disk {
  readonly unlinkFile: (path: string) => void;
  readonly syncAll: (folders: readonly string[]) => Promise<boolean>;
}

interface FoundFiles {
  readonly paths: readonly string[];
  readonly complete: boolean;
}

interface FileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
}

type HomeRemoval = "gone" | "left" | "list-changed";
type Place = "app-folder" | "athlete-home";

function attempt(operation: () => void): boolean {
  try {
    operation();
    return true;
  } catch {
    return false;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function inspect(path: string): BigIntStats | undefined {
  return lstatSync(path, { bigint: true, throwIfNoEntry: false });
}

function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

function createDisk(input: LegacyTelegramCleanupInput): Disk {
  const platform = input.platform ?? process.platform;
  const sync = input.syncDirectory ?? ((root: string): Promise<void> => syncDirectory(root));
  return {
    unlinkFile: input.unlinkFile ?? unlinkSync,
    syncAll: async (folders) => {
      if (platform === "win32") return true;
      try {
        for (const folder of folders) await sync(folder);
        return true;
      } catch {
        return false;
      }
    },
  };
}

function appFileRank(name: string): number {
  if (name === LEGACY_TELEGRAM_PROFILE_FILE_NAME) return 0;
  return legacyTelegramAppFile(name) === "token" ? 1 : 2;
}

function knownAppFiles(root: string): string[] {
  return namesIn(root)
    .filter((name) => legacyTelegramAppFile(name) !== undefined)
    .sort((left, right) => appFileRank(left) - appFileRank(right));
}

async function removeAppFolderFiles(root: string, disk: Disk): Promise<boolean> {
  if (inspect(root)?.isDirectory() !== true) return false;
  for (const name of knownAppFiles(root)) {
    const path = join(root, name);
    attempt(() => {
      const entry = inspect(path);
      if (entry?.isFile() === true || entry?.isSymbolicLink() === true) disk.unlinkFile(path);
    });
  }
  if (await disk.syncAll([root])) attempt(() => rmdirSync(root));
  return knownAppFiles(root).length > 0;
}

function regularFileIdentity(metadata: BigIntStats | undefined): FileIdentity | undefined {
  if (metadata?.isFile() !== true) return undefined;
  const { dev, ino, size, mtimeNs } = metadata;
  return { dev, ino, size, mtimeNs };
}

function sameIdentity(expected: FileIdentity, current: FileIdentity | undefined): boolean {
  return (
    current !== undefined &&
    current.dev === expected.dev &&
    current.ino === expected.ino &&
    current.size === expected.size &&
    current.mtimeNs === expected.mtimeNs
  );
}

function readDesktopList(path: string): FileIdentity | undefined {
  let descriptor: number | undefined;
  try {
    const identity = regularFileIdentity(inspect(path));
    if (identity === undefined || identity.size > MAXIMUM_SENDERS_LIST_BYTES) return undefined;
    descriptor = openSync(
      path,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    const opened = regularFileIdentity(fstatSync(descriptor, { bigint: true }));
    if (!sameIdentity(identity, opened)) return undefined;
    return isDesktopSendersList(readFileSync(descriptor)) ? identity : undefined;
  } catch {
    return undefined;
  } finally {
    const opened = descriptor;
    if (opened !== undefined) attempt(() => closeSync(opened));
  }
}

function unlinkWhileListUnchanged(
  path: string,
  list: string,
  identity: FileIdentity,
  unlinkFile: (path: string) => void,
): HomeRemoval {
  try {
    if (!sameIdentity(identity, regularFileIdentity(inspect(list)))) return "list-changed";
    unlinkFile(path);
    return "gone";
  } catch (error) {
    return isMissing(error) ? "gone" : "left";
  }
}

function regularFiles(candidates: () => readonly string[]): FoundFiles {
  const paths: string[] = [];
  let complete = attempt(() => paths.push(...candidates()));
  const found = paths.filter((path) => {
    try {
      return inspect(path)?.isFile() === true;
    } catch {
      complete = false;
      return false;
    }
  });
  return { paths: found, complete };
}

function pathsIn(folder: string, isOurs: (name: string) => boolean): string[] {
  return namesIn(folder)
    .filter(isOurs)
    .map((name) => join(folder, name));
}

function isFolder(path: string): boolean {
  return inspect(path)?.isDirectory() === true;
}

function botMenuFolders(home: string): string[] {
  const menus = join(home, COMMAND_MENUS_FOLDER_NAME);
  if (!isFolder(menus)) return [];
  return pathsIn(menus, (name) => BOT_MENUS_FOLDER_NAME.test(name)).filter(isFolder);
}

function menuFolders(home: string): string[] {
  const menus = join(home, COMMAND_MENUS_FOLDER_NAME);
  return isFolder(menus) ? [...botMenuFolders(home), menus] : [];
}

function menuAndSessionFiles(home: string): FoundFiles {
  let folders: readonly string[] = [];
  const foldersListed = attempt(() => {
    folders = botMenuFolders(home);
  });
  const found = [
    regularFiles(() => pathsIn(home, (name) => USAGE_SESSION_FILE_NAME.test(name))),
    ...folders.map((folder) =>
      regularFiles(() => pathsIn(folder, (name) => MENU_FILE_NAME.test(name))),
    ),
  ];
  return {
    paths: found.flatMap(({ paths }) => paths),
    complete: foldersListed && found.every(({ complete }) => complete),
  };
}

function removeEmptyMenuFolders(home: string, removeFolder: (path: string) => void): void {
  for (const folder of menuFolders(home)) removeFolder(folder);
}

function syncMenuFolders(home: string, disk: Disk): Promise<boolean> {
  return disk.syncAll(menuFolders(home));
}

function ourHomeFiles(home: string): FoundFiles {
  const named = regularFiles(() => pathsIn(home, isLegacyTelegramHomeFile));
  const menus = menuAndSessionFiles(home);
  return {
    paths: [...named.paths, ...menus.paths],
    complete: named.complete && menus.complete,
  };
}

async function removeOwnedHomeFiles(
  home: string,
  list: string,
  identity: FileIdentity,
  disk: Disk,
): Promise<void> {
  const remove = (path: string): HomeRemoval =>
    unlinkWhileListUnchanged(path, list, identity, disk.unlinkFile);
  for (const path of ourHomeFiles(home).paths) {
    if (remove(path) === "list-changed") return;
  }
  removeEmptyMenuFolders(home, (folder) =>
    unlinkWhileListUnchanged(folder, list, identity, rmdirSync),
  );
  const left = ourHomeFiles(home);
  if (!left.complete || left.paths.length > 0) return;
  const marker = join(home, LEGACY_ACCESS_RESET_FILE_NAME);
  if (inspect(marker)?.isFile() === true && remove(marker) !== "gone") return;
  if (!(await syncMenuFolders(home, disk))) return;
  if (!(await disk.syncAll([home]))) return;
  remove(list);
}

async function removeHomeFiles(home: string, disk: Disk): Promise<boolean> {
  const list = join(home, LEGACY_ALLOWED_SENDERS_FILE_NAME);
  const identity = readDesktopList(list);
  if (identity === undefined) return false;
  await removeOwnedHomeFiles(home, list, identity, disk);
  return inspect(list) !== undefined;
}

async function leavesFiles(part: () => Promise<boolean>): Promise<boolean> {
  try {
    return await part();
  } catch {
    return true;
  }
}

async function placesWithLeftovers(input: LegacyTelegramCleanupInput): Promise<readonly Place[]> {
  const disk = createDisk(input);
  try {
    return await input.serializeEnvelopeMutation(async () => {
      const left: Place[] = [];
      if (await leavesFiles(() => removeAppFolderFiles(input.telegramRoot, disk))) {
        left.push("app-folder");
      }
      if (await leavesFiles(() => removeHomeFiles(input.athleteHome, disk))) {
        left.push("athlete-home");
      }
      return left;
    });
  } catch {
    return ["app-folder", "athlete-home"];
  }
}

function reportToStderr(line: string): void {
  process.stderr.write(`${line}\n`);
}

export async function removeLegacyTelegramFiles(input: LegacyTelegramCleanupInput): Promise<void> {
  const report = input.report ?? reportToStderr;
  for (const place of await placesWithLeftovers(input)) {
    attempt(() => report(`desktop-legacy-telegram-files left ${place}`));
  }
}
