import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { changePercent, shownPercent } from "./amounts.js";
import { growsFrom, type KeySession } from "./key-sessions.js";
import {
  holdsAnUnclearRide,
  planFactsOf,
  STEPS_OF_HARD_RIDES,
  type WeekFacts,
  withoutKeySessions,
} from "./plan-facts.js";

interface FirstAndLast {
  readonly first: readonly KeySession[];
  readonly last: readonly KeySession[];
}

function firstAndLastByType(block: readonly WeekFacts[]): FirstAndLast[] {
  const types = new Set(block.flatMap(({ keySessions }) => keySessions.map(({ type }) => type)));
  return [...types].flatMap((type) => {
    const weeks = block
      .map(({ keySessions }) => keySessions.filter((session) => session.type === type))
      .filter((sessions) => sessions.length > 0);
    const last = weeks.at(-1);
    return weeks.length < 2 || last === undefined ? [] : [{ first: weeks[0], last }];
  });
}

const grows = ({ first, last }: FirstAndLast, thresholds: Thresholds) =>
  last.some((later) => first.every((earlier) => growsFrom(earlier, later, thresholds)));

const mostHardMinutes = (sessions: readonly KeySession[]) =>
  Math.max(...sessions.map(({ hardMinutes }) => hardMinutes));

export const keySessionsProgress: PlanCheck = {
  id: "key-sessions-progress",
  tier: "quality",
  safety: false,
  statement:
    "In each block, at least one kind of key session grows from its first week to its last, in hard minutes, interval length or power.",
  run: (plan, athlete, thresholds) => {
    const longBlocks = planFactsOf(plan, athlete, thresholds).blocks.filter(
      (block) => block.length > 1,
    );
    if (longBlocks.length === 0)
      return notApplicable("The plan has no block of two or more loading weeks.");
    const blocks = longBlocks.filter((block) =>
      block.some(({ keySessions }) => keySessions.length > 0),
    );
    if (blocks.length === 0)
      return withoutKeySessions(
        longBlocks.flat(),
        "No block of two or more loading weeks has a key session.",
      );
    const { value, unit, source } = thresholds.quality.stepUpFrom;
    const flat = blocks.filter(
      (block) => !firstAndLastByType(block).some((pair) => grows(pair, thresholds)),
    );
    const unclear = flat.filter(holdsAnUnclearRide);
    const violations = flat
      .filter((block) => !unclear.includes(block))
      .flatMap((block): Violation[] => {
        const last = block.at(-1);
        if (last === undefined) return [];
        const growth = firstAndLastByType(block).map((pair) =>
          changePercent(mostHardMinutes(pair.first), mostHardMinutes(pair.last)),
        );
        return [
          {
            place: weekPlace(last.week),
            problem: `no key session has grown since week ${block[0].week.number}, the first week of the block; the best change in hard minutes is too small`,
            measured: shownPercent(growth.length === 0 ? 0 : Math.max(...growth)),
            expected: { atLeast: value },
            unit,
            source,
          },
        ];
      });
    return judged(violations, blocks.length, unclear.length > 0 ? STEPS_OF_HARD_RIDES : null);
  },
};
