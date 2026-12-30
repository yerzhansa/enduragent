import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

const REAL_FOLDERS = [".cycling-coach", ".enduragent"];

function physicalPath(path: string): string {
  const isThere = lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  if (isThere) return realpathSync.native(path);
  const parent = dirname(path);
  return parent === path ? path : join(physicalPath(parent), basename(path));
}

function comparable(path: string): string {
  return `${physicalPath(resolve(path))}${sep}`.toLowerCase();
}

export function realCoachFolderOf(path: string, userHome: string): string | undefined {
  const target = comparable(path);
  return REAL_FOLDERS.map((name) => join(userHome, name)).find((folder) =>
    target.startsWith(comparable(folder)),
  );
}
