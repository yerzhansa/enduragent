import type { AthleteCard } from "../athlete.js";
import { hardSessionTypeOf } from "../hard-session-type.js";
import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanSession } from "../plan.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { stepBetween, sum, weekList } from "./amounts.js";
import { isSameDose, plannedSessionsIn, type KeySession } from "./key-sessions.js";
import { planFactsOf, type WeekFacts } from "./plan-facts.js";
import { withMeasures } from "./with-measures.js";

interface WeekContent {
  readonly number: number;
  readonly keySessions: readonly KeySession[];
  readonly otherHardMinutes: readonly number[];
  readonly easyMinutes: number;
  readonly longestEasyRide: number;
}

function contentOf(facts: WeekFacts, athlete: AthleteCard, thresholds: Thresholds): WeekContent {
  const isKey = new Set(facts.keySessions.map(({ session }) => session));
  const others = plannedSessionsIn(facts.week, athlete).filter((session) => !isKey.has(session));
  const isHard = (session: PlanSession) => hardSessionTypeOf(session, thresholds) !== null;
  const easy = others.filter((session) => !isHard(session)).map(({ minutes }) => minutes);
  return {
    number: facts.week.number,
    keySessions: facts.keySessions,
    otherHardMinutes: others.filter(isHard).map(({ minutes }) => minutes),
    easyMinutes: sum(easy),
    longestEasyRide: Math.max(0, ...easy),
  };
}

function pairUp<Item>(
  before: readonly Item[],
  after: readonly Item[],
  same: (earlier: Item, later: Item) => boolean,
): boolean {
  if (before.length !== after.length) return false;
  const [first, ...rest] = before;
  if (first === undefined) return true;
  return after.some(
    (candidate, index) =>
      same(first, candidate) &&
      pairUp(
        rest,
        after.filter((_, other) => other !== index),
        same,
      ),
  );
}

function isCopy(before: WeekContent, after: WeekContent, thresholds: Thresholds): boolean {
  const same = (earlier: number, later: number) =>
    stepBetween(earlier, later, thresholds) === "same";
  return (
    same(before.easyMinutes, after.easyMinutes) &&
    same(before.longestEasyRide, after.longestEasyRide) &&
    pairUp(before.otherHardMinutes, after.otherHardMinutes, same) &&
    pairUp(before.keySessions, after.keySessions, (earlier, later) =>
      isSameDose(earlier, later, thresholds),
    )
  );
}

export const weeksNotCopied: PlanCheck = {
  id: "weeks-not-copied",
  tier: "quality",
  safety: false,
  statement:
    "No loading week copies an earlier loading week of its block. A copy has the same key sessions, the same easy minutes and the same longest easy ride, on any day, where growth below 5 percent or a cut of up to 10 percent counts as the same.",
  run: (plan, athlete, thresholds) => {
    const blocks = planFactsOf(plan, athlete, thresholds).blocks.map((block) =>
      block
        .map((facts) => contentOf(facts, athlete, thresholds))
        .filter(({ keySessions, otherHardMinutes, easyMinutes }) =>
          [keySessions.length, otherHardMinutes.length, easyMinutes].some((amount) => amount > 0),
        ),
    );
    const compared = blocks.flatMap((block) =>
      block.slice(1).map((week, index) => ({
        week,
        before: block[index],
        copied: block.slice(0, index + 1).filter((earlier) => isCopy(earlier, week, thresholds)),
      })),
    );
    if (compared.length === 0)
      return notApplicable("No block of the plan has two loading weeks to compare.");
    const { value, unit, source } = thresholds.quality.copiesUpTo;
    const violations = compared.flatMap(({ week, copied }): Violation[] => {
      const place = plan.weeks.find(({ number }) => number === week.number);
      if (copied.length <= value || place === undefined) return [];
      return [
        {
          place: weekPlace(place),
          problem: `the week copies ${weekList(copied.map(({ number }) => number))} of its block`,
          measured: copied.length,
          expected: { atMost: value },
          unit,
          source,
        },
      ];
    });
    return withMeasures(judged(violations, compared.length), {
      copiesOfTheWeekBefore: compared.filter(({ before, copied }) => copied.includes(before))
        .length,
    });
  },
};
