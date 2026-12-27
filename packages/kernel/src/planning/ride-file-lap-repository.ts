import { z } from "zod";
import type { SqlStore } from "../store/ports.js";

const SecondsSchema = z.number().int().min(0).max(31_536_000);

const ReadRowSchema = z.object({
  read_at_ms: z.number().int().nonnegative(),
  outcome: z.enum(["file", "no-file"]),
  fields_kept: z.union([z.literal(0), z.literal(1)]),
});

export const RideRowFieldsSchema = z
  .record(
    z.string().min(1).max(64),
    z.union([
      z.number().finite(),
      z.string().max(64),
      z.boolean(),
      z.array(z.number().finite().nullable()).max(64),
    ]),
  )
  .refine((fields) => Object.keys(fields).length <= 256);

export type RideRowFieldValue = number | string | boolean | readonly (number | null)[];
export type RideRowFields = Readonly<Record<string, RideRowFieldValue>>;

const LapRowSchema = z.object({
  start_utc: z.number().int().nonnegative(),
  elapsed_s: SecondsSchema,
  timer_s: SecondsSchema,
});

const StoredLapRowSchema = LapRowSchema.extend({ fields_json: z.string() });

export interface RideFileLap {
  readonly startUtc: number;
  readonly elapsedS: number;
  readonly timerS: number;
  readonly fields?: RideRowFields;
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
  replace(activityId: string, read: RideFileRead): Promise<void>;
}

type LapStore = Pick<SqlStore, "run" | "get" | "all">;

export function storableRideFileLap(lap: RideFileLap): boolean {
  return (
    LapRowSchema.safeParse({
      start_utc: lap.startUtc,
      elapsed_s: lap.elapsedS,
      timer_s: lap.timerS,
    }).success &&
    (lap.fields === undefined || RideRowFieldsSchema.safeParse(lap.fields).success)
  );
}

export function rideFileFieldsKept(read: RideFileRead): boolean {
  return read.kind === "no-file" || read.laps.every((lap) => lap.fields !== undefined);
}

export function createRideFileLapRepository(store: LapStore): RideFileLapRepository {
  const insert = async (activityId: string, read: RideFileRead): Promise<void> => {
    await store.run(
      "INSERT INTO ride_file_read (activity_id,read_at_ms,outcome,fields_kept) VALUES (?,?,?,?)",
      [activityId, read.readAtMs, read.kind, rideFileFieldsKept(read) ? 1 : 0],
    );
    if (read.kind === "no-file") return;
    for (const [lapSeq, lap] of read.laps.entries()) {
      await store.run(
        "INSERT INTO ride_file_lap (activity_id,lap_seq,start_utc,elapsed_s,timer_s,fields_json) VALUES (?,?,?,?,?,?)",
        [
          activityId,
          lapSeq,
          lap.startUtc,
          lap.elapsedS,
          lap.timerS,
          JSON.stringify(RideRowFieldsSchema.parse(lap.fields ?? {})),
        ],
      );
    }
  };
  return {
    async read(activityId) {
      const row = await store.get(
        "SELECT read_at_ms,outcome,fields_kept FROM ride_file_read WHERE activity_id=?",
        [activityId],
      );
      if (row === undefined) return undefined;
      const read = ReadRowSchema.parse(row);
      if (read.outcome === "no-file") return { kind: "no-file", readAtMs: read.read_at_ms };
      const laps = await store.all(
        "SELECT start_utc,elapsed_s,timer_s,fields_json FROM ride_file_lap WHERE activity_id=? ORDER BY lap_seq",
        [activityId],
      );
      return {
        kind: "file",
        readAtMs: read.read_at_ms,
        laps: laps.map((lap) => {
          const parsed = StoredLapRowSchema.parse(lap);
          const times = {
            startUtc: parsed.start_utc,
            elapsedS: parsed.elapsed_s,
            timerS: parsed.timer_s,
          };
          return read.fields_kept === 1
            ? { ...times, fields: RideRowFieldsSchema.parse(JSON.parse(parsed.fields_json)) }
            : times;
        }),
      };
    },
    async save(activityId, read) {
      const known = await store.get("SELECT 1 AS known FROM ride_file_read WHERE activity_id=?", [
        activityId,
      ]);
      if (known !== undefined) return;
      await insert(activityId, read);
    },
    async replace(activityId, read) {
      await store.run("DELETE FROM ride_file_read WHERE activity_id=?", [activityId]);
      await insert(activityId, read);
    },
  };
}
