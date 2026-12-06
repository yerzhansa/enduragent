import { describe, expect, it } from "vitest";
import {
  PlanCreationDraftSchema,
  type PlanCreationDraft,
  type PlanCreationInput,
} from "@enduragent/coach-contract";
import { applyScheduleIntent } from "@enduragent/sport-cycling";
import {
  confirmedLimitsText,
  draftLimitsIfConfirmed,
  draftLimitsOf,
  snapshotFtpChoiceOf,
} from "../src/draft-limits.js";
import { projectTodayChoice } from "../src/plan-change-operations.js";
import { planChangeRules, supportingEventRules } from "../src/plan-change-rules.js";
import { startChoiceOf } from "../src/plan-start-ftp.js";
import { LEGACY_PLAN_SCENARIOS, loadLegacyPlan } from "./helpers/legacy-plan-drafts.js";

const DAYS = [19980105, 19980107, 19980108, 19980110, 19980114, 19980117, 19980124, 19980131];

async function legacyDraft(name: string): Promise<PlanCreationDraft> {
  const scenario = LEGACY_PLAN_SCENARIOS.find((entry) => entry === name);
  if (scenario === undefined) throw new Error(`No legacy Plan ${name}`);
  return (await loadLegacyPlan(scenario)).draft;
}

function replaceAnswer(
  draft: PlanCreationDraft,
  answer: { readonly kind: string; readonly [field: string]: unknown },
): PlanCreationDraft {
  return {
    ...draft,
    answeredSummaries: (draft.answeredSummaries ?? []).map((summary) =>
      summary.answerKey === answer.kind ? { ...summary, answer } : summary,
    ),
  };
}

const flexibleInput: PlanCreationInput = {
  version: 2,
  goal: { kind: "focus", focus: "general", weeks: 4 },
  week: {
    mode: "flexible",
    weeklyHoursLimit: 8,
    longestWorkoutHours: 3,
    baseline: "regular",
    source: { kind: "athlete" },
  },
  limits: {
    rules: [
      { kind: "weekday-duration", day: 3, minutes: 30 },
      { kind: "hard-weekday", day: 6 },
      { kind: "max-duration", minutes: 90, end: "1998-01-25" },
    ],
  },
  overrides: { ftp: { kind: "eftp", watts: 276 } },
  history: null,
};

describe("a legacy Draft's confirmed limits", () => {
  it.each([
    [
      "fixed week with an eFTP",
      {
        availability: {
          mode: "fixed",
          weeklyHoursLimit: 6,
          longestWorkoutHours: 2,
          usableWeekdays: [1, 3, 6],
        },
        rules: [],
        ftpChoice: { kind: "eftp", watts: 276 },
      },
    ],
    [
      "fixed week with a typed FTP and time off",
      {
        availability: {
          mode: "fixed",
          weeklyHoursLimit: 8,
          longestWorkoutHours: 3,
          usableWeekdays: [6, 2, 4],
        },
        rules: [
          { kind: "time-off", start: "1998-01-12", end: "1998-01-14" },
          { kind: "no-hard-training", end: "1998-01-20" },
        ],
        ftpChoice: { kind: "typed", watts: 250 },
      },
    ],
    [
      "flexible week with weekday rules and a duration cap",
      {
        availability: { mode: "flexible", weeklyHoursLimit: 8, longestWorkoutHours: 3 },
        rules: flexibleInput.limits.rules,
        ftpChoice: { kind: "eftp", watts: 276 },
      },
    ],
    [
      "flexible week with an unavailable Thursday and no training",
      {
        availability: { mode: "flexible", weeklyHoursLimit: 6, longestWorkoutHours: 2 },
        rules: [
          { kind: "weekday-unavailable", day: 4 },
          { kind: "no-training", end: "1998-01-06" },
        ],
        ftpChoice: null,
      },
    ],
  ])("reads %s from its answer summaries", async (name, expected) => {
    const draft = await legacyDraft(name);
    expect(draftLimitsOf(draft)).toEqual(expected);
    expect(supportingEventRules(draft)).toEqual({
      availability: expected.availability,
      rules: expected.rules,
    });
  });

  it("keeps today's error and null when the answers lack the confirmed limits", async () => {
    const draft = await legacyDraft("flexible week with weekday rules and a duration cap");
    for (const missing of ["availability", "restriction"]) {
      const partial = {
        ...draft,
        answeredSummaries: (draft.answeredSummaries ?? []).filter(
          (summary) => summary.answerKey !== missing,
        ),
      };
      expect(() => draftLimitsOf(partial)).toThrow(
        "The Plan snapshot is missing confirmed training limits.",
      );
      expect(() => planChangeRules(partial, [])).toThrow(
        "The Plan snapshot is missing confirmed training limits.",
      );
      expect(draftLimitsIfConfirmed(partial)).toBeNull();
      expect(projectTodayChoice(partial, 19980107, false)).toBeNull();
    }
  });

  it("renders a clarify commitment and an hour cap exactly as base 0e37feaed did", async () => {
    const draft = replaceAnswer(
      replaceAnswer(await legacyDraft("fixed week with an eFTP"), {
        kind: "commitments",
        commitments: {
          kind: "interpreted",
          text: "Ride with the club when I can",
          rules: [],
          status: "clarify",
        },
      }),
      {
        kind: "restriction",
        restriction: { kind: "max-duration", hours: 1.25, endDate: "1998-02-01" },
      },
    );
    expect(PlanCreationDraftSchema.parse(draft)).toEqual(draft);
    expect(confirmedLimitsText(draft)).toBe(
      "Up to 6 h a week, longest Workout 2 h, Mon, Wed, Sat · Ride with the club when I can · Maximum Workout duration 1.25 h until 1 Feb 1998",
    );
    expect(draftLimitsOf(draft).rules).toEqual([
      { kind: "max-duration", minutes: 75, end: "1998-02-01" },
    ]);
  });

  it("cuts a long commitment list at 2,000 characters as base 0e37feaed did", async () => {
    const draft = replaceAnswer(await legacyDraft("fixed week with an eFTP"), {
      kind: "commitments",
      commitments: {
        kind: "interpreted",
        text: "Many",
        status: "confirmed",
        rules: Array.from({ length: 120 }, (_, index) => ({
          kind: "time-off" as const,
          start: "1998-02-01",
          end: `1998-02-${String((index % 27) + 1).padStart(2, "0")}`,
        })),
      },
    });
    const [availability, commitments, restriction] = confirmedLimitsText(draft).split(" · and ");
    expect(availability).toMatch(/^Up to 6 h a week, longest Workout 2 h, Mon, Wed, Sat · Off /u);
    expect(commitments).toBe("55 more · No training restrictions");
    expect(restriction).toBeUndefined();
    expect(
      confirmedLimitsText(draft).length -
        "Up to 6 h a week, longest Workout 2 h, Mon, Wed, Sat · ".length -
        " · No training restrictions".length,
    ).toBe(2_000);
  });
});

describe("a v2 Draft's confirmed limits", () => {
  it("reads its input and drives Plan Change like the equal legacy Draft", async () => {
    const legacy = await legacyDraft("flexible week with weekday rules and a duration cap");
    const v2 = PlanCreationDraftSchema.parse({
      ...legacy,
      answeredSummaries: [],
      input: flexibleInput,
    });
    expect(draftLimitsOf(v2)).toEqual(draftLimitsOf(legacy));
    expect(planChangeRules(v2, [])).toEqual(planChangeRules(legacy, []));
    for (const day of DAYS) {
      expect(projectTodayChoice(v2, day, false)).toEqual(projectTodayChoice(legacy, day, false));
    }
    const change = (draft: PlanCreationDraft) =>
      applyScheduleIntent({
        draft: structuredClone(draft),
        intent: { kind: "weekday-duration", day: 2, minutes: 40 },
        todayDateKey: 19980105,
        rules: planChangeRules(draft, []),
      });
    expect(change(v2).diff).toEqual(change(legacy).diff);
    expect(change(v2).totals).toEqual(change(legacy).totals);
    expect(startChoiceOf(v2)).toEqual({ watts: 276, basis: "plan-estimate" });
    expect(confirmedLimitsText(v2)).toBe(
      "Up to 8 h a week, longest Workout 3 h, 4 Workouts in the flexible pool · Wed · at most 30 min; Sat · no hard training; Maximum Workout duration 90 min until 25 Jan 1998",
    );
  });

  it("names every Athlete Rule kind and an empty list in the evidence text", async () => {
    const legacy = await legacyDraft("fixed week with an eFTP");
    const draft = (input: PlanCreationInput) =>
      PlanCreationDraftSchema.parse({ ...legacy, answeredSummaries: [], input });
    const fixed: PlanCreationInput = {
      ...flexibleInput,
      week: {
        mode: "fixed",
        usableWeekdays: [7, 2, 4, 6],
        weeklyHoursLimit: 7,
        longestWorkoutHours: 3,
        baseline: "regular",
        source: { kind: "history", windowStart: "1997-11-24", windowEnd: "1998-01-04" },
      },
      limits: {
        rules: [
          { kind: "weekday-duration", day: 1, minutes: 45 },
          { kind: "weekday-unavailable", day: 5 },
          { kind: "hard-weekday", day: 3 },
          { kind: "fixed-ride", day: 6, minutes: 120, effort: "hard" },
          { kind: "time-off", start: "1998-01-12", end: "1998-01-14" },
          { kind: "date-duration", date: "1998-01-08", minutes: 45 },
          { kind: "no-training", start: "1998-02-01" },
          { kind: "no-hard-training", start: "1998-01-15", end: "1998-01-21" },
          { kind: "max-duration", minutes: 90 },
        ],
      },
      overrides: {},
    };
    expect(confirmedLimitsText(draft(fixed))).toBe(
      [
        "Up to 7 h a week, longest Workout 3 h, Tue, Thu, Sat, Sun",
        [
          "Mon · at most 45 min",
          "Fri · unavailable",
          "Wed · no hard training",
          "Sat · hard group ride of 120 min",
          "Off 12 Jan 1998 to 14 Jan 1998",
          "8 Jan 1998 · at most 45 min",
          "No training from 1 Feb 1998",
          "No hard training from 15 Jan 1998 until 21 Jan 1998",
          "Maximum Workout duration 90 min",
        ].join("; "),
      ].join(" · "),
    );
    expect(draftLimitsOf(draft(fixed))).toEqual({
      availability: {
        mode: "fixed",
        weeklyHoursLimit: 7,
        longestWorkoutHours: 3,
        usableWeekdays: [7, 2, 4, 6],
      },
      rules: fixed.limits.rules,
      ftpChoice: null,
    });
    expect(startChoiceOf(draft(fixed))).toBeNull();
    expect(confirmedLimitsText(draft({ ...fixed, limits: { rules: [] } }))).toBe(
      "Up to 7 h a week, longest Workout 3 h, Tue, Thu, Sat, Sun · Nothing to plan around",
    );
  });
});

describe("the FTP choice in a stored snapshot", () => {
  it("prefers a v2 override and reads nothing else from a Draft that has input", async () => {
    const legacy = await legacyDraft("fixed week with an eFTP");
    expect(snapshotFtpChoiceOf(legacy)).toEqual({ kind: "eftp", watts: 276 });
    expect(snapshotFtpChoiceOf({ ...legacy, input: { overrides: {} } })).toBeNull();
    expect(
      snapshotFtpChoiceOf({
        ...legacy,
        input: { overrides: { ftp: { kind: "typed", watts: 240 } } },
      }),
    ).toEqual({ kind: "typed", watts: 240 });
    expect(
      snapshotFtpChoiceOf({ input: { overrides: { ftp: { kind: "typed", watts: 9 } } } }),
    ).toBeNull();
  });

  it.each([
    [null, null],
    ["draft", null],
    [{}, null],
    [
      {
        goal: { kind: "event", name: "Local cycling event", date: "1998-01-17" },
        supportingEvents: [],
      },
      null,
    ],
    [
      { answeredSummaries: [{ answer: { kind: "ftp", ftp: { kind: "typed", watts: 250 } } }] },
      { watts: 250, basis: "plan-typed" },
    ],
    [
      { answeredSummaries: [{ answer: { kind: "ftp", ftp: { kind: "typed", watts: 2_000 } } }] },
      null,
    ],
  ])("stays tolerant of the partial snapshot %j", (snapshot, expected) => {
    expect(startChoiceOf(snapshot)).toEqual(expected);
  });
});
