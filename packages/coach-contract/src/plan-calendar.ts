import { z } from "zod";
import {
  PlanCalendarFtpParamsSchemas,
  PlanCalendarFtpReadSchema,
  PlanCalendarRideFtpSchema,
} from "./plan-calendar-ftp.js";
import {
  PlanCalendarKeepingEasySchema,
  PlanCalendarLifeHappenedParamsSchema,
  PlanCalendarLifeHappenedResultSchemas,
  PlanCalendarLifeHappenedSchema,
  PlanCalendarWasPlannedSchema,
} from "./plan-calendar-life-happened.js";
import { PlanCalendarRaceRoleSchema } from "./plan-calendar-race.js";
import { PlanChangeIntervalsSchema } from "./plan-change-intervals.js";
import {
  PlanCalendarRidePlanDetailParamsSchema,
  PlanCalendarRidePlanDetailReadSchema,
} from "./plan-calendar-ride-detail.js";
import {
  PlanCalendarRideRowsParamsSchema,
  PlanCalendarRideRowsReadSchema,
} from "./plan-calendar-ride-rows.js";
import { PlanWorkoutContentSchema } from "./plan-workout-content.js";

const UlidSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
const DateKeySchema = z.number().int().min(10101).max(99991231);
const SecondsSchema = z.number().int().min(0).max(31_536_000);

export const PlanCalendarWeekDeliverySchema = z.enum(["send-each-week", "approve-each-week"]);
export type PlanCalendarWeekDelivery = z.infer<typeof PlanCalendarWeekDeliverySchema>;

export const PlanCalendarApproveScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("first-weeks") }).strict(),
  z.object({ kind: z.literal("week"), week: z.number().int().min(1).max(52) }).strict(),
]);
export type PlanCalendarApproveScope = z.infer<typeof PlanCalendarApproveScopeSchema>;

const StartFtpWattsSchema = z.number().int().min(1).max(9_999);
export const PlanCalendarStartFtpSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sets"), watts: StartFtpWattsSchema }).strict(),
  z
    .object({
      kind: z.literal("icu-has"),
      watts: StartFtpWattsSchema,
      chosenWatts: StartFtpWattsSchema,
    })
    .strict(),
]);
export type PlanCalendarStartFtp = z.infer<typeof PlanCalendarStartFtpSchema>;

export const PlanCalendarStartFtpFailureSchema = z.enum([
  "no-answer",
  "no-ride",
  "signed-out",
  "not-allowed",
]);
export type PlanCalendarStartFtpFailure = z.infer<typeof PlanCalendarStartFtpFailureSchema>;

export const PLAN_START_FTP_SYNC_WAIT_MS = 20_000;

export const PlanCalendarTickSchema = z
  .object({
    planWorkoutId: UlidSchema,
    eventId: z.number().int().nonnegative(),
    dateKey: DateKeySchema,
    fingerprint: z.string().min(1).max(131_072),
  })
  .strict();
export type PlanCalendarTick = z.infer<typeof PlanCalendarTickSchema>;

const ActivityIdSchema = z.string().regex(/^[0-9a-f]{64}$/u);

export const PlanCalendarRideDecisionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("confirm"), planWorkoutId: UlidSchema }).strict(),
  z.object({ kind: z.literal("extra") }).strict(),
  z.object({ kind: z.literal("rematch"), planWorkoutId: UlidSchema }).strict(),
]);
export type PlanCalendarRideDecision = z.infer<typeof PlanCalendarRideDecisionSchema>;

export const PlanCalendarRideExpectedSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  z.object({ kind: z.enum(["suggested", "confirmed"]), planWorkoutId: UlidSchema }).strict(),
]);
export type PlanCalendarRideExpected = z.infer<typeof PlanCalendarRideExpectedSchema>;

export const PlanCalendarVerdictStateSchema = z.enum(["not-written", "writing", "kept", "failed"]);
export type PlanCalendarVerdictState = z.infer<typeof PlanCalendarVerdictStateSchema>;

export const PLAN_CALENDAR_NOTE_MAX = 2_000;
export const PLAN_WORKOUT_NOTE_MAX = 500;

export const PlanCalendarVerdictExpectedSchema = z
  .object({
    state: PlanCalendarVerdictStateSchema,
    replies: z.number().int().min(0).max(1_000_000),
  })
  .strict();
export type PlanCalendarVerdictExpected = z.infer<typeof PlanCalendarVerdictExpectedSchema>;

export const PlanCalendarShownEditSchema = z
  .object({ planWorkoutId: UlidSchema, basis: z.string().regex(/^[0-9a-f]{64}$/u) })
  .strict();
export type PlanCalendarShownEdit = z.infer<typeof PlanCalendarShownEditSchema>;

export const PlanCalendarRpcParamsSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("read-review"), activityId: ActivityIdSchema }).strict(),
  z.object({ action: z.literal("check-file"), activityId: ActivityIdSchema }).strict(),
  z
    .object({
      action: z.literal("write-verdict"),
      activityId: ActivityIdSchema,
      event: z.enum(["opens", "asks-again"]),
      expected: PlanCalendarVerdictExpectedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("save-note"),
      activityId: ActivityIdSchema,
      note: z.string().max(PLAN_CALENDAR_NOTE_MAX),
    })
    .strict(),
  ...PlanCalendarFtpParamsSchemas,
  PlanCalendarRidePlanDetailParamsSchema,
  PlanCalendarRideRowsParamsSchema,
  z
    .object({
      action: z.literal("rides"),
      startDateKey: DateKeySchema,
      endDateKey: DateKeySchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("decide-ride"),
      planId: UlidSchema,
      activityId: ActivityIdSchema,
      expected: PlanCalendarRideExpectedSchema,
      decision: PlanCalendarRideDecisionSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("approve-weeks"),
      planId: UlidSchema,
      scope: PlanCalendarApproveScopeSchema,
      ticked: z.array(PlanCalendarTickSchema).max(500).optional(),
      ftp: z.enum(["set", "skip"]).optional(),
    })
    .strict(),
  z.object({ action: z.literal("read-start-ftp"), planId: UlidSchema }).strict(),
  z.object({ action: z.literal("read-settings") }).strict(),
  z.object({ action: z.literal("send-again") }).strict(),
  z
    .object({
      action: z.literal("read"),
      startDateKey: DateKeySchema,
      endDateKey: DateKeySchema,
      afterSync: z.literal(true).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("save-settings"),
      weekDelivery: PlanCalendarWeekDeliverySchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("change-detail"),
      planId: UlidSchema,
      planWorkoutId: UlidSchema,
    })
    .strict(),
  z.object({ action: z.literal("plan-details"), planId: UlidSchema }).strict(),
  z
    .object({
      action: z.literal("save-end-choice"),
      planId: UlidSchema,
      commandId: z.string().min(1).max(512),
      ticked: z.array(PlanCalendarTickSchema).max(500),
    })
    .strict(),
  z
    .object({
      action: z.enum(["keep-change", "put-back"]),
      planId: UlidSchema,
      planWorkoutId: UlidSchema,
      basis: z.string().min(1).max(128),
    })
    .strict(),
  z
    .object({
      action: z.literal("approve-change"),
      planId: UlidSchema,
      changeId: UlidSchema,
      expectedVersion: z.number().int().positive(),
      choice: z.enum(["replace-edits", "keep-edits"]),
      shown: z.array(PlanCalendarShownEditSchema).max(500),
    })
    .strict(),
  z
    .object({
      action: z.literal("save-workout-note"),
      planId: UlidSchema,
      planWorkoutId: UlidSchema,
      note: z.string().max(PLAN_WORKOUT_NOTE_MAX),
    })
    .strict(),
  z
    .object({
      action: z.literal("move-workout"),
      planId: UlidSchema,
      planWorkoutId: UlidSchema,
      toDateKey: DateKeySchema,
      swap: z.boolean(),
    })
    .strict(),
  PlanCalendarLifeHappenedParamsSchema,
]);
export type PlanCalendarRpcParams = z.infer<typeof PlanCalendarRpcParamsSchema>;

export const PlanCalendarRefusalSchema = z.enum([
  "no-active-plan",
  "already-approved",
  "not-approved-yet",
  "week-not-due",
  "intervals-unavailable",
  "plan-change-refused",
  "workout-not-movable",
  "change-card-open",
  "outside-plan",
  "match-changed",
  "review-changed",
  "workout-not-found",
  "life-happened-unavailable",
]);
export type PlanCalendarRefusal = z.infer<typeof PlanCalendarRefusalSchema>;

export const PlanCalendarCopySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("plan-only") }).strict(),
  z.object({ kind: z.literal("on-intervals"), owner: z.enum(["plan", "athlete-edit"]) }).strict(),
  z.object({ kind: z.literal("moving-by-you") }).strict(),
  z
    .object({
      kind: z.literal("changed-in-intervals"),
      change: z.enum(["edited", "moved", "deleted"]),
      toDateKey: DateKeySchema.nullable(),
      name: z.string().max(512).nullable(),
      durationS: SecondsSchema.nullable(),
    })
    .strict(),
  z.object({ kind: z.literal("removed-by-you") }).strict(),
  z.object({ kind: z.literal("kept-as-yours") }).strict(),
]);
export type PlanCalendarCopy = z.infer<typeof PlanCalendarCopySchema>;

export const PlanCalendarOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("planned") }).strict(),
  z.object({ kind: z.literal("not-synced-yet") }).strict(),
  z.object({ kind: z.literal("missed") }).strict(),
  z
    .object({
      kind: z.literal("is-this-it"),
      matchId: z.string().min(1),
      activityId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      kind: z.enum(["done-as-planned", "done-differently", "race"]),
      activityId: z.string().min(1),
      actualDurationS: SecondsSchema.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("moved"),
      activityId: z.string().min(1),
      toDateKey: DateKeySchema,
    })
    .strict(),
  z.object({ kind: z.literal("removed-by-you") }).strict(),
]);
export type PlanCalendarOutcome = z.infer<typeof PlanCalendarOutcomeSchema>;

export const PlanCalendarWorkoutNoteSchema = z
  .object({
    text: z.string().min(1).max(PLAN_WORKOUT_NOTE_MAX),
    savedAtMs: z.number().int().nonnegative(),
  })
  .strict();
export type PlanCalendarWorkoutNote = z.infer<typeof PlanCalendarWorkoutNoteSchema>;

export const PlanCalendarWorkoutSchema = z
  .object({
    id: UlidSchema,
    dateKey: DateKeySchema,
    name: z.string().min(1).max(512),
    sport: z.string().min(1).max(64),
    durationS: SecondsSchema.nullable(),
    copy: PlanCalendarCopySchema,
    lastWrite: z.enum(["none", "ok", "failed"]),
    outcome: PlanCalendarOutcomeSchema,
    doneS: SecondsSchema,
    movable: z.boolean(),
    movedByYou: z.object({ fromDateKey: DateKeySchema }).strict().nullable(),
    content: PlanWorkoutContentSchema.optional(),
    race: PlanCalendarRaceRoleSchema.optional(),
    note: PlanCalendarWorkoutNoteSchema.nullable(),
    noteEditable: z.boolean(),
  })
  .strict();
export type PlanCalendarWorkout = z.infer<typeof PlanCalendarWorkoutSchema>;

export const PlanCalendarCurrentFtpSchema = z
  .object({ watts: z.number().int().min(1).max(9_999), dateKey: DateKeySchema })
  .strict();
export type PlanCalendarCurrentFtp = z.infer<typeof PlanCalendarCurrentFtpSchema>;

export const PlanCalendarWeekStatusSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("passed") }).strict(),
  z.object({ kind: z.literal("on-intervals") }).strict(),
  z.object({ kind: z.literal("goes-out"), onDateKey: DateKeySchema }).strict(),
  z.object({ kind: z.literal("approve-from"), onDateKey: DateKeySchema }).strict(),
  z.object({ kind: z.literal("waiting-for-first-approve") }).strict(),
  z.object({ kind: z.literal("waiting-for-week-approve") }).strict(),
  z.object({ kind: z.literal("due") }).strict(),
]);
export type PlanCalendarWeekStatus = z.infer<typeof PlanCalendarWeekStatusSchema>;

export const PlanCalendarWeekSchema = z
  .object({
    index: z.number().int().min(1).max(52),
    startDateKey: DateKeySchema,
    endDateKey: DateKeySchema,
    plannedS: SecondsSchema,
    doneS: SecondsSchema,
    toConfirm: z.number().int().min(0).max(14),
    phase: z.string().min(1).max(128).nullable(),
    status: PlanCalendarWeekStatusSchema,
  })
  .strict();
export type PlanCalendarWeek = z.infer<typeof PlanCalendarWeekSchema>;

export const PlanCalendarPlanSchema = z
  .object({
    planId: UlidSchema,
    version: z.number().int().positive(),
    name: z.string().min(1).max(512),
    startDateKey: DateKeySchema,
    targetDateKey: DateKeySchema.nullable(),
    totalWeeks: z.number().int().min(1).max(52),
    currentWeek: z.number().int().min(1).max(52).nullable(),
    phase: z.string().min(1).max(128).nullable(),
    mode: z.enum(["fixed", "flexible"]).default("fixed"),
    sendsFromDateKey: DateKeySchema,
    weeks: z.array(PlanCalendarWeekSchema).max(52),
    workouts: z.array(PlanCalendarWorkoutSchema).max(512),
    lifeHappened: PlanCalendarLifeHappenedSchema.nullable(),
    keepingEasy: PlanCalendarKeepingEasySchema.nullable(),
    wasPlanned: z.array(PlanCalendarWasPlannedSchema).max(512),
  })
  .strict();
export type PlanCalendarPlan = z.infer<typeof PlanCalendarPlanSchema>;

export const PlanCalendarActivitySchema = z
  .object({
    activityId: z.string().min(1).max(128),
    dateKey: DateKeySchema,
    name: z.string().min(1).max(512).nullable(),
    sport: z.string().min(1).max(64),
    durationS: SecondsSchema.nullable(),
    distanceM: z.number().min(0).max(10_000_000).nullable(),
    load: z.number().min(0).max(10_000).nullable(),
    workoutId: UlidSchema.nullable(),
  })
  .strict();
export type PlanCalendarActivity = z.infer<typeof PlanCalendarActivitySchema>;

export const PlanCalendarWorkoutVersionSchema = z
  .object({
    dateKey: DateKeySchema,
    name: z.string().min(1).max(512),
    durationS: SecondsSchema.nullable(),
    description: z.string().max(20_000).nullable(),
  })
  .strict();
export type PlanCalendarWorkoutVersion = z.infer<typeof PlanCalendarWorkoutVersionSchema>;

export const PlanCalendarHistoryEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("saved"), atMs: z.number().int().nonnegative() }).strict(),
  z
    .object({
      kind: z.literal("change"),
      atMs: z.number().int().nonnegative(),
      title: z.string().min(1).max(20_000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("kept"),
      atMs: z.number().int().nonnegative(),
      dateKey: DateKeySchema.nullable(),
      durationS: SecondsSchema.nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("moved"),
      atMs: z.number().int().nonnegative(),
      name: z.string().min(1).max(512),
      fromDateKey: DateKeySchema,
      toDateKey: DateKeySchema,
    })
    .strict(),
]);
export type PlanCalendarHistoryEntry = z.infer<typeof PlanCalendarHistoryEntrySchema>;

export const PlanCalendarEndingWorkoutSchema = z
  .object({
    planWorkoutId: UlidSchema,
    name: z.string().max(512),
    dateKey: DateKeySchema,
    durationS: SecondsSchema.nullable(),
  })
  .strict();
export type PlanCalendarEndingWorkout = z.infer<typeof PlanCalendarEndingWorkoutSchema>;

export const PlanCalendarAthleteChangeSchema = PlanCalendarEndingWorkoutSchema.extend({
  tick: PlanCalendarTickSchema,
});
export type PlanCalendarAthleteChange = z.infer<typeof PlanCalendarAthleteChangeSchema>;

export const PlanCalendarReplacingSchema = z
  .object({
    planName: z.string().max(512),
    cleanup: z.enum(["held", "pending", "running", "failed"]),
    removes: z.array(PlanCalendarEndingWorkoutSchema).max(500),
    staysToday: z.array(PlanCalendarEndingWorkoutSchema).max(20),
    athleteChanges: z.array(PlanCalendarAthleteChangeSchema).max(500),
  })
  .strict();
export type PlanCalendarReplacing = z.infer<typeof PlanCalendarReplacingSchema>;

const OldPlanWorkoutsLeftSchema = z.number().int().min(0).max(1_000);
const OldPlanClosedSchema = z.enum(["replaced", "ended"]);

export const PlanCalendarOldPlanCleanupSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("running"),
      closed: OldPlanClosedSchema,
      left: OldPlanWorkoutsLeftSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal("failed"),
      closed: OldPlanClosedSchema,
      left: OldPlanWorkoutsLeftSchema,
      failedAtMs: z.number().int().nonnegative(),
      reason: z.enum(["no-answer", "refused"]).nullable(),
      quiet: z.boolean(),
    })
    .strict(),
]);
export type PlanCalendarOldPlanCleanup = z.infer<typeof PlanCalendarOldPlanCleanupSchema>;

export const PlanCalendarKeptWorkoutSchema = z
  .object({
    planWorkoutId: UlidSchema,
    dateKey: DateKeySchema,
    name: z.string().min(1).max(512),
    durationS: SecondsSchema.nullable(),
  })
  .strict();
export type PlanCalendarKeptWorkout = z.infer<typeof PlanCalendarKeptWorkoutSchema>;

const EndedWorkoutCountSchema = z.number().int().min(0).max(1_000);

export const PlanCalendarEndedPlanSchema = z
  .object({
    summary: z
      .object({ removed: EndedWorkoutCountSchema, kept: EndedWorkoutCountSchema })
      .strict()
      .nullable(),
    kept: z.array(PlanCalendarKeptWorkoutSchema).max(500),
  })
  .strict();
export type PlanCalendarEndedPlan = z.infer<typeof PlanCalendarEndedPlanSchema>;
export const PlanCalendarRideWorkoutSchema = z
  .object({
    planWorkoutId: UlidSchema,
    name: z.string().min(1).max(512),
    dateKey: DateKeySchema,
    durationS: SecondsSchema.nullable(),
    race: PlanCalendarRaceRoleSchema.optional(),
  })
  .strict();
export type PlanCalendarRideWorkout = z.infer<typeof PlanCalendarRideWorkoutSchema>;

export const PlanCalendarRideMatchSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  PlanCalendarRideWorkoutSchema.extend({ kind: z.literal("suggested") }).strict(),
  PlanCalendarRideWorkoutSchema.extend({
    kind: z.literal("confirmed"),
    outcome: z.enum(["done-as-planned", "done-differently", "race"]),
    by: z.enum(["you", "intervals"]),
  }).strict(),
]);
export type PlanCalendarRideMatch = z.infer<typeof PlanCalendarRideMatchSchema>;

export const PlanCalendarRidePlanSchema = z
  .object({
    planId: UlidSchema,
    name: z.string().min(1).max(512),
    status: z.enum(["active", "closed", "closed-read-only"]),
    lastDateKey: DateKeySchema,
    trainingWeek: z.number().int().min(1).max(52).nullable(),
  })
  .strict();
export type PlanCalendarRidePlan = z.infer<typeof PlanCalendarRidePlanSchema>;

export const PlanCalendarRideSchema = z
  .object({
    activityId: ActivityIdSchema,
    dateKey: DateKeySchema,
    startEpochSeconds: z.number().int().nonnegative(),
    timezoneOffsetSeconds: z.number().int().min(-86_400).max(86_400).nullable(),
    name: z.string().min(1).max(512).nullable(),
    kind: z.enum(["road", "indoor", "mountain", "gravel", "other"]),
    fromIntervals: z.boolean(),
    intervalsActivityId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/u)
      .nullable(),
    sport: z.string().min(1).max(64),
    durationS: SecondsSchema.nullable(),
    distanceM: z.number().min(0).max(10_000_000).nullable(),
    load: z.number().min(0).max(10_000).nullable(),
    averagePowerW: z.number().min(0).max(20_000).nullable(),
    weightedPowerW: z.number().int().min(0).max(20_000).nullable(),
    powerZoneSeconds: z.array(SecondsSchema).min(1).max(20).nullable(),
    averageHeartRateBpm: z.number().min(0).max(500).nullable(),
    perceivedExertion: z.number().min(0).max(10).nullable(),
    plan: PlanCalendarRidePlanSchema.nullable(),
    match: PlanCalendarRideMatchSchema,
    otherWorkouts: z.array(PlanCalendarRideWorkoutSchema).max(32),
    ftp: PlanCalendarRideFtpSchema,
  })
  .strict();
export type PlanCalendarRide = z.infer<typeof PlanCalendarRideSchema>;

export const PlanCalendarVerdictMarkerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("current") }).strict(),
  z.object({ kind: z.literal("matched-to"), name: z.string().min(1).max(512) }).strict(),
  z.object({ kind: z.literal("matched-extra") }).strict(),
  z.object({ kind: z.literal("match-pending") }).strict(),
  z.object({ kind: z.literal("laps-arrived") }).strict(),
  z.object({ kind: z.literal("file-arrived") }).strict(),
]);
export type PlanCalendarVerdictMarker = z.infer<typeof PlanCalendarVerdictMarkerSchema>;

export const PlanCalendarVerdictTriggerSchema = z.enum([
  "opened",
  "reopened",
  "arrived",
  "matched",
  "asked",
  "synced",
]);
export type PlanCalendarVerdictTrigger = z.infer<typeof PlanCalendarVerdictTriggerSchema>;

const PlanCalendarKeptVerdictShape = {
  text: z.string().min(1).max(3_000),
  writtenAtMs: z.number().int().nonnegative(),
  trigger: PlanCalendarVerdictTriggerSchema,
  from: z.enum(["file", "summary"]),
  usedPlan: z.boolean(),
  usedWorkoutNote: z.boolean(),
  usedRideNote: z.boolean(),
  marker: PlanCalendarVerdictMarkerSchema,
};

export const PlanCalendarEarlierVerdictSchema = z
  .object({ ...PlanCalendarKeptVerdictShape, replies: z.number().int().min(1).max(1_000_000) })
  .strict();
export type PlanCalendarEarlierVerdict = z.infer<typeof PlanCalendarEarlierVerdictSchema>;

export const PlanCalendarVerdictSchema = z.discriminatedUnion("state", [
  z.object({ state: z.enum(["not-written", "writing"]) }).strict(),
  z
    .object({
      state: z.literal("failed"),
      failedBy: z.enum(["model", "interrupted"]),
      earlier: PlanCalendarEarlierVerdictSchema.nullable(),
    })
    .strict(),
  z.object({ state: z.literal("kept"), ...PlanCalendarKeptVerdictShape }).strict(),
]);
export type PlanCalendarVerdict = z.infer<typeof PlanCalendarVerdictSchema>;

export const PlanCalendarRideReviewSchema = z
  .object({
    activityId: ActivityIdSchema,
    verdict: PlanCalendarVerdictSchema,
    replies: z.number().int().min(0).max(1_000_000),
    blocked: z.enum(["none", "waiting-for-file", "no-file", "no-model", "waiting-for-match"]),
    fileCheckedAtMs: z.number().int().nonnegative().nullable(),
    note: z
      .object({
        text: z.string().min(1).max(PLAN_CALENDAR_NOTE_MAX),
        savedAtMs: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type PlanCalendarRideReview = z.infer<typeof PlanCalendarRideReviewSchema>;

export const PlanCalendarRpcResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("review"), review: PlanCalendarRideReviewSchema }).strict(),
  PlanCalendarFtpReadSchema,
  PlanCalendarRidePlanDetailReadSchema,
  PlanCalendarRideRowsReadSchema,
  z
    .object({
      status: z.literal("rides"),
      todayDateKey: DateKeySchema,
      rides: z.array(PlanCalendarRideSchema).max(1_000),
      nextWorkout: PlanCalendarRideWorkoutSchema.nullable(),
    })
    .strict(),
  z.object({ status: z.literal("ride"), ride: PlanCalendarRideSchema }).strict(),
  z
    .object({
      status: z.literal("approved"),
      weeks: z.array(z.number().int().min(1).max(52)).max(52),
      startFtp: PlanCalendarStartFtpSchema.optional(),
    })
    .strict(),
  z.object({ status: z.literal("ftp-not-set"), cause: PlanCalendarStartFtpFailureSchema }).strict(),
  z
    .object({ status: z.literal("start-ftp"), startFtp: PlanCalendarStartFtpSchema.nullable() })
    .strict(),
  z.object({ status: z.literal("refused"), reason: PlanCalendarRefusalSchema }).strict(),
  z.object({ status: z.literal("sending") }).strict(),
  z
    .object({ status: z.literal("settings"), weekDelivery: PlanCalendarWeekDeliverySchema })
    .strict(),
  z
    .object({
      status: z.literal("change-detail"),
      planWorkoutId: UlidSchema,
      basis: z.string().min(1).max(128),
      change: z.enum(["edited", "moved", "deleted"]),
      plan: PlanCalendarWorkoutVersionSchema,
      intervals: PlanCalendarWorkoutVersionSchema.nullable(),
      editedAt: z.string().min(1).max(64).nullable(),
    })
    .strict(),
  z
    .object({
      status: z.literal("moved"),
    })
    .strict(),
  z
    .object({
      status: z.literal("workout-note"),
      planWorkoutId: UlidSchema,
      note: PlanCalendarWorkoutNoteSchema.nullable(),
      noteEditable: z.boolean(),
    })
    .strict(),
  z.object({ status: z.literal("end-choice-saved") }).strict(),
  z
    .object({
      status: z.literal("plan-details"),
      planId: UlidSchema,
      version: z.number().int().positive(),
      history: z.array(PlanCalendarHistoryEntrySchema).max(500),
      ending: z
        .object({
          removes: z.array(PlanCalendarEndingWorkoutSchema).max(500),
          staysToday: z.array(PlanCalendarEndingWorkoutSchema).max(20),
          athleteChanges: z.array(PlanCalendarAthleteChangeSchema).max(500),
        })
        .strict(),
    })
    .strict(),
  z.object({ status: z.literal("change-approved"), intervals: PlanChangeIntervalsSchema }).strict(),
  z.object({ status: z.literal("change-updated") }).strict(),
  ...PlanCalendarLifeHappenedResultSchemas,
  z
    .object({
      status: z.literal("change-resolved"),
      outcome: z.enum(["kept", "put-back", "refreshed", "no-card"]),
    })
    .strict(),
  z
    .object({
      status: z.literal("calendar"),
      todayDateKey: DateKeySchema,
      calendarConnected: z.boolean(),
      weekDelivery: PlanCalendarWeekDeliverySchema,
      plan: PlanCalendarPlanSchema.nullable(),
      replacing: PlanCalendarReplacingSchema.nullable(),
      oldPlanCleanup: PlanCalendarOldPlanCleanupSchema.nullable(),
      endedPlan: PlanCalendarEndedPlanSchema.nullable(),
      activities: z.array(PlanCalendarActivitySchema).max(1_000),
      ftp: PlanCalendarCurrentFtpSchema.nullable(),
      startFtp: PlanCalendarStartFtpSchema.nullable(),
    })
    .strict(),
]);
export type PlanCalendarRpcResult = z.infer<typeof PlanCalendarRpcResultSchema>;

export interface PlanCalendarRpcService {
  "plan.calendar"(request: PlanCalendarRpcParams): Promise<PlanCalendarRpcResult>;
}
