import {
  addCivilDays,
  dateKeyFromText,
  inclusiveCivilDays,
  weekdayForDateKey,
} from "@enduragent/kernel/planning";
import type { CreationBaseline, CreationFocus } from "./creation-build-input.js";
import type { CreationAvailability, DayRule } from "./creation-limits.js";
import type { PeriodizationModel } from "./periodization.js";
import { periodizedWeeks, type PeriodizedWeek } from "./plan-builder.js";
import { raceWindowStartKey } from "./race-window.js";
import type { CycleFocus } from "./schemas.js";
import { workoutContent, type IntervalLength, type WorkoutContent } from "./workout-steps.js";

type SessionKind = "hard" | "endurance" | "long" | "easy";
interface CreationAnswers {
  readonly availability: CreationAvailability;
  readonly baseline: CreationBaseline;
}

export interface SessionWorkout {
  id: string;
  name: string;
  kind: SessionKind;
  date: string | null;
  minutes: number;
  pinned: boolean;
  power: null;
  guidance: string;
  content?: WorkoutContent;
}

export interface ReservedTime {
  readonly minutes: number;
  readonly workouts: number;
  readonly days: readonly number[];
  readonly hardDays: readonly number[];
}

export interface RecentRides {
  readonly hardDays: readonly number[];
  readonly longDays: readonly number[];
}

export interface WeekSessionsInput {
  readonly availability: CreationAvailability;
  readonly number: number;
  readonly startKey: number;
  readonly period: PeriodizedWeek;
  readonly raceDate: string | null;
  readonly reserved: ReservedTime;
  readonly placed: readonly number[];
  readonly recent: RecentRides;
  readonly guidance: string;
  readonly dayRule: (key: number) => DayRule;
  readonly longRideLoad?: number;
  readonly maxHardSessions?: number;
  readonly intervals?: IntervalLength;
}

export interface WeekSessions {
  readonly workouts: SessionWorkout[];
  readonly notes: string[];
}

interface Day {
  readonly key: number;
  readonly index: number;
  readonly rule: DayRule;
  readonly taper: boolean;
  readonly cap: number;
}

interface Session {
  readonly kind: SessionKind;
  readonly day: Day | null;
  readonly cap: number;
  readonly limitedBy: number;
  readonly replacement: DayRule["hardReplacement"];
}

interface WeekShape {
  readonly sessions: readonly Session[];
  readonly budget: number;
}

const NAMES: Readonly<Record<SessionKind, string>> = {
  hard: "Controlled effort",
  endurance: "Endurance ride",
  long: "Long ride",
  easy: "Easy ride",
};
export const MOST_RIDES_A_WEEK = 5;
const SHORTEST_SESSION_MINUTES = 30;
const SHORTEST_LONG_RIDE_MINUTES = 60;
const TAPER_SESSION_MINUTES = 45;
const HARD_SESSION_MINUTES = 90;
const LONG_RIDE_SHARE = 0.5;
const LAST_HARD_DAYS_BEFORE_RACE = 2;
const INTENSE_FOCUS: ReadonlySet<CycleFocus> = new Set(["threshold", "vo2max", "race_prep"]);
const FOCUS_MODELS: Readonly<Record<CreationFocus, PeriodizationModel>> = {
  "raise-ftp": "block",
  endurance: "polarized",
  climbing: "pyramidal",
  general: "pyramidal",
};

export function calendarWeekHasRoom(placed: readonly number[], key: number): boolean {
  return calendarRoom(placed).get(calendarWeek(key)) !== 0;
}

export function civilText(key: number): string {
  const digits = String(key).padStart(8, "0");
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

export function creationPeriodization(
  answers: CreationAnswers,
  weekCount: number,
  raceInPlan: boolean,
  focus?: CreationFocus,
): PeriodizedWeek[] {
  const hours = answers.availability.weeklyHoursLimit;
  const experienceLevel = answers.baseline === "regular" ? "intermediate" : "beginner";
  return periodizedWeeks(
    {
      experienceLevel,
      volumeTier: hours <= 6 ? "low" : hours <= 10 ? "medium" : "high",
      goalType: raceInPlan ? "race" : "general",
      ...(raceInPlan ? { raceType: "other" as const } : {}),
      scheduleType: answers.availability.mode,
    },
    weekCount,
    focus === undefined || experienceLevel === "beginner" ? undefined : FOCUS_MODELS[focus],
  );
}

export function hardReplacementNote(replacement: "easy" | "endurance"): string {
  return replacement === "easy"
    ? "Hard training replaced with an easy ride under the confirmed restriction."
    : "Hard training replaced with an endurance ride under your confirmed limits.";
}

function flexiblePoolSize(weeklyHoursLimit: number): number {
  return weeklyHoursLimit <= 6 ? 3 : weeklyHoursLimit <= 8 ? 4 : 5;
}

function floorToFive(minutes: number): number {
  return Math.max(0, Math.floor(minutes / 5) * 5);
}

function isoWeekday(key: number): number {
  return weekdayForDateKey(key) || 7;
}

function calendarWeek(key: number): number {
  return addCivilDays(key, 1 - isoWeekday(key));
}

function calendarRoom(placed: readonly number[]): Map<number, number> {
  const room = new Map<number, number>();
  for (const key of placed) {
    const week = calendarWeek(key);
    room.set(week, Math.max(0, (room.get(week) ?? MOST_RIDES_A_WEEK) - 1));
  }
  return room;
}

function hasRoom(room: Map<number, number>, day: Day): boolean {
  return room.get(calendarWeek(day.key)) !== 0;
}

function takeRoom(room: Map<number, number>, day: Day): void {
  const week = calendarWeek(day.key);
  room.set(week, (room.get(week) ?? MOST_RIDES_A_WEEK) - 1);
}

function scaledLongest(longest: number, load: number): number {
  return Math.min(longest, Math.max(SHORTEST_SESSION_MINUTES, floorToFive(longest * load)));
}

function wantedHardSessions(focus: CycleFocus): number {
  if (focus === "recovery") return 0;
  return INTENSE_FOCUS.has(focus) ? 2 : 1;
}

function raceIndex(input: WeekSessionsInput): number | null {
  if (input.raceDate === null) return null;
  const index = inclusiveCivilDays(input.startKey, dateKeyFromText(input.raceDate)) - 1;
  return index >= 0 && index < 7 ? index : null;
}

function weekDays(input: WeekSessionsInput): Day[] {
  const raceKey =
    input.raceDate === null ? Number.POSITIVE_INFINITY : dateKeyFromText(input.raceDate);
  const taperFrom =
    input.raceDate === null ? Number.POSITIVE_INFINITY : raceWindowStartKey(input.raceDate);
  return Array.from({ length: 7 }, (_, index) => {
    const key = addCivilDays(input.startKey, index);
    const rule = input.dayRule(key);
    const taper = key >= taperFrom;
    const cap = Math.min(rule.minutes, taper ? TAPER_SESSION_MINUTES : Number.POSITIVE_INFINITY);
    return { key, index, rule, taper, cap };
  }).filter(
    (day) =>
      day.key < raceKey &&
      !input.reserved.days.includes(day.key) &&
      !day.rule.unavailable &&
      day.rule.minutes > 0,
  );
}

function canRideHard(day: Day, raceDate: string | null): boolean {
  return (
    raceDate === null ||
    addCivilDays(day.key, LAST_HARD_DAYS_BEFORE_RACE) <= dateKeyFromText(raceDate)
  );
}

function longRideMinutes(cap: number, longest: number, load: number, budget: number): number {
  const minutes = Math.min(cap, floorToFive(longest * load), floorToFive(budget * LONG_RIDE_SHARE));
  return minutes >= SHORTEST_LONG_RIDE_MINUTES ? minutes : 0;
}

function otherSessionCount(free: number, slots: number, budget: number): number {
  return Math.max(0, Math.min(free, slots, Math.floor(budget / SHORTEST_SESSION_MINUTES)));
}

function hardSessionCount(input: WeekSessionsInput, sessions: number): number {
  const reservedHard = input.reserved.hardDays.length;
  const total = sessions + reservedHard;
  const wanted = Math.min(
    wantedHardSessions(input.period.focus),
    input.maxHardSessions ?? Number.POSITIVE_INFINITY,
  );
  return Math.max(0, Math.min(wanted, Math.max(1, total - 1), total) - reservedHard);
}

function weeklyBudget(input: WeekSessionsInput): number {
  const { weeklyHoursLimit } = input.availability;
  return Math.floor(weeklyHoursLimit * 60 * input.period.load) - input.reserved.minutes;
}

function dayIndex(input: WeekSessionsInput, key: number): number {
  return inclusiveCivilDays(input.startKey, key) - 1;
}

function spread(
  candidates: readonly Day[],
  count: number,
  anchors: readonly number[],
  room: Map<number, number>,
): Day[] {
  const picked: Day[] = [];
  const taken = [...anchors];
  const gap = (day: Day) =>
    taken.length === 0
      ? Number.POSITIVE_INFINITY
      : Math.min(...taken.map((index) => Math.abs(index - day.index)));
  while (picked.length < count) {
    const next = candidates
      .filter((day) => !picked.includes(day) && hasRoom(room, day))
      .reduce<Day | undefined>(
        (best, day) => (best === undefined || gap(day) > gap(best) ? day : best),
        undefined,
      );
    if (next === undefined) break;
    picked.push(next);
    takeRoom(room, next);
    taken.push(next.index);
  }
  return picked.sort((left, right) => left.index - right.index);
}

function pickHardDays(
  days: readonly Day[],
  wanted: number,
  anchors: { readonly hard: readonly number[]; readonly long: readonly number[] },
  raceDate: string | null,
): Day[] {
  const chosen: Day[] = [];
  const nextToHard = (day: Day) =>
    [...anchors.hard, ...chosen.map((other) => other.index)].some(
      (index) => Math.abs(index - day.index) <= 1,
    );
  const restful = (day: Day) => anchors.long.every((index) => Math.abs(index - day.index) > 1);
  const rank = (day: Day) => (day.rule.hardReplacement === null ? 0 : 2) + (restful(day) ? 0 : 1);
  for (let count = 0; count < wanted; count++) {
    const best = days
      .filter((day) => !chosen.includes(day) && canRideHard(day, raceDate) && !nextToHard(day))
      .reduce<Day | undefined>(
        (pick, day) => (pick === undefined || rank(day) < rank(pick) ? day : pick),
        undefined,
      );
    if (best === undefined || (count > 0 && rank(best) > 0)) break;
    chosen.push(best);
  }
  return chosen;
}

function pickLongDay(days: readonly Day[]): Day | undefined {
  return days
    .filter((day) => !day.taper)
    .reduce<Day | undefined>(
      (best, day) =>
        best === undefined ||
        day.cap > best.cap ||
        (day.cap === best.cap && isoWeekday(day.key) >= isoWeekday(best.key))
          ? day
          : best,
      undefined,
    );
}

function longRideLoad(input: WeekSessionsInput): number {
  return input.longRideLoad ?? input.period.load;
}

function fixedShape(input: WeekSessionsInput, days: readonly Day[]): WeekShape {
  const { availability } = input;
  const budget = weeklyBudget(input);
  const room = calendarRoom(input.placed);
  const usable =
    availability.mode === "fixed"
      ? days.filter(
          (day) => availability.usableWeekdays.includes(isoWeekday(day.key)) && hasRoom(room, day),
        )
      : [];
  const longest = Math.floor(availability.longestWorkoutHours * 60);
  const slots = MOST_RIDES_A_WEEK - input.reserved.workouts;
  const candidate = slots > 0 ? pickLongDay(usable) : undefined;
  const long =
    candidate === undefined
      ? 0
      : longRideMinutes(candidate.cap, longest, longRideLoad(input), budget);
  const longDay = long > 0 ? candidate : undefined;
  if (longDay !== undefined) takeRoom(room, longDay);
  const race = raceIndex(input);
  const reservedHard = input.reserved.hardDays.map((key) => dayIndex(input, key));
  const others = spread(
    usable.filter((day) => day !== longDay),
    otherSessionCount(
      usable.length - (longDay === undefined ? 0 : 1),
      slots - (longDay === undefined ? 0 : 1),
      budget - long,
    ),
    [longDay?.index, race, ...input.reserved.days.map((key) => dayIndex(input, key))].filter(
      (index): index is number => index !== null && index !== undefined,
    ),
    room,
  );
  const hard = pickHardDays(
    others,
    hardSessionCount(input, others.length),
    {
      hard: [...reservedHard, ...input.recent.hardDays.map((key) => dayIndex(input, key))],
      long: [
        ...(longDay === undefined ? [] : [longDay.index]),
        ...input.recent.longDays.map((key) => dayIndex(input, key)),
      ],
    },
    input.raceDate,
  );
  const ceiling = longDay === undefined ? scaledLongest(longest, input.period.load) : long;
  const sessions: Session[] = others.map((day) => ({
    kind: hard.includes(day) ? "hard" : day.taper ? "easy" : "endurance",
    day,
    cap: Math.min(day.cap, ceiling, hard.includes(day) ? HARD_SESSION_MINUTES : ceiling),
    limitedBy: day.rule.minutes,
    replacement: day.rule.hardReplacement,
  }));
  if (longDay !== undefined)
    sessions.push({
      kind: "long",
      day: longDay,
      cap: long,
      limitedBy: longDay.rule.minutes,
      replacement: null,
    });
  return {
    sessions: sessions.sort((left, right) => (left.day?.index ?? 0) - (right.day?.index ?? 0)),
    budget,
  };
}

function flexibleShape(input: WeekSessionsInput, days: readonly Day[]): WeekShape {
  const { availability } = input;
  const budget = weeklyBudget(input);
  if (days.length === 0) return { sessions: [], budget };
  const tapering =
    raceIndex(input) !== null || days.filter((day) => day.taper).length * 2 >= days.length;
  const ruleMinutes = Math.min(...days.map((day) => day.rule.minutes));
  const cap = tapering ? Math.min(ruleMinutes, TAPER_SESSION_MINUTES) : ruleMinutes;
  const replacement = days.some((day) => day.rule.hardReplacement === "easy")
    ? "easy"
    : days.some((day) => day.rule.hardReplacement === "endurance")
      ? "endurance"
      : null;
  const longest = Math.floor(availability.longestWorkoutHours * 60);
  const pool =
    Math.min(flexiblePoolSize(availability.weeklyHoursLimit), MOST_RIDES_A_WEEK) -
    input.reserved.workouts;
  const long =
    tapering || pool <= 0 ? 0 : longRideMinutes(cap, longest, longRideLoad(input), budget);
  const slots = pool - (long > 0 ? 1 : 0);
  const count = otherSessionCount(days.length - (long > 0 ? 1 : 0), slots, budget - long);
  const hard = days.some((day) => canRideHard(day, input.raceDate))
    ? hardSessionCount(input, count)
    : 0;
  const rest: SessionKind = tapering ? "easy" : "endurance";
  const kinds: SessionKind[] = [
    ...(hard > 0 ? (["hard"] as const) : []),
    ...(count - hard > 0 ? [rest] : []),
    ...(long > 0 ? (["long"] as const) : []),
    ...Array.from({ length: Math.max(0, hard - 1) }, () => "hard" as const),
    ...Array.from({ length: Math.max(0, count - hard - 1) }, () => rest),
  ];
  return {
    sessions: kinds.map((kind) => ({
      kind,
      day: null,
      cap:
        kind === "long"
          ? long
          : Math.min(
              cap,
              long > 0 ? long : scaledLongest(longest, input.period.load),
              kind === "hard" ? HARD_SESSION_MINUTES : cap,
            ),
      limitedBy: ruleMinutes,
      replacement,
    })),
    budget,
  };
}

function fill(caps: readonly number[], budget: number): { minutes: number; capped: boolean }[] {
  const order = caps
    .map((cap, index) => ({ cap, index }))
    .sort((left, right) => left.cap - right.cap || left.index - right.index);
  const result = caps.map(() => ({ minutes: 0, capped: false }));
  let left = budget;
  let count = caps.length;
  for (const { cap, index } of order) {
    const share = floorToFive(left / count);
    const minutes = Math.min(cap, share);
    result[index] = { minutes, capped: cap < share };
    left -= minutes;
    count -= 1;
  }
  return result;
}

export function weekSessions(input: WeekSessionsInput): WeekSessions {
  const { availability } = input;
  const days = weekDays(input);
  const shape =
    availability.mode === "fixed" ? fixedShape(input, days) : flexibleShape(input, days);
  const long = shape.sessions.find((session) => session.kind === "long");
  const others = shape.sessions.filter((session) => session.kind !== "long");
  const filled = fill(
    others.map((session) => session.cap),
    shape.budget - (long?.cap ?? 0),
  );
  const longest = Math.floor(availability.longestWorkoutHours * 60);
  const notes: string[] = [];
  const workouts: SessionWorkout[] = [];
  for (const session of shape.sessions) {
    const share = session.kind === "long" ? undefined : filled[others.indexOf(session)];
    const minutes = share === undefined ? session.cap : share.minutes;
    if (minutes <= 0) continue;
    const kind = session.kind === "hard" ? (session.replacement ?? "hard") : session.kind;
    const name = NAMES[kind];
    if (session.kind === "hard" && session.replacement !== null)
      notes.push(hardReplacementNote(session.replacement));
    const ruleBound =
      session.limitedBy < longest &&
      minutes === session.limitedBy &&
      (share === undefined ? minutes < floorToFive(longest * longRideLoad(input)) : share.capped);
    if (ruleBound) notes.push(`${name} limited to ${minutes} minutes by your confirmed limits.`);
    const content = workoutContent(kind, minutes, input.intervals);
    workouts.push({
      id: `w${input.number}-template-${workouts.length + 1}`,
      name,
      kind,
      date: session.day === null ? null : civilText(session.day.key),
      minutes,
      pinned: false,
      power: null,
      guidance: input.guidance,
      ...(content === undefined ? {} : { content }),
    });
  }
  return { workouts, notes };
}
