import { createHash } from "node:crypto";
import type { CommitmentRule } from "./commitments.js";
import {
  defaultStart,
  draftFtp,
  growingLongRides,
  weekPhase,
  type CreationBuildInput,
  type WeekPhase,
} from "./creation-build-input.js";
import {
  calendarWeekHasRoom,
  civilText,
  creationPeriodization,
  hardReplacementNote,
  weekSessions,
} from "./creation-week-sessions.js";
import {
  limitsOfAnswers,
  rulesFor,
  type CreationAvailability,
  type CreationLimitRule,
  type CreationLimits,
  type DayRule,
} from "./creation-limits.js";
import type { PeriodizedWeek } from "./plan-builder.js";
import { raceWindowStartKey } from "./race-window.js";
import {
  FTP_TEST_MINUTES,
  workoutContent,
  type IntervalLength,
  type WorkoutContent,
} from "./workout-steps.js";
import { canonicalJson } from "@enduragent/kernel/archive";
import {
  addCivilDays,
  dateKeyFromText,
  inclusiveCivilDays,
  weekdayForDateKey,
} from "@enduragent/kernel/planning";

export interface CreationDraftInput {
  answers: {
    goal:
      | { kind: "fitness"; outcome?: string; weeks: 4 | 8 | 12 | 16 }
      | { kind: "event"; name: string; date: string };
    availability:
      | {
          mode: "fixed";
          weeklyHoursLimit: number;
          longestWorkoutHours: number;
          usableWeekdays: readonly number[];
        }
      | { mode: "flexible"; weeklyHoursLimit: number; longestWorkoutHours: number };
    startTiming: { kind: "as-soon-as-possible" } | { kind: "earliest"; date: string };
    restriction:
      | { kind: "none" }
      | { kind: "no-training" | "no-hard-training"; endDate?: string }
      | { kind: "max-duration"; hours: number; endDate?: string };
    commitments:
      | { kind: "none" }
      | {
          kind: "interpreted";
          text: string;
          rules: readonly CommitmentRule[];
          status: "confirmed" | "clarify";
        };
    baseline: "regular" | "occasional" | "starting-again";
    success:
      | { kind: "fitness-choice"; choice: "train-consistently" | "climb-stronger" | "ride-farther" }
      | { kind: "event-finish"; choice: "finish-comfortably" | "finish-fast" | "race-for-result" }
      | { kind: "authored"; text: string };
    ftp?:
      | { kind: "eftp" | "typed"; watts: number }
      | { kind: "test-first" | "by-feel" | "intervals-ftp" };
  };
  today: string;
  ftp: number | null;
}

export interface SupportingEvent {
  id: string;
  name: string;
  date: string;
  role: "Important" | "Training";
  source: { kind: "manual" } | { kind: "synced"; providerId: string; sourceRevision: string };
}

interface DraftWorkout {
  id: string;
  name: string;
  kind: "hard" | "endurance" | "long" | "easy" | "event" | "ftp-test";
  date: string | null;
  minutes: number;
  pinned: boolean;
  supportingEventId?: string;
  guidance: string;
  power: number | null;
  content?: WorkoutContent;
}

interface DraftWeek {
  number: number;
  start: string;
  end: string;
  workouts: DraftWorkout[];
  notes: string[];
  phase?: WeekPhase;
}

export interface CreationDraft {
  kind: "draft";
  supportingEvents?: SupportingEvent[];
  goal: CreationDraftInput["answers"]["goal"] | CreationBuildInput["goal"];
  mode: "fixed" | "flexible";
  start: string;
  end: string;
  spanKind: "Short block" | "Event preparation" | "Base Plan" | "Fitness Plan";
  computedWeeks: number;
  weeks: DraftWeek[];
  notes: string[];
  guidance: string;
  ftp: number | null;
  builderId: string;
  builderVersion: string;
  inputFingerprint: string;
  outputFingerprint: string;
}

type NoWorkouts = { kind: "no-workouts"; explanation: string };
export type CreationDraftResult = CreationDraft | NoWorkouts;

export type FtpTestPlacement =
  | { readonly kind: "placed"; readonly date: string }
  | { readonly kind: "none"; readonly reason: "restriction" | "race-window" | "no-time" };

const guidance = "Use comfortable perceived effort or your known heart-rate guidance";
const GROUP_RIDE_GUIDANCE = "Ride with your group at the effort you confirmed";
const BUILDER_ID = "cycling-creation-draft";
const NO_FIT =
  "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.";

type FixedRide = Extract<CreationLimitRule, { kind: "fixed-ride" }>;

interface StartFrom {
  readonly earliest: string | null;
  readonly today: string;
  readonly eventDate: string | null;
  readonly availability: CreationAvailability;
}

interface PlanSpan {
  readonly kind: "span";
  readonly startKey: number;
  readonly weekCount: number;
  readonly computedWeeks: number;
  readonly spanKind: CreationDraft["spanKind"];
  readonly race: { readonly name: string; readonly date: string } | null;
}

interface WeekPlan {
  readonly span: PlanSpan;
  readonly periods: readonly PeriodizedWeek[];
  readonly limits: CreationLimits;
  readonly testFirst: boolean;
  readonly testBefore: number;
  readonly longRideLoads?: readonly number[];
  readonly maxHardSessions?: number;
  readonly intervals?: IntervalLength;
}

interface DraftBody {
  readonly kind: "body";
  readonly weeks: DraftWeek[];
  readonly notes: string[];
}

export function isHardKind(kind: DraftWorkout["kind"]): boolean {
  return kind === "hard" || kind === "ftp-test";
}

export { civilText, rulesFor };

type DayRuleOf = (key: number) => DayRule;

export function nearestHard(
  workouts: readonly DraftWorkout[],
  testDate: string,
  eligible: (workout: DraftWorkout) => boolean,
): DraftWorkout | undefined {
  const distance = (workout: DraftWorkout) =>
    workout.date === null
      ? Infinity
      : Math.abs(Date.parse(`${workout.date}T00:00:00Z`) - Date.parse(`${testDate}T00:00:00Z`));
  return workouts
    .filter((workout) => workout.kind === "hard" && eligible(workout))
    .reduce<DraftWorkout | undefined>(
      (best, workout) =>
        best === undefined || distance(workout) < distance(best) ? workout : best,
      undefined,
    );
}

export function displaceNearestHard(
  workouts: readonly DraftWorkout[],
  testDate: string,
  eligible: (workout: DraftWorkout) => boolean,
  dayMinutes: (key: number) => number,
): void {
  const nearest = nearestHard(workouts, testDate, eligible);
  if (nearest === undefined) return;
  nearest.kind = "endurance";
  nearest.name = "Endurance ride";
  if (nearest.date !== null)
    nearest.minutes = Math.min(nearest.minutes, dayMinutes(dateKeyFromText(nearest.date)));
  const content = workoutContent(nearest.kind, nearest.minutes);
  if (content === undefined) delete nearest.content;
  else nearest.content = content;
}

export function digest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export function pickedStart(picked: string, today: string, eventDate: string | null): string {
  const pickedKey = dateKeyFromText(picked);
  const todayKey = dateKeyFromText(today);
  if (pickedKey >= todayKey) return picked;
  const moved = civilText(
    addCivilDays(pickedKey, Math.ceil((inclusiveCivilDays(pickedKey, todayKey) - 1) / 7) * 7),
  );
  return eventDate !== null && moved > eventDate ? today : moved;
}

export function creationStart(input: CreationDraftInput): string | null {
  return startUnder(legacyStartFrom(input), limitsOfAnswers(input.answers));
}

function legacyStartFrom(input: CreationDraftInput): StartFrom {
  const { answers } = input;
  return {
    earliest: answers.startTiming.kind === "earliest" ? answers.startTiming.date : null,
    today: input.today,
    eventDate: answers.goal.kind === "event" ? answers.goal.date : null,
    availability: answers.availability,
  };
}

function startUnder(from: StartFrom, limits: CreationLimits): string | null {
  const { availability } = from;
  const earliestKey = dateKeyFromText(
    from.earliest === null ? from.today : pickedStart(from.earliest, from.today, from.eventDate),
  );
  for (let offset = 0; offset < 370; offset++) {
    const date = addCivilDays(earliestKey, offset);
    if (
      (availability.mode === "flexible" ||
        availability.usableWeekdays.includes(weekdayForDateKey(date) || 7)) &&
      !rulesFor(limits, date).unavailable
    ) {
      return civilText(
        from.earliest === null ? date : addCivilDays(earliestKey, Math.floor(offset / 7) * 7),
      );
    }
  }
  return null;
}

export function buildCreationDraft(
  input: CreationDraftInput | CreationBuildInput,
): CreationDraftResult {
  if (!("answers" in input)) return draftFromInput(input);
  const { goal } = input.answers;
  return legacyDraft(
    input,
    goal.kind === "event" ? raceWindowStartKey(goal.date) : Number.POSITIVE_INFINITY,
  );
}

function legacyDraft(input: CreationDraftInput, testBefore: number): CreationDraftResult {
  const { answers } = input;
  const limits = limitsOfAnswers(answers);
  const span = planSpan(answers.goal, startUnder(legacyStartFrom(input), limits));
  if (span.kind !== "span") return span;
  const body = draftBody({
    span,
    periods: creationPeriodization(answers, span.weekCount, span.race !== null),
    limits,
    testFirst: answers.ftp?.kind === "test-first",
    testBefore,
  });
  if (body.kind !== "body") return body;
  return sealed(
    span,
    { goal: answers.goal, mode: answers.availability.mode, ftp: null, builderVersion: "5" },
    body,
    digest(input),
  );
}

function draftFromInput(input: CreationBuildInput): CreationDraftResult {
  const { goal, week, overrides } = input;
  const limits: CreationLimits = { availability: week, rules: input.limits.rules };
  const eventDate = goal.kind === "event" ? goal.date : null;
  const earliest = overrides.start ?? defaultStart(input.today, input.firstDay, eventDate);
  const span = planSpan(
    goal,
    startUnder({ earliest, today: input.today, eventDate, availability: week }, limits),
  );
  if (span.kind !== "span") return span;
  const focus = goal.kind === "focus" ? goal.focus : undefined;
  const periods = creationPeriodization(
    { availability: week, baseline: week.baseline },
    span.weekCount,
    span.race !== null,
    focus,
  );
  const body = draftBody({
    span,
    periods,
    limits,
    testFirst: overrides.ftp?.kind === "test-first",
    testBefore: eventDate === null ? Number.POSITIVE_INFINITY : raceWindowStartKey(eventDate),
    longRideLoads: focus === "endurance" ? growingLongRides(periods) : undefined,
    maxHardSessions: overrides.maxHardSessionsPerWeek,
    intervals: focus === "climbing" ? "long" : "standard",
  });
  if (body.kind !== "body") return body;
  const builderVersion = "6";
  return sealed(
    span,
    { goal, mode: week.mode, ftp: draftFtp(input), builderVersion },
    {
      ...body,
      weeks: body.weeks.map((built, index) => ({ ...built, phase: weekPhase(periods[index]) })),
    },
    digest({
      fingerprintSource: input.fingerprintSource,
      builderId: BUILDER_ID,
      builderVersion,
      today: input.today,
    }),
  );
}

function planSpan(goal: CreationDraft["goal"], start: string | null): PlanSpan | NoWorkouts {
  if (start === null) return { kind: "no-workouts", explanation: NO_FIT };
  const startKey = dateKeyFromText(start);
  if (goal.kind === "event" && dateKeyFromText(goal.date) < startKey)
    return { kind: "no-workouts", explanation: "Choose an event date on or after the Plan start." };
  const computedWeeks =
    goal.kind === "event"
      ? Math.ceil(inclusiveCivilDays(startKey, dateKeyFromText(goal.date)) / 7)
      : goal.weeks;
  return {
    kind: "span",
    startKey,
    weekCount: goal.kind === "event" && computedWeeks > 24 ? 12 : computedWeeks,
    computedWeeks,
    spanKind:
      goal.kind !== "event"
        ? "Fitness Plan"
        : computedWeeks <= 4
          ? "Short block"
          : computedWeeks > 24
            ? "Base Plan"
            : "Event preparation",
    race: goal.kind === "event" && computedWeeks <= 24 ? goal : null,
  };
}

function sealed(
  span: PlanSpan,
  head: Pick<CreationDraft, "goal" | "mode" | "ftp" | "builderVersion">,
  body: DraftBody,
  inputFingerprint: string,
): CreationDraft {
  const draft: Omit<CreationDraft, "inputFingerprint" | "outputFingerprint"> = {
    kind: "draft",
    goal: structuredClone(head.goal),
    mode: head.mode,
    start: civilText(span.startKey),
    end: civilText(addCivilDays(span.startKey, span.weekCount * 7 - 1)),
    spanKind: span.spanKind,
    computedWeeks: span.computedWeeks,
    weeks: body.weeks,
    notes: body.notes,
    guidance,
    ftp: head.ftp,
    builderId: BUILDER_ID,
    builderVersion: head.builderVersion,
  };
  return { ...draft, inputFingerprint, outputFingerprint: digest(draft) };
}

function draftBody(plan: WeekPlan): DraftBody | NoWorkouts {
  const { span, limits } = plan;
  const { availability } = limits;
  const dayRule: DayRuleOf = (key) => rulesFor(limits, key);
  const { race } = span;
  const raceDate = race?.date ?? null;
  const weeklyMinutes = Math.floor(availability.weeklyHoursLimit * 60);
  const rides = fixedRides(limits.rules);
  const weeks: DraftWeek[] = [];
  let testPending = plan.testFirst;
  for (let number = 1; number <= span.weekCount; number++) {
    const key = addCivilDays(span.startKey, (number - 1) * 7);
    const week: DraftWeek = {
      number,
      start: civilText(key),
      end: civilText(addCivilDays(key, 6)),
      workouts: [],
      notes: [],
    };
    if (race !== null && race.date >= week.start && race.date <= week.end) {
      const rule = dayRule(dateKeyFromText(race.date));
      const minutes = Math.min(60, rule.minutes, weeklyMinutes);
      if (rule.unavailable || minutes <= 0)
        week.notes.push(`${race.name} has no training assigned under your confirmed limits.`);
      else {
        week.workouts.push({
          id: `w${number}-main-goal`,
          name: race.name,
          kind: "event",
          date: race.date,
          minutes,
          pinned: true,
          power: null,
          guidance: "Follow the confirmed event limit",
        });
        if (minutes < 60)
          week.notes.push(`${race.name} limited to ${minutes} minutes by your confirmed limits.`);
      }
    }
    placeGroupRides(week, rides, dayRule, weeklyMinutes, raceDate);
    const placed = () => [
      ...[...weeks, week].flatMap((built) =>
        built.workouts.flatMap((workout) =>
          workout.date === null || workout.kind === "event" ? [] : [dateKeyFromText(workout.date)],
        ),
      ),
      ...(raceDate === null ? [] : [dateKeyFromText(raceDate)]),
    ];
    const testDay = testPending
      ? ftpTestDay(
          week,
          weeks.at(-1),
          availability,
          dayRule,
          plan.testBefore,
          weeklyMinutes,
          placed(),
        )
      : null;
    if (testDay !== null) {
      week.workouts.push(ftpTestWorkout(number, testDay, availability.mode === "flexible"));
      testPending = false;
      const dayBefore = civilText(addCivilDays(testDay, -1));
      displaceNearestHard(
        weeks.at(-1)?.workouts ?? [],
        dayBefore,
        (workout) => workout.date === dayBefore,
        (key) => dayRule(key).minutes,
      );
    }
    const sessions = weekSessions({
      availability,
      number,
      startKey: key,
      period: plan.periods[number - 1],
      raceDate,
      reserved: {
        minutes: week.workouts.reduce((sum, workout) => sum + workout.minutes, 0),
        workouts: week.workouts.length,
        days: datesOf(week.workouts, () => true),
        hardDays: datesOf(week.workouts, (workout) => isHardKind(workout.kind)),
      },
      placed: placed(),
      recent: recentRides(weeks.at(-1)),
      guidance,
      dayRule,
      longRideLoad: plan.longRideLoads?.[number - 1],
      maxHardSessions: plan.maxHardSessions,
      intervals: plan.intervals,
    });
    week.workouts.push(...sessions.workouts);
    week.notes.push(...sessions.notes);
    if (week.workouts.length === 0)
      week.notes.push("Confirmed limits leave no Workouts in this week.");
    week.notes = [...new Set(week.notes)];
    week.workouts.sort((left, right) =>
      left.date === null || right.date === null
        ? Number(left.date === null) - Number(right.date === null)
        : left.date.localeCompare(right.date),
    );
    weeks.push(week);
  }
  if (weeks.every((week) => week.workouts.length === 0))
    return { kind: "no-workouts", explanation: NO_FIT };
  return { kind: "body", weeks, notes: [...new Set(weeks.flatMap((week) => week.notes))] };
}

function datesOf(
  workouts: readonly DraftWorkout[],
  wanted: (workout: DraftWorkout) => boolean,
): number[] {
  return workouts.flatMap((workout) =>
    workout.date !== null && wanted(workout) ? [dateKeyFromText(workout.date)] : [],
  );
}

function fixedRides(rules: readonly CreationLimitRule[]): FixedRide[] {
  const byDay = new Map<number, FixedRide>();
  for (const rule of rules)
    if (rule.kind === "fixed-ride" && !byDay.has(rule.day)) byDay.set(rule.day, rule);
  return [...byDay.values()];
}

function placeGroupRides(
  week: DraftWeek,
  rides: readonly FixedRide[],
  dayRule: DayRuleOf,
  weeklyMinutes: number,
  raceDate: string | null,
): void {
  const startKey = dateKeyFromText(week.start);
  const firstWeekday = weekdayForDateKey(startKey) || 7;
  for (const ride of rides) {
    const key = addCivilDays(startKey, (ride.day - firstWeekday + 7) % 7);
    const date = civilText(key);
    if (raceDate !== null && date >= raceDate) continue;
    const rule = dayRule(key);
    const room = weeklyMinutes - week.workouts.reduce((sum, workout) => sum + workout.minutes, 0);
    const minutes = Math.min(ride.minutes, rule.minutes, room);
    if (rule.unavailable || minutes <= 0) {
      week.notes.push("Group ride skipped under your confirmed limits.");
      continue;
    }
    if (minutes < ride.minutes)
      week.notes.push(`Group ride limited to ${minutes} minutes by your confirmed limits.`);
    const replacement = ride.effort === "hard" ? rule.hardReplacement : null;
    if (replacement !== null) week.notes.push(hardReplacementNote(replacement));
    week.workouts.push({
      id: `w${week.number}-group-ride-${ride.day}`,
      name: "Group ride",
      kind: ride.effort === "easy" ? "endurance" : (replacement ?? "hard"),
      date,
      minutes,
      pinned: true,
      power: null,
      guidance: GROUP_RIDE_GUIDANCE,
    });
  }
}

function recentRides(week: DraftWeek | undefined) {
  const days = (wanted: (workout: DraftWorkout) => boolean) =>
    (week?.workouts ?? []).flatMap((workout) =>
      workout.date !== null && wanted(workout) ? [dateKeyFromText(workout.date)] : [],
    );
  return {
    hardDays: days((workout) => isHardKind(workout.kind)),
    longDays: days((workout) => workout.kind === "long"),
  };
}

function ftpTestDay(
  week: DraftWeek,
  previous: DraftWeek | undefined,
  availability: CreationAvailability,
  dayRule: DayRuleOf,
  testBefore: number,
  weeklyMinutes: number,
  placed: readonly number[],
): number | null {
  const reserved = week.workouts.reduce((sum, workout) => sum + workout.minutes, 0);
  if (reserved + FTP_TEST_MINUTES > weeklyMinutes) return null;
  const startKey = dateKeyFromText(week.start);
  const fixedHard = datesOf(
    [...(previous?.workouts ?? []), ...week.workouts],
    (workout) => workout.pinned && workout.kind === "hard",
  );
  const fits = (key: number) => {
    const rule = dayRule(key);
    return (
      key < testBefore &&
      !rule.unavailable &&
      rule.hardReplacement === null &&
      rule.minutes >= FTP_TEST_MINUTES &&
      (availability.mode === "flexible" ||
        availability.usableWeekdays.includes(weekdayForDateKey(key) || 7)) &&
      !week.workouts.some((workout) => workout.date === civilText(key)) &&
      !fixedHard.some((day) => addCivilDays(day, 1) === key || addCivilDays(day, -1) === key) &&
      calendarWeekHasRoom(placed, key)
    );
  };
  return Array.from({ length: 7 }, (_, index) => addCivilDays(startKey, index)).find(fits) ?? null;
}

function ftpTestWorkout(number: number, key: number, pinned: boolean): DraftWorkout {
  const content = workoutContent("ftp-test", FTP_TEST_MINUTES);
  return {
    id: `w${number}-ftp-test`,
    name: "FTP test",
    kind: "ftp-test",
    date: civilText(key),
    minutes: FTP_TEST_MINUTES,
    pinned,
    power: null,
    guidance,
    ...(content === undefined ? {} : { content }),
  };
}

function placedTestDate(built: CreationDraftResult): string | null {
  return built.kind === "draft"
    ? (built.weeks.flatMap((week) => week.workouts).find((workout) => workout.kind === "ftp-test")
        ?.date ?? null)
    : null;
}

export function ftpTestPlacement(input: CreationDraftInput): FtpTestPlacement {
  const { goal, restriction } = input.answers;
  const testFirst: CreationDraftInput = {
    ...input,
    answers: { ...input.answers, ftp: { kind: "test-first" } },
  };
  const built = buildCreationDraft(testFirst);
  const date = placedTestDate(built);
  if (date !== null) return { kind: "placed", date };
  const coversPlan =
    restriction.kind === "no-hard-training" &&
    (restriction.endDate === undefined ||
      (built.kind === "draft" &&
        restriction.endDate >=
          (goal.kind === "event" && goal.date <= built.end
            ? civilText(addCivilDays(dateKeyFromText(goal.date), -1))
            : built.end)));
  if (coversPlan) return { kind: "none", reason: "restriction" };
  const beforeEvent =
    goal.kind === "event"
      ? placedTestDate(legacyDraft(testFirst, dateKeyFromText(goal.date)))
      : null;
  return { kind: "none", reason: beforeEvent === null ? "no-time" : "race-window" };
}
