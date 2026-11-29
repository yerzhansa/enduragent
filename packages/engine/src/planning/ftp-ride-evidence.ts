import {
  ridePowerOverTime,
  type PlanCalendarFtpRideResult,
  type PlanCalendarSlotDone,
  type PlanCreationDraftWorkout,
  type PlanWorkoutContent,
  type PlanWorkoutStep,
  type PlanWorkoutTarget,
} from "@enduragent/coach-contract";
import { isFtpTestWorkoutName } from "./ftp-history.js";
import type { RidePlanDetail } from "./planned-done.js";

export const FTP_RIDE_WORK_PERCENT = 88;
export const FTP_RIDE_HEART_RATE_RISE_BPM = 5;

export type FtpRideEvidence =
  | { readonly kind: "not-compared" }
  | { readonly kind: "compared"; readonly result: PlanCalendarFtpRideResult | null };

export interface FtpRideWorkout {
  readonly name: string;
  readonly kind: PlanCreationDraftWorkout["kind"] | null;
  readonly content: PlanWorkoutContent;
}

interface HeldStep {
  readonly watts: number;
  readonly bpm: number | null;
  readonly below: boolean;
}

const NOT_COMPARED: FtpRideEvidence = { kind: "not-compared" };
const WORK_PARTS: ReadonlySet<PlanWorkoutStep["part"]> = new Set(["main", "interval"]);

function lowestPercent(target: PlanWorkoutTarget): number | null {
  switch (target.kind) {
    case "steady":
      return target.percent;
    case "range":
      return target.low;
    case "ramp":
      return Math.min(target.from, target.to);
    case "max":
      return null;
  }
}

function hard(step: PlanWorkoutStep | undefined): boolean {
  if (step === undefined || !WORK_PARTS.has(step.part)) return false;
  const percent = lowestPercent(step.target);
  return percent !== null && percent >= FTP_RIDE_WORK_PERCENT;
}

function contentSteps(content: PlanWorkoutContent): PlanWorkoutStep[] {
  return content.blocks.flatMap((block) => (block.kind === "step" ? [block.step] : block.steps));
}

function ftpTest(workout: FtpRideWorkout): boolean {
  return (
    workout.kind === "ftp-test" ||
    workout.content.zone === "ftp-test" ||
    isFtpTestWorkoutName(workout.name) ||
    contentSteps(workout.content).some((step) => step.target.kind === "max")
  );
}

export function ftpRideCandidate(workout: FtpRideWorkout): boolean {
  return !ftpTest(workout) && contentSteps(workout.content).some(hard);
}

type DoneStep = Extract<PlanCalendarSlotDone, { readonly kind: "done" }>;

function asPlanned(done: PlanCalendarSlotDone): DoneStep[] {
  return done.kind === "done" && done.length.kind === "as-planned" ? [done] : [];
}

function heldStep(done: DoneStep): HeldStep[] {
  if (done.averagePowerW === null) return [];
  return [
    {
      watts: done.averagePowerW,
      bpm: done.averageHeartRateBpm,
      below: done.power.kind === "below",
    },
  ];
}

function heartRateLevel(held: readonly HeldStep[]): boolean {
  const first = held[0]?.bpm ?? null;
  const last = held.at(-1)?.bpm ?? null;
  return (
    held.length > 1 &&
    first !== null &&
    last !== null &&
    last - first <= FTP_RIDE_HEART_RATE_RISE_BPM
  );
}

export function ftpRideEvidence(workout: FtpRideWorkout, detail: RidePlanDetail): FtpRideEvidence {
  if (!ftpRideCandidate(workout)) return NOT_COMPARED;
  if (detail.kind !== "steps" || detail.ftpWatts === null) return NOT_COMPARED;
  if (detail.alignedBy.kind !== "laps" || !ridePowerOverTime(detail.alignedBy.chart)) {
    return NOT_COMPARED;
  }
  const work = detail.alignedBy.slots.filter(
    (slot) => slot.firstStep === slot.lastStep && hard(detail.steps[slot.firstStep]),
  );
  if (work.length === 0) return NOT_COMPARED;
  const asPlannedWork = work.flatMap((slot) => asPlanned(slot.done));
  if (asPlannedWork.length === 0) return { kind: "compared", result: null };
  const held = asPlannedWork.flatMap(heldStep);
  if (held.length === 0) return NOT_COMPARED;
  if (held.some((step) => step.below)) return { kind: "compared", result: { kind: "below" } };
  const watts = held.map((step) => step.watts);
  return {
    kind: "compared",
    result: {
      kind: "held",
      lowWatts: Math.min(...watts),
      highWatts: Math.max(...watts),
      heartRateLevel: heartRateLevel(held),
    },
  };
}
