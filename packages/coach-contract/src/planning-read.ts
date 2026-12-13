import { z } from "zod";
import {
  PlanChangeEventSourceSchema,
  PlanChangeModelSchema,
  PlanChangePendingCheckSchema,
  PlanChangesPausedSchema,
  PlanChangeWorkoutSchema,
} from "./plan-change.js";
import { PlanCreationCardModelSchema, PlanCreationDraftSchema } from "./plan-creation.js";
import { PlanWorkoutContentSchema } from "./plan-workout-content.js";

export const PlanDateKeySchema = z.number().int().min(1_000_101).max(99_991_231);

export const PlanNavigationTargetSchema = z
  .object({
    destination: z.literal("plan"),
    focus: z.enum(["active-plan", "current-week", "workout"]),
    entityId: z.string().min(1).nullable(),
  })
  .strict();
export type PlanNavigationTarget = z.infer<typeof PlanNavigationTargetSchema>;

export const PlanAthleteNoteSchema = z
  .object({ text: z.string().min(1).max(500), savedAt: z.string().min(1).max(64) })
  .strict();
export type PlanAthleteNote = z.infer<typeof PlanAthleteNoteSchema>;

export const PlanUpcomingNoteSchema = PlanAthleteNoteSchema.extend({
  planWorkoutId: z.string().min(1),
  dateKey: PlanDateKeySchema,
  name: z.string().min(1),
}).strict();
export type PlanUpcomingNote = z.infer<typeof PlanUpcomingNoteSchema>;

export const PLAN_UPCOMING_NOTES_MAX = 20;

export const PlanWorkoutReadModelSchema = z
  .object({
    id: z.string().min(1),
    dateKey: PlanDateKeySchema,
    sport: z.string().min(1),
    name: z.string().min(1),
    durationSeconds: z.number().int().nonnegative().nullable(),
    targets: z.string().min(1).max(2_000).nullable().optional(),
    purpose: z.string().min(1).max(2_000).nullable().optional(),
    safetyGuardrail: z.string().min(1).max(2_000).nullable().optional(),
    content: PlanWorkoutContentSchema.optional(),
    origin: z.enum(["coach", "athlete"]),
    navigation: PlanNavigationTargetSchema,
    athleteNote: PlanAthleteNoteSchema.optional(),
  })
  .strict();
export type PlanWorkoutReadModel = z.infer<typeof PlanWorkoutReadModelSchema>;

export const ActivePlanReadModelSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    goal: z.string(),
    lifecycle: z.enum(["draft", "active"]),
    startDateKey: PlanDateKeySchema,
    targetDateKey: PlanDateKeySchema.nullable(),
    currentWeek: z.number().int().positive().nullable(),
    totalWeeks: z.number().int().positive(),
    phase: z.string().min(1).nullable(),
    weekStartDateKey: PlanDateKeySchema.nullable(),
    weekEndDateKey: PlanDateKeySchema.nullable(),
    workouts: z.array(PlanWorkoutReadModelSchema),
    todayWorkout: PlanWorkoutReadModelSchema.nullable(),
    navigation: PlanNavigationTargetSchema,
    upcomingNotes: z.array(PlanUpcomingNoteSchema).max(PLAN_UPCOMING_NOTES_MAX).optional(),
    upcomingNotesLeftOut: z.number().int().nonnegative().optional(),
    ftpKnown: z.boolean().optional(),
    ftpWatts: z.number().int().min(1).max(9_999).nullable().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const hasWeek = value.currentWeek !== null;
    if (hasWeek !== (value.weekStartDateKey !== null && value.weekEndDateKey !== null)) {
      context.addIssue({
        code: "custom",
        path: ["currentWeek"],
        message: "current week and its date range must appear together",
      });
    }
    if (
      value.todayWorkout !== null &&
      !value.workouts.some((item) => item.id === value.todayWorkout?.id)
    ) {
      context.addIssue({
        code: "custom",
        path: ["todayWorkout"],
        message: "today workout must belong to the current week",
      });
    }
  });
export type ActivePlanReadModel = z.infer<typeof ActivePlanReadModelSchema>;

export const PlanningReadModelSchema = z.discriminatedUnion("status", [
  z
    .object({
      schemaVersion: z.literal(1),
      status: z.literal("no-plan"),
      asOfDateKey: PlanDateKeySchema,
      plan: z.null(),
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(1),
      status: z.literal("ready"),
      asOfDateKey: PlanDateKeySchema,
      plan: ActivePlanReadModelSchema,
    })
    .strict(),
]);
export type PlanningReadModel = z.infer<typeof PlanningReadModelSchema>;

export const GetPlanningReadModelRpcParamsSchema = z.object({}).strict();
export type GetPlanningReadModelRpcParams = z.infer<typeof GetPlanningReadModelRpcParamsSchema>;
export const GetPlanningReadModelRpcResultSchema = PlanningReadModelSchema;
export type GetPlanningReadModelRpcResult = z.infer<typeof GetPlanningReadModelRpcResultSchema>;

const PlanCalendarWindowSchema = z
  .object({ start: z.iso.date(), end: z.iso.date() })
  .strict()
  .nullable();

const PlanCalendarBaseSchema = z
  .object({
    window: PlanCalendarWindowSchema,
    currentThrough: z.iso.date().nullable(),
    error: z.string().nullable(),
    waitingForApprove: z.literal(true).optional(),
  })
  .strict();

export const PlanCalendarStatusSchema = z
  .discriminatedUnion("status", [
    PlanCalendarBaseSchema.extend({ status: z.literal("not-connected"), error: z.null() }),
    PlanCalendarBaseSchema.extend({ status: z.literal("pending"), error: z.null() }),
    PlanCalendarBaseSchema.extend({ status: z.literal("waiting-for-approve"), error: z.null() }),
    PlanCalendarBaseSchema.extend({ status: z.literal("running") }),
    PlanCalendarBaseSchema.extend({ status: z.literal("verified"), currentThrough: z.iso.date() }),
    PlanCalendarBaseSchema.extend({ status: z.literal("failed"), error: z.string() }),
  ])
  .superRefine((value, context) => {
    if (value.status !== "failed" && value.error !== null) {
      context.addIssue({
        code: "custom",
        path: ["error"],
        message: "Only a failed calendar can have an error",
      });
    }
    if (value.window !== null && value.window.start > value.window.end) {
      context.addIssue({
        code: "custom",
        path: ["window", "end"],
        message: "Window end must be on or after its start",
      });
    }
    if (value.status === "verified") {
      if (value.window === null) {
        context.addIssue({
          code: "custom",
          path: ["window"],
          message: "Verified calendar requires a window",
        });
      } else if (value.currentThrough !== value.window.end) {
        context.addIssue({
          code: "custom",
          path: ["currentThrough"],
          message: "Verified calendar must be current through the window end",
        });
      }
    } else if (value.currentThrough !== null) {
      context.addIssue({
        code: "custom",
        path: ["currentThrough"],
        message: "Only a verified calendar can have a current-through date",
      });
    }
  });
export type PlanCalendarStatus = z.infer<typeof PlanCalendarStatusSchema>;

export const PlanSummarySchema = z
  .object({
    planId: z.string().min(1),
    version: z.number().int().positive(),
    name: z.string().min(1),
    start: z.iso.date(),
    end: z.iso.date(),
    weeks: z.number().int().positive(),
    status: z.enum(["active", "closed"]),
    closeReason: z.enum(["stopped", "completed", "legacy-unclassified"]).nullable(),
    closedAt: z.iso.date().nullable(),
    activatedAt: z.iso.date().nullable(),
    creationId: z.string().min(1).nullable(),
    calendar: PlanCalendarStatusSchema,
  })
  .strict();
export type PlanSummary = z.infer<typeof PlanSummarySchema>;

export const LegacyPlanSummarySchema = z
  .object({
    name: z.string().min(1),
    goal: z.string().nullable(),
    weeks: z.number().int().positive().nullable(),
    sourceStatus: z.string().nullable(),
    createdAt: z.iso.date().nullable(),
    targetDate: z.iso.date().nullable(),
    readOnly: z.literal(true),
    source: z.literal("current-plan.json"),
  })
  .strict();
export type LegacyPlanSummary = z.infer<typeof LegacyPlanSummarySchema>;

export const PlanTodayChoiceSchema = z
  .object({
    date: z.iso.date(),
    dayStartMs: z.number().int(),
    eligible: z.array(
      z
        .object({
          workoutId: PlanCreationDraftSchema.shape.weeks.element.shape.workouts.element.shape.id,
          name: PlanCreationDraftSchema.shape.weeks.element.shape.workouts.element.shape.name,
          minutes: PlanCreationDraftSchema.shape.weeks.element.shape.workouts.element.shape.minutes,
          kind: PlanCreationDraftSchema.shape.weeks.element.shape.workouts.element.shape.kind,
        })
        .strict(),
    ),
    blocked: z.array(
      z
        .object({
          workoutId: z.string().min(1),
          name: z.string().min(1),
          reason: z.string().min(1),
        })
        .strict(),
    ),
    reason: z.string().min(1).nullable(),
  })
  .strict();
export type PlanTodayChoice = z.infer<typeof PlanTodayChoiceSchema>;

const { changeId, status, title, intent, resultRevisionNumber, undo, receipt } =
  PlanChangeModelSchema.shape;
const { name, kind, date, minutes, supportingEventId } = PlanChangeWorkoutSchema.shape;
const ShortWorkoutSchema = z.object({ name, kind, date, minutes, supportingEventId }).strict();

export const DecidedPlanChangeSchema = z
  .object({
    changeId,
    status: status.exclude(["pending"]),
    title,
    intent,
    resultRevisionNumber,
    undo,
    receipt,
    changedWorkouts: z.number().int().min(0),
    shortDiff: z.array(
      z
        .object({
          before: ShortWorkoutSchema.nullable(),
          after: ShortWorkoutSchema.nullable(),
          keptEdit: z.boolean(),
        })
        .strict(),
    ),
    eventSource: PlanChangeEventSourceSchema.nullable(),
  })
  .strict();
export type DecidedPlanChange = z.infer<typeof DecidedPlanChangeSchema>;

export const ReadPlanChangeParamsSchema = z.object({ changeId }).strict();
export type ReadPlanChangeParams = z.infer<typeof ReadPlanChangeParamsSchema>;
export const ReadPlanChangeResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("found"), change: PlanChangeModelSchema }).strict(),
  z.object({ status: z.literal("gone") }).strict(),
]);
export type ReadPlanChangeResult = z.infer<typeof ReadPlanChangeResultSchema>;

export const ListPlansParamsSchema = z.object({}).strict();
export type ListPlansParams = z.infer<typeof ListPlansParamsSchema>;
export const ListPlansResultSchema = z
  .object({
    calendarConnected: z.boolean(),
    legacy: LegacyPlanSummarySchema.nullable(),
    creation: PlanCreationCardModelSchema.nullable(),
    active: PlanSummarySchema.extend({
      status: z.literal("active"),
      todayChoice: PlanTodayChoiceSchema.nullable(),
      supportingEventCandidates: z.array(
        PlanChangeEventSourceSchema.omit({ sourceRevision: true }).extend({
          sourceLabel: z.string().trim().min(1),
        }),
      ),
    }).nullable(),
    closed: z.array(PlanSummarySchema.extend({ status: z.literal("closed") })),
    changes: z.array(PlanChangeModelSchema),
    decided: z.array(DecidedPlanChangeSchema).optional(),
    changesPaused: PlanChangesPausedSchema,
    pendingChangeCheck: PlanChangePendingCheckSchema.nullable().default(null),
    conversationErasedChangeIds: z.array(PlanChangeModelSchema.shape.changeId).optional(),
  })
  .strict();
export type ListPlansResult = z.infer<typeof ListPlansResultSchema>;

export interface PlanningReadOperations {
  "plan.list"?(request: ListPlansParams): Promise<ListPlansResult>;
  "plan_change.read"?(request: ReadPlanChangeParams): Promise<ReadPlanChangeResult>;
  getPlanningReadModel?(
    request: GetPlanningReadModelRpcParams,
  ): Promise<GetPlanningReadModelRpcResult>;
}
