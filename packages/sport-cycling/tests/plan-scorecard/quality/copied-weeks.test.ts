import { describe, expect, it } from "vitest";
import { at, effort, THURSDAY, TUESDAY, type WrittenRide } from "../plans/written-plan.js";
import { easy, intervals, long, resultOf, riders, runCheck } from "./run-check.js";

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

describe("the number of weeks that copy the week before them", () => {
  it("leaves out copies of an older week and of a week in an earlier block", () => {
    const week = (minutes: number) => [intervals(3, 12, 90), easy(60), long(minutes)];
    const copies = (...minutes: readonly number[]) =>
      runCheck("weeks-not-copied", riders(minutes.map((each) => (each === 0 ? REST : week(each)))));
    expect(copies(100, 100, 100)).toMatchObject({ measures: { copiesOfTheWeekBefore: 2 } });
    expect(copies(100, 120, 100)).toMatchObject({
      result: "fail",
      measures: { copiesOfTheWeekBefore: 0 },
    });
    expect(copies(200, 0, 200)).toMatchObject({
      result: "fail",
      measures: { copiesOfTheWeekBefore: 0 },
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
  });

  it("does not have a little more power, longer rests or an earlier place", () => {
    expect(twice(sweetSpot(90, 6), sweetSpot(92, 6))).toBe("fail 3");
    expect(twice(sweetSpot(90, 3), sweetSpot(90, 6))).toBe("fail 3");
    expect(twice(startingAfter(40), startingAfter(10))).toBe("fail 3");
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
