import { describe, expect, it } from "vitest";
import type { AthleteRule } from "../../../src/plan-scorecard/athlete.js";
import { inSessions, isEasyRide, longer, planned } from "../faults/fault.js";
import { easyRide, TUESDAY } from "../plans/written-plan.js";
import { long, resultOf, riders, runCheck } from "./run-check.js";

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

describe("a late block with less riding and as much hard work", () => {
  it("may start below the block before it", () => {
    const lessEasyRiding = planned(
      inSessions([9, 10], (session) => (isEasyRide(session) ? longer(session, 0.8) : session)),
    );
    expect(resultOf("load-rises", lessEasyRiding)).toBe("pass");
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
