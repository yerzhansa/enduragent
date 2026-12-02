import type { CoachTextFrom } from "@enduragent/engine/calendar";
import {
  coachTextComparison,
  coachTextRace,
  type CoachTextFacts,
  type CoachTextMatched,
  type CoachTextRecentWeek,
} from "@enduragent/engine/coach-text-writer";
import { addCivilDays, createPlanWorkoutNoteRepository } from "@enduragent/kernel/planning";
import { createTrainingHistoryReader, type SqlStore } from "@enduragent/kernel/store";
import type { RideDetailRead } from "./plan-calendar-ride-detail.js";
import { isoOf } from "./plan-calendar-read.js";
import type { RideInPlan } from "./plan-calendar-rides.js";

export interface VerdictContext {
  readonly read: RideInPlan;
  readonly shown: RideDetailRead;
}

const RECENT_WEEKS = 4;

export interface VerdictFacts {
  readonly facts: CoachTextFacts;
  readonly from: CoachTextFrom;
}

export function verdictFrom(context: VerdictContext): CoachTextFrom {
  const file = context.shown.data.file;
  if (file === "typed-in" || file === "summary-only") return "summary";
  const detail = context.shown.detail;
  return detail !== null && coachTextComparison(detail)?.comparedBy === "laps" ? "laps" : "file";
}

async function matchedOf(
  store: SqlStore,
  context: VerdictContext,
  hasWeek: boolean,
): Promise<CoachTextMatched> {
  const { read, shown } = context;
  const match = read.ride.match;
  if (match.kind === "confirmed") {
    const note = await createPlanWorkoutNoteRepository(store).read(match.planWorkoutId);
    const noteBeforeRide = note?.text ?? null;
    const detail = shown.detail;
    if (detail?.kind === "race") {
      return { kind: "race", race: coachTextRace(detail, match.name), noteBeforeRide };
    }
    return {
      kind: "workout",
      workout: { date: isoOf(match.dateKey), name: match.name, durationS: match.durationS },
      outcome: match.outcome,
      comparison: detail === null ? null : coachTextComparison(detail),
      noteBeforeRide,
    };
  }
  if (hasWeek) return { kind: "extra" };
  return read.planned ? { kind: "outside-plan" } : { kind: "no-plan" };
}

async function recentWeeksOf(
  store: SqlStore,
  rideDateKey: number,
): Promise<readonly CoachTextRecentWeek[]> {
  const first = addCivilDays(rideDateKey, -7 * RECENT_WEEKS);
  const { rows } = await createTrainingHistoryReader(store).readWindow({
    start: isoOf(first),
    end: isoOf(addCivilDays(rideDateKey, -1)),
  });
  return Array.from({ length: RECENT_WEEKS }, (_, index) => {
    const start = addCivilDays(first, 7 * index);
    const end = addCivilDays(start, 6);
    const inWeek = rows.filter((row) => {
      const dateKey = Number(row.localDate.replaceAll("-", ""));
      return dateKey >= start && dateKey <= end;
    });
    const loads = inWeek.flatMap((row) => (row.load.kind === "recorded" ? [row.load.value] : []));
    return {
      start: isoOf(start),
      end: isoOf(end),
      rides: inWeek.length,
      durationS: Math.round(
        inWeek.reduce((total, row) => total + (row.movingSeconds ?? row.elapsedSeconds ?? 0), 0),
      ),
      load: loads.length === 0 ? null : Math.round(loads.reduce((total, load) => total + load, 0)),
    };
  });
}

export async function verdictFactsOf(
  store: SqlStore,
  context: VerdictContext,
  noteAfterRide: string | null,
): Promise<VerdictFacts> {
  const { read, shown } = context;
  const ride = read.ride;
  const week =
    read.week === null
      ? null
      : {
          trainingWeek: read.week.index,
          workouts: read.week.workouts.map((workout) => ({
            date: isoOf(workout.dateKey),
            name: workout.name,
            durationS: workout.durationS,
          })),
        };
  const matched = await matchedOf(store, context, week !== null);
  return {
    from: verdictFrom(context),
    facts: {
      ride: {
        recorded: shown.data.file === "typed-in" ? "typed-in" : "file",
        date: isoOf(ride.dateKey),
        kind: ride.kind,
        name: ride.name,
        durationS: ride.durationS,
        distanceM: ride.distanceM,
        load: ride.load,
        averagePowerW: ride.averagePowerW,
        averageHeartRateBpm: ride.averageHeartRateBpm,
        perceivedExertion: ride.perceivedExertion,
      },
      matched,
      week,
      recentWeeks:
        matched.kind === "no-plan" || matched.kind === "outside-plan"
          ? await recentWeeksOf(store, ride.dateKey)
          : null,
      noteAfterRide,
    },
  };
}
