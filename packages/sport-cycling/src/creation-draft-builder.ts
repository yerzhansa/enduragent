import { createHash } from "node:crypto";
import type { CommitmentRule } from "./commitments.js";
import {
  calendarWeekHasRoom,
  civilText,
  creationPeriodization,
  weekSessions,
} from "./creation-week-sessions.js";
import { raceWindowStartKey } from "./race-window.js";
import { FTP_TEST_MINUTES, workoutContent, type WorkoutContent } from "./workout-steps.js";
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
}

export interface CreationDraft {
  kind: "draft";
  supportingEvents?: SupportingEvent[];
  goal: CreationDraftInput["answers"]["goal"];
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

export type CreationDraftResult = CreationDraft | { kind: "no-workouts"; explanation: string };

export type FtpTestPlacement =
  | { readonly kind: "placed"; readonly date: string }
  | { readonly kind: "none"; readonly reason: "restriction" | "race-window" | "no-time" };

const guidance = "Use comfortable perceived effort or your known heart-rate guidance";

export function isHardKind(kind: DraftWorkout["kind"]): boolean {
  return kind === "hard" || kind === "ftp-test";
}

export { civilText };

export function rulesFor(
  answers: Pick<CreationDraftInput["answers"], "availability" | "restriction" | "commitments">,
  key: number,
) {
  const restriction = answers.restriction;
  const active =
    restriction.kind !== "none" && (!restriction.endDate || civilText(key) <= restriction.endDate);
  const date = civilText(key);
  const weekday = weekdayForDateKey(key) || 7;
  const rules =
    answers.commitments.kind === "interpreted" && answers.commitments.status === "confirmed"
      ? answers.commitments.rules
      : [];
  const unavailable = rules.some((rule) =>
    rule.kind === "time-off"
      ? date >= rule.start && date <= rule.end
      : rule.kind === "weekday-unavailable" && rule.day === weekday,
  );
  const noHard = rules.some((rule) => rule.kind === "hard-weekday" && rule.day === weekday);
  const weekdayLimit = rules.reduce(
    (limit, rule) =>
      rule.kind === "weekday-duration" && rule.day === weekday
        ? Math.min(limit, rule.minutes)
        : limit,
    Infinity,
  );
  const hardReplacement: "easy" | "endurance" | null =
    active && restriction.kind === "no-hard-training" ? "easy" : noHard ? "endurance" : null;
  return {
    unavailable: unavailable || (active && restriction.kind === "no-training"),
    hardReplacement,
    minutes: Math.floor(
      Math.min(
        answers.availability.longestWorkoutHours * 60,
        active && restriction.kind === "max-duration" ? restriction.hours * 60 : Infinity,
        weekdayLimit,
      ),
    ),
  };
}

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
  const { answers } = input;
  const { availability } = answers;
  const earliestKey = dateKeyFromText(
    answers.startTiming.kind === "earliest"
      ? pickedStart(
          answers.startTiming.date,
          input.today,
          answers.goal.kind === "event" ? answers.goal.date : null,
        )
      : input.today,
  );
  for (let offset = 0; offset < 370; offset++) {
    const date = addCivilDays(earliestKey, offset);
    if (
      (availability.mode === "flexible" ||
        availability.usableWeekdays.includes(weekdayForDateKey(date) || 7)) &&
      !rulesFor(answers, date).unavailable
    ) {
      return civilText(
        answers.startTiming.kind === "earliest"
          ? addCivilDays(earliestKey, Math.floor(offset / 7) * 7)
          : date,
      );
    }
  }
  return null;
}

export function buildCreationDraft(input: CreationDraftInput): CreationDraftResult {
  const { goal } = input.answers;
  return draftWithTestBefore(
    input,
    goal.kind === "event" ? raceWindowStartKey(goal.date) : Number.POSITIVE_INFINITY,
  );
}

function draftWithTestBefore(input: CreationDraftInput, testBefore: number): CreationDraftResult {
  const { answers } = input;
  const { availability, goal } = answers;
  const start = creationStart(input);
  if (start === null)
    return {
      kind: "no-workouts",
      explanation:
        "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.",
    };
  const startKey = dateKeyFromText(start);
  if (goal.kind === "event" && dateKeyFromText(goal.date) < startKey)
    return { kind: "no-workouts", explanation: "Choose an event date on or after the Plan start." };
  const computedWeeks =
    goal.kind === "fitness"
      ? goal.weeks
      : Math.ceil(inclusiveCivilDays(startKey, dateKeyFromText(goal.date)) / 7);
  const weekCount = goal.kind === "event" && computedWeeks > 24 ? 12 : computedWeeks;
  const spanKind =
    goal.kind === "fitness"
      ? "Fitness Plan"
      : computedWeeks <= 4
        ? "Short block"
        : computedWeeks > 24
          ? "Base Plan"
          : "Event preparation";
  const race = goal.kind === "event" && computedWeeks <= 24 ? goal : null;
  const raceDate = race?.date ?? null;
  const periods = creationPeriodization(answers, weekCount, raceDate !== null);
  const weeklyMinutes = Math.floor(availability.weeklyHoursLimit * 60);
  const dayRule = (key: number) => rulesFor(answers, key);
  const weeks: DraftWeek[] = [];
  let testPending = answers.ftp?.kind === "test-first";
  for (let number = 1; number <= weekCount; number++) {
    const key = addCivilDays(startKey, (number - 1) * 7);
    const week: DraftWeek = {
      number,
      start: civilText(key),
      end: civilText(addCivilDays(key, 6)),
      workouts: [],
      notes: [],
    };
    if (race !== null && race.date >= week.start && race.date <= week.end) {
      const rule = rulesFor(answers, dateKeyFromText(race.date));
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
    const placed = () => [
      ...[...weeks, week].flatMap((built) =>
        built.workouts.flatMap((workout) =>
          workout.date === null || workout.kind === "event" ? [] : [dateKeyFromText(workout.date)],
        ),
      ),
      ...(raceDate === null ? [] : [dateKeyFromText(raceDate)]),
    ];
    const testDay = testPending
      ? ftpTestDay(week, answers, testBefore, weeklyMinutes, placed())
      : null;
    if (testDay !== null) {
      week.workouts.push(ftpTestWorkout(number, testDay, availability.mode === "flexible"));
      testPending = false;
      const dayBefore = civilText(addCivilDays(testDay, -1));
      displaceNearestHard(
        weeks.at(-1)?.workouts ?? [],
        dayBefore,
        (workout) => workout.date === dayBefore,
        (key) => rulesFor(answers, key).minutes,
      );
    }
    const sessions = weekSessions({
      answers,
      number,
      startKey: key,
      period: periods[number - 1],
      raceDate,
      reserved: {
        minutes: week.workouts.reduce((sum, workout) => sum + workout.minutes, 0),
        workouts: week.workouts.length,
        days: week.workouts.flatMap((workout) =>
          workout.date === null ? [] : [dateKeyFromText(workout.date)],
        ),
        hardDays: testDay === null ? [] : [testDay],
      },
      placed: placed(),
      recent: recentRides(weeks.at(-1)),
      guidance,
      dayRule,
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
    return {
      kind: "no-workouts",
      explanation:
        "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.",
    };
  const notes = [...new Set(weeks.flatMap((week) => week.notes))];
  const draft: Omit<CreationDraft, "inputFingerprint" | "outputFingerprint"> = {
    kind: "draft",
    goal: structuredClone(goal),
    mode: availability.mode,
    start: civilText(startKey),
    end: civilText(addCivilDays(startKey, weekCount * 7 - 1)),
    spanKind,
    computedWeeks,
    weeks,
    notes,
    guidance,
    ftp: null,
    builderId: "cycling-creation-draft",
    builderVersion: "5",
  };
  return { ...draft, inputFingerprint: digest(input), outputFingerprint: digest(draft) };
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
  answers: CreationDraftInput["answers"],
  testBefore: number,
  weeklyMinutes: number,
  placed: readonly number[],
): number | null {
  const { availability } = answers;
  const reserved = week.workouts.reduce((sum, workout) => sum + workout.minutes, 0);
  if (reserved + FTP_TEST_MINUTES > weeklyMinutes) return null;
  const startKey = dateKeyFromText(week.start);
  const fits = (key: number) => {
    const rule = rulesFor(answers, key);
    return (
      key < testBefore &&
      !rule.unavailable &&
      rule.hardReplacement === null &&
      rule.minutes >= FTP_TEST_MINUTES &&
      (availability.mode === "flexible" ||
        availability.usableWeekdays.includes(weekdayForDateKey(key) || 7)) &&
      !week.workouts.some((workout) => workout.date === civilText(key)) &&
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
  const testFirst: CreationDraftInput = {
    ...input,
    answers: { ...input.answers, ftp: { kind: "test-first" } },
  };
  const built = buildCreationDraft(testFirst);
  const date = placedTestDate(built);
  if (date !== null) return { kind: "placed", date };
  const { goal, restriction } = input.answers;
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
      ? placedTestDate(draftWithTestBefore(testFirst, dateKeyFromText(goal.date)))
      : null;
  return { kind: "none", reason: beforeEvent === null ? "no-time" : "race-window" };
}
