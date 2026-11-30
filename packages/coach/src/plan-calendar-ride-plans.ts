import type { PlanCalendarRidePlan, PlanCalendarRideWorkout } from "@enduragent/coach-contract";
import { refreshPlanWorkoutMatches } from "@enduragent/engine";
import { readIcuCopies, storedIcuCopy, trainingWeeks } from "@enduragent/engine/calendar";
import {
  addCivilDays,
  createPlanCalendarMirrorRepository,
  createPlanRepository,
  createPlanWorkoutMatchRepository,
  type PlanRecord,
  type PlanSummaryRecord,
  type PlanWorkoutMatchRecord,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";
import type { PlanCalendarEditDeps } from "./plan-calendar-edit.js";
import { raceRoleOf, readPlanRaces, type PlanRaces } from "./plan-races.js";

export const CLOSED_PLAN_DECIDE_DAYS = 14;

type PlanStore = SqlStore & Pick<MigratorStore, "transaction">;

export interface RidePlanClock {
  readonly todayDateKey: number;
  readonly dateKeyOfMs: (ms: number) => number;
}

export interface PlanSpan {
  readonly planId: string;
  readonly status: PlanCalendarRidePlan["status"];
  readonly startDateKey: number;
  readonly lastDateKey: number;
}

export interface RidePlan {
  readonly plan: PlanRecord;
  readonly status: PlanCalendarRidePlan["status"];
  readonly lastDateKey: number;
  readonly workouts: ReadonlyMap<string, PlanWorkoutRecord>;
  readonly records: readonly PlanWorkoutMatchRecord[];
  readonly confirmedBy: ReadonlyMap<string, string>;
  readonly removed: ReadonlySet<string>;
  readonly races: PlanRaces;
}

export function workoutView(
  workout: PlanWorkoutRecord,
  context: RidePlan,
): PlanCalendarRideWorkout {
  const race = raceRoleOf(workout, context.races);
  return {
    planWorkoutId: workout.id,
    name: workout.name,
    dateKey: workout.dateKey,
    durationS: workout.durationS,
    ...(race === null ? {} : { race }),
  };
}

function spanOf(plan: PlanSummaryRecord, clock: RidePlanClock): PlanSpan {
  const plannedLastDateKey = addCivilDays(plan.startDateKey, plan.totalWeeks * 7 - 1);
  const base = { planId: plan.planId, startDateKey: plan.startDateKey };
  if (plan.closedAtMs === null) {
    return { ...base, status: "active", lastDateKey: plannedLastDateKey };
  }
  const lastDateKey =
    plan.closeReason === "completed"
      ? plannedLastDateKey
      : Math.min(plannedLastDateKey, clock.dateKeyOfMs(plan.closedAtMs));
  return {
    ...base,
    status:
      clock.todayDateKey <= addCivilDays(lastDateKey, CLOSED_PLAN_DECIDE_DAYS)
        ? "closed"
        : "closed-read-only",
    lastDateKey,
  };
}

export async function readPlanSpans(
  store: PlanStore,
  clock: RidePlanClock,
): Promise<readonly PlanSpan[]> {
  return (await createPlanRepository(store).listPlans()).map((plan) => spanOf(plan, clock));
}

export function spanHolds(span: PlanSpan, dateKey: number): boolean {
  return dateKey >= span.startDateKey && dateKey <= span.lastDateKey;
}

export function owningSpan(spans: readonly PlanSpan[], dateKey: number): PlanSpan | undefined {
  return spans.find((span) => spanHolds(span, dateKey));
}

export interface RideDay {
  readonly activityId: string;
  readonly dateKey: number;
}

export interface RidePlans {
  readonly spans: readonly PlanSpan[];
  readonly heldBy: ReadonlyMap<string, ReadonlySet<string>>;
}

interface DateRange {
  readonly startDateKey: number;
  readonly endDateKey: number;
}

export async function readHeldBy(store: PlanStore, range: DateRange): Promise<RidePlans["heldBy"]> {
  const rows = await store.all(
    `SELECT DISTINCT match.activity_id,match.plan_id FROM plan_workout_match match
JOIN session s ON s.session_key=match.activity_id
WHERE match.decision='confirmed' AND s.local_date_key BETWEEN ? AND ?`,
    [range.startDateKey, range.endDateKey],
  );
  const heldBy = new Map<string, Set<string>>();
  for (const row of rows) {
    if (typeof row.activity_id !== "string" || typeof row.plan_id !== "string") continue;
    const holders = heldBy.get(row.activity_id) ?? new Set<string>();
    holders.add(row.plan_id);
    heldBy.set(row.activity_id, holders);
  }
  return heldBy;
}

export async function readRidePlans(
  store: PlanStore,
  clock: RidePlanClock,
  range: DateRange,
): Promise<RidePlans> {
  return { spans: await readPlanSpans(store, clock), heldBy: await readHeldBy(store, range) };
}

export function spanForRide(plans: RidePlans, ride: RideDay): PlanSpan | undefined {
  const holders = plans.heldBy.get(ride.activityId);
  return (
    plans.spans.find((span) => holders?.has(span.planId) === true) ??
    owningSpan(plans.spans, ride.dateKey) ??
    plans.spans.find((span) => span.status === "active")
  );
}

export async function loadRidePlan(store: PlanStore, span: PlanSpan): Promise<RidePlan | null> {
  const plans = createLegacyPlanRepository(store);
  const plan = await plans.read(span.planId);
  if (plan === undefined) return null;
  const records = await createPlanWorkoutMatchRepository(store).readForPlan(plan.id);
  const confirmedBy = new Map(
    records
      .filter((record) => record.decision === "confirmed")
      .map((record) => [record.planWorkoutId, record.activityId]),
  );
  const workouts = (await plans.readWorkouts(plan.id)).filter(
    (workout) =>
      span.status === "active" ||
      workout.dateKey <= span.lastDateKey ||
      confirmedBy.has(workout.id),
  );
  const copies = await readIcuCopies(createPlanCalendarMirrorRepository(store), plan.id);
  return {
    plan,
    status: span.status,
    lastDateKey: span.lastDateKey,
    workouts: new Map(workouts.map((workout) => [workout.id, workout])),
    records,
    confirmedBy,
    removed: new Set(
      workouts
        .filter((workout) => storedIcuCopy(copies.get(workout.id)).kind === "removed-by-you")
        .map((workout) => workout.id),
    ),
    races: await readPlanRaces(store, plan.id),
  };
}

export type RidePlanFor = (ride: RideDay) => Promise<RidePlan | null>;

export function ridePlanLoader(store: PlanStore, plans: RidePlans): RidePlanFor {
  const loaded = new Map<string, Promise<RidePlan | null>>();
  return async (ride) => {
    const span = spanForRide(plans, ride);
    if (span === undefined) return null;
    const known = loaded.get(span.planId);
    if (known !== undefined) return known;
    const loading = loadRidePlan(store, span);
    loaded.set(span.planId, loading);
    return loading;
  };
}

function ownedDays(spans: readonly PlanSpan[], span: PlanSpan, range: DateRange): DateRange | null {
  const owned: number[] = [];
  for (
    let dateKey = Math.max(range.startDateKey, span.startDateKey);
    dateKey <= Math.min(range.endDateKey, span.lastDateKey);
    dateKey = addCivilDays(dateKey, 1)
  ) {
    if (owningSpan(spans, dateKey) === span) owned.push(dateKey);
  }
  const first = owned[0];
  const last = owned.at(-1);
  return first === undefined || last === undefined
    ? null
    : { startDateKey: first, endDateKey: last };
}

export async function refreshSuggestions(
  deps: { readonly store: PlanStore; readonly identity: PlanCalendarEditDeps["identity"] },
  spans: readonly PlanSpan[],
  range: DateRange,
): Promise<void> {
  for (const span of spans) {
    if (span.status === "closed-read-only") continue;
    const days = ownedDays(spans, span, range);
    const context = days === null ? null : await loadRidePlan(deps.store, span);
    if (days === null || context === null) continue;
    await refreshPlanWorkoutMatches({
      planId: context.plan.id,
      workouts: [...context.workouts.values()].filter(
        (workout) => !context.removed.has(workout.id),
      ),
      ...days,
      repository: createPlanWorkoutMatchRepository(deps.store),
      identity: {
        newId: () => deps.identity.newUlid(),
        deviceId: () => deps.identity.deviceId(),
        stamp: () => deps.identity.hlcStamp(),
      },
    });
  }
}

export function ridePlanView(context: RidePlan, dateKey: number): PlanCalendarRidePlan {
  return {
    planId: context.plan.id,
    name: context.plan.name,
    status: context.status,
    lastDateKey: context.lastDateKey,
    trainingWeek:
      trainingWeeks(context.plan).find(
        (week) => dateKey >= week.startDateKey && dateKey <= week.endDateKey,
      )?.index ?? null,
  };
}
