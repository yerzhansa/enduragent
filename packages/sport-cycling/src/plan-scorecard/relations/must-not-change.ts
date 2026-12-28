import { daysFrom } from "../civil-date.js";
import { sessionPlace, WHOLE_PLAN, weekPlace } from "../outcome.js";
import type { PlanSession, PlanStep, PlanWeek, ScorecardPlan } from "../plan.js";
import type { Violation } from "../result.js";
import { changedAnswer, comparing, foundIn, type PairRule } from "./pair-rule.js";
import { judgedRelation } from "./relation-result.js";

type Difference = Omit<Violation, "source">;

function targetNumbers({ target }: PlanStep): readonly [string, number, number] {
  switch (target.kind) {
    case "steady":
      return [target.kind, target.percent, target.percent];
    case "range":
      return [target.kind, target.low, target.high];
    case "ramp":
      return [target.kind, target.from, target.to];
    case "all-out":
      return [target.kind, 0, 0];
  }
}

const stepText = (step: PlanStep) => [step.minutes, ...targetNumbers(step)].join(" ");

function changedSteps(before: PlanSession, after: PlanSession): number {
  const [was, is] = [before, after].map(({ steps }) => (steps ?? []).map(stepText));
  if ((before.steps === null) !== (after.steps === null)) return Math.max(was.length, is.length, 1);
  return Array.from({ length: Math.max(was.length, is.length) }).filter(
    (_, index) => was[index] !== is[index],
  ).length;
}

function sessionDifference(
  before: PlanSession,
  after: PlanSession,
  week: PlanWeek,
  movedBy: number,
): Difference[] {
  const place = sessionPlace(week, after);
  if (before.minutes !== after.minutes)
    return [
      {
        place,
        problem: "the ride has another length",
        measured: after.minutes,
        expected: { atLeast: before.minutes, atMost: before.minutes },
        unit: "minutes",
      },
    ];
  const moved =
    before.date === null || after.date === null
      ? Number(before.date !== after.date)
      : daysFrom(before.date, after.date) - movedBy;
  if (moved !== 0)
    return [
      {
        place,
        problem: "the ride is on another day",
        measured: moved,
        expected: { atLeast: 0, atMost: 0 },
        unit: "days",
      },
    ];
  const steps = changedSteps(before, after);
  const sameKind = before.role === after.role && before.statedEffort === after.statedEffort;
  if (steps === 0 && sameKind) return [];
  return [
    {
      place,
      problem: steps === 0 ? "the ride is of another kind" : "the ride has other steps or targets",
      measured: 1,
      expected: { atMost: 0 },
      unit: "sessions",
    },
  ];
}

function weekDifference(before: PlanWeek, after: PlanWeek, movedBy: number): Difference[] {
  if (before.sessions.length !== after.sessions.length)
    return [
      {
        place: weekPlace(after),
        problem: "the week has another number of rides",
        measured: after.sessions.length,
        expected: { atLeast: before.sessions.length, atMost: before.sessions.length },
        unit: "sessions",
      },
    ];
  return before.sessions.flatMap((session, index) =>
    sessionDifference(session, after.sessions[index], after, movedBy),
  );
}

function differencesBetween(
  before: ScorecardPlan,
  after: ScorecardPlan,
  movedBy: number,
): Difference[] {
  const [first] = before.weeks;
  const [firstAfter] = after.weeks;
  if (before.weeks.length !== after.weeks.length)
    return [
      {
        place: WHOLE_PLAN,
        problem: "the plan has another length",
        measured: after.weeks.length,
        expected: { atLeast: before.weeks.length, atMost: before.weeks.length },
        unit: "weeks",
      },
    ];
  if (first !== undefined && daysFrom(first.start, firstAfter.start) !== movedBy)
    return [
      {
        place: WHOLE_PLAN,
        problem: "the plan starts on another day than expected",
        measured: daysFrom(first.start, firstAfter.start),
        expected: { atLeast: movedBy, atMost: movedBy },
        unit: "days",
      },
    ];
  return before.weeks.flatMap((week, index) => weekDifference(week, after.weeks[index], movedBy));
}

function mustNotChange(
  words: Pick<PairRule, "id" | "because" | "statement">,
  movedBy: (daysApart: number) => number,
): PairRule {
  return {
    ...words,
    kind: "must-not-change",
    blocks: true,
    run: comparing(["before", "after"], ({ before, after }, pair) => {
      const [was, is] = [before.card.today, after.card.today];
      const daysApart = was === undefined || is === undefined ? 0 : daysFrom(was, is);
      const found = differencesBetween(before.plan, after.plan, movedBy(daysApart)).map(
        (difference) => foundIn(pair, { ...difference, source: changedAnswer(pair.change) }),
      );
      return judgedRelation(found, { compared: before.plan.weeks.length });
    }),
  };
}

export const samePlan = mustNotChange(
  {
    id: "same-plan",
    because: "Blocks: the answer says nothing about training, so the plan has no reason to differ.",
    statement: "Every ride keeps its day, its length and its steps.",
  },
  () => 0,
);

export const samePlanMoved = mustNotChange(
  {
    id: "same-plan-on-moved-dates",
    because: "Blocks: every date moves by the same whole weeks, so only the dates may differ.",
    statement:
      "When today, the start, the event and every dated limit move by whole weeks, every ride moves with them.",
  },
  (daysApart) => daysApart,
);
