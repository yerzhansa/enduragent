import { homedir } from "node:os";
import { app } from "electron";
import { keyFoldersArgument } from "./key-folder-names.js";

export function systemKeyFoldersArguments(): readonly string[] {
  if (process.platform === "win32") return [];
  return [keyFoldersArgument({ userData: app.getPath("userData"), home: homedir() })];
}
