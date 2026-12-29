import { effortOf } from "../intensity.js";
import { notApplicable, notMeasurable, sessionPlace } from "../outcome.js";
import type { AthleteCard } from "../athlete.js";
import type { PlanSession, ScorecardPlan } from "../plan.js";
import type { ExpectedRange, MeasureUnit } from "../result.js";
import { sessionsOf } from "../sessions.js";
import type { Thresholds } from "../thresholds/index.js";
import { missingEffortIn } from "./features.js";
import { changedAnswer, comparing, foundIn, type PairRule } from "./pair-rule.js";
import { judgedRelation } from "./relation-result.js";

interface Extreme {
  readonly limitIn: (card: AthleteCard) => number | null;
  readonly measured: (session: PlanSession, thresholds: Thresholds) => number;
  readonly missingIn: (plan: ScorecardPlan, thresholds: Thresholds) => string | null;
  readonly unit: MeasureUnit;
  readonly problem: string;
  readonly nothingToLimit: string;
}

function extreme(words: Pick<PairRule, "id" | "statement">, limit: Extreme): PairRule {
  return {
    ...words,
    kind: "extreme",
    blocks: true,
    because: "Blocks: the limit covers every day, so it settles every ride.",
    run: comparing(["after"], ({ before, after }, pair, thresholds) => {
      const atMost = limit.limitIn(after.card);
      if (atMost === null) return notApplicable("No limit covers every day.");
      const over = (session: PlanSession) => limit.measured(session, thresholds) > atMost;
      const [unknownBefore, unknownAfter] = [before, after].map(({ plan }) =>
        limit.missingIn(plan, thresholds),
      );
      if (!sessionsOf(before.plan).some(({ session }) => over(session)))
        return unknownBefore === null
          ? notApplicable(limit.nothingToLimit)
          : notMeasurable(unknownBefore);
      const rides = sessionsOf(after.plan);
      if (rides.length === 0) return notApplicable("The limit leaves no ride in the plan.");
      const expected: ExpectedRange = { atMost };
      const found = rides
        .filter(({ session }) => over(session))
        .map(({ week, session }) =>
          foundIn(pair, {
            place: sessionPlace(week, session),
            problem: limit.problem,
            measured: limit.measured(session, thresholds),
            expected,
            unit: limit.unit,
            source: changedAnswer(pair.change),
          }),
        );
      return judgedRelation(found, { compared: rides.length }, unknownAfter);
    }),
  };
}

function minutesOnEveryDay({ rules }: AthleteCard): number | null {
  const limits = rules.flatMap((rule) =>
    rule.kind === "dates-minutes" && rule.from === null && rule.to === null ? [rule.minutes] : [],
  );
  return limits.length === 0 ? null : Math.min(...limits);
}

function noHardOnEveryDay({ rules }: AthleteCard): number | null {
  const forbidden = rules.some(
    (rule) => rule.kind === "dates-without-hard" && rule.from === null && rule.to === null,
  );
  return forbidden ? 0 : null;
}

export const shortDayLimitCapsEveryRide = extreme(
  {
    id: "short-day-limit-caps-every-ride",
    statement: "A minute limit on every day caps every ride.",
  },
  {
    limitIn: minutesOnEveryDay,
    measured: ({ minutes }) => minutes,
    missingIn: () => null,
    unit: "minutes",
    problem: "the ride is longer than the limit on every day",
    nothingToLimit: "No ride was longer than the limit.",
  },
);

export const noHardDaysGiveNoHardRides = extreme(
  {
    id: "no-hard-days-give-no-hard-rides",
    statement: "When no day may be hard, the plan has no hard ride.",
  },
  {
    limitIn: noHardOnEveryDay,
    measured: (session, thresholds) => (effortOf(session, thresholds) === "hard" ? 1 : 0),
    missingIn: missingEffortIn,
    unit: "sessions",
    problem: "the ride is hard although no day may be hard",
    nothingToLimit: "The plan had no hard ride.",
  },
);
