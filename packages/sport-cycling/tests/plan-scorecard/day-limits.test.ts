import { describe, expect, it } from "vitest";
import type { AthleteRule } from "../../src/plan-scorecard/athlete.js";
import {
  blockedBy,
  eventDateIn,
  hardBlockedBy,
  minutesLimitOn,
} from "../../src/plan-scorecard/day-limits.js";
import { sourceText } from "../../src/plan-scorecard/outcome.js";
import { SOUND_ATHLETE, SOUND_PLAN } from "./plans/sound-plan.js";

const [FIRST, LAST] = ["1999-01-05", "1999-01-09"];
const withRule = (rule: AthleteRule) => ({ ...SOUND_ATHLETE, rules: [rule] });

describe("the athlete's answer behind a limit with dates", () => {
  const WINDOWS = [
    [FIRST, LAST, "from 1999-01-05 until 1999-01-09"],
    [FIRST, FIRST, "on 1999-01-05"],
    [FIRST, null, "from 1999-01-05"],
    [null, LAST, "until 1999-01-09"],
    [null, null, "at any time"],
  ] as const;

  it.each(WINDOWS)("from %s to %s reads as: %s", (from, to, when) => {
    const sources = [
      blockedBy(withRule({ kind: "dates-blocked", from, to }), FIRST),
      hardBlockedBy(withRule({ kind: "dates-without-hard", from, to }), FIRST),
      minutesLimitOn(withRule({ kind: "dates-minutes", from, to, minutes: 40 }), FIRST)?.source,
    ];
    expect(sources.map((source) => source && sourceText(source))).toEqual([
      `the athlete's answer "no riding ${when}"`,
      `the athlete's answer "no hard riding ${when}"`,
      `the athlete's answer "at most 40 minutes ${when}"`,
    ]);
  });
});

describe("the date of the event in a plan", () => {
  const dateFor = (date: string, plan = SOUND_PLAN) =>
    eventDateIn(plan, { ...SOUND_ATHLETE, goal: { kind: "event", date } });

  it("is known from the first to the last day of the plan, and not outside it", () => {
    const [first, last] = ["1999-01-04", "1999-01-31"];
    expect([first, last].map((date) => dateFor(date))).toEqual([first, last]);
    expect(["1999-01-03", "1999-02-01"].map((date) => dateFor(date))).toEqual([null, null]);
  });

  it("is not known for a plan without weeks", () => {
    expect(dateFor(FIRST, { ...SOUND_PLAN, weeks: [] })).toBeNull();
  });
});
