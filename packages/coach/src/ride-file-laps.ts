import type { RideLaps } from "@enduragent/engine/calendar";
import {
  createRideFileLapRepository,
  type RideFileLapRepository,
  type RideFileRead,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import type { RideFileAnswer, RideFilePort } from "./ride-file-icu.js";
import {
  lapsOffThread,
  type RideFileParseLimits,
  type UnreadableCause,
} from "./ride-file-thread.js";
import { saveIfRideInApp } from "./ride-in-app.js";

export interface RideFileRide {
  readonly activityId: string;
  readonly providerActivityId: string;
  readonly startS: number;
}

export interface RideFileLapsRead {
  readonly laps: RideLaps;
  readonly download: RideFileRide | null;
}

export interface RideFileLaps {
  read(ride: RideFileRide, open: boolean): Promise<RideFileLapsRead>;
  start(download: RideFileRide | null): void;
  settled(activityId: string): Promise<void>;
}

const OPEN_AGAIN_AFTER_MS = 10_000;

type Pending =
  | { readonly kind: "downloading" }
  | { readonly kind: "failed"; readonly atMs: number };

const READING: RideLaps = { kind: "reading" };
const FAILED: RideLaps = { kind: "failed" };
const UNREADABLE_EVENTS: Readonly<Record<UnreadableCause, string>> = {
  "out-of-memory": "ride_file_parse_out_of_memory",
  "timed-out": "ride_file_parse_timed_out",
};

async function storedLaps(
  repository: RideFileLapRepository,
  ride: RideFileRide,
): Promise<RideLaps | undefined> {
  const stored = await repository.read(ride.activityId);
  if (stored === undefined) return undefined;
  if (stored.kind === "no-file") return { kind: "no-file", readAtMs: stored.readAtMs };
  return {
    kind: "read",
    readAtMs: stored.readAtMs,
    laps: stored.laps.map((lap) => ({
      startS: Math.max(0, lap.startUtc - ride.startS),
      elapsedS: lap.elapsedS,
      timerS: lap.timerS,
    })),
  };
}

export function storedRideFileLaps(store: SqlStore): RideFileLaps {
  const repository = createRideFileLapRepository(store);
  return {
    async read(ride) {
      return { laps: (await storedLaps(repository, ride)) ?? READING, download: null };
    },
    start(download) {
      if (download !== null) throw new TypeError("Stored ride laps never start a download.");
    },
    settled() {
      return Promise.resolve();
    },
  };
}

export function rideFileLaps(deps: {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly file: Pick<RideFilePort, "read">;
  readonly now: () => number;
  readonly logger?: { warn(event: string): void };
  readonly parseLimits?: RideFileParseLimits;
}): RideFileLaps {
  const repository = createRideFileLapRepository(deps.store);
  const pending = new Map<string, Pending>();
  const downloads = new Map<string, Promise<void>>();
  let parsing: Promise<unknown> = Promise.resolve();

  const parsedInTurn = (bytes: Uint8Array, rideStartS: number) => {
    const start = () => lapsOffThread(bytes, rideStartS, deps.parseLimits);
    const turn = parsing.then(start, start);
    parsing = turn;
    return turn;
  };

  const fileRead = async (answer: RideFileAnswer, rideStartS: number): Promise<RideFileRead> => {
    switch (answer.kind) {
      case "none":
        return { kind: "no-file", readAtMs: deps.now() };
      case "too-large":
        return { kind: "file", laps: [], readAtMs: deps.now() };
      case "file": {
        const found = await parsedInTurn(answer.bytes, rideStartS);
        if (found.kind === "not-a-ride-file") throw new Error("The answer is not a ride file.");
        if (found.kind === "unreadable") {
          deps.logger?.warn(UNREADABLE_EVENTS[found.cause]);
          return { kind: "file", laps: [], readAtMs: deps.now() };
        }
        return { kind: "file", laps: found.laps, readAtMs: deps.now() };
      }
    }
  };

  const download = async (ride: RideFileRide): Promise<void> => {
    const answer = await deps.file.read(ride.providerActivityId);
    const read = await fileRead(answer, ride.startS);
    await saveIfRideInApp(deps.store, ride, () => repository.save(ride.activityId, read));
  };

  return {
    async read(ride, open) {
      const stored = await storedLaps(repository, ride);
      if (stored !== undefined) return { laps: stored, download: null };
      const known = pending.get(ride.activityId);
      if (known?.kind === "downloading") return { laps: READING, download: null };
      if (known?.kind === "failed" && (!open || deps.now() - known.atMs < OPEN_AGAIN_AFTER_MS)) {
        return { laps: FAILED, download: null };
      }
      pending.set(ride.activityId, { kind: "downloading" });
      return { laps: READING, download: ride };
    },
    start(ride) {
      if (ride === null) return;
      const running = download(ride).then(
        () => {
          pending.delete(ride.activityId);
        },
        () => {
          pending.set(ride.activityId, { kind: "failed", atMs: deps.now() });
          deps.logger?.warn("ride_file_laps_not_read");
        },
      );
      downloads.set(ride.activityId, running);
      void running.finally(() => {
        if (downloads.get(ride.activityId) === running) downloads.delete(ride.activityId);
      });
    },
    settled(activityId) {
      return downloads.get(activityId) ?? Promise.resolve();
    },
  };
}
