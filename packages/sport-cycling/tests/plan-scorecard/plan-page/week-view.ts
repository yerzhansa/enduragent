import { effortOf, hardMinutesOf, loadOf } from "../../../src/plan-scorecard/intensity.js";
import type { PlanSession, PlanStep } from "../../../src/plan-scorecard/plan.js";
import type { WeekKind } from "../../../src/plan-scorecard/plan-structure.js";
import { sum } from "../../../src/plan-scorecard/quality/amounts.js";
import { trainingIn, type KeySession } from "../../../src/plan-scorecard/quality/key-sessions.js";
import { planFactsOf, type WeekFacts } from "../../../src/plan-scorecard/quality/plan-facts.js";
import type { CheckResult } from "../../../src/plan-scorecard/result.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import type { WrittenPlan } from "../plans/written-plan.js";
import { copiedWeeksIn, type CopiedWeek } from "./copied-weeks.js";
import { loadPerBandOf, type Band, type LoadPerBand } from "./load-bands.js";
import { missingInputPerWeek } from "./unchecked-weeks.js";

export interface WeekView {
  readonly number: number;
  readonly kind: WeekKind;
  readonly load: number;
  readonly loadPerBand: LoadPerBand;
  readonly events: readonly { readonly name: string; readonly load: number }[];
  readonly keySessions: readonly string[];
  readonly copied: CopiedWeek | null;
  readonly missingForCopyCheck: string | null;
}

const KIND_OF_WORK: Readonly<Record<KeySession["type"], string>> = {
  tempo: "tempo",
  "sweet-spot": "sweet spot",
  threshold: "threshold",
  "over-under": "over-unders",
  vo2max: "VO2max",
  anaerobic: "anaerobic",
};

const shortNumber = (value: number) => Number(value.toFixed(1));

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
  if (session.role === "event") return `event: ${session.name}`;
  const effort = effortOf(session, PROVISIONAL_THRESHOLDS);
  if (session.role === "group-ride") return effort === "hard" ? "own hard group ride" : null;
  if (effort === "unknown") return `${session.name}, effort unknown`;
  return effort === "hard" ? `${session.name}, hard` : null;
}

function withCounts(texts: readonly string[]): string[] {
  return [...new Set(texts)].map((text) => {
    const { length } = texts.filter((each) => each === text);
    if (length === 1) return text;
    return `${text}, ${length === 2 ? "twice" : `${length} times`}`;
  });
}

export function weekViewsOf(written: WrittenPlan, copiedWeeks: CheckResult): readonly WeekView[] {
  const { plan, athlete } = written;
  const copiedPerWeek = copiedWeeksIn(copiedWeeks);
  const missingPerWeek = missingInputPerWeek(written);
  return planFactsOf(plan, athlete, PROVISIONAL_THRESHOLDS).weeks.map((facts) => {
    const { week, kind, load } = facts;
    const training = trainingIn(week, athlete);
    const parts = training.map(loadPerBandOf);
    const inBand = (band: Band) => sum(parts.map((part) => part[band]));
    const copied = copiedPerWeek.get(week.number) ?? null;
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
      copied,
      missingForCopyCheck: copied === null ? (missingPerWeek.get(week.number) ?? null) : null,
    };
  });
}
