import { describe, expect, it } from "vitest";
import type { PlanSession } from "../../../src/plan-scorecard/plan.js";
import { inSessions, inWeeks, isTest, planned, withRide } from "../faults/fault.js";
import { ftpTest } from "../faults/proving-plan.js";
import {
  easyRide,
  eventRide,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  type WrittenPlan,
  type WrittenRide,
} from "../plans/written-plan.js";
import { easy, intervals, long, NO_LOAD, NO_STEPS, resultOf, riders } from "./run-check.js";

const NO_DAY = "missing: the day of each ride";
const VO2MAX = intervals(5, 4, 112);

const withoutADay = (
  { plan, athlete }: WrittenPlan,
  weeks: readonly number[],
  isIt: (session: PlanSession) => boolean = () => true,
): WrittenPlan => ({
  plan: inSessions(
    weeks,
    (session) => (isIt(session) ? { ...session, date: null } : session),
    plan,
  ),
  athlete,
});

describe("one ride of unknown effort", () => {
  const unknown: WrittenRide = { ...easyRide(WEDNESDAY, 60), steps: null };

  it("may be one hard ride too many, so the number of hard rides is not known", () => {
    const missing = "missing: the effort of a ride without steps";
    expect(resultOf("hard-days-a-week", riders([[VO2MAX, long(90)]]))).toBe("pass");
    expect(resultOf("hard-days-a-week", riders([[VO2MAX, unknown, long(90)]]))).toBe(missing);
    expect(resultOf("hard-days-a-week", riders([[unknown, long(90)]]))).toBe(missing);
  });
});

describe("a fitness test without a day", () => {
  const testInWeek = (week: number, eventDate: string) => {
    const plan = inWeeks([week], (each) => withRide(each, ftpTest(TUESDAY)));
    const written = planned(plan, { goal: { kind: "event", date: eventDate } });
    return resultOf("no-test-before-event", withoutADay(written, [week], isTest));
  };

  it("may be too close to the event when only some days of its week are", () => {
    expect(testInWeek(11, "1999-03-25")).toBe(NO_DAY);
    expect(testInWeek(11, "1999-03-28")).toBe(NO_DAY);
  });

  it("is far enough when each day of its week is, and too close when none is", () => {
    expect(testInWeek(10, "1999-03-24")).toBe("pass");
    expect(testInWeek(11, "1999-03-24")).toBe("fail 11");
  });
});

describe("VO2max rides without a day", () => {
  const isVo2max = ({ name }: PlanSession) => name.startsWith("5 x 4");
  const apart = riders([
    [VO2MAX, long(90)],
    [VO2MAX, long(100)],
  ]);

  it("may be too close when one of them has no day", () => {
    expect(resultOf("hardest-days-apart", apart)).toBe("pass");
    expect(resultOf("hardest-days-apart", withoutADay(apart, [2], isVo2max))).toBe(NO_DAY);
  });

  it("cannot be too close when there is only one", () => {
    const one = riders([[VO2MAX, long(90)], [long(100)]]);
    expect(resultOf("hardest-days-apart", withoutADay(one, [1], isVo2max))).toBe("not-applicable");
  });
});

describe("a week with a ride whose day or load is not known", () => {
  const RIDE_DAYS = [1, TUESDAY, WEDNESDAY, THURSDAY, SATURDAY, SUNDAY] as const;
  const sixTheSame = RIDE_DAYS.map((day) => easyRide(day, 60));
  const isOnTuesday = ({ id }: PlanSession) => id.endsWith(`day-${TUESDAY}`);
  const plan = riders([[VO2MAX, long(150)], sixTheSame]);

  it("may have days that are alike, although the other week is clear", () => {
    const noSteps = inSessions(
      [2],
      (session) => (isOnTuesday(session) ? { ...session, steps: null } : session),
      plan.plan,
    );
    expect(resultOf("days-not-alike", plan)).toBe("fail 2");
    expect(resultOf("days-not-alike", withoutADay(plan, [2], isOnTuesday))).toBe(NO_DAY);
    expect(resultOf("days-not-alike", { ...plan, plan: noSteps })).toBe(NO_LOAD);
  });
});

describe("a ride of unknown effort in one of the weeks that are compared", () => {
  const unknown: WrittenRide = { ...easyRide(TUESDAY, 60), steps: null };
  const REST = [easy(50), long(70)];
  const threshold = [intervals(3, 12, 97), long(100)];
  const copiesIn = (...weeks: readonly (readonly WrittenRide[])[]) =>
    resultOf("weeks-not-copied", riders(weeks));
  const newWorkIn = (...weeks: readonly (readonly WrittenRide[])[]) =>
    resultOf("later-blocks-bring-new-work", riders(weeks));

  it("may make a copy when it is in the later week, or in the week that may be copied", () => {
    expect(copiesIn([long(100)], [long(100), unknown])).toBe(NO_STEPS);
    expect(copiesIn([VO2MAX, long(100)], [unknown, long(200)], [VO2MAX, long(200)])).toBe(NO_STEPS);
  });

  it("may repeat a key session of an earlier block, or be the ride that is repeated", () => {
    expect(copiesIn(threshold, REST, [unknown, long(100)])).toBe(NO_STEPS);
    expect(copiesIn([unknown, long(130)], REST, threshold)).toBe(NO_STEPS);
    expect(copiesIn(threshold, REST, [unknown, { ...VO2MAX, weekday: THURSDAY }])).toBe("pass");
  });

  it("may be the work that a later block repeats, although another block is clear", () => {
    const more = [intervals(4, 12, 97), long(100)];
    const onThursday = { ...unknown, weekday: THURSDAY } as const;
    const between = (...rides: readonly WrittenRide[]) =>
      newWorkIn(threshold, REST, [...rides, long(130)], REST, more);
    expect(between(VO2MAX)).toBe("pass");
    expect(between(unknown)).toBe(NO_STEPS);
    expect(between(VO2MAX, onThursday)).toBe(NO_STEPS);
    expect(newWorkIn(threshold, REST, more, REST, [unknown, long(150)])).toBe(NO_STEPS);
  });

  it("does not matter to an athlete who may ride 6 equal weeks in a row", () => {
    const week = (ride: WrittenRide) => [ride, easy(60), long(120)];
    const weeks = [easyRide(TUESDAY, 60), unknown, unknown, unknown].map(week);
    const runFor = (weeklyMinutesLimit: number) =>
      resultOf("recovery-weeks-exist", riders(weeks, { weeklyMinutesLimit }));
    expect(runFor(240)).toBe("pass");
    expect(runFor(900)).toBe(NO_STEPS);
  });

  it("may end the run of easy weeks in one block, although the other block is clear", () => {
    const weeks = [[long(200)], [long(100)], [long(200)], [long(205)], [long(210)]];
    const runOf = (last: WrittenRide) =>
      resultOf("recovery-weeks-exist", riders([...weeks, [last, long(160)]]));
    expect(runOf(easy(55))).toBe("pass");
    expect(runOf(unknown)).toBe(NO_STEPS);
  });
});

describe("a ride without a day in one of the two weeks that hold the last 7 days", () => {
  it("may be inside or outside them", () => {
    const athlete = { goal: { kind: "event", date: "1999-03-27" } } as const;
    const onSaturday = planned(
      inSessions([12], (each) => (each.role === "event" ? { ...each, date: "1999-03-27" } : each)),
      athlete,
    );
    const isRide = ({ role }: PlanSession) => role !== "event";
    expect(resultOf("taper-keeps-rides", onSaturday)).toBe("pass");
    expect(resultOf("taper-keeps-rides", withoutADay(onSaturday, [11], isRide))).toBe(NO_DAY);
    expect(resultOf("taper-keeps-rides", withoutADay(onSaturday, [12], isRide))).toBe(NO_DAY);
  });
});

describe("a ride without a day in the first of three weeks before an event on a Wednesday", () => {
  it("may be inside or outside the 7 days before the last 7", () => {
    const usual = [easyRide(TUESDAY, 60), easyRide(THURSDAY, 60), long(100)];
    const event = eventRide(WEDNESDAY, "Synthetic Century", 330);
    const written = riders([usual, [easyRide(TUESDAY, 40), easy(40)], [event]], {
      goal: { kind: "event", date: "1999-01-20" },
      eventType: "century",
    });
    expect(resultOf("taper-length", written)).toBe("pass");
    expect(resultOf("taper-length", withoutADay(written, [1]))).toBe(NO_DAY);
  });
});

describe("a hard ride without steps", () => {
  const unknown: WrittenRide = { ...easyRide(TUESDAY, 60), steps: null };
  const progressOf = (...weeks: readonly (readonly WrittenRide[])[]) =>
    resultOf("key-sessions-progress", riders(weeks));

  it("may be the first hard ride of the block, also after an easy week", () => {
    const grows = [[intervals(3, 12, 91)], [intervals(3, 14, 91)]];
    expect(progressOf([easy(60)], ...grows)).toBe("pass");
    expect(progressOf([easy(60)], [unknown], ...grows)).toBe(NO_STEPS);
  });

  it("asks nothing of a block of one week, which has nothing to compare", () => {
    expect(progressOf([unknown])).toBe("not-applicable");
  });
});
