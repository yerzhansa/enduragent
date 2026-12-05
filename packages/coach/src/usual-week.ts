import {
  PLAN_CREATION_HISTORY_WEEKS,
  PlanCreationHistorySchema,
  PlanCreationWeekSchema,
  type CivilDateWindow,
  type PlanCreationBaseline,
  type PlanCreationHistory,
  type PlanCreationWeek,
  type PlanCreationWeekEvidence,
} from "@enduragent/coach-contract";
import { addCivilDays } from "@enduragent/engine/sport";
import {
  createTrainingCoverageReader,
  createTrainingHistoryReader,
  type CoverageCommitRow,
  type SqlReadStore,
} from "@enduragent/kernel/store";
import { z } from "zod";
import { foldCoverage, intersects } from "./training-history.js";

export interface UsualWeekRide {
  readonly localDate: string;
  readonly movingSeconds: number | null;
  readonly elapsedSeconds: number | null;
}

export interface UsualWeekPreference {
  readonly id: string;
  readonly value: unknown;
}

export interface UsualWeekInput {
  readonly rides: readonly UsualWeekRide[];
  readonly covered: boolean;
  readonly preference: UsualWeekPreference | null;
  readonly today: string;
  readonly firstDay: number;
}

export interface UsualWeek {
  readonly window: CivilDateWindow;
  readonly prefill: PlanCreationWeek | null;
  readonly history: PlanCreationHistory | null;
}

export interface UsualWeekSource {
  read(firstDay: number): Promise<UsualWeek>;
}

const DAYS_PER_WEEK = 7;
const FULLEST_WEEKS = 3;
const RIDE_DAY_MIN_WEEKS = 3;
const FIXED_MIN_RIDE_DAYS = 2;
const SECONDS_PER_HALF_HOUR = 1_800;
const WEEKLY_HOURS = { min: 1, max: 30 } as const;
const LONGEST_WORKOUT_HOURS = { min: 1, max: 8 } as const;
const USUAL_WEEK_PREFERENCE_KEY = "usual-week";

const PreferenceRowSchema = z.object({ id: z.string(), value_json: z.string() });
const PreferenceValueSchema = z.record(z.string(), z.unknown());

const nearestHalfHour = (seconds: number): number =>
  Math.round(seconds / SECONDS_PER_HALF_HOUR) / 2;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

function isoWeekday(date: string): number {
  return new Date(`${addCivilDays(date, 0)}T00:00:00Z`).getUTCDay() || DAYS_PER_WEEK;
}

const within = (date: string, window: CivilDateWindow): boolean =>
  window.start <= date && date <= window.end;

export function usualWeekWindow(today: string, firstDay: number): CivilDateWindow {
  if (!Number.isInteger(firstDay) || firstDay < 1 || firstDay > DAYS_PER_WEEK) {
    throw new RangeError("The first day of the week must be an ISO weekday from 1 to 7.");
  }
  const daysIntoWeek = (isoWeekday(today) - firstDay + DAYS_PER_WEEK) % DAYS_PER_WEEK;
  const currentWeekStart = addCivilDays(today, -daysIntoWeek);
  return {
    start: addCivilDays(currentWeekStart, -PLAN_CREATION_HISTORY_WEEKS * DAYS_PER_WEEK),
    end: addCivilDays(currentWeekStart, -1),
  };
}

export function usualWeekWindowCovered(
  commits: readonly CoverageCommitRow[],
  window: CivilDateWindow,
  calendarTimeZone: string,
): boolean {
  const coverage = foldCoverage(commits, calendarTimeZone, false);
  if (coverage.kind === "none" || coverage.reason !== null) return false;
  const ownedWhole = coverage.spans.some(
    (span) => span.start <= window.start && window.end <= span.end,
  );
  const droppedInside = [...coverage.datedLocalDates].some((date) => within(date, window));
  const undatedTouching = coverage.undatedWindows.some((span) => intersects(span, window));
  return ownedWhole && !droppedInside && !undatedTouching;
}

const rideSeconds = (ride: UsualWeekRide): number =>
  Math.round(ride.movingSeconds ?? ride.elapsedSeconds ?? 0);

function historyOf(rides: readonly UsualWeekRide[], window: CivilDateWindow): PlanCreationHistory {
  const weeks = Array.from({ length: PLAN_CREATION_HISTORY_WEEKS }, (_, index) => {
    const start = addCivilDays(window.start, index * DAYS_PER_WEEK);
    const inWeek = rides.filter((ride) =>
      within(ride.localDate, { start, end: addCivilDays(start, DAYS_PER_WEEK - 1) }),
    );
    return {
      start,
      rides: inWeek.length,
      seconds: inWeek.reduce((total, ride) => total + rideSeconds(ride), 0),
    };
  });
  return PlanCreationHistorySchema.parse({
    weeks,
    longestRideSeconds: rides.reduce((longest, ride) => Math.max(longest, rideSeconds(ride)), 0),
  });
}

function fullestWeeksMeanSeconds(history: PlanCreationHistory): number {
  const fullest = history.weeks
    .map((week) => week.seconds)
    .sort((left, right) => right - left)
    .slice(0, FULLEST_WEEKS);
  return fullest.reduce((total, seconds) => total + seconds, 0) / FULLEST_WEEKS;
}

export function weekEvidenceOf(
  history: PlanCreationHistory | null,
): PlanCreationWeekEvidence | null {
  return history === null
    ? null
    : {
        fullestWeeksMeanSeconds: Math.round(fullestWeeksMeanSeconds(history)),
        riddenWeeks: history.weeks.filter((week) => week.rides > 0).length,
        rideDayMinWeeks: RIDE_DAY_MIN_WEEKS,
      };
}

function baselineOf(history: PlanCreationHistory): PlanCreationBaseline {
  const riddenWeeks = history.weeks.filter((week) => week.rides > 0).length;
  if (riddenWeeks >= 5) return "regular";
  return riddenWeeks >= 2 ? "occasional" : "starting-again";
}

function rideDaysOf(rides: readonly UsualWeekRide[]): number[] {
  const ridesByWeekday = new Map<number, Set<string>>();
  for (const ride of rides) {
    const weekday = isoWeekday(ride.localDate);
    const dates = ridesByWeekday.get(weekday) ?? new Set<string>();
    ridesByWeekday.set(weekday, dates.add(ride.localDate));
  }
  return [...ridesByWeekday]
    .filter(([, dates]) => dates.size >= RIDE_DAY_MIN_WEEKS)
    .map(([weekday]) => weekday)
    .sort((left, right) => left - right);
}

function historyWeek(
  rides: readonly UsualWeekRide[],
  history: PlanCreationHistory,
  window: CivilDateWindow,
): PlanCreationWeek {
  const weeklyHoursLimit = clamp(
    nearestHalfHour(fullestWeeksMeanSeconds(history)),
    WEEKLY_HOURS.min,
    WEEKLY_HOURS.max,
  );
  const longestWorkoutHours = clamp(
    nearestHalfHour(history.longestRideSeconds),
    LONGEST_WORKOUT_HOURS.min,
    Math.min(LONGEST_WORKOUT_HOURS.max, weeklyHoursLimit),
  );
  const rideDays = rideDaysOf(rides);
  const shared = {
    weeklyHoursLimit,
    longestWorkoutHours,
    baseline: baselineOf(history),
    source: { kind: "history", windowStart: window.start, windowEnd: window.end },
  };
  return PlanCreationWeekSchema.parse(
    rideDays.length >= FIXED_MIN_RIDE_DAYS
      ? { mode: "fixed", usableWeekdays: rideDays, ...shared }
      : { mode: "flexible", ...shared },
  );
}

function preferenceWeek(preference: UsualWeekPreference | null): PlanCreationWeek | null {
  if (preference === null) return null;
  const value = PreferenceValueSchema.safeParse(preference.value);
  if (!value.success) return null;
  const week = PlanCreationWeekSchema.safeParse({
    ...value.data,
    source: { kind: "preference", preferenceId: preference.id },
  });
  return week.success ? week.data : null;
}

export function deriveUsualWeek(input: UsualWeekInput): UsualWeek {
  const window = usualWeekWindow(input.today, input.firstDay);
  const rides = input.rides.filter((ride) => within(ride.localDate, window));
  const history = input.covered ? historyOf(rides, window) : null;
  const fromHistory =
    history !== null && rides.length > 0 ? historyWeek(rides, history, window) : null;
  return { window, prefill: preferenceWeek(input.preference) ?? fromHistory, history };
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function activePreference(
  store: Pick<SqlReadStore, "all">,
): Promise<UsualWeekPreference | null> {
  const rows = await store.all(
    `SELECT id, value_json FROM athlete_preference
WHERE preference_key = ? AND status = 'active'`,
    [USUAL_WEEK_PREFERENCE_KEY],
  );
  const row = PreferenceRowSchema.safeParse(rows[0]);
  return row.success ? { id: row.data.id, value: parsedJson(row.data.value_json) } : null;
}

export function createUsualWeekSource(
  store: Pick<SqlReadStore, "all">,
  clock: { readonly today: () => string; readonly timezone: () => string },
): UsualWeekSource {
  const facts = createTrainingHistoryReader(store);
  const coverage = createTrainingCoverageReader(store);
  return {
    async read(firstDay) {
      const today = clock.today();
      const window = usualWeekWindow(today, firstDay);
      const history = await facts.readWindow(window);
      const commits = await coverage.listCommits({ source: "intervals-icu", lane: "activities" });
      return deriveUsualWeek({
        rides: history.rows,
        covered:
          !history.scanTruncated && usualWeekWindowCovered(commits, window, clock.timezone()),
        preference: await activePreference(store),
        today,
        firstDay,
      });
    },
  };
}
