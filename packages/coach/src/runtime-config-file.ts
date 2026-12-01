import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export function replacePrivateFile(path: string, content: string | Uint8Array): void {
  const temporaryPath = `${path}.tmp.${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(temporaryPath, content, { mode: 0o600 });
    chmodSync(temporaryPath, 0o600);
    renameSync(temporaryPath, path);
  } catch (error) {
    try {
      unlinkSync(temporaryPath);
    } catch (cleanupError) {
      if ((cleanupError as NodeJS.ErrnoException).code !== "ENOENT") {
        process.emitWarning("Could not remove a temporary runtime config file.");
      }
    }
    throw error;
  }
}

export interface RuntimeConfigFileSnapshot {
  readonly content?: Buffer;
}

export function captureRuntimeConfigFile(configDir: string): RuntimeConfigFileSnapshot {
  const path = join(configDir, "config.yaml");
  return existsSync(path) ? { content: readFileSync(path) } : {};
}

export function restoreRuntimeConfigFile(
  configDir: string,
  snapshot: RuntimeConfigFileSnapshot,
): void {
  const path = join(configDir, "config.yaml");
  if (snapshot.content !== undefined) {
    replacePrivateFile(path, snapshot.content);
    return;
  }
  try {
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
