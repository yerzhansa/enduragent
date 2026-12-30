import { Worker, type WorkerOptions } from "node:worker_threads";
import { RideRowFieldsSchema, type RideFileLap } from "@enduragent/kernel/planning";
import { storable, type FileLaps } from "./ride-file-parse.js";

export interface RideFileParseLimits {
  readonly ms: number;
  readonly heapMiB: number;
}

const RIDE_FILE_PARSE_LIMITS: RideFileParseLimits = Object.freeze({
  ms: 10_000,
  heapMiB: 256,
});

const YOUNG_GENERATION_MIB = 16;

export type UnreadableCause = "out-of-memory" | "timed-out";

type ThreadLaps = FileLaps | { readonly kind: "unreadable"; readonly cause: UnreadableCause };

function workerSource(): { readonly url: URL; readonly options: WorkerOptions } {
  return import.meta.url.endsWith(".ts")
    ? {
        url: new URL("./ride-file-worker.ts", import.meta.url),
        options: { execArgv: ["--import", "tsx"] },
      }
    : { url: new URL("./ride-file-worker.js", import.meta.url), options: {} };
}

function lapOf(value: unknown): RideFileLap | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("startUtc" in value) ||
    !("elapsedS" in value) ||
    !("timerS" in value)
  ) {
    return null;
  }
  const { startUtc, elapsedS, timerS } = value;
  if (typeof startUtc !== "number" || typeof elapsedS !== "number" || typeof timerS !== "number") {
    return null;
  }
  if (!("fields" in value)) return { startUtc, elapsedS, timerS };
  const fields = RideRowFieldsSchema.safeParse(value.fields);
  return fields.success ? { startUtc, elapsedS, timerS, fields: fields.data } : null;
}

function fileLapsOf(message: unknown): FileLaps | null {
  if (typeof message !== "object" || message === null || !("laps" in message)) return null;
  const found = message.laps;
  if (typeof found !== "object" || found === null || !("kind" in found)) return null;
  if (found.kind === "not-a-ride-file") return { kind: "not-a-ride-file" };
  if (found.kind !== "ride-file" || !("laps" in found) || !Array.isArray(found.laps)) return null;
  const laps: RideFileLap[] = [];
  for (const value of found.laps) {
    const lap = lapOf(value);
    if (lap === null) return null;
    laps.push(lap);
  }
  return storable(laps) ? { kind: "ride-file", laps } : null;
}

function outOfMemory(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ERR_WORKER_OUT_OF_MEMORY";
}

export function lapsOffThread(
  bytes: Uint8Array,
  rideStartS: number,
  limits: RideFileParseLimits = RIDE_FILE_PARSE_LIMITS,
): Promise<ThreadLaps> {
  return new Promise((resolve, reject) => {
    const owned = new Uint8Array(bytes);
    const source = workerSource();
    const worker = new Worker(source.url, {
      ...source.options,
      workerData: { bytes: owned, rideStartS },
      transferList: [owned.buffer],
      resourceLimits: {
        maxOldGenerationSizeMb: limits.heapMiB,
        maxYoungGenerationSizeMb: YOUNG_GENERATION_MIB,
      },
    });
    let settled = false;
    const settle = (finish: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
      void worker.terminate();
    };
    const timer = setTimeout(
      () => setImmediate(() => settle(() => resolve({ kind: "unreadable", cause: "timed-out" }))),
      limits.ms,
    );
    timer.unref();
    worker.once("message", (message: unknown) => {
      const laps = fileLapsOf(message);
      settle(() =>
        laps === null ? reject(new Error("The ride file worker answered badly.")) : resolve(laps),
      );
    });
    worker.once("error", (error) =>
      settle(() =>
        outOfMemory(error)
          ? resolve({ kind: "unreadable", cause: "out-of-memory" })
          : reject(error),
      ),
    );
    worker.once("exit", () =>
      settle(() => reject(new Error("The ride file worker stopped before it answered."))),
    );
  });
}
