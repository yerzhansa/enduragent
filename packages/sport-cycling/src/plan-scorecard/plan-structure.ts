import type { AthleteCard } from "./athlete.js";
import { eventDateIn } from "./day-limits.js";
import {
  hardSessionTypeOf,
  type HardSessionType,
  type WorkTargetType,
} from "./hard-session-type.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "./plan.js";
import { isAthletesOwn, minutesOf } from "./sessions.js";
import type { Thresholds } from "./thresholds/index.js";

export type WeekKind = "loading" | "recovery" | "taper" | "empty";

export interface WeekStructure {
  readonly week: PlanWeek;
  readonly kind: WeekKind;
  readonly trainingMinutes: number;
  readonly percentBelowLoading: number | null;
  readonly hardTypes: readonly HardSessionType[];
  readonly block: number | null;
  readonly phase: number | null;
}

export interface PlanStructure {
  readonly weeks: readonly WeekStructure[];
  readonly blocks: readonly (readonly number[])[];
  readonly phases: readonly (readonly number[])[];
}

type MeasuredWeek = Omit<WeekStructure, "block" | "phase">;

function measuredWeeks(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): MeasuredWeek[] {
  const isTheEvent = (session: PlanSession) =>
    session.role === "event" && isAthletesOwn(session, athlete);
  let loadingMinutes: number | null = null;
  return plan.weeks.map((week) => {
    const trainingMinutes = minutesOf(week.sessions.filter((session) => !isTheEvent(session)));
    const hardTypes = week.sessions
      .map((session) => hardSessionTypeOf(session, thresholds))
      .filter((type) => type !== null);
    if (trainingMinutes === 0)
      return { week, kind: "empty", trainingMinutes, percentBelowLoading: null, hardTypes };
    const percentBelowLoading =
      loadingMinutes === null ? null : (1 - trainingMinutes / loadingMinutes) * 100;
    const isLight =
      percentBelowLoading !== null &&
      percentBelowLoading >= thresholds.structure.lightWeekBelowLoading.value;
    if (!isLight) loadingMinutes = trainingMinutes;
    const kind = isLight ? "recovery" : "loading";
    return { week, kind, trainingMinutes, percentBelowLoading, hardTypes };
  });
}

function withTaper(weeks: readonly MeasuredWeek[], eventDate: string | null): MeasuredWeek[] {
  const eventWeek = weeks.findIndex(
    ({ week }) => eventDate !== null && week.start <= eventDate && eventDate <= week.end,
  );
  const lastLoading = weeks
    .slice(0, eventWeek + 1)
    .map(({ kind }) => kind)
    .lastIndexOf("loading");
  return weeks.map((week, index) =>
    week.kind === "recovery" && index > lastLoading && index <= eventWeek
      ? { ...week, kind: "taper" }
      : week,
  );
}

const isWorkType = (type: HardSessionType): type is WorkTargetType =>
  type !== "test" && type !== "not-stated";

export function planStructureOf(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): PlanStructure {
  const measured = withTaper(measuredWeeks(plan, athlete, thresholds), eventDateIn(plan, athlete));
  const blocks: number[][] = [];
  const phases: number[][] = [];
  const phaseTypes = new Set<WorkTargetType>();
  const weeks = measured.map((each, index): WeekStructure => {
    const { week, kind, hardTypes } = each;
    if (kind === "loading") {
      const newTypes = hardTypes.filter(isWorkType).filter((type) => !phaseTypes.has(type));
      if (phases.length === 0 || newTypes.length > 0) {
        phases.push([]);
        phaseTypes.clear();
      }
      for (const type of hardTypes.filter(isWorkType)) phaseTypes.add(type);
      if (measured[index - 1]?.kind !== "loading") blocks.push([]);
      blocks.at(-1)?.push(week.number);
    }
    const inPhase = kind !== "taper" && phases.length > 0;
    if (inPhase) phases.at(-1)?.push(week.number);
    return {
      ...each,
      block: kind === "loading" ? blocks.length : null,
      phase: inPhase ? phases.length : null,
    };
  });
  return { weeks, blocks, phases };
}
