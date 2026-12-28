import { describe, expect, it } from "vitest";
import { inWeeks, onWeekday, withRide } from "../faults/fault.js";
import { THURSDAY, TUESDAY } from "../plans/written-plan.js";
import { TWELVE_WEEK_EXAMPLE } from "../plans/twelve-week-example.js";
import type { WrittenRide } from "../plans/written-plan.js";
import { easy, intervals, long, resultOf, riders } from "./run-check.js";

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
