import { describe, expect, it } from "vitest";
import { THURSDAY, type WrittenRide } from "../plans/written-plan.js";
import { easy, intervals, long, resultOf, riders } from "./run-check.js";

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
});
