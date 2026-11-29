import { z } from "zod";
import type { SqlStore } from "../store/ports.js";

const CheckRowSchema = z.object({
  waited_at_ms: z.number().int().nonnegative(),
  answered_at_ms: z.number().int().nonnegative().nullable(),
});

export interface RideStreamCheck {
  readonly waitedAtMs: number;
  readonly answeredAtMs: number | null;
}

export interface RideStreamCheckRepository {
  read(activityId: string): Promise<RideStreamCheck | undefined>;
  waited(activityId: string, atMs: number): Promise<void>;
  answered(activityId: string, atMs: number): Promise<void>;
}

export function createRideStreamCheckRepository(
  store: Pick<SqlStore, "run" | "get">,
): RideStreamCheckRepository {
  return {
    async read(activityId) {
      const row = await store.get(
        "SELECT waited_at_ms,answered_at_ms FROM ride_stream_check WHERE activity_id=?",
        [activityId],
      );
      if (row === undefined) return undefined;
      const check = CheckRowSchema.parse(row);
      return { waitedAtMs: check.waited_at_ms, answeredAtMs: check.answered_at_ms };
    },
    async waited(activityId, atMs) {
      await store.run(
        "INSERT INTO ride_stream_check (activity_id,waited_at_ms) VALUES (?,?) ON CONFLICT DO NOTHING",
        [activityId, atMs],
      );
    },
    async answered(activityId, atMs) {
      await store.run(
        `INSERT INTO ride_stream_check (activity_id,waited_at_ms,answered_at_ms) VALUES (?,?,?)
ON CONFLICT (activity_id) DO UPDATE SET answered_at_ms=excluded.answered_at_ms`,
        [activityId, atMs, atMs],
      );
    },
  };
}
