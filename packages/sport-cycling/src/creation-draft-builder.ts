import { createHash } from "node:crypto";
import type { CommitmentRule } from "./commitments.js";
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
const templates: Pick<DraftWorkout, "name" | "kind" | "minutes">[] = [
  { name: "Controlled effort", kind: "hard", minutes: 45 },
  { name: "Endurance ride", kind: "endurance", minutes: 60 },
  { name: "Long ride", kind: "long", minutes: 100 },
  { name: "Optional easy ride", kind: "easy", minutes: 30 },
  { name: "Additional endurance ride", kind: "endurance", minutes: 45 },
];

export function isHardKind(kind: DraftWorkout["kind"]): boolean {
  return kind === "hard" || kind === "ftp-test";
}

export function civilText(key: number): string {
  const digits = String(key).padStart(8, "0");
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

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
  const count =
    availability.mode === "fixed" || availability.weeklyHoursLimit <= 6
      ? 3
      : availability.weeklyHoursLimit <= 8
        ? 4
        : 5;
  const weeks: DraftWeek[] = [];
  let testPending = answers.ftp?.kind === "test-first";
  const ftpTestContent = workoutContent("ftp-test", FTP_TEST_MINUTES);
  for (let number = 1; number <= weekCount; number++) {
    const key = addCivilDays(startKey, (number - 1) * 7);
    const week: DraftWeek = {
      number,
      start: civilText(key),
      end: civilText(addCivilDays(key, 6)),
      workouts: [],
      notes: [],
    };
    let remaining = Math.floor(availability.weeklyHoursLimit * 60);
    const dates = Array.from({ length: 7 }, (_, index) => addCivilDays(key, index));
    const possible = dates.filter((date) => !rulesFor(answers, date).unavailable);
    const fitsTest = (date: number): boolean => {
      const rule = rulesFor(answers, date);
      return (
        remaining >= FTP_TEST_MINUTES &&
        rule.hardReplacement === null &&
        rule.minutes >= FTP_TEST_MINUTES &&
        date < testBefore &&
        !week.workouts.some((workout) => workout.date === civilText(date))
      );
    };
    if (goal.kind === "event" && goal.date >= week.start && goal.date <= week.end) {
      const rule = rulesFor(answers, dateKeyFromText(goal.date));
      const minutes = Math.min(60, rule.minutes, remaining);
      if (rule.unavailable || minutes <= 0)
        week.notes.push(`${goal.name} has no training assigned under your confirmed limits.`);
      else {
        week.workouts.push({
          id: `w${number}-main-goal`,
          name: goal.name,
          kind: "event",
          date: goal.date,
          minutes,
          pinned: true,
          power: null,
          guidance: "Follow the confirmed event limit",
        });
        remaining -= minutes;
        if (minutes < 60)
          week.notes.push(`${goal.name} limited to ${minutes} minutes by your confirmed limits.`);
      }
    }
    for (const [index, template] of templates.slice(0, count).entries()) {
      const assigned =
        availability.mode === "fixed"
          ? possible.find(
              (date) =>
                availability.usableWeekdays.includes(weekdayForDateKey(date) || 7) &&
                !week.workouts.some((workout) => workout.date === civilText(date)),
            )
          : undefined;
      const rule =
        assigned === undefined
          ? {
              minutes: Math.min(...possible.map((date) => rulesFor(answers, date).minutes)),
              hardReplacement: possible.some(
                (date) => rulesFor(answers, date).hardReplacement === "easy",
              )
                ? ("easy" as const)
                : possible.some((date) => rulesFor(answers, date).hardReplacement === "endurance")
                  ? ("endurance" as const)
                  : null,
            }
          : rulesFor(answers, assigned);
      const testDate = !testPending
        ? undefined
        : availability.mode === "fixed"
          ? assigned !== undefined && fitsTest(assigned)
            ? assigned
            : undefined
          : possible.find(fitsTest);
      if (testDate !== undefined) {
        testPending = false;
        remaining -= FTP_TEST_MINUTES;
        week.workouts.push({
          id: `w${number}-ftp-test`,
          name: "FTP test",
          kind: "ftp-test",
          date: civilText(testDate),
          minutes: FTP_TEST_MINUTES,
          pinned: availability.mode === "flexible",
          power: null,
          guidance,
          ...(ftpTestContent === undefined ? {} : { content: ftpTestContent }),
        });
        continue;
      }
      const minutes = Math.min(template.minutes, rule.minutes, remaining);
      if (
        (availability.mode === "fixed" && assigned === undefined) ||
        possible.length === 0 ||
        minutes <= 0
      ) {
        week.notes.push(`${template.name} removed because no compatible time remains.`);
        continue;
      }
      const replacement = template.kind === "hard" ? rule.hardReplacement : null;
      const name =
        replacement === "easy"
          ? "Easy ride"
          : replacement === "endurance"
            ? "Endurance ride"
            : template.name;
      if (minutes < template.minutes)
        week.notes.push(`${name} limited to ${minutes} minutes by your confirmed limits.`);
      if (replacement)
        week.notes.push(
          replacement === "easy"
            ? "Hard training replaced with an easy ride under the confirmed restriction."
            : "Hard training replaced with an endurance ride under your confirmed limits.",
        );
      const kind = replacement ?? template.kind;
      const content = workoutContent(kind, minutes);
      week.workouts.push({
        id: `w${number}-template-${index + 1}`,
        name,
        kind,
        date: assigned === undefined ? null : civilText(assigned),
        minutes,
        pinned: false,
        power: null,
        guidance,
        ...(content === undefined ? {} : { content }),
      });
      remaining -= minutes;
    }
    const testDate = week.workouts.find((workout) => workout.kind === "ftp-test")?.date;
    if (testDate != null)
      displaceNearestHard(
        week.workouts,
        testDate,
        () => true,
        (date) => rulesFor(answers, date).minutes,
      );
    if (week.workouts.length === 0)
      week.notes.push("Confirmed limits leave no Workouts in this week.");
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
    builderVersion: "4",
  };
  return { ...draft, inputFingerprint: digest(input), outputFingerprint: digest(draft) };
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
