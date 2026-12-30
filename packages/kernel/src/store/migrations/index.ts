import init001 from "./001_init.sql";
import sql from "./002_repair_log.sql";
import dedup003 from "./003_dedup_confirmation.sql";
import fixerSettings004 from "./004_repair_fixer_settings.sql";
import syncState005 from "./005_sync_state.sql";
import incremental006 from "./006_incremental_ingest.sql";
import syncFailure007 from "./007_sync_failure.sql";
import storeOwner008 from "./008_store_owner.sql";
import activitySourceResolver009 from "./009_activity_source_resolver.sql";
import analyticsCurves010 from "./010_analytics_curves.sql";
import activityAnalysisProjection011 from "./011_activity_analysis_projection.sql";
import planning012 from "./012_planning.sql";
import planConversations013 from "./013_plan_conversations.sql";
import planReconciliation014 from "./014_plan_reconciliation.sql";
import planRaceCourse015 from "./015_plan_race_course.sql";
import planWorkoutMatch016 from "./016_plan_workout_match.sql";
import planWorkoutDrift017 from "./017_plan_workout_drift.sql";
import planProposals018 from "./018_plan_proposals.sql";
import planAdaptationLedger019 from "./019_plan_adaptation_ledger.sql";
import planSettings020 from "./020_plan_settings.sql";
import planReplacement021 from "./021_plan_replacement.sql";
import planWeeklyReview022 from "./022_plan_weekly_review.sql";
import planRaceOutcome023 from "./023_plan_race_outcome.sql";
import planIntake024 from "./024_plan_intake.sql";
import chatAttachments025 from "./025_chat_attachments.sql";
import planningRequests026 from "./026_planning_requests.sql";
import chatPlanOutbox027 from "./027_chat_plan_outbox.sql";
import planWorkoutAdditions028 from "./028_plan_workout_additions.sql";
import planningDomain029 from "./029_planning_domain.sql";
import trainingHistoryCoverage030 from "./030_training_history_coverage.sql";
import trainingHistoryGapEvidence031 from "./031_training_history_gap_evidence.sql";
import planningAuthority032 from "./032_planning_authority.sql";
import athleteLanguage033 from "./033_athlete_language.sql";
import planningPendingChecks034 from "./034_planning_pending_checks.sql";
import planCalendarMirror035 from "./035_plan_calendar_mirror.sql";
import planCleanupHold036 from "./036_plan_cleanup_hold.sql";
import activityReview037 from "./037_activity_review.sql";
import oneFtp038 from "./038_one_ftp.sql";
import planWorkoutNote039 from "./039_plan_workout_note.sql";
import planStartFtp040 from "./040_plan_start_ftp.sql";
import rideFileLaps041 from "./041_ride_file_laps.sql";
import planWorkoutMatchActivity042 from "./042_plan_workout_match_activity.sql";
import planReconciliationErrorReason043 from "./043_plan_reconciliation_error_reason.sql";
import activityReviewReads044 from "./044_activity_review_reads.sql";
import sourceRecordRetirement045 from "./045_source_record_retirement.sql";
import planCleanupCounts046 from "./046_plan_cleanup_counts.sql";
import coachTimeline047 from "./047_coach_timeline.sql";
import coachTimelineFts048 from "./048_coach_timeline_fts.sql";
import activityReviewSynced049 from "./049_activity_review_synced.sql";
import rideLapFieldsAndIntervals050 from "./050_ride_lap_fields_and_intervals.sql";

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: "001_init", sql: init001 },
  { version: 2, name: "002_repair_log", sql },
  { version: 3, name: "003_dedup_confirmation", sql: dedup003 },
  { version: 4, name: "004_repair_fixer_settings", sql: fixerSettings004 },
  { version: 5, name: "005_sync_state", sql: syncState005 },
  { version: 6, name: "006_incremental_ingest", sql: incremental006 },
  { version: 7, name: "007_sync_failure", sql: syncFailure007 },
  { version: 8, name: "008_store_owner", sql: storeOwner008 },
  { version: 9, name: "009_activity_source_resolver", sql: activitySourceResolver009 },
  { version: 10, name: "010_analytics_curves", sql: analyticsCurves010 },
  { version: 11, name: "011_activity_analysis_projection", sql: activityAnalysisProjection011 },
  { version: 12, name: "012_planning", sql: planning012 },
  { version: 13, name: "013_plan_conversations", sql: planConversations013 },
  { version: 14, name: "014_plan_reconciliation", sql: planReconciliation014 },
  { version: 15, name: "015_plan_race_course", sql: planRaceCourse015 },
  { version: 16, name: "016_plan_workout_match", sql: planWorkoutMatch016 },
  { version: 17, name: "017_plan_workout_drift", sql: planWorkoutDrift017 },
  { version: 18, name: "018_plan_proposals", sql: planProposals018 },
  { version: 19, name: "019_plan_adaptation_ledger", sql: planAdaptationLedger019 },
  { version: 20, name: "020_plan_settings", sql: planSettings020 },
  { version: 21, name: "021_plan_replacement", sql: planReplacement021 },
  { version: 22, name: "022_plan_weekly_review", sql: planWeeklyReview022 },
  { version: 23, name: "023_plan_race_outcome", sql: planRaceOutcome023 },
  { version: 24, name: "024_plan_intake", sql: planIntake024 },
  { version: 25, name: "025_chat_attachments", sql: chatAttachments025 },
  { version: 26, name: "026_planning_requests", sql: planningRequests026 },
  { version: 27, name: "027_chat_plan_outbox", sql: chatPlanOutbox027 },
  { version: 28, name: "028_plan_workout_additions", sql: planWorkoutAdditions028 },
  { version: 29, name: "029_planning_domain", sql: planningDomain029 },
  { version: 30, name: "030_training_history_coverage", sql: trainingHistoryCoverage030 },
  { version: 31, name: "031_training_history_gap_evidence", sql: trainingHistoryGapEvidence031 },
  { version: 32, name: "032_planning_authority", sql: planningAuthority032 },
  { version: 33, name: "033_athlete_language", sql: athleteLanguage033 },
  { version: 34, name: "034_planning_pending_checks", sql: planningPendingChecks034 },
  { version: 35, name: "035_plan_calendar_mirror", sql: planCalendarMirror035 },
  { version: 36, name: "036_plan_cleanup_hold", sql: planCleanupHold036 },
  { version: 37, name: "037_activity_review", sql: activityReview037 },
  { version: 38, name: "038_one_ftp", sql: oneFtp038 },
  { version: 39, name: "039_plan_workout_note", sql: planWorkoutNote039 },
  { version: 40, name: "040_plan_start_ftp", sql: planStartFtp040 },
  { version: 41, name: "041_ride_file_laps", sql: rideFileLaps041 },
  { version: 42, name: "042_plan_workout_match_activity", sql: planWorkoutMatchActivity042 },
  {
    version: 43,
    name: "043_plan_reconciliation_error_reason",
    sql: planReconciliationErrorReason043,
  },
  { version: 44, name: "044_activity_review_reads", sql: activityReviewReads044 },
  { version: 45, name: "045_source_record_retirement", sql: sourceRecordRetirement045 },
  { version: 46, name: "046_plan_cleanup_counts", sql: planCleanupCounts046 },
  { version: 47, name: "047_coach_timeline", sql: coachTimeline047 },
  { version: 48, name: "048_coach_timeline_fts", sql: coachTimelineFts048 },
  { version: 49, name: "049_activity_review_synced", sql: activityReviewSynced049 },
  {
    version: 50,
    name: "050_ride_lap_fields_and_intervals",
    sql: rideLapFieldsAndIntervals050,
  },
];
