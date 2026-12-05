import { createHash } from "node:crypto";
import type { PlanningReadModel } from "@enduragent/coach-contract";
import type { WellnessDay } from "@enduragent/kernel/reference/schemas";
import type {
  AthleteDataReaderPort,
  AthleteReadResult,
  PlannedWorkoutRow,
  PlanningReadPort,
} from "../host-ports.js";
import { MS_PER_DAY, parseDateKeyMs } from "../sport/date-keys.js";
import { projectWellness } from "../sport/list-projection.js";
import {
  AthleteSnapshotTimeoutError,
  renderAthleteProfileLine,
  renderLatestWellnessLine,
} from "./athlete-snapshot.js";

export const TRAINING_CONTEXT_MAX_CHARS = 6_000;
export const TRAINING_CONTEXT_TIMEOUT_MS = 5_000;

const HISTORY_DAYS = 14;
const PLANNED_DAYS = 7;
const LATEST_WELLNESS_DAYS = 7;
const FORM_LOOKBACK_DAYS = 7;
const DIRECTION_HALF_DAYS = 3;
const DIRECTION_MIN_POINTS = 2;
const DIRECTION_STEADY_RATIO = 0.03;
const TEXT_MAX_CHARS = 160;
const IGNORED_KINDS = new Set(["generic", "NONE"]);

const GUIDANCE =
  "Fetch activities, wellness or the calendar only for dates or detail not shown here. " +
  "Treat a single HRV or resting-HR value as one signal, not a verdict; weigh the athlete's reported feel at least as much.";

export class TrainingContextTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`training context read timed out after ${timeoutMs} ms`);
    this.name = "TrainingContextTimeoutError";
  }
}

export type WellnessDirection = "up" | "down" | "steady" | "unknown";

export type TrainingContextPlan =
  | { readonly status: "none" }
  | {
      readonly status: "ready";
      readonly name: string;
      readonly draft: boolean;
      readonly totalWeeks: number;
      readonly startDay: string;
      readonly week: {
        readonly number: number;
        readonly start: string;
        readonly end: string;
      } | null;
      readonly phase: string | null;
      readonly goal: string | null;
      readonly targetDay: string | null;
    };

export interface TrainingContextActivity {
  readonly day: string;
  readonly startOrder: number;
  readonly id: string;
  readonly sport: string;
  readonly seconds: number | null;
  readonly load: number | null;
  readonly kind: string | null;
}

export interface TrainingContextPlannedWorkout {
  readonly day: string;
  readonly id: string;
  readonly name: string;
  readonly seconds: number | null;
}

export interface TrainingContextFacts {
  readonly today: string;
  readonly plan: TrainingContextPlan | undefined;
  readonly profile: string | undefined;
  readonly wellness: readonly WellnessDay[] | undefined;
  readonly wellnessNotice: string | undefined;
  readonly activities: readonly TrainingContextActivity[] | undefined;
  readonly planned: readonly TrainingContextPlannedWorkout[] | undefined;
}

export interface TrainingContextInput {
  readonly reader: AthleteDataReaderPort | undefined;
  readonly planning: PlanningReadPort | undefined;
  readonly today: string;
  readonly sportTypes: readonly string[];
  readonly timeoutMs?: number;
  readonly onError?: (error: unknown) => void;
}

export interface TrainingContextRender {
  readonly text: string | undefined;
  readonly changed: boolean;
}

export interface TrainingContextCache {
  render(facts: TrainingContextFacts): TrainingContextRender;
}

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function oneLine(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/gu, " ").trim();
  if (text === "") return null;
  const chars = Array.from(text);
  return chars.length <= TEXT_MAX_CHARS ? text : `${chars.slice(0, TEXT_MAX_CHARS - 1).join("")}…`;
}

function shiftDay(day: string, days: number): string {
  return new Date(parseDateKeyMs(day) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

function dateKeyDay(key: number): string {
  const digits = String(key).padStart(8, "0");
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

function compare(a: string | number, b: string | number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function byDayThenStart(
  a: { readonly day: string; readonly startOrder: number; readonly id: string },
  b: { readonly day: string; readonly startOrder: number; readonly id: string },
): number {
  return compare(a.day, b.day) || compare(a.startOrder, b.startOrder) || compare(a.id, b.id);
}

function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function signed(value: number): string {
  return value > 0 ? `+${fmt(value)}` : fmt(value);
}

function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}`;
}

function planFacts(model: PlanningReadModel): TrainingContextPlan {
  if (model.status === "no-plan") return { status: "none" };
  const { plan } = model;
  return {
    status: "ready",
    name: oneLine(plan.name) ?? "Plan",
    draft: plan.lifecycle === "draft",
    totalWeeks: plan.totalWeeks,
    startDay: dateKeyDay(plan.startDateKey),
    week:
      plan.currentWeek === null || plan.weekStartDateKey === null || plan.weekEndDateKey === null
        ? null
        : {
            number: plan.currentWeek,
            start: dateKeyDay(plan.weekStartDateKey),
            end: dateKeyDay(plan.weekEndDateKey),
          },
    phase: oneLine(plan.phase),
    goal: oneLine(plan.goal),
    targetDay: plan.targetDateKey === null ? null : dateKeyDay(plan.targetDateKey),
  };
}

function startOrder(row: Row): number {
  const epochSeconds = num(row.startEpochSeconds);
  if (epochSeconds !== undefined) return epochSeconds;
  const local =
    typeof row.startDateLocal === "string" ? Date.parse(`${row.startDateLocal}Z`) / 1_000 : NaN;
  return Number.isFinite(local) ? local : 0;
}

function rowDay(row: Row): string | undefined {
  const day =
    typeof row.localDate === "string"
      ? row.localDate
      : typeof row.startDateLocal === "string"
        ? row.startDateLocal.slice(0, 10)
        : undefined;
  return day !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(day) ? day : undefined;
}

function rowId(row: Row): string {
  return typeof row.id === "string" || typeof row.id === "number" ? String(row.id) : "";
}

function activityFacts(
  rows: readonly unknown[],
  today: string,
  loads: ReadonlyMap<string, number> | undefined,
): TrainingContextActivity[] {
  const first = shiftDay(today, -(HISTORY_DAYS - 1));
  const facts: TrainingContextActivity[] = [];
  for (const row of rows) {
    if (!isRecord(row) || row.isTransition === true) continue;
    const day = rowDay(row);
    if (day === undefined || day < first || day > today) continue;
    const kind = oneLine(row.subSport) ?? oneLine(row.subType);
    facts.push({
      day,
      startOrder: startOrder(row),
      id: rowId(row),
      sport: oneLine(row.sport) ?? oneLine(row.type) ?? "activity",
      seconds:
        num(row.movingSeconds) ??
        num(row.movingTime) ??
        num(row.timerSeconds) ??
        num(row.elapsedSeconds) ??
        num(row.elapsedTime) ??
        null,
      load: num(row.icuTrainingLoad) ?? loads?.get(rowId(row)) ?? null,
      kind: kind === null || IGNORED_KINDS.has(kind) ? null : kind,
    });
  }
  return facts.sort(byDayThenStart);
}

function plannedFacts(rows: readonly PlannedWorkoutRow[]): TrainingContextPlannedWorkout[] {
  return rows
    .map((row) => ({
      day: dateKeyDay(row.dateKey),
      id: row.id,
      name: oneLine(row.name) ?? "Workout",
      seconds: row.durationSeconds,
    }))
    .sort((a, b) => compare(a.day, b.day) || compare(a.id, b.id));
}

function dayDateKey(day: string): number {
  return Number(day.replaceAll("-", ""));
}

function wellnessFacts(days: readonly WellnessDay[], today: string): WellnessDay[] {
  const first = shiftDay(today, -(HISTORY_DAYS - 1));
  return days
    .filter((day) => day.id >= first && day.id <= today)
    .sort((a, b) => compare(a.id, b.id));
}

function wellnessNotice(
  read: AthleteReadResult<readonly WellnessDay[]> | undefined,
): string | undefined {
  if (read === undefined) return undefined;
  if (read.ok) return read.notice;
  return read.error === "wellness_unreadable" ? read.message : undefined;
}

export async function loadTrainingContextFacts(
  input: TrainingContextInput,
): Promise<TrainingContextFacts> {
  const { reader, planning, today } = input;
  const timeoutMs = input.timeoutMs ?? TRAINING_CONTEXT_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TrainingContextTimeoutError(timeoutMs)), timeoutMs);
  });
  let timeoutReported = false;
  const guarded = async <T>(read: (() => Promise<T>) | undefined): Promise<T | undefined> => {
    if (read === undefined) return undefined;
    try {
      return await Promise.race([read(), deadline]);
    } catch (error) {
      if (error instanceof TrainingContextTimeoutError) {
        if (timeoutReported) return undefined;
        timeoutReported = true;
      }
      input.onError?.(error);
      return undefined;
    }
  };
  const fromReader = <T>(read: (port: AthleteDataReaderPort) => Promise<T>) =>
    guarded(reader === undefined ? undefined : () => read(reader));
  const history = { start: shiftDay(today, -(HISTORY_DAYS - 1)), end: today };
  const listLoads = reader?.listActivityLoads?.bind(reader);
  const listPlanned = planning?.listPlanWorkouts?.bind(planning);
  try {
    const [model, athlete, wellness, activities, loads, planned] = await Promise.all([
      guarded(planning === undefined ? undefined : () => planning.getPlanningReadModel()),
      fromReader((port) => port.getAthlete()),
      fromReader((port) => port.listWellness(history)),
      fromReader((port) => port.listActivities(history)),
      guarded(listLoads === undefined ? undefined : () => listLoads(history)),
      guarded(
        listPlanned === undefined
          ? undefined
          : () =>
              listPlanned({
                startDateKey: dayDateKey(today),
                endDateKey: dayDateKey(shiftDay(today, PLANNED_DAYS - 1)),
              }),
      ),
    ]);
    return {
      today,
      plan: model === undefined ? undefined : planFacts(model),
      profile: athlete?.ok ? renderAthleteProfileLine(athlete.value, input.sportTypes) : undefined,
      wellness: wellness?.ok ? wellnessFacts(wellness.value, today) : undefined,
      wellnessNotice: wellnessNotice(wellness),
      activities: activities?.ok ? activityFacts(activities.value, today, loads) : undefined,
      planned: planned === undefined ? undefined : plannedFacts(planned),
    };
  } finally {
    clearTimeout(timer);
  }
}

function planLines(plan: TrainingContextPlan | undefined): string[] {
  if (plan === undefined) return [];
  if (plan.status === "none") return ["Plan: none"];
  const week =
    plan.week === null
      ? `${plan.totalWeeks} Training Weeks from ${plan.startDay}`
      : `Training Week ${plan.week.number} of ${plan.totalWeeks} (${plan.week.start} to ${plan.week.end})`;
  const head = [`${plan.name}${plan.draft ? " (draft)" : ""}`, week];
  if (plan.phase !== null) head.push(`phase ${plan.phase}`);
  const goal: string[] = [];
  if (plan.goal !== null) goal.push(plan.goal);
  if (plan.targetDay !== null) goal.push(`target day ${plan.targetDay}`);
  const lines = [`Plan: ${head.join(" · ")}`];
  if (goal.length > 0) lines.push(`Goal: ${goal.join(" · ")}`);
  return lines;
}

interface LoadDay {
  readonly day: string;
  readonly fitness: number;
  readonly fatigue: number;
}

function newestLoadDay(days: readonly WellnessDay[], onOrBefore: string): LoadDay | undefined {
  for (let index = days.length - 1; index >= 0; index -= 1) {
    const day = days[index];
    if (day === undefined || day.id > onOrBefore) continue;
    const fitness = num(day.fitness);
    const fatigue = num(day.fatigue);
    if (fitness !== undefined && fatigue !== undefined) return { day: day.id, fitness, fatigue };
  }
  return undefined;
}

function loadLine(label: string, wanted: string, load: LoadDay): string {
  const when = load.day === wanted ? wanted : `${load.day}, newest before ${wanted}`;
  const form = signed(Math.round((load.fitness - load.fatigue) * 10) / 10);
  return `${label} (${when}): Fitness ${fmt(load.fitness)} · Fatigue ${fmt(load.fatigue)} · Form ${form}`;
}

function fitnessLines(days: readonly WellnessDay[], today: string): string[] {
  const current = newestLoadDay(days, today);
  if (current === undefined) return [];
  const lines = [loadLine("Today", today, current)];
  const wanted = shiftDay(today, -FORM_LOOKBACK_DAYS);
  const earlier = newestLoadDay(days, wanted);
  if (earlier !== undefined && earlier.day !== current.day) {
    lines.push(loadLine(`${FORM_LOOKBACK_DAYS} days ago`, wanted, earlier));
  }
  return lines;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function direction(
  days: readonly WellnessDay[],
  today: string,
  value: (day: WellnessDay) => number | undefined,
): WellnessDirection {
  const recentStart = shiftDay(today, -(DIRECTION_HALF_DAYS - 1));
  const earlierStart = shiftDay(today, -(2 * DIRECTION_HALF_DAYS - 1));
  const points = (from: string, to: string) =>
    days
      .filter((day) => day.id >= from && day.id <= to)
      .map(value)
      .filter((point): point is number => point !== undefined);
  const recent = points(recentStart, today);
  const earlier = points(earlierStart, shiftDay(recentStart, -1));
  if (recent.length < DIRECTION_MIN_POINTS || earlier.length < DIRECTION_MIN_POINTS)
    return "unknown";
  const base = mean(earlier);
  if (base <= 0) return "unknown";
  const ratio = (mean(recent) - base) / base;
  if (Math.abs(ratio) < DIRECTION_STEADY_RATIO) return "steady";
  return ratio > 0 ? "up" : "down";
}

function wellnessLines(facts: TrainingContextFacts): string[] {
  const days = facts.wellness ?? [];
  const lines = fitnessLines(days, facts.today);
  const latestFrom = shiftDay(facts.today, -(LATEST_WELLNESS_DAYS - 1));
  const latest = renderLatestWellnessLine(days.filter((day) => day.id >= latestFrom));
  if (latest !== undefined) lines.push(latest);
  if (facts.wellnessNotice !== undefined) lines.push(facts.wellnessNotice);
  if (days.length > 0) {
    const hrv = direction(days, facts.today, (day) => num(day.hrv));
    const sleep = direction(days, facts.today, (day) => num(day.sleepSecs));
    const restingHr = direction(days, facts.today, (day) => num(day.restingHR));
    lines.push(
      `Wellness direction (newest ${DIRECTION_HALF_DAYS} days vs the ${DIRECTION_HALF_DAYS} before): ` +
        `HRV ${hrv} · sleep ${sleep} · resting HR ${restingHr}`,
    );
  }
  return lines;
}

function activityLine(activity: TrainingContextActivity): string {
  const parts = [activity.day, activity.sport];
  if (activity.seconds !== null) parts.push(duration(activity.seconds));
  if (activity.load !== null) parts.push(`load ${Math.round(activity.load)}`);
  if (activity.kind !== null) parts.push(activity.kind);
  return `- ${parts.join(" · ")}`;
}

function plannedLine(workout: TrainingContextPlannedWorkout): string {
  const parts = [workout.day, workout.name];
  if (workout.seconds !== null) parts.push(duration(workout.seconds));
  return `- ${parts.join(" · ")}`;
}

function section(title: string, all: readonly string[], kept: readonly string[]): string[] {
  if (all.length === 0) return [`${title} none`];
  return kept.length === 0 ? [] : [title, ...kept];
}

function renderTrainingContext(facts: TrainingContextFacts): string | undefined {
  const fixed = [...planLines(facts.plan), ...(facts.profile === undefined ? [] : [facts.profile])];
  fixed.push(...wellnessLines(facts));
  const activities = facts.activities?.map(activityLine);
  const planned = facts.planned?.map(plannedLine);
  if (fixed.length === 0 && activities === undefined && planned === undefined) return undefined;
  const layout = (droppedActivities: number, droppedPlanned: number): string => {
    const lines = [
      `# Training context (last ${HISTORY_DAYS} days, as of ${facts.today})`,
      "",
      ...fixed,
    ];
    if (activities !== undefined) {
      lines.push(
        ...section(
          "Completed activities (oldest first):",
          activities,
          activities.slice(droppedActivities),
        ),
      );
    }
    if (planned !== undefined) {
      lines.push(
        ...section(
          `Planned workouts (next ${PLANNED_DAYS} days):`,
          planned,
          planned.slice(0, planned.length - droppedPlanned),
        ),
      );
    }
    const dropped = droppedActivities + droppedPlanned;
    if (dropped > 0) {
      lines.push(
        `${dropped} ${dropped === 1 ? "line" : "lines"} left out to fit: oldest activities first, then furthest planned workouts.`,
      );
    }
    lines.push(GUIDANCE);
    return lines.join("\n");
  };
  const activityCount = activities?.length ?? 0;
  const plannedCount = planned?.length ?? 0;
  let droppedActivities = 0;
  let droppedPlanned = 0;
  let text = layout(0, 0);
  while (text.length > TRAINING_CONTEXT_MAX_CHARS) {
    if (droppedActivities < activityCount) droppedActivities += 1;
    else if (droppedPlanned < plannedCount) droppedPlanned += 1;
    else break;
    text = layout(droppedActivities, droppedPlanned);
  }
  return text;
}

export function createTrainingContextCache(): TrainingContextCache {
  let last: { readonly hash: string; readonly text: string | undefined } | undefined;
  return {
    render(facts) {
      const hashed = { ...facts, wellness: facts.wellness?.map(projectWellness) };
      const hash = createHash("sha256").update(JSON.stringify(hashed)).digest("hex");
      if (last !== undefined && last.hash === hash) return { text: last.text, changed: false };
      last = { hash, text: renderTrainingContext(facts) };
      return { text: last.text, changed: true };
    },
  };
}

export function contextReadFailureReason(error: unknown): "timeout" | "read" {
  return error instanceof AthleteSnapshotTimeoutError ||
    error instanceof TrainingContextTimeoutError
    ? "timeout"
    : "read";
}

export async function loadTrainingContextBlock(
  input: TrainingContextInput & { readonly cache?: TrainingContextCache },
): Promise<string | undefined> {
  const facts = await loadTrainingContextFacts(input);
  return input.cache === undefined ? renderTrainingContext(facts) : input.cache.render(facts).text;
}
