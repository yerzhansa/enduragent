import { z } from "zod";
import type { SqlStore } from "../store/ports.js";
import { RideRowFieldsSchema, type RideRowFields } from "./ride-file-lap-repository.js";

const MAX_INTERVALS = 2_000;

const ReadRowSchema = z.object({
  read_at_ms: z.number().int().nonnegative(),
  intervals_json: z.string(),
});

const IntervalsSchema = z.array(RideRowFieldsSchema).max(MAX_INTERVALS);

export interface RideIntervalRead {
  readonly readAtMs: number;
  readonly intervals: readonly RideRowFields[];
}

export interface RideIntervalRepository {
  read(activityId: string): Promise<RideIntervalRead | undefined>;
  save(activityId: string, read: RideIntervalRead): Promise<void>;
}

export function storableRideIntervals(intervals: readonly unknown[]): boolean {
  return IntervalsSchema.safeParse(intervals).success;
}

export function createRideIntervalRepository(
  store: Pick<SqlStore, "run" | "get">,
): RideIntervalRepository {
  return {
    async read(activityId) {
      const row = await store.get(
        "SELECT read_at_ms,intervals_json FROM ride_interval_read WHERE activity_id=?",
        [activityId],
      );
      if (row === undefined) return undefined;
      const read = ReadRowSchema.parse(row);
      return {
        readAtMs: read.read_at_ms,
        intervals: IntervalsSchema.parse(JSON.parse(read.intervals_json)),
      };
    },
    async save(activityId, read) {
      await store.run(
        `INSERT INTO ride_interval_read (activity_id,read_at_ms,intervals_json) VALUES (?,?,?)
ON CONFLICT(activity_id) DO UPDATE SET read_at_ms=excluded.read_at_ms, intervals_json=excluded.intervals_json`,
        [activityId, read.readAtMs, JSON.stringify(IntervalsSchema.parse(read.intervals))],
      );
    },
  };
}
