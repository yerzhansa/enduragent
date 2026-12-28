import { describe, expect, it } from "vitest";
import type { AthleteCard } from "../../../src/plan-scorecard/athlete.js";
import { easyRide, THURSDAY, TUESDAY, type WrittenRide } from "../plans/written-plan.js";
import { easy, intervals, long, resultOf, riders } from "./run-check.js";

type Kind = "threshold" | "vo2max";

const sessionIn = (kind: Kind, step: number): WrittenRide =>
  kind === "threshold" ? intervals(3, 10 + 2 * step, 98) : intervals(4 + step, 4, 112);

const threePhases = (kinds: readonly Kind[]) =>
  riders(
    kinds.flatMap((kind, block) => [
      ...[0, 1, 2].map((week) => [
        sessionIn(kind, block + week),
        easy(60),
        long(120 + 10 * (block + week)),
      ]),
      [easyRide(TUESDAY, 40), easy(40), long(70)],
    ]),
  );

describe("a plan that comes back to its first kind of work", () => {
  it.each([[["threshold", "vo2max", "threshold"]], [["vo2max", "threshold", "vo2max"]]] as const)(
    "has phases that differ: %s",
    (kinds) => {
      expect(resultOf("phases-differ", threePhases(kinds))).toBe("pass");
    },
  );
});

describe("an athlete whose own rides or answers leave no room for a planned hard ride", () => {
  const easyWeek = [easyRide(TUESDAY, 60), easy(60), long(100)];
  const easyPlan = (athlete: Partial<AthleteCard>) => {
    const plan = riders(
      Array.from({ length: 10 }, () => easyWeek),
      athlete,
    );
    return ["hard-session-types", "phases-differ", "enough-hard-work", "tests-often-enough"].map(
      (id) => resultOf(id, plan),
    );
  };
  const NOT_APPLICABLE = Array.from({ length: 4 }, () => "not-applicable");
  const groupRide = (weekday: 3 | 6) =>
    ({ kind: "group-ride", weekday, minutes: 120, effort: "hard" }) as const;

  it.each<[string, Partial<AthleteCard>]>([
    ["no hard session a week", { maxHardSessionsPerWeek: 0 }],
    ["one a week, which is the group ride", { maxHardSessionsPerWeek: 1, rules: [groupRide(6)] }],
    [
      "a hard group ride between the only two ride days",
      {
        rideDays: { kind: "chosen", weekdays: [TUESDAY, THURSDAY] },
        rules: [groupRide(3)],
      },
    ],
    [
      "no hard riding at any time",
      { rules: [{ kind: "dates-without-hard", from: null, to: null }] },
    ],
  ])("is not asked for key sessions or tests: %s", (_name, athlete) => {
    expect(easyPlan(athlete)).toEqual(NOT_APPLICABLE);
  });
});
