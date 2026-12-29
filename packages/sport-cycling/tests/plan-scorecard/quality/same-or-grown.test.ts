import { describe, expect, it } from "vitest";
import { ftpTest } from "../faults/proving-plan.js";
import { keyRide, THURSDAY, TUESDAY, type WrittenRide } from "../plans/written-plan.js";
import { easy, intervals, long, NO_STEPS, resultOf, riders } from "./run-check.js";

const REST = [easy(50), long(70)];

const inTurn = (id: string, ...weeks: readonly (readonly WrittenRide[])[]) =>
  resultOf(id, riders(weeks.map((rides) => (rides === REST ? REST : [...rides, long(120)]))));

const progressOf = (...weeks: readonly (readonly WrittenRide[])[]) =>
  inTurn("key-sessions-progress", ...weeks);

describe("sessions with equal hard minutes", () => {
  it("grow when their intervals get longer, and are then no copy", () => {
    const short = [intervals(6, 6, 91)];
    const longer = [intervals(3, 12, 91)];
    expect(progressOf(short, longer)).toBe("pass");
    expect(progressOf(longer, short)).toBe("fail 2");
    expect(inTurn("weeks-not-copied", short, longer)).toBe("pass");
    expect(inTurn("weeks-not-copied", short, short)).toBe("fail 2");
  });
});

describe("more power", () => {
  it("is growth only with no fewer minutes", () => {
    expect(progressOf([intervals(3, 12, 90)], [intervals(3, 12, 93)])).toBe("pass");
    expect(progressOf([intervals(3, 12, 90)], [intervals(2, 12, 93)])).toBe("fail 2");
  });
});

describe("sessions that are matched one to one", () => {
  it("do not grow when the smaller of two drops out", () => {
    const smaller = intervals(2, 10, 91, THURSDAY);
    expect(progressOf([intervals(3, 12, 91), smaller], [intervals(3, 12, 91)])).toBe("fail 2");
  });

  it("are matched with the same session first, whatever their size", () => {
    const first = [intervals(4, 10, 91), intervals(3, 13, 91, THURSDAY)];
    const last = [intervals(4, 10, 91), intervals(3, 13.5, 91, THURSDAY)];
    expect(progressOf(first, last)).toBe("fail 2");
  });
});

describe("two kinds of sessions with nearly the same power", () => {
  it("are not the same session, so each is matched with its own kind", () => {
    const first = [intervals(3, 12, 95), intervals(3, 12, 94, THURSDAY)];
    const last = [intervals(3, 14, 92), intervals(3, 12, 94, THURSDAY)];
    expect(progressOf(first, last)).toBe("fail 2");
  });
});

describe("sessions of other sizes", () => {
  const small = intervals(2, 12, 91);
  const big = intervals(3, 15, 91, THURSDAY);

  it("are matched from the biggest to the smallest, whatever their day", () => {
    expect(progressOf([intervals(3, 12, 91)], [small, big])).toBe("pass");
    expect(progressOf([small, big], [intervals(3, 12, 91)])).toBe("fail 2");
  });

  it("are matched with their own kind before another one", () => {
    const first = [intervals(3, 10, 96), intervals(7, 4, 112, THURSDAY)];
    const last = [intervals(2, 10, 96), intervals(7, 4, 109, THURSDAY)];
    expect(progressOf(first, last)).toBe("fail 2");
  });
});

describe("a hard ride that is no key session", () => {
  const testAfter = (warmUp: number): WrittenRide => {
    const { name, steps } = ftpTest(THURSDAY);
    return keyRide(THURSDAY, name, steps ?? [], { warmUp, coolDown: 10 }, "fitness-test");
  };

  it("is the same only when it is as long", () => {
    const week = (warmUp: number) => [intervals(3, 12, 91), testAfter(warmUp)];
    expect(inTurn("weeks-not-copied", week(10), week(10))).toBe("fail 2");
    expect(inTurn("weeks-not-copied", week(10), week(40))).toBe("pass");
  });
});

describe("work of the first block that comes back in the third", () => {
  it("is not new, although the second block did something else", () => {
    const [sweetSpot, vo2max] = [[intervals(3, 12, 91)], [intervals(5, 4, 110)]];
    const id = "later-blocks-bring-new-work";
    expect(inTurn(id, sweetSpot, REST, vo2max, REST, sweetSpot)).toBe("fail 5");
    expect(inTurn(id, sweetSpot, REST, vo2max, REST, [intervals(3, 15, 91)])).toBe("pass");
  });

  it("may have been in an earlier block whose hard ride has no steps", () => {
    const unknown = [{ ...intervals(3, 12, 91), steps: null }];
    expect(inTurn("later-blocks-bring-new-work", unknown, REST, [intervals(3, 15, 91)])).toBe(
      NO_STEPS,
    );
  });
});

describe("anaerobic sessions", () => {
  it("need a day between them, as VO2max sessions do", () => {
    const sprints = (weekday: 2 | 3 | 4) => intervals(10, 1, 130, weekday, 3);
    expect(inTurn("hardest-days-apart", [sprints(TUESDAY), sprints(3)])).toBe("fail 1");
    expect(inTurn("hardest-days-apart", [sprints(TUESDAY), sprints(THURSDAY)])).toBe("pass");
  });
});
