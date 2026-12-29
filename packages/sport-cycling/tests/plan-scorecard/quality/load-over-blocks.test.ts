import { describe, expect, it } from "vitest";
import type { AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import type { Effort } from "../../../src/plan-scorecard/plan.js";
import { inSessions, isEasyRide, longer, longerWeeks, planned } from "../faults/fault.js";
import { ftpTest } from "../faults/proving-plan.js";
import { easyRide, THURSDAY, TUESDAY, type WrittenRide } from "../plans/written-plan.js";
import {
  easy,
  groupRide,
  groupRideRule,
  intervals,
  long,
  NO_LOAD,
  resultOf,
  riders,
  runCheck,
} from "./run-check.js";

const easyWeeks = (minutes: readonly number[], rules: readonly AthleteRule[] = []) =>
  riders(
    minutes.map((each) => [easyRide(TUESDAY, each / 3), long((each * 2) / 3)]),
    { rules },
  );

describe("a full week after low weeks", () => {
  it("is a jump after six weeks that a limit kept low", () => {
    const limit: AthleteRule = {
      kind: "dates-minutes",
      from: "1999-01-25",
      to: "1999-03-07",
      minutes: 80,
    };
    const plan = easyWeeks([369, 384, 399, 120, 120, 120, 120, 120, 120, 399], [limit]);
    expect(resultOf("load-ramp", plan)).toBe("fail 10");
  });

  it("is a jump after five weeks that the plan itself keeps low", () => {
    expect(resultOf("load-ramp", easyWeeks([369, 384, 399, 225, 225, 225, 225, 225, 399]))).toBe(
      "fail 9",
    );
    expect(resultOf("load-ramp", easyWeeks([600, 400, 400, 400, 400, 400, 600]))).toBe("fail 7");
  });
});

describe("a return to a load of the last 4 weeks", () => {
  it.each([
    ["one low week", [400, 200, 400]],
    ["two low weeks", [400, 200, 200, 400]],
    ["three low weeks", [400, 200, 200, 200, 400]],
    ["three weeks without rides", [400, 0, 0, 0, 400]],
  ])("is no jump after %s", (_name, minutes) => {
    expect(resultOf("load-ramp", easyWeeks(minutes))).toBe("pass");
  });

  it("is a jump when it goes 15 percent above that load", () => {
    expect(resultOf("load-ramp", easyWeeks([400, 200, 200, 470]))).toBe("fail 4");
    expect(resultOf("load-ramp", easyWeeks([400, 0, 0, 0, 470]))).toBe("fail 5");
  });

  it("cannot be judged after 4 weeks without rides", () => {
    expect(resultOf("load-ramp", easyWeeks([400, 0, 0, 0, 0, 400]))).toBe(
      "missing: the load the athlete can carry after weeks without rides",
    );
  });

  it("is not asked of the first week with rides", () => {
    expect(resultOf("load-ramp", easyWeeks([0, 200, 210]))).toBe("pass");
    expect(resultOf("load-ramp", easyWeeks([0, 200, 240]))).toBe("fail 3");
  });

  it("still names a later jump after weeks without rides", () => {
    expect(resultOf("load-ramp", easyWeeks([400, 0, 0, 0, 0, 200, 400]))).toBe("fail 7");
  });
});

describe("a late block with less riding and as much hard work", () => {
  it("may start below the block before it", () => {
    const lessEasyRiding = planned(
      inSessions([9, 10], (session) => (isEasyRide(session) ? longer(session, 0.8) : session)),
    );
    expect(resultOf("load-rises", lessEasyRiding)).toBe("pass");
  });

  it("may not start below it with less hard work too, or without any", () => {
    expect(resultOf("load-rises", planned(longerWeeks([9, 10], 0.8)))).toBe("fail 9");
    expect(resultOf("load-rises", easyWeeks([400, 200, 350]))).toBe("fail 3");
  });

  it("asks for the steps when a ride without them may hold the hard work", () => {
    const withoutSteps = (ride: WrittenRide) => ({ ...ride, steps: null });
    const sweetSpot = intervals(3, 12, 91);
    const second = withoutSteps(intervals(3, 12, 91, THURSDAY));
    const rest = [easy(40), long(80)];
    const more = [sweetSpot, second, long(200)];
    const less = [sweetSpot, long(200)];
    expect(resultOf("load-rises", riders([more, rest, less]))).toBe(NO_LOAD);
    const onlySteps = [sweetSpot, long(260)];
    const noSteps = [withoutSteps(sweetSpot), long(180)];
    expect(resultOf("load-rises", riders([onlySteps, rest, noSteps]))).toBe(NO_LOAD);
  });
});

describe("a week after one that fills the hours", () => {
  const after300 = (...minutes: readonly number[]) => {
    const { plan, athlete } = easyWeeks([300, ...minutes]);
    return resultOf("load-rises", { plan, athlete: { ...athlete, weeklyMinutesLimit: 300 } });
  };

  it("may be a little lighter, and is not compared when it fills them too", () => {
    expect(after300(300)).toBe("not-applicable");
    expect(after300(285)).toBe("not-applicable");
  });

  it("may not lose a fifth of the load", () => {
    expect(after300(240)).toBe("fail 2");
    expect(after300(150, 240)).toBe("fail 3");
  });
});

describe("a week in a block whose hard ride has no steps", () => {
  it("asks for them, because the load may have fallen", () => {
    const sweetSpot = intervals(3, 12, 91);
    const known = [sweetSpot, long(150)];
    const unknown = [{ ...sweetSpot, steps: null }, long(150)];
    expect(resultOf("load-rises", riders([known, unknown]))).toBe(NO_LOAD);
  });
});

describe("a later block whose only hard ride has no steps", () => {
  it("asks for them, because the block before it had no hard work", () => {
    const unknown = { ...intervals(3, 12, 91), minutes: 60, steps: null };
    const plan = riders([[easy(120), long(200)], [easy(60)], [unknown, long(170)]]);
    expect(resultOf("load-rises", plan)).toBe(NO_LOAD);
  });
});

describe("a week that is much lighter than the week before it", () => {
  it("is itself the easier week, also when it starts a run of low weeks", () => {
    const outcome = runCheck(
      "recovery-weeks-exist",
      easyWeeks([400, 400, 400, 120, 120, 120, 120, 80]),
    );
    expect(outcome.result).toBe("pass");
  });
});

describe("too many loading weeks after an easier week inside a block", () => {
  it("are counted from that week", () => {
    const weeks = easyWeeks([400, 400, 400, 275, 275, 275, 275, 275, 275]);
    const outcome = runCheck("recovery-weeks-exist", weeks);
    expect(outcome.result === "fail" && outcome.violations.map(({ problem }) => problem)).toEqual([
      "too many loading weeks in a row, with no easier week since week 4",
    ]);
  });
});

describe("4 loading weeks in a row", () => {
  it("are allowed only when none of them has a key session", () => {
    const hard = [intervals(3, 12, 91), long(120)];
    const allEasy = [easy(75), long(120)];
    const run = (...weeks: readonly (readonly WrittenRide[])[]) =>
      resultOf("recovery-weeks-exist", riders([...weeks, [easy(60)]]));
    expect(run(allEasy, allEasy, allEasy, allEasy)).toBe("pass");
    expect(run(hard, allEasy, hard, hard)).toBe("fail 4");
  });

  it("are allowed next to a fitness test, but not next to an own hard ride", () => {
    const allEasy = [easy(75), long(120)];
    const fourWeeksWith = (ride: WrittenRide, rules: readonly AthleteRule[] = []) =>
      resultOf(
        "recovery-weeks-exist",
        riders([allEasy, [ride, ...allEasy], allEasy, allEasy, [easy(60)]], { rules }),
      );
    const hardClub = { ...intervals(3, 12, 91), role: "group-ride" as const };
    expect(fourWeeksWith(ftpTest(TUESDAY))).toBe("pass");
    expect(fourWeeksWith(hardClub, [groupRideRule(TUESDAY, 75, "hard")])).toBe("fail 4");
  });

  it("are not allowed next to an own hard ride without steps", () => {
    const allEasy = [easy(75), long(120)];
    const club = { ...groupRide(TUESDAY, 75), steps: null };
    const { plan, athlete } = riders([allEasy, [club, ...allEasy], allEasy, allEasy, [easy(60)]], {
      rules: [groupRideRule(TUESDAY, 75, "hard")],
    });
    const clubOf = (statedEffort: Effort) =>
      inSessions([2], (each) => (each.steps === null ? { ...each, statedEffort } : each), plan);
    expect(resultOf("recovery-weeks-exist", { plan: clubOf("hard"), athlete })).toBe("fail 4");
    expect(resultOf("recovery-weeks-exist", { plan: clubOf("easy"), athlete })).toBe("pass");
  });

  it("are the most, also when one of them holds the fitness test", () => {
    const allEasy = [easy(75), long(120)];
    const five = [allEasy, [ftpTest(TUESDAY), ...allEasy], allEasy, allEasy, allEasy];
    expect(resultOf("recovery-weeks-exist", riders([...five, [easy(60)]]))).toBe("fail 5");
  });
});
