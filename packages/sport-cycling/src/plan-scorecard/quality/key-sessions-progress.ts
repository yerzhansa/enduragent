import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import type { Thresholds } from "../thresholds/index.js";
import { growsFrom, isSameDose, type KeySession } from "./key-sessions.js";
import {
  holdsAnUnclearRide,
  leavesPlacesForHardRides,
  planFactsOf,
  STEPS_OF_HARD_RIDES,
  type WeekFacts,
} from "./plan-facts.js";

type Sessions = readonly KeySession[];

const biggestFirst = (left: KeySession, right: KeySession) =>
  right.hardMinutes - left.hardMinutes ||
  right.targetPercent - left.targetPercent ||
  right.intervalMinutes - left.intervalMinutes;

function someSessionGrows(first: Sessions, last: Sessions, thresholds: Thresholds): boolean {
  const unmatched = [...last].sort(biggestFirst);
  const matchEach = (
    sessions: Sessions,
    isMatch: (earlier: KeySession, later: KeySession) => boolean,
  ) => {
    const pairs: { readonly earlier: KeySession; readonly later: KeySession }[] = [];
    const left = sessions.filter((earlier) => {
      const index = unmatched.findIndex((later) => isMatch(earlier, later));
      if (index === -1) return true;
      pairs.push({ earlier, later: unmatched[index] });
      unmatched.splice(index, 1);
      return false;
    });
    return { pairs, left };
  };
  const same = matchEach([...first].sort(biggestFirst), (earlier, later) =>
    isSameDose(earlier, later, thresholds),
  );
  const ofOneKind = matchEach(same.left, (earlier, later) => earlier.type === later.type);
  const others = matchEach(ofOneKind.left, () => true);
  return [...ofOneKind.pairs, ...others.pairs].some(({ earlier, later }) =>
    growsFrom(earlier, later, thresholds),
  );
}

function blockGrows(block: readonly WeekFacts[], thresholds: Thresholds): boolean {
  const types = new Set(block.flatMap(({ keySessions }) => keySessions.map(({ type }) => type)));
  const weeksOf = (isCounted: (session: KeySession) => boolean) =>
    block
      .map(({ keySessions }) => keySessions.filter(isCounted))
      .filter(({ length }) => length > 0);
  return [weeksOf(() => true), ...[...types].map((type) => weeksOf((each) => each.type === type))]
    .filter(({ length }) => length > 1)
    .some((weeks) => someSessionGrows(weeks[0], weeks.at(-1) ?? [], thresholds));
}

const holdsHardWork = ({ keySessions, hasHardRideWithoutSteps }: WeekFacts) =>
  keySessions.length > 0 || hasHardRideWithoutSteps;

export const keySessionsProgress: PlanCheck = {
  id: "key-sessions-progress",
  tier: "quality",
  safety: false,
  statement:
    "In each block at least one key session grows from its first week to its last: at least 5 percent more hard minutes or longer intervals, or a target more than 2 points of FTP higher with no fewer minutes. Sessions are matched one to one, and a cut of up to 10 percent counts as the same minutes.",
  run: (plan, athlete, thresholds) => {
    const blocks = planFactsOf(plan, athlete, thresholds).blocks.filter(
      (block) => block.length > 1 && block.some(holdsHardWork),
    );
    const judgedBlocks = blocks.map((block) => {
      const hardWeeks = block.filter(holdsHardWork);
      const grows = blockGrows(block, thresholds);
      const restsOn = grows ? [hardWeeks[0], ...hardWeeks.slice(-1)] : block;
      const last = block[block.length - 1];
      return { first: block[0], last, block, grows, isUnclear: holdsAnUnclearRide(restsOn) };
    });
    const comparable = judgedBlocks.filter(
      ({ block, grows, isUnclear }) =>
        grows || isUnclear || block.filter((week) => leavesPlacesForHardRides([week])).length > 1,
    );
    if (comparable.length === 0)
      return notApplicable("No block has two loading weeks with key sessions to compare.");
    const violations = comparable.flatMap(({ first, last, grows, isUnclear }): Violation[] => {
      if (grows || isUnclear) return [];
      return [
        {
          place: weekPlace(last.week),
          problem: `no key session has grown since week ${first.week.number}, the first week of the block`,
          measured: 0,
          expected: { atLeast: 1 },
          unit: "sessions",
          source: thresholds.quality.stepUpFrom.source,
        },
      ];
    });
    const isOpen = comparable.some(({ isUnclear }) => isUnclear);
    return judged(violations, comparable.length, isOpen ? STEPS_OF_HARD_RIDES : null);
  },
};
