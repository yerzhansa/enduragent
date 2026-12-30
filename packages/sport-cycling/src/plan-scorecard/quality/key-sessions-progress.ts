import { judged, notApplicable, weekPlace } from "../outcome.js";
import type { PlanCheck, Violation } from "../result.js";
import { hardRidesThatFit } from "../room/hard-ride-places.js";
import type { Thresholds } from "../thresholds/index.js";
import type { Answer } from "./load-range.js";
import { growsFrom, isSameDose, type KeySession } from "./key-sessions.js";
import {
  holdsAnUnclearRide,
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

function growsFromFirstToLast(weeks: readonly Sessions[], thresholds: Thresholds): boolean {
  const hard = weeks.filter(({ length }) => length > 0);
  return hard.length > 1 && someSessionGrows(hard[0], hard.at(-1) ?? [], thresholds);
}

const holdsHardWork = (week: WeekFacts) =>
  week.keySessions.length > 0 || holdsAnUnclearRide([week]);

const weeksThatHoldAKeySession = (block: readonly WeekFacts[], thresholds: Thresholds) =>
  hardRidesThatFit(
    block.map(({ hardRidePlaces }) => hardRidePlaces),
    thresholds,
    1,
  );

function growthIn(block: readonly WeekFacts[], thresholds: Thresholds): Answer {
  const sessions = block.map(({ keySessions }) => keySessions);
  const hardWeeks = block.filter(holdsHardWork);
  const endsAreKnown = !holdsAnUnclearRide([hardWeeks[0], ...hardWeeks.slice(-1)]);
  if (endsAreKnown && growsFromFirstToLast(sessions, thresholds)) return "yes";
  if (holdsAnUnclearRide(block)) return "unclear";
  const types = new Set(sessions.flat().map(({ type }) => type));
  const ofOneType = [...types].map((type) =>
    sessions.map((each) => each.filter((session) => session.type === type)),
  );
  return ofOneType.some((weeks) => growsFromFirstToLast(weeks, thresholds)) ? "yes" : "no";
}

export const keySessionsProgress: PlanCheck = {
  id: "key-sessions-progress",
  tier: "quality",
  safety: false,
  statement:
    "In each block at least one key session grows from its first week to its last: at least 5 percent more hard minutes or longer intervals, or a target more than 2 points of FTP higher with no fewer minutes. Sessions are matched one to one, and a cut of up to 10 percent counts as the same minutes. A block whose first key session comes in its last week has nothing to compare.",
  run: (plan, athlete, thresholds) => {
    const blocks = planFactsOf(plan, athlete, thresholds).blocks.filter(
      (block) => block.length > 1 && block.some(holdsHardWork),
    );
    const judgedBlocks = blocks.map((block) => ({ block, growth: growthIn(block, thresholds) }));
    const comparable = judgedBlocks.filter(
      ({ block, growth }) =>
        growth !== "no" ||
        (block.slice(0, -1).some(holdsHardWork) && weeksThatHoldAKeySession(block, thresholds) > 1),
    );
    if (comparable.length === 0)
      return notApplicable("No block has two loading weeks with key sessions to compare.");
    const violations = comparable.flatMap(({ block, growth }): Violation[] => {
      if (growth !== "no") return [];
      const first = block.find(holdsHardWork) ?? block[0];
      return [
        {
          place: weekPlace(block[block.length - 1].week),
          problem: `no key session has grown since week ${first.week.number}, the first week of the block${first === block[0] ? "" : " that has one"}`,
          measured: 0,
          expected: { atLeast: 1 },
          unit: "sessions",
          source: thresholds.quality.stepUpFrom.source,
        },
      ];
    });
    const isOpen = comparable.some(({ growth }) => growth === "unclear");
    return judged(violations, comparable.length, isOpen ? STEPS_OF_HARD_RIDES : null);
  },
};
