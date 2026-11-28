import type {
  PlanCalendarRide,
  PlanCalendarRideDecision,
  PlanCalendarRideExpected,
  PlanCalendarRideMatch,
  PlanCalendarRideWorkout,
  PlanCalendarRpcResult,
} from "@enduragent/coach-contract";
import { isRacePlanWorkout, refreshPlanWorkoutMatches } from "@enduragent/engine";
import {
  readIcuCopies,
  storedIcuCopy,
  trainingWeeks,
  workoutOutcome,
} from "@enduragent/engine/calendar";
import {
  addCivilDays,
  createPlanCalendarMirrorRepository,
  createPlanWorkoutMatchRepository,
  PlanWorkoutMatchValidationError,
  type PlanRecord,
  type PlanWorkoutMatchDecision,
  type PlanWorkoutMatchRecord,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import {
  createTrainingHistoryReader,
  type MigratorStore,
  type RecordedFact,
  type SqlStore,
  type TrainingHistoryFactRow,
} from "@enduragent/kernel/store";
import { createLegacyPlanRepository } from "@enduragent/kernel-node/planning";
import type { PlanCalendarEditDeps } from "./plan-calendar-edit.js";
import { isoOf, latestRange } from "./plan-calendar-read.js";
import type { RideFtpReader } from "./one-ftp-rides.js";

export type PlanCalendarRidesRead = Extract<PlanCalendarRpcResult, { status: "rides" }>;

type RideStore = SqlStore & Pick<MigratorStore, "transaction">;

type Identity = PlanCalendarEditDeps["identity"];

export interface PlanCalendarRidesDeps {
  readonly store: RideStore;
  readonly identity: Identity;
  readonly todayDateKey: () => number;
  readonly changed: () => Promise<void>;
  readonly rideFtp: RideFtpReader;
}

interface DateRange {
  readonly startDateKey: number;
  readonly endDateKey: number;
}

interface ActivePlan {
  readonly plan: PlanRecord;
  readonly workouts: ReadonlyMap<string, PlanWorkoutRecord>;
  readonly records: readonly PlanWorkoutMatchRecord[];
  readonly confirmedBy: ReadonlyMap<string, string>;
  readonly removed: ReadonlySet<string>;
}

const NEARBY_DAYS = 3;

function rideKind(subSport: string | null): PlanCalendarRide["kind"] {
  switch (subSport) {
    case "road":
      return "road";
    case "indoor_cycling":
    case "virtual_activity":
    case "spin":
      return "indoor";
    case "mountain":
    case "downhill":
    case "e_bike_mountain":
      return "mountain";
    case "gravel_cycling":
    case "cyclocross":
      return "gravel";
    default:
      return "other";
  }
}

function recorded(fact: RecordedFact<number>, max: number): number | null {
  return fact.kind === "recorded" ? Math.min(max, Math.max(0, fact.value)) : null;
}

function rounded(fact: RecordedFact<number>, max: number): number | null {
  const value = recorded(fact, max);
  return value === null ? null : Math.round(value);
}

async function activePlanRecord(store: RideStore): Promise<PlanRecord | null> {
  const active = await store.get("SELECT plan_id FROM planning_plan WHERE status='active'");
  if (typeof active?.plan_id !== "string") return null;
  return (await createLegacyPlanRepository(store).read(active.plan_id)) ?? null;
}

async function activePlan(store: RideStore): Promise<ActivePlan | null> {
  const plan = await activePlanRecord(store);
  if (plan === null) return null;
  const workouts = await createLegacyPlanRepository(store).readWorkouts(plan.id);
  const records = await createPlanWorkoutMatchRepository(store).readForPlan(plan.id);
  const copies = await readIcuCopies(createPlanCalendarMirrorRepository(store), plan.id);
  return {
    plan,
    workouts: new Map(workouts.map((workout) => [workout.id, workout])),
    records,
    confirmedBy: new Map(
      records
        .filter((record) => record.decision === "confirmed")
        .map((record) => [record.planWorkoutId, record.activityId]),
    ),
    removed: new Set(
      workouts
        .filter((workout) => storedIcuCopy(copies.get(workout.id)).kind === "removed-by-you")
        .map((workout) => workout.id),
    ),
  };
}

async function refreshSuggestions(
  store: RideStore,
  identity: Identity,
  range: DateRange,
): Promise<void> {
  const plan = await activePlanRecord(store);
  if (plan === null) return;
  const startDateKey = Math.max(range.startDateKey, plan.startDateKey);
  const endDateKey = Math.min(
    range.endDateKey,
    addCivilDays(plan.startDateKey, plan.totalWeeks * 7 - 1),
  );
  if (endDateKey < startDateKey) return;
  const copies = await readIcuCopies(createPlanCalendarMirrorRepository(store), plan.id);
  const workouts = await createLegacyPlanRepository(store).readWorkouts(plan.id);
  await refreshPlanWorkoutMatches({
    planId: plan.id,
    workouts: workouts.filter(
      (workout) => storedIcuCopy(copies.get(workout.id)).kind !== "removed-by-you",
    ),
    startDateKey,
    endDateKey,
    repository: createPlanWorkoutMatchRepository(store),
    identity: {
      newId: () => identity.newUlid(),
      deviceId: () => identity.deviceId(),
      stamp: () => identity.hlcStamp(),
    },
  });
}

function workoutView(workout: PlanWorkoutRecord): PlanCalendarRideWorkout {
  return {
    planWorkoutId: workout.id,
    name: workout.name,
    dateKey: workout.dateKey,
    durationS: workout.durationS,
  };
}

function freeFor(context: ActivePlan, planWorkoutId: string, activityId: string): boolean {
  const owner = context.confirmedBy.get(planWorkoutId);
  return owner === undefined || owner === activityId;
}

export interface ConfirmedMatch {
  readonly record: PlanWorkoutMatchRecord;
  readonly workout: PlanWorkoutRecord;
}

function confirmedIn(context: ActivePlan, activityId: string): ConfirmedMatch | undefined {
  const record = context.records.find(
    (entry) =>
      entry.activityId === activityId &&
      entry.decision === "confirmed" &&
      context.workouts.has(entry.planWorkoutId),
  );
  const workout = record === undefined ? undefined : context.workouts.get(record.planWorkoutId);
  return record === undefined || workout === undefined ? undefined : { record, workout };
}

function rideMatch(
  activityId: string,
  context: ActivePlan,
  todayDateKey: number,
): PlanCalendarRideMatch {
  const mine = context.records.filter((record) => record.activityId === activityId);
  const found = confirmedIn(context, activityId);
  if (found !== undefined) {
    const { record: confirmed, workout: confirmedWorkout } = found;
    const outcome = workoutOutcome({
      workout: {
        dateKey: confirmed.activityDateKey,
        durationS: confirmedWorkout.durationS,
        place: "in-plan",
      },
      match: {
        kind: "confirmed",
        matchId: confirmed.id,
        activityId: confirmed.activityId,
        activityDateKey: confirmed.activityDateKey,
        activityDurationS: confirmed.activityDurationS,
      },
      todayDateKey,
      lastFinishedSync: { kind: "never" },
    });
    return {
      kind: "confirmed",
      ...workoutView(confirmedWorkout),
      outcome: outcome.kind === "done-differently" ? "done-differently" : "done-as-planned",
      by: confirmed.source === "platform" ? "intervals" : "you",
    };
  }
  const suggested = mine.find(
    (record) =>
      record.decision === "suggested" &&
      context.workouts.has(record.planWorkoutId) &&
      !context.removed.has(record.planWorkoutId) &&
      freeFor(context, record.planWorkoutId, activityId),
  );
  const suggestedWorkout =
    suggested === undefined ? undefined : context.workouts.get(suggested.planWorkoutId);
  return suggestedWorkout === undefined
    ? { kind: "none" }
    : { kind: "suggested", ...workoutView(suggestedWorkout) };
}

function eligible(
  workout: PlanWorkoutRecord,
  ride: { readonly activityId: string; readonly dateKey: number },
  context: ActivePlan,
): boolean {
  return (
    workout.dateKey >= addCivilDays(ride.dateKey, -NEARBY_DAYS) &&
    workout.dateKey <= addCivilDays(ride.dateKey, NEARBY_DAYS) &&
    !isRacePlanWorkout(workout) &&
    !context.removed.has(workout.id) &&
    freeFor(context, workout.id, ride.activityId)
  );
}

function otherWorkouts(
  ride: { readonly activityId: string; readonly dateKey: number },
  match: PlanCalendarRideMatch,
  context: ActivePlan,
): PlanCalendarRideWorkout[] {
  return [...context.workouts.values()]
    .filter(
      (workout) =>
        eligible(workout, ride, context) &&
        (match.kind === "none" || workout.id !== match.planWorkoutId),
    )
    .sort((left, right) => left.dateKey - right.dateKey || left.id.localeCompare(right.id))
    .slice(0, 32)
    .map(workoutView);
}

async function intervalsRides(store: SqlStore, range: DateRange): Promise<ReadonlySet<string>> {
  const rows = await store.all(
    `SELECT DISTINCT sr.session_key FROM source_record sr
JOIN session s ON s.session_key=sr.session_key
WHERE sr.source='intervals-icu' AND s.local_date_key BETWEEN ? AND ?`,
    [range.startDateKey, range.endDateKey],
  );
  return new Set(
    rows.flatMap((row) => (typeof row.session_key === "string" ? [row.session_key] : [])),
  );
}

function rideView(
  row: TrainingHistoryFactRow,
  fromIntervals: boolean,
  context: ActivePlan | null,
  todayDateKey: number,
  ftp: PlanCalendarRide["ftp"],
): PlanCalendarRide {
  const dateKey = Number(row.localDate.replaceAll("-", ""));
  const seconds = row.movingSeconds ?? row.elapsedSeconds;
  const match: PlanCalendarRideMatch =
    context === null ? { kind: "none" } : rideMatch(row.id, context, todayDateKey);
  return {
    activityId: row.id,
    dateKey,
    startEpochSeconds: row.startEpochSeconds,
    timezoneOffsetSeconds: row.timezoneOffsetSeconds,
    name: row.title === null || row.title.trim().length === 0 ? null : row.title.trim(),
    kind: rideKind(row.subSport),
    fromIntervals,
    sport: "cycling",
    durationS: seconds === null ? null : Math.max(0, Math.round(seconds)),
    distanceM: row.distanceMeters,
    load: rounded(row.load, 10_000),
    averagePowerW: rounded(row.averagePowerWatts, 20_000),
    averageHeartRateBpm: rounded(row.averageHeartRateBpm, 500),
    perceivedExertion: recorded(row.perceivedExertion, 10),
    match,
    otherWorkouts:
      context === null ? [] : otherWorkouts({ activityId: row.id, dateKey }, match, context),
    ftp,
  };
}

async function ridesInside(
  store: SqlStore,
  todayDateKey: number,
  range: DateRange,
  context: ActivePlan | null,
  rideFtp: RideFtpReader,
): Promise<PlanCalendarRide[]> {
  if (range.endDateKey < range.startDateKey) return [];
  const window = await createTrainingHistoryReader(store).readWindow({
    start: isoOf(range.startDateKey),
    end: isoOf(range.endDateKey),
  });
  const fromIntervals = await intervalsRides(store, range);
  const ftps = await rideFtp(
    window.rows.map((row) => ({
      activityId: row.id,
      startEpochSeconds: row.startEpochSeconds,
      indoor: rideKind(row.subSport) === "indoor",
    })),
  );
  return [...window.rows]
    .sort(
      (left, right) =>
        right.localDate.localeCompare(left.localDate) ||
        right.startEpochSeconds - left.startEpochSeconds ||
        left.id.localeCompare(right.id),
    )
    .map((row) =>
      rideView(
        row,
        fromIntervals.has(row.id),
        context,
        todayDateKey,
        ftps.get(row.id) ?? { kind: "unknown" },
      ),
    );
}

export interface RideInPlan {
  readonly ride: PlanCalendarRide;
  readonly planned: boolean;
  readonly confirmed: ConfirmedMatch | null;
  readonly week: {
    readonly index: number;
    readonly workouts: readonly PlanCalendarRideWorkout[];
  } | null;
}

const WEEK_WORKOUTS = 14;

export async function readRideInPlan(
  store: RideStore,
  todayDateKey: number,
  activityId: string,
  rideFtp: RideFtpReader,
): Promise<RideInPlan | undefined> {
  const session = await store.get(
    "SELECT local_date_key FROM session WHERE session_key=? AND sport='cycling'",
    [activityId],
  );
  if (typeof session?.local_date_key !== "number") return undefined;
  const day = { startDateKey: session.local_date_key, endDateKey: session.local_date_key };
  const context = await activePlan(store);
  const ride = (await ridesInside(store, todayDateKey, day, context, rideFtp)).find(
    (entry) => entry.activityId === activityId,
  );
  if (ride === undefined) return undefined;
  const week =
    context === null
      ? undefined
      : trainingWeeks(context.plan).find(
          (entry) => ride.dateKey >= entry.startDateKey && ride.dateKey <= entry.endDateKey,
        );
  return {
    ride,
    planned: context !== null,
    confirmed: (context === null ? undefined : confirmedIn(context, activityId)) ?? null,
    week:
      context === null || week === undefined
        ? null
        : {
            index: week.index,
            workouts: [...context.workouts.values()]
              .filter(
                (workout) =>
                  workout.dateKey >= week.startDateKey &&
                  workout.dateKey <= week.endDateKey &&
                  !context.removed.has(workout.id),
              )
              .sort(
                (left, right) => left.dateKey - right.dateKey || left.id.localeCompare(right.id),
              )
              .slice(0, WEEK_WORKOUTS)
              .map(workoutView),
          },
  };
}

export async function readRides(
  deps: {
    readonly store: RideStore;
    readonly identity: Identity;
    readonly todayDateKey: number;
    readonly rideFtp: RideFtpReader;
  },
  requested: DateRange,
): Promise<PlanCalendarRidesRead> {
  const range = latestRange(requested);
  return deps.store.transaction(async () => {
    if (range.endDateKey >= range.startDateKey) {
      await refreshSuggestions(deps.store, deps.identity, range);
    }
    const context = await activePlan(deps.store);
    const rides = await ridesInside(deps.store, deps.todayDateKey, range, context, deps.rideFtp);
    return {
      status: "rides",
      todayDateKey: deps.todayDateKey,
      plan:
        context === null
          ? null
          : {
              planId: context.plan.id,
              weeks: trainingWeeks(context.plan).map((week) => ({
                index: week.index,
                startDateKey: week.startDateKey,
                endDateKey: week.endDateKey,
              })),
            },
      rides,
    };
  });
}

type Refusal = Extract<PlanCalendarRpcResult, { status: "refused" }>;

function refused(reason: Refusal["reason"]): Refusal {
  return { status: "refused", reason };
}

function targetOf(decision: PlanCalendarRideDecision): string | null {
  return decision.kind === "extra" ? null : decision.planWorkoutId;
}

function releaseDecision(
  record: PlanWorkoutMatchRecord,
): Exclude<PlanWorkoutMatchDecision, "suggested"> | null {
  if (record.decision === "suggested") return "rejected";
  if (record.decision !== "confirmed") return null;
  return record.source === "platform" ? "unpaired" : "rejected";
}

function sameMatch(expected: PlanCalendarRideExpected, current: PlanCalendarRideMatch): boolean {
  if (expected.kind === "none" || current.kind === "none") return expected.kind === current.kind;
  return expected.kind === current.kind && expected.planWorkoutId === current.planWorkoutId;
}

function decisionFits(
  decision: PlanCalendarRideDecision,
  current: PlanCalendarRideMatch,
  target: PlanWorkoutRecord | null,
  ride: { readonly activityId: string; readonly dateKey: number },
  context: ActivePlan,
): boolean {
  switch (decision.kind) {
    case "extra":
      return true;
    case "confirm":
      return (
        current.kind !== "none" &&
        current.planWorkoutId === decision.planWorkoutId &&
        (current.kind === "confirmed" || !context.removed.has(current.planWorkoutId))
      );
    case "rematch":
      return target !== null && eligible(target, ride, context);
  }
}

export async function decideRide(
  deps: PlanCalendarRidesDeps,
  request: {
    readonly planId: string;
    readonly activityId: string;
    readonly expected: PlanCalendarRideExpected;
    readonly decision: PlanCalendarRideDecision;
  },
): Promise<PlanCalendarRpcResult> {
  const refusal = await deps.store
    .transaction(async (): Promise<Refusal | null> => {
      const context = await activePlan(deps.store);
      if (context === null || context.plan.id !== request.planId) return refused("no-active-plan");
      const session = await deps.store.get(
        "SELECT local_date_key FROM session WHERE session_key=? AND sport='cycling'",
        [request.activityId],
      );
      const dateKey = session?.local_date_key;
      if (typeof dateKey !== "number") return refused("match-changed");
      const matches = createPlanWorkoutMatchRepository(deps.store);
      const observation = (await matches.listActivities(dateKey, dateKey)).find(
        (activity) => activity.activityId === request.activityId,
      );
      if (observation === undefined) return refused("match-changed");
      const targetId = targetOf(request.decision);
      const target = targetId === null ? null : context.workouts.get(targetId);
      if (target === undefined) return refused("match-changed");
      const ride = { activityId: request.activityId, dateKey };
      const shown = rideMatch(request.activityId, context, deps.todayDateKey());
      if (
        !sameMatch(request.expected, shown) ||
        !decisionFits(request.decision, shown, target, ride, context)
      ) {
        return refused("match-changed");
      }
      const mine = context.records.filter((record) => record.activityId === request.activityId);
      const current = target === null ? undefined : mine.find((r) => r.planWorkoutId === target.id);
      const deviceId = await deps.identity.deviceId();
      const decide = async (
        record: PlanWorkoutMatchRecord,
        decision: Exclude<PlanWorkoutMatchDecision, "suggested">,
      ): Promise<void> => {
        const stamp = deps.identity.hlcStamp();
        await matches.decide({
          id: record.id,
          decision,
          decidedAtMs: Math.max(stamp.physicalMs, record.observedAtMs),
          deviceId,
          hlcPhysicalMs: stamp.physicalMs,
          hlcCounter: stamp.counter,
        });
      };
      const record = (
        planWorkoutId: string,
        kind:
          | { readonly source: "heuristic"; readonly decision: "confirmed" }
          | {
              readonly source: "platform";
              readonly decision: "unpaired";
              readonly providerActivityId: string;
              readonly providerEventId: number;
            },
      ): PlanWorkoutMatchRecord => {
        const stamp = deps.identity.hlcStamp();
        return {
          id: deps.identity.newUlid(),
          planId: context.plan.id,
          planWorkoutId,
          activityId: request.activityId,
          providerActivityId: observation.providerActivityId,
          providerEventId: null,
          ...kind,
          activityDateKey: observation.dateKey,
          activitySport: observation.sport,
          activityDurationS:
            observation.durationS !== null && observation.durationS > 0
              ? observation.durationS
              : null,
          observedAtMs: stamp.physicalMs,
          decidedAtMs: stamp.physicalMs,
          deviceId,
          hlcPhysicalMs: stamp.physicalMs,
          hlcCounter: stamp.counter,
        };
      };
      for (const row of mine) {
        if (row.planWorkoutId === target?.id) continue;
        const release = releaseDecision(row);
        if (release !== null) await decide(row, release);
      }
      const pairedEventId = observation.pairedEventId;
      const paired =
        pairedEventId === null
          ? undefined
          : (await matches.readProviderIdentities(context.plan.id)).find(
              (identity) => identity.providerEventId === pairedEventId,
            );
      if (
        pairedEventId !== null &&
        paired !== undefined &&
        paired.planWorkoutId !== target?.id &&
        observation.providerActivityId !== null
      ) {
        await matches.observe(
          record(paired.planWorkoutId, {
            source: "platform",
            decision: "unpaired",
            providerActivityId: observation.providerActivityId,
            providerEventId: pairedEventId,
          }),
        );
      }
      if (target === null) return null;
      const unpaired = current?.source === "platform" && current.decision === "unpaired";
      if (current === undefined || unpaired) {
        if (unpaired) await matches.clearUnpaired(current.id);
        const stored = await matches.observe(
          record(target.id, { source: "heuristic", decision: "confirmed" }),
        );
        if (stored === null) throw new PlanWorkoutMatchValidationError("already-confirmed");
      } else if (current.decision !== "confirmed") {
        await decide(current, "confirmed");
      }
      return null;
    })
    .catch((error: unknown): Refusal => {
      if (error instanceof PlanWorkoutMatchValidationError && error.code === "already-confirmed") {
        return refused("match-changed");
      }
      throw error;
    });
  if (refusal !== null) return refusal;
  void deps.changed();
  const read = await deps.store.transaction(() =>
    readRideInPlan(deps.store, deps.todayDateKey(), request.activityId, deps.rideFtp),
  );
  return read === undefined ? refused("match-changed") : { status: "ride", ride: read.ride };
}
