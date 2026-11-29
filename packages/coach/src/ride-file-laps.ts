import type { RideLaps } from "@enduragent/engine/calendar";
import { createRideFileLapRepository, type RideFileRead } from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import type { RideFileAnswer, RideFilePort } from "./ride-file-icu.js";
import { lapsInFile } from "./ride-file-parse.js";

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
}

const OPEN_AGAIN_AFTER_MS = 10_000;

type Pending =
  | { readonly kind: "downloading" }
  | { readonly kind: "failed"; readonly atMs: number };

const READING: RideLaps = { kind: "reading" };
const FAILED: RideLaps = { kind: "failed" };

async function fileRead(
  answer: RideFileAnswer,
  rideStartS: number,
  now: () => number,
): Promise<RideFileRead> {
  switch (answer.kind) {
    case "none":
      return { kind: "no-file", readAtMs: now() };
    case "too-large":
      return { kind: "file", laps: [], readAtMs: now() };
    case "file": {
      const found = await lapsInFile(answer.bytes, rideStartS);
      if (found.kind === "not-a-ride-file") throw new Error("The answer is not a ride file.");
      return { kind: "file", laps: found.laps, readAtMs: now() };
    }
  }
}

export function rideFileLaps(deps: {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly file: RideFilePort;
  readonly now: () => number;
  readonly logger?: { warn(event: string): void };
}): RideFileLaps {
  const repository = createRideFileLapRepository(deps.store);
  const pending = new Map<string, Pending>();

  const download = async (ride: RideFileRide): Promise<void> => {
    const answer = await deps.file.read(ride.providerActivityId);
    const read = await fileRead(answer, ride.startS, deps.now);
    await deps.store.transaction(() => repository.save(ride.activityId, read));
  };

  return {
    async read(ride, open) {
      const stored = await repository.read(ride.activityId);
      if (stored?.kind === "no-file") {
        return { laps: { kind: "no-file", readAtMs: stored.readAtMs }, download: null };
      }
      if (stored !== undefined) {
        return {
          laps: {
            kind: "read",
            readAtMs: stored.readAtMs,
            laps: stored.laps.map((lap) => ({
              startS: Math.max(0, lap.startUtc - ride.startS),
              elapsedS: lap.elapsedS,
              timerS: lap.timerS,
            })),
          },
          download: null,
        };
      }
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
      download(ride).then(
        () => {
          pending.delete(ride.activityId);
        },
        () => {
          pending.set(ride.activityId, { kind: "failed", atMs: deps.now() });
          deps.logger?.warn("ride_file_laps_not_read");
        },
      );
    },
  };
}
