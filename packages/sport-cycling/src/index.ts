export { calculateCyclingZones, ZONE_DESCRIPTIONS } from "./zones.js";
export type { CyclingZoneDisplay } from "./zones.js";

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
export type { FeasibilityInput, FeasibilityResult } from "./feasibility.js";

export { getSampleWeek } from "./templates.js";
export type { SampleWorkout, WorkoutType } from "./templates.js";

export { buildPlanSkeleton, type BuildPlanSkeletonOptions } from "./plan-builder.js";

export {
  serializeIntervalsWorkout,
  intervalsWorkoutInputSchema,
  InvalidWorkoutError,
} from "./intervals-serializer.js";
export type { IntervalsWorkoutInput } from "./intervals-serializer.js";

export * from "./schemas.js";

export { cyclingSport, CYCLING_VOCABULARY } from "./sport.js";
export { cyclingWorkoutPreparation } from "./workout-change-set-tool.js";
export { CYCLING_PRESCRIPTION_CAPABILITY } from "./prescription-posture.js";
export type { PrescriptionCapability } from "./prescription-posture.js";
export { migrateCyclingLegacySections } from "./migrate.js";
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

export {
  buildCreationDraft,
  creationStart,
  ftpTestPlacement,
  pickedStart,
  type FtpTestPlacement,
} from "./creation-draft-builder.js";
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
  CreationDraftInput,
  CreationDraft,
  CreationDraftResult,
} from "./creation-draft-builder.js";
export type {
  CreationBuildInput,
  CreationFocus,
  CreationFtpChoice,
  CreationWeek,
  WeekPhase,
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
