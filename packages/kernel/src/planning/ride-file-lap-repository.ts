import { z } from "zod";
import type { SqlStore } from "../store/ports.js";

const SecondsSchema = z.number().int().min(0).max(31_536_000);

const ReadRowSchema = z.object({
  read_at_ms: z.number().int().nonnegative(),
  outcome: z.enum(["file", "no-file"]),
});

const LapRowSchema = z.object({
  start_utc: z.number().int().nonnegative(),
  elapsed_s: SecondsSchema,
  timer_s: SecondsSchema,
});

export interface RideFileLap {
  readonly startUtc: number;
  readonly elapsedS: number;
  readonly timerS: number;
}

export type RideFileRead =
  | {
      readonly kind: "file";
      readonly readAtMs: number;
      readonly laps: readonly RideFileLap[];
    }
  | { readonly kind: "no-file"; readonly readAtMs: number };

export interface RideFileLapRepository {
  read(activityId: string): Promise<RideFileRead | undefined>;
  save(activityId: string, read: RideFileRead): Promise<void>;
}

type LapStore = Pick<SqlStore, "run" | "get" | "all">;

export function storableRideFileLap(lap: RideFileLap): boolean {
  return LapRowSchema.safeParse({
    start_utc: lap.startUtc,
    elapsed_s: lap.elapsedS,
    timer_s: lap.timerS,
  }).success;
}

export function createRideFileLapRepository(store: LapStore): RideFileLapRepository {
  return {
    async read(activityId) {
      const row = await store.get(
        "SELECT read_at_ms,outcome FROM ride_file_read WHERE activity_id=?",
        [activityId],
      );
      if (row === undefined) return undefined;
      const read = ReadRowSchema.parse(row);
      if (read.outcome === "no-file") return { kind: "no-file", readAtMs: read.read_at_ms };
      const laps = await store.all(
        "SELECT start_utc,elapsed_s,timer_s FROM ride_file_lap WHERE activity_id=? ORDER BY lap_seq",
        [activityId],
      );
      return {
        kind: "file",
        readAtMs: read.read_at_ms,
        laps: laps.map((lap) => {
          const parsed = LapRowSchema.parse(lap);
          return { startUtc: parsed.start_utc, elapsedS: parsed.elapsed_s, timerS: parsed.timer_s };
        }),
      };
    },
    async save(activityId, read) {
      const known = await store.get("SELECT 1 AS known FROM ride_file_read WHERE activity_id=?", [
        activityId,
      ]);
      if (known !== undefined) return;
      await store.run(
        "INSERT INTO ride_file_read (activity_id,read_at_ms,outcome) VALUES (?,?,?)",
        [activityId, read.readAtMs, read.kind],
      );
      if (read.kind === "no-file") return;
      for (const [lapSeq, lap] of read.laps.entries()) {
        await store.run(
          "INSERT INTO ride_file_lap (activity_id,lap_seq,start_utc,elapsed_s,timer_s) VALUES (?,?,?,?,?)",
          [activityId, lapSeq, lap.startUtc, lap.elapsedS, lap.timerS],
        );
      }
    },
  };
}
