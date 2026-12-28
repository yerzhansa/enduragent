import type { AthleteCard } from "./athlete.js";
import { eventDateIn } from "./day-limits.js";
import { hardSessionTypeOf, isWorkType, type HardSessionType } from "./hard-session-type.js";
import type { PlanSession, PlanWeek, ScorecardPlan } from "./plan.js";
import { isAthletesOwn, minutesOf } from "./sessions.js";
import type { Threshold, Thresholds } from "./thresholds/index.js";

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

const isBelowBy = ({ value }: Threshold, loading: number, minutes: number) =>
  minutes * 100 <= loading * (100 - value);

function loadToCompareWith(
  loadBefore: number,
  minutesAhead: readonly number[],
  { lightWeekBelowLoading, mostLightWeeksInARow }: Thresholds["structure"],
): number {
  const ridden = minutesAhead.filter((minutes) => minutes > 0);
  const lightRunBelow = (load: number) => {
    const end = ridden.findIndex((minutes) => !isBelowBy(lightWeekBelowLoading, load, minutes));
    return end === -1 ? ridden : ridden.slice(0, end);
  };
  let load = loadBefore;
  let run = lightRunBelow(load);
  while (run.length > mostLightWeeksInARow.value && Math.max(0, ...run) < load) {
    load = Math.max(0, ...run);
    run = lightRunBelow(load);
  }
  return load;
}

function measuredWeeks(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  eventWeek: number,
  thresholds: Thresholds,
): MeasuredWeek[] {
  const isTheEvent = (session: PlanSession) =>
    session.role === "event" && isAthletesOwn(session, athlete);
  const minutesPerWeek = plan.weeks.map(({ sessions }) =>
    minutesOf(sessions.filter((session) => !isTheEvent(session))),
  );
  const minutesAheadOf = (index: number) =>
    minutesPerWeek.slice(index, index <= eventWeek ? eventWeek + 1 : undefined);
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
        minutesAheadOf(index),
        thresholds.structure,
      );
    const percentBelowLoading =
      loadingMinutes === null ? null : percentBelow(loadingMinutes, trainingMinutes);
    const isLight =
      loadingMinutes !== null &&
      isBelowBy(thresholds.structure.lightWeekBelowLoading, loadingMinutes, trainingMinutes);
    if (!isLight) loadingMinutes = trainingMinutes;
    const kind = isLight ? "recovery" : "loading";
    return { week, kind, trainingMinutes, percentBelowLoading, hardTypes };
  });
}

function firstTaperWeek(
  weeks: readonly MeasuredWeek[],
  eventWeek: number,
  { structure, quality }: Thresholds,
): number {
  const lastLoading = weeks
    .slice(0, eventWeek + 1)
    .map(({ kind }) => kind)
    .lastIndexOf("loading");
  let start = lastLoading + 1;
  let everyWeekIsLighter = true;
  for (let index = lastLoading; index > 0; index -= 1) {
    const [before, { trainingMinutes }] = [weeks[index - 1], weeks[index]];
    if (before.kind !== "loading" || trainingMinutes > before.trainingMinutes) break;
    const isShort = eventWeek - index < structure.mostLightWeeksInARow.value;
    const isBelow = (by: Threshold) => isBelowBy(by, before.trainingMinutes, trainingMinutes);
    if (
      (isShort && isBelow(quality.longEventFirstCutFrom)) ||
      (everyWeekIsLighter && isBelow(structure.lightWeekBelowLoading))
    )
      start = index;
    everyWeekIsLighter &&= trainingMinutes < before.trainingMinutes;
  }
  return start;
}

function withTaper(
  weeks: readonly MeasuredWeek[],
  eventWeek: number,
  thresholds: Thresholds,
): MeasuredWeek[] {
  const start = firstTaperWeek(weeks, eventWeek, thresholds);
  const loadBefore = weeks[start - 1]?.trainingMinutes;
  return weeks.map((week, index) => {
    if (week.kind === "empty" || index < start || index > eventWeek || loadBefore === undefined)
      return week;
    const percentBelowLoading = percentBelow(loadBefore, week.trainingMinutes);
    return { ...week, kind: "taper", percentBelowLoading };
  });
}

function eventWeekIn({ weeks }: ScorecardPlan, eventDate: string | null): number {
  return weeks.findIndex(
    ({ start, end }) => eventDate !== null && start <= eventDate && eventDate <= end,
  );
}

interface PhaseContent {
  readonly work: readonly HardSessionType[];
  readonly hasEasyWeek: boolean;
  readonly hasUnknownWork: boolean;
}

const NEW_PHASE: PhaseContent = { work: [], hasEasyWeek: false, hasUnknownWork: false };

function endsWith(
  { work, hasEasyWeek, hasUnknownWork }: PhaseContent,
  hardTypes: readonly HardSessionType[],
): boolean {
  const bringsNewWork = hardTypes.some((type) => isWorkType(type) && !work.includes(type));
  return bringsNewWork && (work.length > 0 || (hasEasyWeek && !hasUnknownWork));
}

function phaseAfter(phase: PhaseContent, { kind, hardTypes }: MeasuredWeek): PhaseContent {
  const isLoading = kind === "loading";
  return {
    work: isLoading ? [...phase.work, ...hardTypes.filter(isWorkType)] : phase.work,
    hasEasyWeek: phase.hasEasyWeek || (isLoading && hardTypes.length === 0),
    hasUnknownWork: phase.hasUnknownWork || hardTypes.includes("not-stated"),
  };
}

export function planStructureOf(
  plan: ScorecardPlan,
  athlete: AthleteCard,
  thresholds: Thresholds,
): PlanStructure {
  const eventWeek = eventWeekIn(plan, eventDateIn(plan, athlete));
  const measured = withTaper(
    measuredWeeks(plan, athlete, eventWeek, thresholds),
    eventWeek,
    thresholds,
  );
  const blocks: number[][] = [];
  const phases: number[][] = [];
  let phase = NEW_PHASE;
  const weeks = measured.map((each, index): WeekStructure => {
    const { week, kind, hardTypes } = each;
    if (kind === "loading") {
      if (phases.length === 0 || endsWith(phase, hardTypes)) {
        phases.push([]);
        phase = NEW_PHASE;
      }
      if (measured[index - 1]?.kind !== "loading") blocks.push([]);
      blocks.at(-1)?.push(week.number);
    }
    const inPhase = kind !== "taper" && phases.length > 0;
    if (inPhase) {
      phases.at(-1)?.push(week.number);
      phase = phaseAfter(phase, each);
    }
    return {
      ...each,
      block: kind === "loading" ? blocks.length : null,
      phase: inPhase ? phases.length : null,
    };
  });
  return { weeks, blocks, phases };
}
