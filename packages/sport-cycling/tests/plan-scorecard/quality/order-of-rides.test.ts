import { describe, expect, it } from "vitest";
import { inOtherOrder } from "../faults/harmless-edits.js";
import { inWeeks, onWeekday, planned, withRide } from "../faults/fault.js";
import { easyRide, SATURDAY, SUNDAY, THURSDAY, type WrittenPlan } from "../plans/written-plan.js";
import { intervals, long, riders, runCheck } from "./run-check.js";

function outcomesInBothOrders(id: string, written: WrittenPlan) {
  const [asWritten, turnedAround] = [written, inOtherOrder(written)].map((each) =>
    runCheck(id, each),
  );
  expect(turnedAround).toEqual(asWritten);
  return asWritten;
}

describe("the order of the rides in a week decides nothing", () => {
  it("when two kinds of key session have the same minutes in the first third", () => {
    const weekWith = (sweetSpot: number, vo2max: number) => [
      intervals(1, sweetSpot, 90),
      intervals(1, vo2max, 110, THURSDAY),
      long(150),
    ];
    const plan = riders([
      ...Array.from({ length: 6 }, () => weekWith(20, 20)),
      ...Array.from({ length: 3 }, () => weekWith(10, 30)),
    ]);
    expect(outcomesInBothOrders("phases-differ", plan).result).toBe("fail");
  });

  it("when a week repeats the two hard rides of the week before on each other's day", () => {
    const [sweetSpot, vo2max] = [intervals(3, 12, 91), intervals(5, 4, 110, THURSDAY)];
    const copy = (vo2maxMinutes: number) =>
      riders([
        [sweetSpot, vo2max, long(150)],
        [intervals(5, vo2maxMinutes, 110), { ...sweetSpot, weekday: THURSDAY }, long(150)],
      ]);
    expect(outcomesInBothOrders("weeks-not-copied", copy(4)).result).toBe("fail");
    expect(outcomesInBothOrders("weeks-not-copied", copy(5)).result).toBe("pass");
  });

  it("when the two longest rides of a week are equal, and only the later one is in time", () => {
    const longSaturday = (week: number) =>
      planned(
        inWeeks([week], (each) =>
          withRide(
            withRide(each, easyRide(SATURDAY, 210), onWeekday(SATURDAY)),
            easyRide(SUNDAY, 210),
            onWeekday(SUNDAY),
          ),
        ),
      );
    expect(outcomesInBothOrders("long-ride-peak", longSaturday(9)).result).toBe("pass");
    expect(outcomesInBothOrders("long-ride-peak", longSaturday(7)).result).toBe("fail");
  });
});
