import type { CheckResult, Violation } from "../../../src/plan-scorecard/result.js";

export const COPIED_WEEKS_CHECK = "weeks-not-copied";

export interface CopiedWeek {
  readonly copies: readonly number[];
  readonly repeats: readonly number[];
}

const PROBLEM =
  /^the week (?:copies (?<copies>weeks? [\d, and]+?))?(?: and )?(?:repeats the key sessions of (?<repeats>weeks? [\d, and]+))?$/u;

const numbersIn = (text = "") => (text.match(/\d+/gu) ?? []).map(Number);

function copiedWeekOf({ problem, measured }: Violation): CopiedWeek {
  const found = PROBLEM.exec(problem)?.groups;
  const copies = numbersIn(found?.copies);
  const repeats = numbersIn(found?.repeats);
  if (copies.length + repeats.length !== measured)
    throw new Error(`Cannot read which ${measured} weeks are meant by "${problem}".`);
  return { copies, repeats };
}

export function copiedWeeksIn(outcome: CheckResult): ReadonlyMap<number, CopiedWeek> {
  if (outcome.result !== "fail") return new Map();
  return new Map(
    outcome.violations.flatMap((violation) =>
      violation.place.week === null
        ? []
        : [[violation.place.week, copiedWeekOf(violation)] as const],
    ),
  );
}
