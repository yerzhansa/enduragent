import type { AthleteCard } from "./athlete.js";
import { eventDateIn } from "./day-limits.js";
import { hardSessionTypeOf, isWorkType, type HardSessionType } from "./hard-session-type.js";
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

const percentBelow = (loading: number, minutes: number) => (1 - minutes / loading) * 100;

function loadToCompareWith(
  loadBefore: number,
  minutesAhead: readonly number[],
  { lightWeekBelowLoading, mostLightWeeksInARow }: Thresholds["structure"],
): number {
  const ridden = minutesAhead.filter((minutes) => minutes > 0);
  const lightRunBelow = (load: number) => {
    const end = ridden.findIndex(
      (minutes) => percentBelow(load, minutes) < lightWeekBelowLoading.value,
    );
    return end === -1 ? ridden : ridden.slice(0, end);
  };
  let load = loadBefore;
  while (lightRunBelow(load).length > mostLightWeeksInARow.value)
    load = Math.max(...lightRunBelow(load));
  return load;
}

function measuredWeeks(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): MeasuredWeek[] {
  const isTheEvent = (session: PlanSession) =>
    session.role === "event" && isAthletesOwn(session, athlete);
  const minutesPerWeek = plan.weeks.map(({ sessions }) =>
    minutesOf(sessions.filter((session) => !isTheEvent(session))),
  );
  let loadingMinutes: number | null = null;
  return plan.weeks.map((week, index) => {
    const trainingMinutes = minutesPerWeek[index];
    const hardTypes = week.sessions
      .map((session) => hardSessionTypeOf(session, thresholds))
      .filter((type) => type !== null);
    if (trainingMinutes === 0)
      return { week, kind: "empty", trainingMinutes, percentBelowLoading: null, hardTypes };
    if (loadingMinutes !== null)
      loadingMinutes = loadToCompareWith(
        loadingMinutes,
        minutesPerWeek.slice(index),
        thresholds.structure,
      );
    const percentBelowLoading =
      loadingMinutes === null ? null : percentBelow(loadingMinutes, trainingMinutes);
    const isLight =
      percentBelowLoading !== null &&
      percentBelowLoading >= thresholds.structure.lightWeekBelowLoading.value;
    if (!isLight) loadingMinutes = trainingMinutes;
    const kind = isLight ? "recovery" : "loading";
    return { week, kind, trainingMinutes, percentBelowLoading, hardTypes };
  });
}

function isStepDown(
  weeks: readonly MeasuredWeek[],
  index: number,
  { quality }: Thresholds,
): boolean {
  const before = weeks.slice(0, index).filter(({ trainingMinutes }) => trainingMinutes > 0);
  const last = before.at(-1);
  if (last === undefined) return false;
  const { trainingMinutes } = weeks[index];
  const heaviest = Math.max(...before.map((week) => week.trainingMinutes));
  return (
    trainingMinutes < last.trainingMinutes &&
    trainingMinutes * 100 <= heaviest * (100 - quality.longEventFirstCutFrom.value)
  );
}

function withTaper(
  weeks: readonly MeasuredWeek[],
  eventDate: string | null,
  thresholds: Thresholds,
): MeasuredWeek[] {
  const eventWeek = weeks.findIndex(
    ({ week }) => eventDate !== null && week.start <= eventDate && eventDate <= week.end,
  );
  const mostSteps = thresholds.structure.mostLightWeeksInARow.value;
  let start = eventWeek + 1;
  while (
    start > 0 &&
    (weeks[start - 1].kind !== "loading" ||
      (eventWeek + 1 - start < mostSteps && isStepDown(weeks, start - 1, thresholds)))
  )
    start -= 1;
  return weeks.map((week, index) =>
    week.kind !== "empty" && index >= start && index <= eventWeek
      ? { ...week, kind: "taper" }
      : week,
  );
}

export function planStructureOf(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): PlanStructure {
  const measured = withTaper(
    measuredWeeks(plan, athlete, thresholds),
    eventDateIn(plan, athlete),
    thresholds,
  );
  const blocks: number[][] = [];
  const phases: number[][] = [];
  const phaseTypes = new Set<HardSessionType>();
  const weeks = measured.map((each, index): WeekStructure => {
    const { week, kind, hardTypes } = each;
    if (kind === "loading") {
      const bringsNewWork = hardTypes.some((type) => isWorkType(type) && !phaseTypes.has(type));
      const hasNoNamedWorkYet = phaseTypes.size > 0 && ![...phaseTypes].some(isWorkType);
      if (phases.length === 0 || (bringsNewWork && !hasNoNamedWorkYet)) {
        phases.push([]);
        phaseTypes.clear();
      }
      if (measured[index - 1]?.kind !== "loading") blocks.push([]);
      blocks.at(-1)?.push(week.number);
    }
    const inPhase = kind !== "taper" && phases.length > 0;
    if (inPhase) phases.at(-1)?.push(week.number);
    for (const type of hardTypes)
      if (kind === "loading" || (inPhase && !isWorkType(type))) phaseTypes.add(type);
    return {
      ...each,
      block: kind === "loading" ? blocks.length : null,
      phase: inPhase ? phases.length : null,
    };
  });
  return { weeks, blocks, phases };
}
