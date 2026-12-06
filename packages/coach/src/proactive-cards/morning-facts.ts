import type { CoachCardWorkout, MorningCheckFacts } from "@enduragent/coach-contract";
import type { MorningCheckWriterFacts } from "@enduragent/engine/coach-text-writer";
import { isEventPlanWorkout } from "@enduragent/engine/calendar";
import { addCivilDays } from "@enduragent/kernel/planning";
import {
  createTrainingHistoryReader,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { isoOf } from "../plan-calendar-read.js";
import { loadRidePlan, readPlanSpans, spanHolds } from "../plan-calendar-ride-plans.js";

export const BASELINE_DAYS = 28;
const RECENT_LOAD_DAYS = 3;

export interface WellnessMorning {
  readonly dateKey: number;
  readonly hrvMs: number | null;
  readonly sleepS: number | null;
  readonly form: number | null;
  readonly restingHeartRateBpm: number | null;
}

type Store = SqlStore & Pick<MigratorStore, "transaction">;

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function formOf(fieldsJson: unknown): number | null {
  if (typeof fieldsJson !== "string") return null;
  let fields: unknown;
  try {
    fields = JSON.parse(fieldsJson);
  } catch {
    return null;
  }
  if (fields === null || typeof fields !== "object" || !("load" in fields)) return null;
  const load = fields.load;
  if (load === null || typeof load !== "object") return null;
  const fitness = "fitness" in load ? finite(load.fitness) : null;
  const fatigue = "fatigue" in load ? finite(load.fatigue) : null;
  return fitness === null || fatigue === null ? null : fitness - fatigue;
}

export async function readWellnessMornings(
  store: SqlStore,
  todayDateKey: number,
): Promise<WellnessMorning[]> {
  const rows = await store.all(
    "SELECT date_key, hrv, sleep_s, resting_hr, fields_json FROM wellness WHERE date_key BETWEEN ? AND ? ORDER BY date_key",
    [addCivilDays(todayDateKey, -BASELINE_DAYS), todayDateKey],
  );
  return rows.flatMap((row) =>
    typeof row.date_key === "number"
      ? [
          {
            dateKey: row.date_key,
            hrvMs: finite(row.hrv),
            sleepS: finite(row.sleep_s),
            form: formOf(row.fields_json),
            restingHeartRateBpm: finite(row.resting_hr),
          },
        ]
      : [],
  );
}

export function wellnessArrived(
  mornings: readonly WellnessMorning[],
  todayDateKey: number,
): boolean {
  const today = mornings.find((morning) => morning.dateKey === todayDateKey);
  return (
    today !== undefined &&
    (today.hrvMs !== null || today.sleepS !== null || today.restingHeartRateBpm !== null)
  );
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? null)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function within(value: number | null, min: number, max: number): number | null {
  if (value === null) return null;
  const whole = Math.round(value);
  return whole >= min && whole <= max ? whole : null;
}

type Field = "hrvMs" | "sleepS" | "form" | "restingHeartRateBpm";

export function morningFacts(
  mornings: readonly WellnessMorning[],
  todayDateKey: number,
): { readonly card: MorningCheckFacts; readonly writer: MorningCheckWriterFacts["facts"] } {
  const today = mornings.find((morning) => morning.dateKey === todayDateKey);
  const start = addCivilDays(todayDateKey, -BASELINE_DAYS);
  const before = mornings.filter(
    (morning) => morning.dateKey >= start && morning.dateKey < todayDateKey,
  );
  const usual = (field: Field) =>
    median(before.flatMap((morning) => (morning[field] === null ? [] : [morning[field]])));
  const fact = (field: Field) => ({ today: today?.[field] ?? null, usual: usual(field) });
  const hrv = within(today?.hrvMs ?? null, 1, 500);
  const hrvUsual = usual("hrvMs");
  return {
    card: {
      hrv:
        hrv === null
          ? null
          : {
              ms: hrv,
              changePercent:
                hrvUsual === null || hrvUsual <= 0
                  ? null
                  : Math.min(
                      1_000,
                      Math.max(-100, Math.round(((hrv - hrvUsual) / hrvUsual) * 100)),
                    ),
            },
      sleepS: within(today?.sleepS ?? null, 0, 31_536_000),
      form: within(today?.form ?? null, -500, 500),
      restingHeartRateBpm: within(today?.restingHeartRateBpm ?? null, 1, 300),
    },
    writer: {
      hrvMs: fact("hrvMs"),
      sleepS: fact("sleepS"),
      form: fact("form"),
      restingHeartRateBpm: fact("restingHeartRateBpm"),
    },
  };
}

export async function readRecentLoad(
  store: SqlStore,
  todayDateKey: number,
): Promise<MorningCheckWriterFacts["recentLoad"]> {
  const days = Array.from({ length: RECENT_LOAD_DAYS }, (_, index) =>
    isoOf(addCivilDays(todayDateKey, index - RECENT_LOAD_DAYS)),
  );
  const window = await createTrainingHistoryReader(store).readWindow({
    start: days[0] ?? isoOf(todayDateKey),
    end: days[days.length - 1] ?? isoOf(todayDateKey),
  });
  return days.map((date) => {
    const loads = window.rows.flatMap((row) =>
      row.localDate === date && row.load.kind === "recorded" ? [row.load.value] : [],
    );
    return {
      date,
      load: loads.length === 0 ? null : Math.round(loads.reduce((sum, load) => sum + load, 0)),
    };
  });
}

export async function readTodayWorkout(
  store: Store,
  todayDateKey: number,
  dateKeyOfMs: (ms: number) => number,
): Promise<CoachCardWorkout | null> {
  const spans = await readPlanSpans(store, { todayDateKey, dateKeyOfMs });
  const active = spans.find((span) => span.status === "active" && spanHolds(span, todayDateKey));
  const context = active === undefined ? null : await loadRidePlan(store, active);
  if (context === null) return null;
  const workout = [...context.workouts.values()]
    .filter(
      (entry) =>
        entry.dateKey === todayDateKey &&
        !context.removed.has(entry.id) &&
        !context.confirmedBy.has(entry.id),
    )
    .sort(
      (left, right) =>
        (right.durationS ?? -1) - (left.durationS ?? -1) || left.id.localeCompare(right.id),
    )[0];
  if (workout === undefined) return null;
  return {
    planWorkoutId: workout.id,
    name: workout.name,
    durationS: isEventPlanWorkout(workout) ? null : workout.durationS,
  };
}
