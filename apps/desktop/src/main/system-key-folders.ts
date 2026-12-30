import { homedir } from "node:os";
import { app } from "electron";
import { keyFoldersArgument } from "./key-folder-names.js";

export function systemKeyFoldersArgument(): string {
  return keyFoldersArgument({
    userData: app.getPath("userData"),
    home: homedir(),
    platform: process.platform,
    environment: process.env,
  });
}
