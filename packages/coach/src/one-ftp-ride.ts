import {
  PlanCreationDraftWorkoutSchema,
  type PlanCalendarFtpRide,
} from "@enduragent/coach-contract";
import {
  ftpRideCandidate,
  ftpRideEvidence,
  type FtpRideWorkout,
} from "@enduragent/engine/calendar";
import type { PlanWorkoutRecord } from "@enduragent/kernel/planning";
import { z } from "zod";
import { contentOf } from "./plan-calendar-read.js";
import { readRidePlanDetail } from "./plan-calendar-ride-detail.js";
import { readRideInPlan, type RideReadDeps } from "./plan-calendar-rides.js";
import { storedRideFileLaps } from "./ride-file-laps.js";

export interface FtpRideWindow {
  readonly startDateKey: number;
  readonly endDateKey: number;
}

export type FtpProposalRideReader = (window: FtpRideWindow) => Promise<PlanCalendarFtpRide | null>;

const KindSchema = z.object({ kind: PlanCreationDraftWorkoutSchema.shape.kind });

async function ridesNewestFirst(deps: RideReadDeps, window: FtpRideWindow): Promise<string[]> {
  const rows = await deps.store.all(
    `SELECT session_key FROM session
WHERE sport='cycling' AND local_date_key BETWEEN ? AND ?
ORDER BY local_date_key DESC, start_utc DESC, session_key`,
    [window.startDateKey, window.endDateKey],
  );
  return rows.flatMap((row) => (typeof row.session_key === "string" ? [row.session_key] : []));
}

function plannedOf(workout: PlanWorkoutRecord): FtpRideWorkout | undefined {
  const content = contentOf(workout.structureJson).content;
  if (content === undefined) return undefined;
  const kind = KindSchema.safeParse(JSON.parse(workout.structureJson));
  return { name: workout.name, kind: kind.success ? kind.data.kind : null, content };
}

export function createFtpProposalRideReader(deps: RideReadDeps): FtpProposalRideReader {
  const stored = { ...deps, laps: storedRideFileLaps(deps.store) };
  return async (window) => {
    for (const activityId of await ridesNewestFirst(deps, window)) {
      const read = await deps.store.transaction(() => readRideInPlan(deps, activityId));
      const workout = read?.confirmed?.workout;
      if (read === undefined || workout === undefined) continue;
      const planned = plannedOf(workout);
      if (planned === undefined || !ftpRideCandidate(planned)) continue;
      const { detail } = await readRidePlanDetail(stored, activityId, false);
      if (detail.kind === "not-confirmed" || detail.planWorkoutId !== workout.id) continue;
      const evidence = ftpRideEvidence(planned, detail);
      if (evidence.kind === "not-compared") continue;
      return evidence.result === null
        ? null
        : { name: workout.name, dateKey: read.ride.dateKey, result: evidence.result };
    }
    return null;
  };
}
