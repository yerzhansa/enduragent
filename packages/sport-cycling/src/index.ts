export {
  calculateCyclingZones,
  cyclingPowerZoneBounds,
  cyclingPowerZoneForWatts,
  ZONE_DESCRIPTIONS,
} from "./zones.js";
export type { CyclingPowerZone, CyclingPowerZoneBounds, CyclingZoneDisplay } from "./zones.js";

export {
  selectPeriodizationModel,
  computeTotalWeeks,
  BUILD_RECOVERY_RATIOS,
  TAPER_WEEKS,
  PHASE_TEMPLATES,
  VOLUME_PROGRESSION,
  INTENSITY_DISTRIBUTIONS,
  VOLUME_TIERS,
  VOLUME_TIER_MAPPING,
} from "./periodization.js";
export type { PeriodizationModel } from "./periodization.js";

export { assessGoalFeasibility } from "./feasibility.js";
export type {
  FeasibilityCheck,
  FeasibilityInput,
  FeasibilityNeed,
  FeasibilityResult,
  UncheckedTarget,
} from "./feasibility.js";

export { getSampleWeek } from "./templates.js";
export type { SampleWorkout, WorkoutType } from "./templates.js";

export { buildPlanSkeleton, type BuildPlanSkeletonOptions } from "./plan-builder.js";

export {
  serializeIntervalsWorkout,
  serializeIntervalsWorkoutSteps,
  intervalsWorkoutInputSchema,
  InvalidWorkoutError,
} from "./intervals-serializer.js";
export type { IntervalsWorkoutInput, IntervalsWorkoutSteps } from "./intervals-serializer.js";

export {
  IntervalsDslError,
  IntervalsWorkoutDocError,
  intervalsTextToExecutableWorkout,
  intervalsTextToWorkoutSteps,
  intervalsWorkoutDocToExecutable,
  normalizedWorkoutToExecutable,
  planWorkoutContentToExecutable,
} from "./trainer/index.js";
export type {
  IntervalsDslErrorReason,
  IntervalsWorkoutDocErrorReason,
  PlanWorkoutContentInput,
} from "./trainer/index.js";

export * from "./schemas.js";

export { cyclingSport, CYCLING_VOCABULARY } from "./sport.js";
export { cyclingWorkoutPreparation } from "./workout-change-set-tool.js";
export { CYCLING_PRESCRIPTION_CAPABILITY } from "./prescription-posture.js";
export type { PrescriptionCapability } from "./prescription-posture.js";
export {
  createCyclingPlanFtpAdapter,
  readCyclingPlanFtpCandidates,
  validateManualPlanFtp,
  type CyclingPlanFtpSourcePorts,
} from "./plan-ftp.js";

export {
  cyclingReferenceAdapter,
  CYCLING_SUSTAINABILITY_ANCHORS,
  projectDfaSummary,
  projectPowerCurveDelta,
} from "./reference/index.js";

export { buildCreationDraft, pickedStart } from "./creation-draft-builder.js";
export {
  COOL_DOWN_PERCENT,
  POWER_RANGE,
  SET_RECOVERY_PERCENT,
  SWEET_SPOT_SET,
  WARM_UP_PERCENT,
  intervalsStepsText,
  workoutContent,
} from "./workout-steps.js";
export {
  applyScheduleIntent,
  applySupportingEventIntent,
  supportingEventWorkoutLimitExplanation,
  planChangeRaceWindow,
  planTotals,
} from "./plan-change.js";
export { PLAN_CHANGE_RACE_WINDOW_DAYS } from "./race-window.js";
export type {
  LimitIntent,
  ScheduleIntent,
  ScheduleChangeDiff,
  ScheduleChangeTotals,
  SupportingEventIntent,
  SupportingEventRules,
  SupportingEventSourceCandidate,
} from "./plan-change.js";
export type {
  SupportingEvent,
  CreationDraft,
  CreationDraftResult,
} from "./creation-draft-builder.js";
export {
  defaultStart,
  type CreationBuildInput,
  type CreationFocus,
  type CreationFtpChoice,
  type CreationWeek,
  type WeekPhase,
} from "./creation-build-input.js";

export {
  limitsOfAnswers,
  type CreationAvailability,
  type CreationLimitAnswers,
  type CreationLimitRule,
  type CreationLimits,
} from "./creation-limits.js";
export { readTodayChoice, type TodayChoice } from "./today-choice.js";
export {
  KEEP_EASY_DAYS,
  LIFE_HAPPENED_SHORT_MINUTES,
  applyTodayChange,
  keepEasyWindow,
  restoreAfterKeepEasy,
  shortensToday,
  type KeepEasyDiffRow,
  type TodayChange,
} from "./life-happened.js";
export type { CommitmentRule } from "./commitments.js";
