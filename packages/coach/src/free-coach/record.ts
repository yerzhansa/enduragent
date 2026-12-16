import { readFileSync, statSync } from "node:fs";
import { chmod, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { FreeCoachRecordSchema, type FreeCoachRecord } from "@enduragent/coach-contract";
import { atomicWriteJson } from "@enduragent/core";
import { emptyFreeCoachRecord } from "./machine.js";

export const FREE_COACH_RECORD_FILE = "free-coach.json";
const MAX_RECORD_BYTES = 65_536;

export interface FreeCoachRecordStore {
  read(): FreeCoachRecord;
  write(record: FreeCoachRecord): Promise<void>;
}

export function createFreeCoachRecordStore(configDir: string): FreeCoachRecordStore {
  const path = join(configDir, FREE_COACH_RECORD_FILE);
  let writes: Promise<void> = Promise.resolve();
  return {
    read() {
      try {
        if (statSync(path).size > MAX_RECORD_BYTES) return emptyFreeCoachRecord();
        const parsed = FreeCoachRecordSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
        return parsed.success ? parsed.data : emptyFreeCoachRecord();
      } catch {
        return emptyFreeCoachRecord();
      }
    },
    write(record) {
      const value = FreeCoachRecordSchema.parse(record);
      const work = writes.then(async () => {
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        if (process.platform !== "win32") await chmod(dirname(path), 0o700);
        await atomicWriteJson(path, value);
      });
      writes = Promise.allSettled([work]).then(() => undefined);
      return work;
    },
  };
}
