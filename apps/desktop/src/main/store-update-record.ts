import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFileSync } from "@enduragent/core";
import { createSafeLog } from "./safe-log.js";

export const STORE_UPDATE_RECORD_FILE_NAME = "store-update.json" as const;

const MAX_RECORD_BYTES = 1_024;
const INSTALL_RESULTS = ["started", "failed", "declined", "limit"] as const;

export type StoreInstallRecord = (typeof INSTALL_RESULTS)[number];

export interface StoreUpdateMemory {
  readonly downloaded: boolean;
  readonly install?: StoreInstallRecord;
}

export interface StoreUpdateRecord {
  read(): StoreUpdateMemory;
  write(memory: StoreUpdateMemory): boolean;
}

const EMPTY: StoreUpdateMemory = Object.freeze({ downloaded: false });

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function parseRecord(contents: string, version: string): StoreUpdateMemory | undefined {
  const value: unknown = JSON.parse(contents);
  if (typeof value !== "object" || value === null) return undefined;
  if (!("version" in value) || value.version !== version) return undefined;
  if (!("downloaded" in value) || typeof value.downloaded !== "boolean") return undefined;
  if (!("install" in value)) return { downloaded: value.downloaded };
  const install = INSTALL_RESULTS.find((result) => result === value.install);
  return install === undefined ? undefined : { downloaded: value.downloaded, install };
}

export function createStoreUpdateRecord(input: {
  readonly root: string;
  readonly version: string;
  readonly log?: (message: string) => void;
}): StoreUpdateRecord {
  const path = join(input.root, STORE_UPDATE_RECORD_FILE_NAME);
  const log = createSafeLog(input.log);

  const readFromDisk = (): StoreUpdateMemory | undefined => {
    try {
      if (statSync(path).size > MAX_RECORD_BYTES) return undefined;
      return parseRecord(readFileSync(path, "utf8"), input.version);
    } catch (error) {
      if (isMissing(error)) return EMPTY;
      log("desktop-store-update-record-failed read");
      return undefined;
    }
  };

  const write = (memory: StoreUpdateMemory): boolean => {
    try {
      if (!memory.downloaded && memory.install === undefined) {
        rmSync(path, { force: true });
        return true;
      }
      mkdirSync(input.root, { recursive: true, mode: 0o700 });
      atomicWriteFileSync(path, `${JSON.stringify({ version: input.version, ...memory })}\n`);
      return true;
    } catch {
      log("desktop-store-update-record-failed write");
      return false;
    }
  };

  return {
    read() {
      const memory = readFromDisk();
      if (memory !== undefined) return memory;
      write(EMPTY);
      return EMPTY;
    },
    write,
  };
}
