import {
  GetPlanningReadModelRpcParamsSchema,
  GetPlanningReadModelRpcResultSchema,
  PlanWorkoutContentSchema,
  PlanWorkoutReadModelSchema,
  type GetPlanningReadModelRpcParams,
  type GetPlanningReadModelRpcResult,
  type PlanWorkoutBlock,
  type PlanWorkoutContent,
  type PlanWorkoutReadModel,
  type PlanWorkoutStep,
  type PlanWorkoutTarget,
} from "@enduragent/coach-contract";
import type { PlannedWorkoutRow, PlanningReadPort } from "@enduragent/engine";
import {
  addCivilDays,
  createPlanRepository,
  createPlanWorkoutNoteRepository,
  planWeekIndex,
  planWeekRange,
  type PlanWorkoutNote,
  type PlanWorkoutRecord,
} from "@enduragent/kernel/planning";
import type { MigratorStore, SqlStore } from "@enduragent/kernel/store";
import { readOneFtp } from "./one-ftp.js";
import { phaseForWeek } from "./plan-phase.js";
import { athleteNoteOf, upcomingNotes } from "./workout-notes.js";

export interface PlanningReadService {
  getPlanningReadModel(
    request: GetPlanningReadModelRpcParams,
  ): Promise<GetPlanningReadModelRpcResult>;
  listPlanWorkouts(range: {
    readonly startDateKey: number;
    readonly endDateKey: number;
  }): Promise<readonly PlannedWorkoutRow[]>;
}

export interface PlanningReadServiceInput {
  readonly store: SqlStore & Pick<MigratorStore, "transaction">;
  readonly timezone: string;
  readonly now?: () => number;
}

function todayInTimezone(nowMs: number, timezone: string): number {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(nowMs)).map((part) => [part.type, part.value]),
  );
  return Number(`${parts.year}${parts.month}${parts.day}`);
}

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const PURPOSE: Readonly<Record<PlanWorkoutContent["why"], string>> = {
  recover: "Lets you recover while keeping your legs moving.",
  "aerobic-base": "Builds your aerobic base.",
  endurance: "Builds endurance for long days.",
  "sustained-power": "Builds sustained power just under your threshold.",
  "set-ftp": "Sets your FTP: the coach proposes 95% of your best 20 minutes, and you confirm it.",
};

const NAMED_PARTS: ReadonlySet<PlanWorkoutStep["part"]> = new Set(["warm-up", "cool-down"]);

function durationText(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return `${rest}s`;
  return rest === 0 ? `${minutes}m` : `${minutes}m${rest}s`;
}

function targetText(target: PlanWorkoutTarget): string {
  switch (target.kind) {
    case "steady":
      return `${target.percent}%`;
    case "range":
      return `${target.low}-${target.high}%`;
    case "ramp":
      return `ramp ${target.from}-${target.to}%`;
    case "max":
      return "all out";
  }
}

function stepText(step: PlanWorkoutStep): string {
  const text = `${durationText(step.seconds)} ${targetText(step.target)}`;
  return NAMED_PARTS.has(step.part) ? `${step.part} ${text}` : text;
}

function blockText(block: PlanWorkoutBlock): string {
  return block.kind === "step"
    ? stepText(block.step)
    : `${block.times}x (${block.steps.map(stepText).join(", ")})`;
}

function contentDetails(content: PlanWorkoutContent): {
  readonly targets: string | null;
  readonly purpose: string;
  readonly content: PlanWorkoutContent;
} {
  const targets = content.blocks.map(blockText).join("; ");
  return {
    targets: PlanWorkoutReadModelSchema.shape.targets.safeParse(targets).success ? targets : null,
    purpose: PURPOSE[content.why],
    content,
  };
}

function workoutDetails(row: PlanWorkoutRecord): {
  readonly targets: string | null;
  readonly purpose: string | null;
  readonly safetyGuardrail: string | null;
  readonly content?: PlanWorkoutContent;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.structureJson) as unknown;
  } catch {
    return { targets: null, purpose: null, safetyGuardrail: null };
  }
  if (!record(parsed)) return { targets: null, purpose: null, safetyGuardrail: null };
  const details = parsed;
  const text = (...keys: readonly string[]): string | null => {
    for (const key of keys) {
      const value = details[key];
      if (typeof value === "string" && value.trim().length > 0) return value.trim();
    }
    return null;
  };
  const content = PlanWorkoutContentSchema.safeParse(details.content);
  return {
    ...(content.success
      ? contentDetails(content.data)
      : { targets: text("targets", "target"), purpose: text("purpose", "description") }),
    safetyGuardrail: text("safetyGuardrail", "safety_guardrail", "guardrail"),
  };
}

function workoutReadModel(
  row: PlanWorkoutRecord,
  note: PlanWorkoutNote | undefined,
): PlanWorkoutReadModel {
  const details = workoutDetails(row);
  return {
    id: row.id,
    dateKey: row.dateKey,
    sport: row.sport,
    name: row.name,
    durationSeconds: row.durationS,
    ...details,
    origin: row.origin,
    navigation: { destination: "plan", focus: "workout", entityId: row.id },
    ...(note === undefined ? {} : { athleteNote: athleteNoteOf(note) }),
  };
}

export function createPlanningReadService(input: PlanningReadServiceInput): PlanningReadService {
  const plans = createPlanRepository(input.store);
  const now = input.now ?? Date.now;

  return {
    async getPlanningReadModel(request) {
      GetPlanningReadModelRpcParamsSchema.parse(request);
      const asOfDateKey = todayInTimezone(now(), input.timezone);
      const plan = await plans.readLatest();
      if (plan === undefined || plan.status === "ended") {
        return GetPlanningReadModelRpcResultSchema.parse({
          schemaVersion: 1,
          status: "no-plan",
          asOfDateKey,
          plan: null,
        });
      }

      const week = planWeekIndex(plan, asOfDateKey);
      const currentWeek = week.kind === "inside" ? week.weekIndex : null;
      const range = currentWeek === null ? null : planWeekRange(plan, currentWeek);
      const planWorkouts = await plans.readWorkouts(plan.id);
      const notes = await createPlanWorkoutNoteRepository(input.store).readForPlan(plan.id);
      const ftp = await readOneFtp(input.store, null);
      const currentWorkouts =
        range === null
          ? []
          : planWorkouts
              .filter(
                (workout) =>
                  workout.dateKey >= range.startDateKey && workout.dateKey <= range.endDateKey,
              )
              .map((workout) => workoutReadModel(workout, notes.get(workout.id)));
      const todayWorkout =
        currentWorkouts.find((workout) => workout.dateKey === asOfDateKey) ?? null;

      return GetPlanningReadModelRpcResultSchema.parse({
        schemaVersion: 1,
        status: "ready",
        asOfDateKey,
        plan: {
          id: plan.id,
          name: plan.name,
          goal: plan.primaryGoal,
          lifecycle: plan.status === "draft" ? "draft" : "active",
          startDateKey: plan.startDateKey,
          targetDateKey: plan.targetDateKey,
          currentWeek,
          totalWeeks: plan.totalWeeks,
          phase: phaseForWeek(plan, currentWeek),
          weekStartDateKey: range?.startDateKey ?? null,
          weekEndDateKey: range?.endDateKey ?? null,
          workouts: currentWorkouts,
          todayWorkout,
          navigation: { destination: "plan", focus: "active-plan", entityId: plan.id },
          ftpKnown: ftp.current !== null,
          ftpWatts: ftp.current?.watts ?? null,
          ...upcomingNotes(
            planWorkouts,
            notes,
            range === null ? asOfDateKey : addCivilDays(range.endDateKey, 1),
          ),
        },
      });
    },
    async listPlanWorkouts(range) {
      const active = await input.store.get(
        "SELECT plan_id FROM planning_plan WHERE status='active'",
      );
      if (typeof active?.plan_id !== "string") return [];
      return (await plans.readWorkouts(active.plan_id))
        .filter(
          (workout) => workout.dateKey >= range.startDateKey && workout.dateKey <= range.endDateKey,
        )
        .map((workout) => ({
          id: workout.id,
          dateKey: workout.dateKey,
          name: workout.name,
          durationSeconds: workout.durationS,
        }));
    },
  };
}

export function coachPlanningRead(service: PlanningReadService): PlanningReadPort {
  return {
    getPlanningReadModel: () => service.getPlanningReadModel({}),
    listPlanWorkouts: (range) => service.listPlanWorkouts(range),
  };
}
