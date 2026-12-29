import { describe, expect, it } from "vitest";
import type { AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { PROVISIONAL_THRESHOLDS } from "../../../src/plan-scorecard/thresholds/index.js";
import { ftpTest } from "../faults/proving-plan.js";
import {
  at,
  easyRide,
  effort,
  keyRide,
  SATURDAY,
  sets,
  THURSDAY,
  TUESDAY,
  type WrittenRide,
} from "../plans/written-plan.js";
import { easy, groupRideRule, intervals, long, resultOf, riders, runCheck } from "./run-check.js";

const SWEET_SPOT_AND_VO2MAX = [intervals(2, 15, 90), intervals(4, 3, 112, THURSDAY)];
const REST = [easy(50), long(70)];

describe("a week that comes back in a later block", () => {
  it("is a copy, also when the weeks between are different", () => {
    const again = [...SWEET_SPOT_AND_VO2MAX, easy(60), long(90)];
    const other = (count: number): readonly WrittenRide[] => [
      intervals(count, 10, 97),
      easy(60),
      long(100),
    ];
    const plan = riders([again, other(3), REST, again, other(4), REST, again, other(5), REST]);
    expect(resultOf("weeks-not-copied", plan)).toBe("fail 4 7");
  });

  it("is a copy in each block of a plan that repeats its first two weeks", () => {
    const first = [...SWEET_SPOT_AND_VO2MAX, easy(60), long(90)];
    const second = [intervals(3, 12, 90), intervals(5, 3, 112, THURSDAY), easy(60), long(105)];
    const third = [intervals(3, 15, 90), intervals(6, 3, 112, THURSDAY), easy(60), long(120)];
    const plan = riders([first, second, third, REST, first, second, REST, first, second, REST]);
    expect(resultOf("weeks-not-copied", plan)).toBe("fail 5 6 8 9");
  });
});

describe("key sessions that come back in a later block", () => {
  const [sweetSpot, vo2max] = SWEET_SPOT_AND_VO2MAX;
  const firstBlock = [[...SWEET_SPOT_AND_VO2MAX, easy(60), long(90)], REST];
  const nextWeek = (...week: readonly WrittenRide[]) =>
    resultOf("weeks-not-copied", riders([...firstBlock, week]));

  it("are a repeat, whatever the easy riding does", () => {
    expect(nextWeek(sweetSpot, vo2max, easy(66), long(99))).toBe("fail 3");
    expect(nextWeek(sweetSpot, vo2max, easy(90), long(150))).toBe("fail 3");
    expect(nextWeek(sweetSpot, vo2max, long(75))).toBe("fail 3");
  });

  it("are a repeat, also when one of them is left out or a test is added", () => {
    expect(nextWeek(sweetSpot, easy(80), long(120))).toBe("fail 3");
    expect(nextWeek(sweetSpot, ftpTest(THURSDAY), easy(80), long(120))).toBe("fail 3");
  });

  it("are no repeat when one of them is new", () => {
    expect(nextWeek(sweetSpot, intervals(5, 3, 112, THURSDAY), easy(60), long(90))).toBe("pass");
    expect(nextWeek(sweetSpot, intervals(2, 15, 90, THURSDAY), easy(60), long(90))).toBe("pass");
  });

  it("are no repeat when they come from two different weeks", () => {
    const apart = [[sweetSpot, easy(60), long(90)], [vo2max, easy(60), long(110)], REST];
    const plan = riders([...apart, [sweetSpot, vo2max, easy(60), long(100)]]);
    expect(resultOf("weeks-not-copied", plan)).toBe("pass");
  });

  it("do not stop growing inside a block when only the easy riding grows", () => {
    const plan = riders([
      [sweetSpot, long(90)],
      [sweetSpot, long(100)],
    ]);
    expect(resultOf("weeks-not-copied", plan)).toBe("pass");
  });
});

describe("a week of the same block with other hard work", () => {
  const [sweetSpot, vo2max] = SWEET_SPOT_AND_VO2MAX;
  const next = (first: readonly WrittenRide[], second: readonly WrittenRide[]) =>
    resultOf(
      "weeks-not-copied",
      riders([first, second].map((hard) => [...hard, easy(60), long(90)])),
    );

  it("is no copy when a hard ride is added or left out", () => {
    expect(next([sweetSpot], [sweetSpot, vo2max])).toBe("pass");
    expect(next([sweetSpot, vo2max], [sweetSpot])).toBe("pass");
  });

  it("is no copy when the power moves by more than 2 points, up or down", () => {
    expect(next([intervals(3, 12, 93)], [intervals(3, 12, 89)])).toBe("pass");
    expect(next([intervals(3, 12, 89)], [intervals(3, 12, 93)])).toBe("pass");
    expect(next([intervals(3, 12, 91)], [intervals(3, 12, 89)])).toBe("fail 2");
  });
});

describe("weeks of later blocks without a planned key session", () => {
  const again = (week: readonly WrittenRide[], rules: readonly AthleteRule[] = []) => {
    const more = week.map((ride) => (ride.name === "Long ride" ? long(120) : ride));
    return resultOf("weeks-not-copied", riders([week, REST, more], { rules }));
  };

  it("are not compared when all of their rides are easy", () => {
    expect(again([easy(80), long(110)])).toBe("not-applicable");
  });

  it("are not compared when the only hard ride is a fitness test", () => {
    expect(again([ftpTest(TUESDAY), easy(60), long(100)])).toBe("not-applicable");
  });

  it("are not compared when the only hard ride is an own group ride", () => {
    const club = { ...intervals(3, 12, 91, SATURDAY), role: "group-ride" } as const;
    const rules = [groupRideRule(SATURDAY, 120, "hard")];
    expect(again([easyRide(TUESDAY, 60), club, long(100)], rules)).toBe("not-applicable");
  });
});

describe("steady intervals whose power crosses the line between two types", () => {
  const weekAt = (key: WrittenRide): readonly WrittenRide[] => [key, easy(60), long(100)];
  const inTheNextBlock = (first: WrittenRide, again: WrittenRide) => {
    const plan = riders([weekAt(first), REST, weekAt(again)]);
    return ["weeks-not-copied", "later-blocks-bring-new-work"].map((id) => resultOf(id, plan));
  };
  const inTheSameBlock = (first: WrittenRide, again: WrittenRide) =>
    resultOf("weeks-not-copied", riders([weekAt(first), weekAt(again)]));
  const inThreeSets = (...efforts: Readonly<Parameters<typeof effort>>[]): WrittenRide =>
    keyRide(
      TUESDAY,
      "3 sets",
      sets(
        3,
        efforts.map(([minutes, target]) => effort(minutes, target)),
        4,
      ),
      { warmUp: 15, coolDown: 10 },
    );
  const startingWith = (warmUp: WrittenRide["steps"], ride: WrittenRide): WrittenRide => {
    const steps = [...(warmUp ?? []), ...(ride.steps?.slice(1) ?? [])];
    return { ...ride, steps, minutes: steps.reduce((sum, { minutes }) => sum + minutes, 0) };
  };
  const OVER_UNDERS = inThreeSets(
    ...Array.from(
      { length: 3 },
      () =>
        [
          [2, at(95)],
          [2, at(105)],
        ] as const,
    ).flat(),
  );
  const REPEATED = ["fail 3", "fail 3"];
  const NEW = ["pass", "pass"];

  it.each([
    [94, 95],
    [95, 94],
    [87, 88],
    [105, 106],
    [94, 96],
  ])("are the same session at %i and at %i percent", (first, again) => {
    const [before, after] = [intervals(3, 12, first), intervals(3, 12, again)];
    expect(inTheNextBlock(before, after)).toEqual(REPEATED);
    expect(inTheSameBlock(before, after)).toBe("fail 2");
  });

  it.each([
    [94, 97],
    [91, 95],
    [104, 107],
  ])("are a new session at %i and then at %i percent", (first, again) => {
    const [before, after] = [intervals(3, 12, first), intervals(3, 12, again)];
    expect(inTheNextBlock(before, after)).toEqual(NEW);
    expect(inTheSameBlock(before, after)).toBe("pass");
  });

  const RAMP_TO_80: WrittenRide["steps"] = [
    { minutes: 15, target: { kind: "ramp", from: 50, to: 80 } },
  ];
  const PRIMER = [effort(15, at(60)), effort(1, at(110)), effort(3, at(50))];

  describe.each([
    ["a warm-up ramp to 80 percent", RAMP_TO_80],
    ["a primer of one minute at 110 percent", PRIMER],
  ])("after %s", (_name, warmUp) => {
    const after = (percent: number) => startingWith(warmUp, intervals(3, 12, percent));

    it.each([
      [94, 95],
      [95, 94],
      [87, 88],
      [105, 106],
      [94, 96],
    ])("are still the same session at %i and at %i percent", (first, again) => {
      expect(inTheNextBlock(after(first), after(again))).toEqual(REPEATED);
      expect(inTheSameBlock(after(first), after(again))).toBe("fail 2");
    });

    it.each([
      [94, 97],
      [104, 107],
    ])("are still a new session at %i and then at %i percent", (first, again) => {
      expect(inTheNextBlock(after(first), after(again))).toEqual(NEW);
      expect(inTheSameBlock(after(first), after(again))).toBe("pass");
    });

    it("are still another session than over-unders", () => {
      const overUnders = startingWith(warmUp, OVER_UNDERS);
      expect(inTheNextBlock(after(100), overUnders)).toEqual(NEW);
      expect(inTheNextBlock(overUnders, after(100))).toEqual(NEW);
    });
  });

  it("are another session than over-unders with the same mean power", () => {
    expect(inTheNextBlock(intervals(3, 12, 100), OVER_UNDERS)).toEqual(NEW);
    expect(inTheNextBlock(OVER_UNDERS, intervals(3, 12, 100))).toEqual(NEW);
  });

  it("are another session than over-unders that are mostly under", () => {
    const mostlyUnder = inThreeSets([4, at(95)], [1, at(105)], [4, at(95)], [1, at(105)]);
    expect(inTheNextBlock(intervals(3, 10, 97), mostlyUnder)).toEqual(NEW);
    expect(inTheNextBlock(mostlyUnder, intervals(3, 10, 97))).toEqual(NEW);
  });

  it("are another session than intervals at two powers with the same mean", () => {
    const twoPowers = inThreeSets([7, at(92)], [5, at(98)]);
    expect(inTheNextBlock(twoPowers, intervals(3, 12, 95))).toEqual(NEW);
  });

  it("are another session than intervals whose power rises", () => {
    const rising = (from: number, to: number) => inThreeSets([12, { kind: "ramp", from, to }]);
    expect(inTheNextBlock(rising(90, 97), intervals(3, 12, 95))).toEqual(NEW);
    expect(inTheNextBlock(intervals(3, 12, 94), rising(92, 99))).toEqual(NEW);
  });

  it("are not the only work that can come back: over-unders and rising power can too", () => {
    const rising = (from: number, to: number) => inThreeSets([12, { kind: "ramp", from, to }]);
    for (const ride of [OVER_UNDERS, rising(90, 97)]) {
      expect(inTheNextBlock(ride, ride)).toEqual(REPEATED);
      expect(inTheSameBlock(ride, ride)).toBe("fail 2");
    }
    expect(inTheNextBlock(rising(82, 88), rising(82, 94))).toEqual(NEW);
    expect(inTheNextBlock(rising(82, 94), rising(88, 94))).toEqual(NEW);
  });

  it("are another session than sprints of the same length", () => {
    const { value } = PROVISIONAL_THRESHOLDS.intensity.allOutPercent;
    const sprints = inThreeSets([5, { kind: "all-out" }]);
    expect(inTheNextBlock(intervals(3, 5, value), sprints)).toEqual(NEW);
  });
});

describe("a fitness test at a steady power", () => {
  const fiveMinutes = keyRide(
    THURSDAY,
    "5-minute test",
    [effort(5, at(112)), effort(10, at(50)), effort(5, at(112))],
    { warmUp: 20, coolDown: 15 },
    "fitness-test",
  );
  const week = (...key: readonly WrittenRide[]) => [...key, easy(60), long(100)];

  it("is no key session, so a later block may repeat it", () => {
    const repeated = riders([week(fiveMinutes), REST, week(fiveMinutes)]);
    expect(resultOf("weeks-not-copied", repeated)).toBe("not-applicable");
    expect(resultOf("later-blocks-bring-new-work", repeated)).toBe("not-applicable");
  });

  it("does not hide key sessions that come back", () => {
    const repeated = riders([
      week(intervals(3, 12, 91)),
      REST,
      week(intervals(3, 12, 91), fiveMinutes),
    ]);
    expect(resultOf("weeks-not-copied", repeated)).toBe("fail 3");
    expect(resultOf("later-blocks-bring-new-work", repeated)).toBe("fail 3");
  });
});

describe("the number of weeks that copy the week before them", () => {
  it("leaves out copies of an older week and of a week in an earlier block", () => {
    const week = (minutes: number) => [intervals(3, 12, 90), easy(60), long(minutes)];
    const copies = (...minutes: readonly number[]) =>
      runCheck("weeks-not-copied", riders(minutes.map((each) => (each === 0 ? REST : week(each)))));
    expect(copies(100, 100, 100)).toMatchObject({
      measures: { neighbours: 2, copiesOfTheWeekBefore: 2, comparedWithEarlierBlocks: 0 },
    });
    expect(copies(100, 120, 100)).toMatchObject({
      result: "fail",
      measures: { copiesOfTheWeekBefore: 0 },
    });
    expect(copies(200, 0, 200)).toMatchObject({
      result: "fail",
      measures: {
        neighbours: 0,
        copiesOfTheWeekBefore: 0,
        comparedWithEarlierBlocks: 1,
        repeatsOfEarlierBlocks: 1,
      },
    });
  });
});

describe("easy minutes that move from one ride to another", () => {
  const weekWith = (shorter: number, longer: number) => [
    intervals(2, 8, 97),
    easy(shorter),
    long(longer),
  ];

  it.each([
    [42, 63],
    [43, 62],
  ])("do not hide a copy: 45 and 60, then %i and %i", (shorter, longer) => {
    const plan = riders([weekWith(45, 60), weekWith(shorter, longer)]);
    expect(resultOf("weeks-not-copied", plan)).toBe("fail 2");
  });

  it("are growth from 4 minutes and 5 percent, in one of the rides or in all", () => {
    expect(resultOf("weeks-not-copied", riders([weekWith(40, 60), weekWith(40, 64)]))).toBe("pass");
    expect(resultOf("weeks-not-copied", riders([weekWith(60, 100), weekWith(60, 104)]))).toBe(
      "fail 2",
    );
  });
});

describe("work that is new in a later block", () => {
  const sweetSpot = (percent: number, rest: number) => [
    intervals(3, 12, percent, TUESDAY, rest),
    easy(60),
    long(100),
  ];
  const twoLong = (rest: number) => [intervals(2, 20, 91, TUESDAY, rest), easy(60), long(100)];
  const twice = (first: readonly WrittenRide[], again: readonly WrittenRide[]) =>
    resultOf("weeks-not-copied", riders([first, REST, again]));
  const startingAfter = (easyMinutes: number): readonly WrittenRide[] => [
    {
      ...intervals(1, 40, 91),
      minutes: 90,
      steps: [effort(easyMinutes, at(65)), effort(40, at(91)), effort(50 - easyMinutes, at(65))],
    },
    easy(60),
    long(100),
  ];

  it("has more power, shorter rests or a later place in the ride", () => {
    expect(twice(sweetSpot(90, 6), sweetSpot(93, 6))).toBe("pass");
    expect(twice(sweetSpot(90, 6), sweetSpot(90, 3))).toBe("pass");
    expect(twice(startingAfter(10), startingAfter(40))).toBe("pass");
    expect(twice(twoLong(6), twoLong(3))).toBe("pass");
  });

  it("does not have a little more power, longer rests or an earlier place", () => {
    expect(twice(sweetSpot(90, 6), sweetSpot(92, 6))).toBe("fail 3");
    expect(twice(sweetSpot(90, 3), sweetSpot(90, 6))).toBe("fail 3");
    expect(twice(startingAfter(40), startingAfter(10))).toBe("fail 3");
  });

  it("is not made by less easy riding before and after the intervals", () => {
    const work = sets(3, [effort(12, at(90))], 6);
    const around = (minutes: number) => [
      keyRide(TUESDAY, "3 x 12", work, { warmUp: minutes, coolDown: minutes }),
      easy(60),
      long(100),
    ];
    expect(twice(around(25), around(10))).toBe("fail 3");
  });

  it("is not made by shorter rests inside a block", () => {
    const plan = riders([sweetSpot(90, 6), sweetSpot(90, 3)]);
    expect(resultOf("weeks-not-copied", plan)).toBe("fail 2");
  });

  it("is not asked of weeks without a key session", () => {
    const lightWeek = [easy(40), long(60)];
    const plan = riders([[easy(60), long(100)], lightWeek, [easy(60), long(100)]]);
    expect(resultOf("weeks-not-copied", plan)).toBe("not-applicable");
    expect(resultOf("weeks-not-copied", riders([[long(100)], [long(100)]]))).toBe("fail 2");
  });
});
