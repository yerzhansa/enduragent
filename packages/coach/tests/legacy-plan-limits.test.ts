import { describe, expect, it } from "vitest";
import { projectTodayChoice } from "../src/plan-change-operations.js";
import { startChoiceOf } from "../src/plan-start-ftp.js";
import { activateLegacyPlan, LEGACY_ANSWER_SETS } from "./helpers/legacy-plan-drafts.js";

const DAYS = [
  19980105, 19980106, 19980107, 19980108, 19980110, 19980114, 19980117, 19980121, 19980124,
  19980128, 19980131,
];

const CAPTURED_ON_0E37FEAED: Readonly<Record<string, unknown>> = {
  "fixed week with an eFTP": {
    text: "Up to 6 h a week, longest Workout 2 h, Mon, Wed, Sat · No fixed commitments · No training restrictions",
    startChoice: { watts: 276, basis: "plan-estimate" },
    today: {
      "19980105": null,
      "19980106": null,
      "19980107": null,
      "19980108": null,
      "19980110": null,
      "19980114": null,
      "19980117": null,
      "19980121": null,
      "19980124": null,
      "19980128": null,
      "19980131": null,
    },
  },
  "fixed week with a typed FTP and time off": {
    text: "Up to 8 h a week, longest Workout 3 h, Tue, Thu, Sat · Off 12 Jan 1998 to 14 Jan 1998 · No hard training until 20 Jan 1998",
    startChoice: { watts: 250, basis: "plan-typed" },
    today: {
      "19980105": null,
      "19980106": null,
      "19980107": null,
      "19980108": null,
      "19980110": null,
      "19980114": null,
      "19980117": null,
      "19980121": null,
      "19980124": null,
      "19980128": null,
      "19980131": null,
    },
  },
  "flexible week with weekday rules and a duration cap": {
    text: "Up to 8 h a week, longest Workout 3 h, 4 Workouts in the flexible pool · Wed · at most 30 min; Sat · no hard training · Maximum Workout duration 1.5 h until 25 Jan 1998",
    startChoice: { watts: 276, basis: "plan-estimate" },
    today: {
      "19980105": {
        eligible: ["w1-template-1", "w1-template-2", "w1-template-3", "w1-template-4"],
        blocked: [],
        reason: null,
      },
      "19980106": {
        eligible: ["w1-template-1", "w1-template-2", "w1-template-3", "w1-template-4"],
        blocked: [],
        reason: null,
      },
      "19980107": {
        eligible: ["w1-template-1", "w1-template-2", "w1-template-3", "w1-template-4"],
        blocked: [],
        reason: null,
      },
      "19980108": {
        eligible: ["w1-template-1", "w1-template-2", "w1-template-3", "w1-template-4"],
        blocked: [],
        reason: null,
      },
      "19980110": {
        eligible: ["w1-template-1", "w1-template-2", "w1-template-3", "w1-template-4"],
        blocked: [],
        reason: null,
      },
      "19980114": {
        eligible: ["w2-template-1", "w2-template-2", "w2-template-3", "w2-template-4"],
        blocked: [],
        reason: null,
      },
      "19980117": {
        eligible: ["w2-template-1", "w2-template-2", "w2-template-3", "w2-template-4"],
        blocked: [],
        reason: null,
      },
      "19980121": {
        eligible: ["w3-template-1", "w3-template-2", "w3-template-3", "w3-template-4"],
        blocked: [],
        reason: null,
      },
      "19980124": {
        eligible: ["w3-template-1", "w3-template-2", "w3-template-3", "w3-template-4"],
        blocked: [],
        reason: null,
      },
      "19980128": {
        eligible: ["w4-template-1", "w4-template-2", "w4-template-3", "w4-template-4"],
        blocked: [],
        reason: null,
      },
      "19980131": {
        eligible: ["w4-template-1", "w4-template-2", "w4-template-3", "w4-template-4"],
        blocked: [],
        reason: null,
      },
    },
  },
  "flexible week with an unavailable Thursday and no training": {
    text: "Up to 6 h a week, longest Workout 2 h, 3 Workouts in the flexible pool · Thu · unavailable · No training until 6 Jan 1998",
    startChoice: null,
    today: {
      "19980105": null,
      "19980106": null,
      "19980107": {
        eligible: ["w1-template-1", "w1-template-2", "w1-template-3"],
        blocked: [],
        reason: null,
      },
      "19980108": {
        eligible: [],
        blocked: [
          ["w1-template-1", "Today is unavailable under your confirmed limits."],
          ["w1-template-2", "Today is unavailable under your confirmed limits."],
          ["w1-template-3", "Today is unavailable under your confirmed limits."],
        ],
        reason: "Today is unavailable under your confirmed limits.",
      },
      "19980110": {
        eligible: ["w1-template-1", "w1-template-2", "w1-template-3"],
        blocked: [],
        reason: null,
      },
      "19980114": {
        eligible: ["w2-template-1", "w2-template-2", "w2-template-3"],
        blocked: [],
        reason: null,
      },
      "19980117": {
        eligible: ["w2-template-1", "w2-template-2", "w2-template-3"],
        blocked: [],
        reason: null,
      },
      "19980121": {
        eligible: ["w3-template-1", "w3-template-2", "w3-template-3"],
        blocked: [],
        reason: null,
      },
      "19980124": {
        eligible: ["w3-template-1", "w3-template-2", "w3-template-3"],
        blocked: [],
        reason: null,
      },
      "19980128": {
        eligible: ["w4-template-1", "w4-template-2", "w4-template-3"],
        blocked: [],
        reason: null,
      },
      "19980131": {
        eligible: ["w4-template-1", "w4-template-2", "w4-template-3"],
        blocked: [],
        reason: null,
      },
    },
  },
};

describe("an active Plan activated from v1 answers", () => {
  it("covers every captured answer set", () => {
    expect(Object.keys(CAPTURED_ON_0E37FEAED)).toEqual(Object.keys(LEGACY_ANSWER_SETS));
  });

  it.each(Object.entries(LEGACY_ANSWER_SETS))(
    "keeps %s reading its confirmed limits as base 0e37feaed did",
    async (name, answers) => {
      const plan = await activateLegacyPlan(answers);
      const today = Object.fromEntries(
        DAYS.map((day) => {
          const choice = projectTodayChoice(plan.draft, day, false);
          return [
            day,
            choice === null
              ? null
              : {
                  eligible: choice.eligible.map((workout) => workout.workoutId),
                  blocked: choice.blocked.map((workout) => [workout.workoutId, workout.reason]),
                  reason: choice.reason,
                },
          ];
        }),
      );
      expect({
        text: await plan.confirmedLimitsText(),
        startChoice: startChoiceOf(plan.snapshot),
        today,
      }).toEqual(CAPTURED_ON_0E37FEAED[name]);
    },
  );
});
