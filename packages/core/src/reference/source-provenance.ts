import type { ReferenceBundle } from "./sync/fixture-bridge.js";
import {
  EMPTY_PROVENANCE,
  UNKNOWN_PROVENANCE,
  isNonEmptyData,
  provenanceForSourceBearingData,
  unionProvenance,
  type SourceProvenance,
} from "../provenance.js";

export interface LatestSourceProvenance {
  readonly athlete_profile: SourceProvenance;
  readonly current_status: SourceProvenance;
  readonly derived_metrics: SourceProvenance;
  readonly recent_activities: SourceProvenance;
  readonly planned_workouts: SourceProvenance;
  readonly wellness_data: SourceProvenance;
}

function activityProvenance(value: unknown): SourceProvenance {
  return isNonEmptyData(value) ? provenanceForSourceBearingData(value) : EMPTY_PROVENANCE;
}

function unknownIfNonEmpty(value: unknown): SourceProvenance {
  return isNonEmptyData(value) ? UNKNOWN_PROVENANCE : EMPTY_PROVENANCE;
}

export function deriveBundleProvenance(bundle: ReferenceBundle): SourceProvenance {
  let all = unionProvenance(
    activityProvenance(bundle.activities),
    unknownIfNonEmpty(bundle.wellness),
    unknownIfNonEmpty(bundle.athlete),
  );
  for (const value of [
    bundle.ftpHistory,
    bundle.streams,
    bundle.powerCurves,
    bundle.hrCurves,
    bundle.sustainabilityCurves,
    bundle.currentFtpIndoor,
    bundle.currentFtpOutdoor,
    bundle.ftpHistoryIndoor,
    bundle.ftpHistoryOutdoor,
    bundle.eftp,
  ]) {
    if (isNonEmptyData(value)) all = unionProvenance(all, UNKNOWN_PROVENANCE);
  }
  return all;
}

export function buildLatestSourceProvenance(params: {
  bundle: ReferenceBundle;
  athleteProfile: unknown;
  recentActivities: readonly unknown[];
  wellnessData: unknown;
}): LatestSourceProvenance {
  return {
    athlete_profile: unknownIfNonEmpty(params.athleteProfile),
    current_status: EMPTY_PROVENANCE,
    derived_metrics: deriveBundleProvenance(params.bundle),
    recent_activities: activityProvenance(params.recentActivities),
    planned_workouts: EMPTY_PROVENANCE,
    wellness_data: unknownIfNonEmpty(params.wellnessData),
  };
}
