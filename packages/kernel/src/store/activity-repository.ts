import type { RepairFixer } from "../ingest/repair/types.js";
import type { PoolLengthDistanceInput } from "../ingest/pool-size-rescale.js";

export interface WorkoutRow {
  readonly workout_key: string;
  readonly start_utc: number;
  readonly tz_offset_s: number | null;
  readonly name: string | null;
  readonly notes: string | null;
  readonly is_multisport: number;
  readonly dedup_cluster_id: string;
}
export interface SessionRow {
  readonly session_key: string;
  readonly workout_key: string;
  readonly session_seq: number;
  readonly sport: string;
  readonly sub_sport: string | null;
  readonly start_utc: number;
  readonly tz_offset_s: number | null;
  readonly local_date_key: number;
  readonly elapsed_s: number | null;
  readonly timer_s: number | null;
  readonly moving_s: number | null;
  readonly distance_m: number | null;
  readonly is_transition: number;
  readonly summary_json: string | null;
}
export interface LapRow {
  readonly lap_key: string;
  readonly session_key: string;
  readonly lap_seq: number;
  readonly start_utc: number | null;
  readonly elapsed_s: number | null;
  readonly timer_s: number | null;
  readonly distance_m: number | null;
  readonly summary_json: string | null;
}
export interface SwimLengthRow {
  readonly length_key: string;
  readonly lap_key: string;
  readonly length_seq: number;
  readonly start_utc: number | null;
  readonly elapsed_s: number | null;
  readonly timer_s: number | null;
  readonly strokes: number | null;
  readonly stroke_type: string | null;
  readonly length_type: string | null;
  readonly distance_m: number | null;
}
export interface StreamRow {
  readonly stream_key: string;
  readonly session_key: string;
  readonly channel: string;
  readonly encoding: "f64:raw:zdeflate:le";
  readonly sample_rate: null;
  readonly n: number;
  readonly data: Uint8Array;
}
export interface RepairLogFact {
  readonly sessionKey: string;
  readonly fixer: RepairFixer;
  readonly channel: string;
  readonly changedIndices: readonly number[];
  readonly params: Readonly<Record<string, unknown>>;
}
export interface PoolSessionInput {
  readonly sessionKey: string;
  readonly sourceSessionDistanceM: number | null;
  readonly lengths: readonly PoolLengthDistanceInput[];
}
export interface ActivityRows {
  readonly workout: WorkoutRow;
  readonly sessions: readonly SessionRow[];
  readonly laps: readonly LapRow[];
  readonly swimLengths: readonly SwimLengthRow[];
  readonly streams: readonly StreamRow[];
  readonly repairLogs: readonly RepairLogFact[];
  readonly poolSessions: readonly PoolSessionInput[];
}
