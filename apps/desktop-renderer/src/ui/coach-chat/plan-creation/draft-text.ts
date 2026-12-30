import {
  type PlanCreationCardDraft,
  type PlanCreationCardModel,
  type PlanCreationDraftWeekPhase,
  type PlanCreationDraftWorkout,
  type PlanWorkoutTarget,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { shownWorkoutPart } from "../../../coach-chat/shown-draft";
import { FOCUS_LABELS, type PlanCreationText } from "./text";

type Week = PlanCreationCardDraft["weeks"][number];
type Block = PlanCreationDraftWeekPhase["block"];

export const BLOCK_LABELS: Readonly<Record<Block, CatalogKey>> = {
  base: "coachChat.planCreation.phases.base",
  build: "coachChat.planCreation.phases.build",
  peak: "coachChat.planCreation.phases.peak",
  taper: "coachChat.planCreation.phases.taper",
};

const EMPHASIS_LABELS: Readonly<Record<PlanCreationDraftWeekPhase["emphasis"], CatalogKey>> = {
  "base-building": "coachChat.planCreation.phases.emphasis.baseBuilding",
  "aerobic-development": "coachChat.planCreation.phases.emphasis.aerobicDevelopment",
  threshold: "coachChat.planCreation.phases.emphasis.threshold",
  vo2max: "coachChat.planCreation.phases.emphasis.vo2max",
  "race-prep": "coachChat.planCreation.phases.emphasis.racePrep",
  taper: "coachChat.planCreation.phases.emphasis.taper",
  recovery: "coachChat.planCreation.phases.emphasis.recovery",
  maintenance: "coachChat.planCreation.phases.emphasis.maintenance",
  "general-fitness": "coachChat.planCreation.phases.emphasis.generalFitness",
};

export function weekMinutes(week: Week): number {
  return week.workouts.reduce((minutes, workout) => minutes + workout.minutes, 0);
}

function isBasePlan(draft: PlanCreationCardDraft): boolean {
  return draft.goal.kind === "event" && draft.spanKind === "Base Plan";
}

export function draftTitle(
  text: PlanCreationText,
  model: PlanCreationCardModel,
  draft: PlanCreationCardDraft,
): string {
  const count = draft.weeks.length;
  const weeks = text.whole(count);
  if (isBasePlan(draft))
    return text.say("coachChat.planCreation.draft.titleBase", { count, weeks });
  if (draft.goal.kind === "event")
    return text.say("coachChat.planCreation.draft.titleEvent", {
      count,
      weeks,
      name: draft.goal.name,
    });
  if (draft.goal.kind === "focus")
    return text.say("coachChat.planCreation.draft.titleFocus", {
      count,
      weeks,
      focus: text.say(FOCUS_LABELS[draft.goal.focus]),
    });
  return text.say("coachChat.planCreation.draft.titleFitness", {
    count,
    weeks,
    name: text.goalName(model),
  });
}

export function basePlanNote(text: PlanCreationText, draft: PlanCreationCardDraft): string | null {
  if (draft.goal.kind !== "event" || !isBasePlan(draft)) return null;
  return text.say("coachChat.planCreation.draft.baseNote", {
    end: text.shortDate(draft.end),
    name: draft.goal.name,
    date: text.shortDate(draft.goal.date),
  });
}

export function draftTotals(text: PlanCreationText, draft: PlanCreationCardDraft): string {
  const workouts = draft.weeks.reduce((count, week) => count + week.workouts.length, 0);
  const minutes = draft.weeks.reduce((sum, week) => sum + weekMinutes(week), 0);
  return text.say("coachChat.planCreation.draft.totals", {
    count: workouts,
    workouts: text.whole(workouts),
    hours: text.whole(Math.round(minutes / 60)),
  });
}

export function builtFromIntervals(model: PlanCreationCardModel): boolean {
  return (
    model.goal?.kind === "event-candidate" &&
    model.week.value?.source.kind === "history" &&
    model.ftp.kind === "intervals"
  );
}

function targetText(text: PlanCreationText, target: PlanWorkoutTarget, ftp: number | null): string {
  const { say, whole } = text;
  if (target.kind === "max") return say("plan.calendar.workout.max");
  if (ftp === null) {
    if (target.kind === "steady")
      return say("plan.calendar.workout.percent", { percent: whole(target.percent) });
    if (target.kind === "range")
      return say("plan.calendar.workout.percentRange", {
        low: whole(target.low),
        high: whole(target.high),
      });
    return say("plan.calendar.workout.percentRamp", {
      from: whole(target.from),
      to: whole(target.to),
    });
  }
  const watts = (percent: number): string => whole(Math.round((ftp * percent) / 100));
  if (target.kind === "steady")
    return say("plan.calendar.workout.watts", { watts: watts(target.percent) });
  if (target.kind === "range")
    return say("plan.calendar.workout.wattsRange", {
      low: watts(target.low),
      high: watts(target.high),
    });
  return say("plan.calendar.workout.wattsRamp", { from: watts(target.from), to: watts(target.to) });
}

export function workoutDetail(
  text: PlanCreationText,
  workout: PlanCreationDraftWorkout,
  ftp: number | null,
): string | null {
  const part = shownWorkoutPart(workout);
  if (part === null) return null;
  if (part.kind === "guidance") return part.guidance;
  const duration = text.calendar.duration(part.step.seconds);
  const target = targetText(text, part.step.target, ftp);
  return part.kind === "repeat"
    ? text.say("coachChat.planCreation.workout.repeat", {
        times: text.whole(part.times),
        duration,
        target,
      })
    : text.say("coachChat.planCreation.workout.steady", { duration, target });
}

export interface PhaseSegment {
  readonly block: Block;
  readonly first: number;
  readonly last: number;
  readonly emphases: readonly PlanCreationDraftWeekPhase["emphasis"][];
}

export function phaseSegments(draft: PlanCreationCardDraft): readonly PhaseSegment[] {
  const segments: PhaseSegment[] = [];
  for (const week of draft.weeks) {
    const phase = week.phase;
    if (phase === undefined) return [];
    const current = segments.at(-1);
    if (current?.block === phase.block) {
      segments[segments.length - 1] = {
        ...current,
        last: week.number,
        emphases:
          phase.emphasis === "recovery" || current.emphases.includes(phase.emphasis)
            ? current.emphases
            : [...current.emphases, phase.emphasis],
      };
    } else {
      segments.push({
        block: phase.block,
        first: week.number,
        last: week.number,
        emphases: phase.emphasis === "recovery" ? [] : [phase.emphasis],
      });
    }
  }
  return segments;
}

export function segmentLabel(
  text: PlanCreationText,
  draft: PlanCreationCardDraft,
  segment: PhaseSegment,
): string {
  const lastWeek = draft.weeks.at(-1)?.number;
  return text.say(
    draft.goal.kind === "event" && segment.block === "taper" && segment.last === lastWeek
      ? "coachChat.planCreation.phases.race"
      : BLOCK_LABELS[segment.block],
  );
}

export function segmentDetail(text: PlanCreationText, segment: PhaseSegment): string | null {
  const span = segment.last - segment.first + 1;
  if (span < 3) return null;
  const range = text.say("coachChat.planCreation.phases.range", {
    first: text.whole(segment.first),
    last: text.whole(segment.last),
  });
  const focus = segment.emphases.map((emphasis) => text.say(EMPHASIS_LABELS[emphasis]));
  if (span < 6 || focus.length < 2) return range;
  return text.say("coachChat.planCreation.phases.rangeFocus", {
    range,
    focus: focus.reduce((joined, item) =>
      text.say("coachChat.planCreation.phases.then", { first: joined, next: item }),
    ),
  });
}
