import {
  hardMinutesOf,
  loadOf,
  effortOf,
  zoneMinutesOf,
} from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanStep } from "../../../src/plan-scorecard/plan.js";
import type { WeekKind } from "../../../src/plan-scorecard/plan-structure.js";
import { sum } from "../../../src/plan-scorecard/quality/amounts.js";
import { trainingIn, type KeySession } from "../../../src/plan-scorecard/quality/key-sessions.js";
import { planFactsOf, type WeekFacts } from "../../../src/plan-scorecard/quality/plan-facts.js";
import type { CheckResult } from "../../../src/plan-scorecard/result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { copiedWeeksIn, type CopiedWeek } from "./copied-weeks.js";

export const BANDS = ["easy", "moderate", "hard", "estimated"] as const;

export type Band = (typeof BANDS)[number];

export type LoadPerBand = Readonly<Record<Band, number>>;

export interface WeekView {
  readonly number: number;
  readonly kind: WeekKind;
  readonly load: number;
  readonly loadPerBand: LoadPerBand;
  readonly events: readonly { readonly name: string; readonly load: number }[];
  readonly keySessions: readonly string[];
  readonly copied: CopiedWeek | null;
}

const KIND_OF_WORK: Readonly<Record<KeySession["type"], string>> = {
  tempo: "tempo",
  "sweet-spot": "sweet spot",
  threshold: "threshold",
  "over-under": "over-unders",
  vo2max: "VO2max",
  anaerobic: "anaerobic",
};

const minutesOf = (steps: readonly PlanStep[]) => sum(steps.map(({ minutes }) => minutes));
const shortNumber = (value: number) => Number(value.toFixed(1));

export function loadPerBandOf(session: PlanSession): LoadPerBand {
  const { load } = loadOf(session, PROVISIONAL_THRESHOLDS);
  const nothing = { easy: 0, moderate: 0, hard: 0, estimated: 0 };
  if (session.steps === null) return { ...nothing, estimated: load };
  const allOut = session.steps.filter(({ target }) => target.kind === "all-out");
  const paced = session.steps.filter(({ target }) => target.kind !== "all-out");
  const zones = zoneMinutesOf(paced, PROVISIONAL_THRESHOLDS);
  const all = minutesOf(session.steps);
  const share = (minutes: number) => (all === 0 ? 0 : (load * minutes) / all);
  return {
    ...nothing,
    easy: share(zones.recovery + zones.endurance),
    moderate: share(zones.tempo + zones.threshold),
    hard: share(zones.vo2max + zones.anaerobic + minutesOf(allOut)),
  };
}

function intervalsOf(steps: readonly PlanStep[]): number[] {
  const intervals: number[] = [];
  let wasHard = false;
  for (const step of steps) {
    const minutes = hardMinutesOf([step], PROVISIONAL_THRESHOLDS);
    if (minutes > 0 && wasHard) intervals.push((intervals.pop() ?? 0) + minutes);
    else if (minutes > 0) intervals.push(minutes);
    wasHard = minutes > 0;
  }
  return intervals.map(shortNumber);
}

function keySessionText({ session, type, targetPercent }: KeySession): string {
  const intervals = intervalsOf(session.steps ?? []);
  const work =
    new Set(intervals).size === 1 ? `${intervals.length} × ${intervals[0]}` : intervals.join(" + ");
  return `${KIND_OF_WORK[type]} ${work} min at ${Math.round(targetPercent)}% of FTP`;
}

function sessionText(session: PlanSession, { keySessions }: WeekFacts): string | null {
  const keySession = keySessions.find((each) => each.session === session);
  if (keySession !== undefined) return keySessionText(keySession);
  if (session.role === "fitness-test") return "fitness test";
  if (effortOf(session, PROVISIONAL_THRESHOLDS) !== "hard") return null;
  return session.role === "group-ride" ? "own hard group ride" : `${session.name}, hard`;
}

function withCounts(texts: readonly string[]): string[] {
  return [...new Set(texts)].map((text) => {
    const { length } = texts.filter((each) => each === text);
    if (length === 1) return text;
    return `${text}, ${length === 2 ? "twice" : `${length} times`}`;
  });
}

export function weekViewsOf(
  { plan, athlete }: WrittenPlan,
  copiedWeeks: CheckResult,
): readonly WeekView[] {
  const copied = copiedWeeksIn(copiedWeeks);
  return planFactsOf(plan, athlete, PROVISIONAL_THRESHOLDS).weeks.map((facts) => {
    const { week, kind, load } = facts;
    const training = trainingIn(week, athlete);
    const parts = training.map(loadPerBandOf);
    const inBand = (band: Band) => sum(parts.map((part) => part[band]));
    return {
      number: week.number,
      kind,
      load,
      loadPerBand: {
        easy: inBand("easy"),
        moderate: inBand("moderate"),
        hard: inBand("hard"),
        estimated: inBand("estimated"),
      },
      events: week.sessions
        .filter((session) => !training.includes(session))
        .map((session) => ({
          name: session.name,
          load: loadOf(session, PROVISIONAL_THRESHOLDS).load,
        })),
      keySessions: withCounts(
        training.map((session) => sessionText(session, facts)).filter((text) => text !== null),
      ),
      copied: copied.get(week.number) ?? null,
    };
  });
}
