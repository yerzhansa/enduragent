import { describe, expect, it } from "vitest";
import { inWeeks, onWeekday, withRide } from "../faults/fault.js";
import { easyRide, THURSDAY, TUESDAY } from "../plans/written-plan.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
import type { WrittenRide } from "../plans/written-plan.js";
import { daysOff, easy, intervals, long, resultOf, riders, runCheck } from "./run-check.js";

const blockOf = (...weeks: readonly (readonly WrittenRide[])[]) =>
  riders(weeks.map((rides, index) => [...rides, easy(60), long(120 + 10 * index)]));

const progressIn = (...weeks: readonly (readonly WrittenRide[])[]) =>
  resultOf("key-sessions-progress", blockOf(...weeks));

describe("a block whose key sessions grow", () => {
  it("may hold one of two threshold rides at the same dose", () => {
    const held = inWeeks(
      [5, 6, 7],
      (week) => withRide(week, intervals(2, 20, 97), onWeekday(TUESDAY)),
      TWELVE_WEEK_EXAMPLE.plan,
    );
    expect(
      resultOf("key-sessions-progress", { plan: held, athlete: TWELVE_WEEK_EXAMPLE.athlete }),
    ).toBe("pass");
  });

  it("may add a second ride of the same kind that grows next to one that stays", () => {
    const stays = intervals(3, 15, 91);
    expect(
      progressIn(
        [stays, intervals(2, 12, 91, THURSDAY)],
        [stays, intervals(2, 15, 91, THURSDAY)],
        [stays, intervals(3, 12, 91, THURSDAY)],
      ),
    ).toBe("pass");
  });

  it.each([
    [
      "3 x 12 at 93, then 3 x 15 at 96",
      [
        [3, 12, 93],
        [3, 15, 96],
      ],
    ],
    [
      "3 x 12 at 90, 92 and 95",
      [
        [3, 12, 90],
        [3, 12, 92],
        [3, 12, 95],
      ],
    ],
    [
      "3 x 12 at 92, then 96",
      [
        [3, 12, 92],
        [3, 12, 96],
      ],
    ],
    [
      "4 x 6 at 103, 105 and 107",
      [
        [4, 6, 103],
        [4, 6, 105],
        [4, 6, 107],
      ],
    ],
    [
      "4 x 8 at 104, 106 and 108",
      [
        [4, 8, 104],
        [4, 8, 106],
        [4, 8, 108],
      ],
    ],
    [
      "4 x 8 at 92, 94 and 96",
      [
        [4, 8, 92],
        [4, 8, 94],
        [4, 8, 96],
      ],
    ],
    [
      "3 x 15 at 85, 87 and 89",
      [
        [3, 15, 85],
        [3, 15, 87],
        [3, 15, 89],
      ],
    ],
  ] as const)("counts power that rises over the edge of a kind: %s", (_name, weeks) => {
    expect(
      progressIn(...weeks.map(([count, minutes, percent]) => [intervals(count, minutes, percent)])),
    ).toBe("pass");
  });
});

describe("a block whose key sessions do not grow", () => {
  const sweetSpot = intervals(3, 12, 91);
  const vo2max = intervals(5, 4, 110);

  it.each<[string, readonly (readonly WrittenRide[])[], string]>([
    [
      "two kinds in each of three identical weeks",
      [1, 2, 3].map(() => [intervals(2, 20, 96), intervals(4, 6, 104, THURSDAY)]),
      "fail 3",
    ],
    [
      "two sizes of one kind that both stay",
      [1, 2, 3].map(() => [intervals(3, 15, 91), intervals(2, 12, 91, THURSDAY)]),
      "fail 3",
    ],
    [
      "two sizes of one kind that change days",
      [
        [intervals(3, 15, 91), intervals(2, 12, 91, THURSDAY)],
        [intervals(2, 12, 91), intervals(3, 15, 91, THURSDAY)],
      ],
      "fail 2",
    ],
    ["two kinds in turn, back at the first", [[sweetSpot], [vo2max], [sweetSpot]], "fail 3"],
    ["less power in the same minutes", [[intervals(3, 12, 96)], [intervals(3, 12, 91)]], "fail 2"],
    ["more minutes of an easier kind", [[intervals(4, 5, 112)], [intervals(3, 15, 85)]], "fail 2"],
    [
      "a big ride that loses minutes next to a small one that loses power",
      [
        [intervals(3, 15, 88), intervals(2, 12, 93, THURSDAY)],
        [intervals(2, 12, 88), intervals(4, 10, 93, THURSDAY)],
      ],
      "fail 2",
    ],
    [
      "three kinds in turn that all come back the same",
      [1, 2].flatMap(() => [
        [intervals(8, 4, 110)],
        [intervals(2, 10, 90)],
        [intervals(2, 12, 97)],
      ]),
      "fail 6",
    ],
  ])("fails: %s", (_name, weeks, result) => {
    expect(progressIn(...weeks)).toBe(result);
  });

  it("may turn between two kinds when only one comes back bigger", () => {
    expect(progressIn([sweetSpot], [vo2max], [sweetSpot], [intervals(6, 4, 110)])).toBe("pass");
  });

  it("may turn between two kinds when each comes back bigger", () => {
    expect(progressIn([sweetSpot], [vo2max], [intervals(3, 14, 91)], [intervals(6, 4, 110)])).toBe(
      "pass",
    );
  });
});

describe("a block in which only one week has a place for a key session", () => {
  const inOneWeek = (last: number) =>
    resultOf(
      "key-sessions-progress",
      riders(
        [10, last].map((minutes) => [intervals(3, minutes, 91), easy(60), long(120)]),
        { rules: [daysOff("1999-01-04", "1999-01-10")] },
      ),
    );

  it("does not have to grow, but may", () => {
    expect([inOneWeek(10), inOneWeek(12)]).toEqual(["not-applicable", "pass"]);
  });
});

describe("a block where the key sessions start late", () => {
  const keyWeek = (minutes: number) => [intervals(2, minutes, 91), easy(60), long(110)];
  const easyWeek = (minutes: number) => [easyRide(TUESDAY, 60), easy(60), long(minutes)];
  const block = (...weeks: readonly (readonly WrittenRide[])[]) =>
    resultOf("key-sessions-progress", riders(weeks));

  it("is not judged when only its last week has one, because nothing can have grown yet", () => {
    expect(block(easyWeek(100), easyWeek(105), keyWeek(10))).toBe("not-applicable");
    expect(block(easyWeek(100), keyWeek(10), keyWeek(12))).toBe("pass");
  });

  it("is judged from its first key session on", () => {
    const plan = riders([easyWeek(100), keyWeek(10), keyWeek(10)]);
    expect(runCheck("key-sessions-progress", plan)).toMatchObject({
      violations: [{ place: { week: 3 }, problem: expect.stringContaining("since week 2") }],
    });
  });

  it("fails when it loses its key session", () => {
    expect(block(keyWeek(10), easyWeek(110), easyWeek(120))).toBe("fail 3");
    expect(block(easyWeek(100), keyWeek(10), easyWeek(120))).toBe("fail 3");
  });
});
