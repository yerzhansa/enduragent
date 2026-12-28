import { weekdayOf } from "../civil-date.js";
import { hardSessionTypeOf, type HardSessionType } from "../hard-session-type.js";
import {
  effortOf,
  loadOf,
  percentWithoutSteps,
  POWER_ZONES,
  spanOf,
  zoneMinutesOf,
  type ZoneMinutes,
} from "../intensity.js";
import type { PlanSession, PlanStep, PlanWeek, ScorecardPlan } from "../plan.js";
import type { Thresholds } from "../thresholds/index.js";

export type SessionKind = HardSessionType | "event" | "not-hard" | "unknown";

export interface MatchedSessions {
  readonly pairs: readonly (readonly [PlanSession, PlanSession])[];
  readonly difference: number;
  readonly unmatched: number;
}

export function sessionKindOf(session: PlanSession, thresholds: Thresholds): SessionKind {
  const effort = effortOf(session, thresholds);
  return effort === "hard" ? (hardSessionTypeOf(session, thresholds) ?? "not-stated") : effort;
}

export function shareApart(left: number, right: number): number {
  const larger = Math.max(left, right);
  return larger === 0 ? 0 : Math.abs(left - right) / larger;
}

function stepsOrEstimate(session: PlanSession, thresholds: Thresholds): readonly PlanStep[] {
  if (session.steps !== null) return session.steps;
  const percent = percentWithoutSteps(effortOf(session, thresholds), thresholds);
  return [{ minutes: session.minutes, target: { kind: "steady", percent } }];
}

export function zonesOf(session: PlanSession, thresholds: Thresholds): ZoneMinutes {
  return zoneMinutesOf(stepsOrEstimate(session, thresholds), thresholds);
}

export function longestEffortOf(session: PlanSession, thresholds: Thresholds): number {
  const easyUpTo = thresholds.intensity.enduranceUpTo.value;
  let running = 0;
  let longest = 0;
  for (const { minutes, target } of session.steps ?? []) {
    const { from, to } = spanOf(target, thresholds);
    running = (from + to) / 2 > easyUpTo ? running + minutes : 0;
    longest = Math.max(longest, running);
  }
  return longest;
}

function zonesApart(left: ZoneMinutes, right: ZoneMinutes): number {
  const sumOver = (pick: (left: number, right: number) => number) =>
    POWER_ZONES.reduce((sum, zone) => sum + pick(left[zone], right[zone]), 0);
  const larger = sumOver(Math.max);
  return larger === 0 ? 0 : sumOver((one, other) => Math.abs(one - other)) / larger;
}

export function sessionsApart(
  left: PlanSession,
  right: PlanSession,
  thresholds: Thresholds,
): number {
  return Math.max(
    shareApart(loadOf(left, thresholds).load, loadOf(right, thresholds).load),
    zonesApart(zonesOf(left, thresholds), zonesOf(right, thresholds)),
    shareApart(longestEffortOf(left, thresholds), longestEffortOf(right, thresholds)),
  );
}

export function onAnotherWeekday(left: PlanSession, right: PlanSession): boolean {
  return (
    left.date !== null && right.date !== null && weekdayOf(left.date) !== weekdayOf(right.date)
  );
}

interface Matching {
  readonly pairs: readonly (readonly [PlanSession, PlanSession])[];
  readonly difference: number;
  readonly moved: number;
}

const NOTHING_MATCHED: Matching = { pairs: [], difference: 0, moved: 0 };

function closer(one: Matching, other: Matching): Matching {
  if (one.pairs.length !== other.pairs.length)
    return one.pairs.length > other.pairs.length ? one : other;
  if (one.difference !== other.difference) return one.difference < other.difference ? one : other;
  return other.moved < one.moved ? other : one;
}

function closestMatching(
  left: readonly PlanSession[],
  right: readonly PlanSession[],
  thresholds: Thresholds,
): Matching {
  const best: Matching[][] = Array.from({ length: left.length + 1 }, () =>
    Array.from({ length: right.length + 1 }, () => NOTHING_MATCHED),
  );
  left.forEach((one, row) => {
    right.forEach((other, column) => {
      const before = best[row][column];
      const together: Matching = {
        pairs: [...before.pairs, [one, other]],
        difference: before.difference + sessionsApart(one, other, thresholds),
        moved: before.moved + (onAnotherWeekday(one, other) ? 1 : 0),
      };
      const apart = closer(best[row][column + 1], best[row + 1][column]);
      best[row + 1][column + 1] = closer(together, apart);
    });
  });
  return best[left.length][right.length];
}

function byKind(week: PlanWeek | undefined, thresholds: Thresholds) {
  const groups = new Map<SessionKind, PlanSession[]>();
  const ordered = (week?.sessions ?? [])
    .map((session) => ({
      session,
      load: loadOf(session, thresholds).load,
      content: JSON.stringify(stepsOrEstimate(session, thresholds)),
    }))
    .sort(
      (left, right) =>
        right.load - left.load ||
        left.content.localeCompare(right.content) ||
        (left.session.date ?? "").localeCompare(right.session.date ?? ""),
    );
  for (const { session } of ordered) {
    const kind = sessionKindOf(session, thresholds);
    groups.set(kind, [...(groups.get(kind) ?? []), session]);
  }
  return groups;
}

function matchedInWeek(
  left: PlanWeek | undefined,
  right: PlanWeek | undefined,
  thresholds: Thresholds,
): MatchedSessions[] {
  const [ofLeft, ofRight] = [byKind(left, thresholds), byKind(right, thresholds)];
  return [...new Set([...ofLeft.keys(), ...ofRight.keys()])].map((kind) => {
    const [one, other] = [ofLeft.get(kind) ?? [], ofRight.get(kind) ?? []];
    const { pairs, difference } = closestMatching(one, other, thresholds);
    return { pairs, difference, unmatched: Math.abs(one.length - other.length) };
  });
}

export function matchedSessions(
  left: ScorecardPlan,
  right: ScorecardPlan,
  thresholds: Thresholds,
): MatchedSessions {
  const length = Math.max(left.weeks.length, right.weeks.length);
  const groups = Array.from({ length }, (_, index) =>
    matchedInWeek(left.weeks[index], right.weeks[index], thresholds),
  ).flat();
  return {
    pairs: groups.flatMap(({ pairs }) => pairs),
    difference: groups.reduce((sum, group) => sum + group.difference, 0),
    unmatched: groups.reduce((sum, group) => sum + group.unmatched, 0),
  };
}
