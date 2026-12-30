import type { PlanSession, PlanWeek } from "./plan.js";
import type {
  CheckResult,
  EvidenceSource,
  ExpectedRange,
  MeasureUnit,
  PlanPlace,
  Violation,
} from "./result.js";

const TESTS = "packages/sport-cycling/tests";
const RATIO_DIGITS = [3, 6];

export function appPromise(testFile: string): EvidenceSource {
  return { kind: "app-promise", statedIn: `${TESTS}/${testFile}` };
}

export const WHOLE_PLAN: PlanPlace = { week: null };

export function weekPlace(week: PlanWeek): PlanPlace {
  return { week: week.number };
}

export function sessionPlace(week: PlanWeek, session: PlanSession): PlanPlace {
  const { id, name, date } = session;
  return { week: week.number, session: { id, name, date } };
}

export function notApplicable(
  reason: string,
): Extract<CheckResult, { readonly result: "not-applicable" }> {
  return { result: "not-applicable", reason };
}

export function notMeasurable(
  missing: string,
): Extract<CheckResult, { readonly result: "not-measurable" }> {
  return { result: "not-measurable", missing };
}

export function judged(
  violations: readonly Violation[],
  compared: number,
  missing: string | null = null,
): CheckResult {
  const [first, ...rest] = violations;
  const measures = { compared };
  if (first !== undefined) return { result: "fail", measures, violations: [first, ...rest] };
  return missing === null ? { result: "pass", measures } : notMeasurable(missing);
}

export function amountText(value: number, unit: MeasureUnit): string {
  if (unit === "percent") return `${value}%`;
  if (unit === "load") return `load ${value}`;
  if (unit === "ratio") return `${value}`;
  return `${value} ${value === 1 ? unit.slice(0, -1) : unit}`;
}

function rangeText({ atLeast, atMost, below }: ExpectedRange, unit: MeasureUnit): string {
  if (atLeast !== undefined && atLeast === atMost) return `exactly ${amountText(atLeast, unit)}`;
  return [
    ...(atLeast === undefined ? [] : [`at least ${amountText(atLeast, unit)}`]),
    ...(atMost === undefined ? [] : [`at most ${amountText(atMost, unit)}`]),
    ...(below === undefined ? [] : [`less than ${amountText(below, unit)}`]),
  ].join(" and ");
}

export function sourceText(source: EvidenceSource): string {
  switch (source.kind) {
    case "published":
      return `${source.author} ${source.year}, ${source.url}`;
    case "app-promise":
      return `the app's promise in ${source.statedIn}`;
    case "researcher-draft":
      return `a researcher's draft: ${source.reason}`;
    case "athlete-answer":
      return `the athlete's answer "${source.answer}"`;
  }
}

function placeText({ week, session }: PlanPlace): string {
  if (week === null) return "The whole plan";
  if (session === undefined) return `Week ${week}`;
  return `Week ${week}, ${session.name} ${session.date === null ? "on any day" : `on ${session.date}`}`;
}

function shortRatio(value: number, { atLeast, atMost, below }: ExpectedRange): number {
  const hidesTheMiss = (short: number) =>
    short !== value && [atLeast, atMost, below].includes(short);
  return (
    RATIO_DIGITS.map((digits) => Number(value.toFixed(digits))).find(
      (short) => !hidesTheMiss(short),
    ) ?? value
  );
}

export function measuredText({
  measured,
  expected,
  unit,
}: Pick<Violation, "measured" | "expected" | "unit">): string {
  const shown = unit === "ratio" ? shortRatio(measured, expected) : measured;
  return `measured ${amountText(shown, unit)}, expected ${rangeText(expected, unit)}`;
}

export function violationText(violation: Violation): string {
  const { place, problem, source } = violation;
  return `${placeText(place)}: ${problem}; ${measuredText(violation)} (${sourceText(source)}).`;
}
