import { describe, expect, it } from "vitest";
import {
  buildCreationDraft,
  ftpTestPlacement,
  isHardKind,
  type CreationDraft,
  type CreationDraftInput,
} from "../src/creation-draft-builder.js";
import {
  applyScheduleIntent,
  applySupportingEventIntent,
  type LimitIntent,
  type ScheduleIntent,
  type SupportingEventIntent,
  type SupportingEventRules,
} from "../src/plan-change.js";
import { intervalsStepsText, workoutContent } from "../src/workout-steps.js";

function input(
  answers: Partial<CreationDraftInput["answers"]> = {},
  today = "1998-01-05",
): CreationDraftInput {
  return {
    today,
    ftp: null,
    answers: {
      goal: { kind: "fitness", weeks: 4 },
      availability: {
        mode: "fixed",
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2,
        usableWeekdays: [1, 3, 6],
      },
      startTiming: { kind: "as-soon-as-possible" },
      restriction: { kind: "none" },
      commitments: { kind: "none" },
      baseline: "regular",
      success: { kind: "fitness-choice", choice: "train-consistently" },
      ...answers,
    },
  };
}

const testFirst = { ftp: { kind: "test-first" } } as const;

function build(value: CreationDraftInput): CreationDraft {
  const result = buildCreationDraft(value);
  if (result.kind !== "draft") throw new Error(result.explanation);
  return result;
}

function workouts(draft: CreationDraft) {
  return draft.weeks.flatMap((week) => week.workouts);
}

function tests(draft: CreationDraft) {
  return workouts(draft).filter((workout) => workout.kind === "ftp-test");
}

function hardCounts(draft: CreationDraft) {
  return draft.weeks.map(
    (week) => week.workouts.filter((workout) => isHardKind(workout.kind)).length,
  );
}

function confirmed(
  rules: Extract<CreationDraftInput["answers"]["commitments"], { kind: "interpreted" }>["rules"],
): CreationDraftInput["answers"]["commitments"] {
  return { kind: "interpreted", text: "Limits", status: "confirmed", rules };
}

const flexible = { mode: "flexible", weeklyHoursLimit: 6, longestWorkoutHours: 2 } as const;

describe("the FTP test workout", () => {
  it("is 60 minutes of ramp, openers, easy, 20 minutes all out and cool-down", () => {
    const content = workoutContent("ftp-test", 60);
    expect(content).toEqual({
      version: 1,
      zone: "ftp-test",
      why: "set-ftp",
      load: 53,
      blocks: [
        {
          kind: "step",
          step: { part: "warm-up", seconds: 840, target: { kind: "ramp", from: 45, to: 65 } },
        },
        {
          kind: "repeat",
          times: 2,
          steps: [
            { part: "interval", seconds: 60, target: { kind: "steady", percent: 110 } },
            { part: "recovery", seconds: 120, target: { kind: "steady", percent: 50 } },
          ],
        },
        {
          kind: "step",
          step: { part: "recovery", seconds: 300, target: { kind: "steady", percent: 50 } },
        },
        { kind: "step", step: { part: "main", seconds: 1200, target: { kind: "max" } } },
        {
          kind: "step",
          step: { part: "cool-down", seconds: 900, target: { kind: "steady", percent: 45 } },
        },
      ],
    });
    const seconds = (content?.blocks ?? []).reduce(
      (sum, block) =>
        sum +
        (block.kind === "step"
          ? block.step.seconds
          : block.times * (block.steps[0].seconds + block.steps[1].seconds)),
      0,
    );
    expect(seconds).toBe(3600);
  });

  it.each([45, 59, 61, 90])("is never a shortened or stretched test at %i minutes", (minutes) => {
    expect(workoutContent("ftp-test", minutes)).toBeUndefined();
  });

  it("has no intervals.icu steps text, because all out has no % of FTP", () => {
    const content = workoutContent("ftp-test", 60);
    if (content === undefined) throw new TypeError("No content");
    expect(intervalsStepsText(content)).toBeNull();
  });
});

describe("placing the FTP test in a Chat Plan Draft", () => {
  it("takes the first slot of the Plan and builds at version 5", () => {
    const draft = build(input(testFirst));
    expect(draft.builderVersion).toBe("5");
    expect(draft.weeks[0]?.workouts).toMatchObject([
      {
        name: "FTP test",
        kind: "ftp-test",
        date: "1998-01-05",
        minutes: 60,
        pinned: false,
        power: null,
        content: workoutContent("ftp-test", 60),
      },
      { name: "Endurance ride", date: "1998-01-07", minutes: 100 },
      { name: "Long ride", date: "1998-01-10", minutes: 100 },
    ]);
    expect(tests(draft)).toHaveLength(1);
    expect(hardCounts(draft)).toEqual([1, 1, 1, 0]);
  });

  it.each([
    { kind: "eftp", watts: 276 },
    { kind: "typed", watts: 280 },
    { kind: "by-feel" },
    null,
  ] satisfies (CreationDraftInput["answers"]["ftp"] | null)[])(
    "builds no test for the FTP answer %o, at version 5",
    (ftp) => {
      const draft = build(input(ftp === null ? {} : { ftp }));
      expect(tests(draft)).toEqual([]);
      expect(draft.builderVersion).toBe("5");
      expect(draft.weeks[0]?.workouts[0]).toMatchObject({ name: "Controlled effort", minutes: 90 });
    },
  );

  it("takes the place of the nearest hard session in its week, which becomes an Endurance ride", () => {
    const draft = build(
      input({
        ...testFirst,
        commitments: confirmed([{ kind: "weekday-duration", day: 1, minutes: 45 }]),
      }),
    );
    expect(hardCounts(draft)).toEqual([1, 1, 1, 0]);
    expect(draft.weeks[0]?.workouts).toMatchObject([
      {
        name: "Endurance ride",
        kind: "endurance",
        date: "1998-01-05",
        minutes: 45,
        content: workoutContent("endurance", 45),
      },
      { name: "FTP test", date: "1998-01-07", minutes: 60 },
      { name: "Long ride", date: "1998-01-10", minutes: 100 },
    ]);
  });

  it("fingerprints the FTP answer only when there is one", () => {
    const value = input();
    expect(build(value).inputFingerprint).not.toBe(
      build(input({ ftp: { kind: "by-feel" } })).inputFingerprint,
    );
    expect(Object.keys(value.answers)).not.toContain("ftp");
  });

  it.each([
    [
      "a no-hard restriction ending on Thu 8 Jan",
      { restriction: { kind: "no-hard-training", endDate: "1998-01-08" } },
      "1998-01-10",
    ],
    [
      "a restriction ending on the first day",
      { restriction: { kind: "no-hard-training", endDate: "1998-01-05" } },
      "1998-01-07",
    ],
    [
      "a 45-minute cap on Mondays",
      {
        commitments: {
          kind: "interpreted",
          text: "Mon 45 min",
          status: "confirmed",
          rules: [{ kind: "weekday-duration", day: 1, minutes: 45 }],
        },
      },
      "1998-01-07",
    ],
    [
      "no hard training on Mondays",
      {
        commitments: {
          kind: "interpreted",
          text: "Mon easy",
          status: "confirmed",
          rules: [{ kind: "hard-weekday", day: 1 }],
        },
      },
      "1998-01-07",
    ],
    [
      "the first week off",
      {
        commitments: {
          kind: "interpreted",
          text: "Away",
          status: "confirmed",
          rules: [{ kind: "time-off", start: "1998-01-05", end: "1998-01-11" }],
        },
      },
      "1998-01-12",
    ],
    [
      "a 30-minute duration limit until Wed 7 Jan",
      { restriction: { kind: "max-duration", hours: 0.5, endDate: "1998-01-07" } },
      "1998-01-10",
    ],
    ["a flexible week", { availability: flexible }, "1998-01-05"],
    [
      "a flexible week after a restriction",
      { availability: flexible, restriction: { kind: "no-hard-training", endDate: "1998-01-06" } },
      "1998-01-07",
    ],
  ] satisfies readonly [string, Partial<CreationDraftInput["answers"]>, string][])(
    "moves the test past %s",
    (_label, answers, date) => {
      const draft = build(input({ ...answers, ...testFirst }));
      expect(tests(draft)).toMatchObject([{ date, minutes: 60 }]);
      expect(ftpTestPlacement(input(answers))).toEqual({ kind: "placed", date });
    },
  );

  it("pins the test to its date in a flexible week and keeps the rest of the pool", () => {
    const plain = build(input({ availability: flexible }));
    const draft = build(input({ availability: flexible, ...testFirst }));
    expect(draft.weeks[0]?.workouts).toMatchObject([
      { name: "FTP test", date: "1998-01-05", pinned: true },
      { name: "Endurance ride", date: null },
      { name: "Long ride", date: null },
    ]);
    expect(draft.weeks.slice(1)).toEqual(plain.weeks.slice(1));
  });

  it.each([
    ["fixed", input().answers.availability],
    ["flexible", flexible],
  ] as const)(
    "never puts the test on or after the event day in a %s week",
    (_mode, availability) => {
      const value = input({
        availability,
        goal: { kind: "event", name: "Hill climb", date: "1998-01-05" },
      });
      const draft = build({ ...value, answers: { ...value.answers, ...testFirst } });
      expect(
        draft.weeks[0]?.workouts.map((workout) => [workout.kind, workout.date]),
      ).toContainEqual(["event", "1998-01-05"]);
      expect(tests(draft)).toEqual([]);
    },
  );

  it.each([
    ["fixed", { restriction: { kind: "no-hard-training", endDate: "1998-01-06" } }, "restriction"],
    [
      "flexible",
      {
        availability: flexible,
        commitments: {
          kind: "interpreted",
          text: "Mon and Tue 45 min",
          status: "confirmed",
          rules: [
            { kind: "weekday-duration", day: 1, minutes: 45 },
            { kind: "weekday-duration", day: 2, minutes: 45 },
          ],
        },
      },
      "no-time",
    ],
  ] satisfies readonly [
    string,
    Partial<CreationDraftInput["answers"]>,
    "restriction" | "no-time",
  ][])(
    "never places the test after an Event on Wed 7 Jan in a %s week",
    (_mode, answers, reason) => {
      const value = input({
        ...answers,
        goal: { kind: "event", name: "Hill climb", date: "1998-01-07" },
      });
      expect(ftpTestPlacement(value)).toEqual({ kind: "none", reason });
      expect(tests(build({ ...value, answers: { ...value.answers, ...testFirst } }))).toEqual([]);
    },
  );

  it.each([
    ["fixed", input().answers.availability, null],
    ["flexible", flexible, "1998-01-11"],
  ] as const)(
    "keeps the test out of the last 7 days before the Event in a %s week",
    (_mode, availability, date) => {
      const value = input({
        availability,
        goal: { kind: "event", name: "Hill climb", date: "1998-01-18" },
        restriction: { kind: "no-hard-training", endDate: "1998-01-10" },
      });
      const placed = build({ ...value, answers: { ...value.answers, ...testFirst } });
      expect(tests(placed).map((workout) => workout.date)).toEqual(date === null ? [] : [date]);
      expect(ftpTestPlacement(value)).toEqual(
        date === null ? { kind: "none", reason: "race-window" } : { kind: "placed", date },
      );
    },
  );

  it.each([
    ["a Plan that starts 6 days before its Event", "1998-01-11", { kind: "none" }],
    [
      "a no-hard restriction that ends inside the race window",
      "1998-01-31",
      { kind: "no-hard-training", endDate: "1998-01-27" },
    ],
  ] satisfies readonly [string, string, CreationDraftInput["answers"]["restriction"]][])(
    "says only the last 7 days before the Event could hold the test for %s",
    (_label, date, restriction) => {
      const value = input({ goal: { kind: "event", name: "Hill climb", date }, restriction });
      expect(ftpTestPlacement(value)).toEqual({ kind: "none", reason: "race-window" });
      expect(tests(build({ ...value, answers: { ...value.answers, ...testFirst } }))).toEqual([]);
    },
  );

  it.each([
    ["the Event day", "1998-02-01", "restriction"],
    ["the day before the Event, which can't hold the test", "1998-01-31", "restriction"],
    ["inside the race window, 3 days before the Event", "1998-01-29", "race-window"],
  ] as const)(
    "names the right reason for a no-hard restriction that ends on %s",
    (_label, endDate, reason) => {
      const value = input({
        availability: flexible,
        goal: { kind: "event", name: "Hill climb", date: "1998-02-01" },
        restriction: { kind: "no-hard-training", endDate },
      });
      expect(ftpTestPlacement(value)).toEqual({ kind: "none", reason });
    },
  );

  it("counts a restriction to the Event day as covering the Plan, though the last week runs on", () => {
    const value = input({
      goal: { kind: "event", name: "Hill climb", date: "1998-01-14" },
      restriction: { kind: "no-hard-training", endDate: "1998-01-14" },
    });
    expect(ftpTestPlacement(value)).toEqual({ kind: "none", reason: "restriction" });
  });

  it.each([
    [
      "a no-hard restriction with no end date",
      { restriction: { kind: "no-hard-training" } },
      "restriction",
    ],
    [
      "a no-hard restriction to the Plan's last day",
      { restriction: { kind: "no-hard-training", endDate: "1998-02-01" } },
      "restriction",
    ],
    [
      "a 45-minute duration limit",
      { restriction: { kind: "max-duration", hours: 0.75 } },
      "no-time",
    ],
    [
      "a 30-minute longest workout",
      { availability: { ...flexible, longestWorkoutHours: 0.5 } },
      "no-time",
    ],
    [
      "a 45-minute week",
      { availability: { ...flexible, weeklyHoursLimit: 0.75, longestWorkoutHours: 0.75 } },
      "no-time",
    ],
  ] satisfies readonly [
    string,
    Partial<CreationDraftInput["answers"]>,
    "restriction" | "no-time",
  ][])("offers no test under %s and never shortens it", (_label, answers, reason) => {
    expect(ftpTestPlacement(input(answers))).toEqual({ kind: "none", reason });
    const draft = build(input({ ...answers, ...testFirst }));
    expect(tests(draft)).toEqual([]);
    expect(workouts(draft).some((workout) => workout.name === "FTP test")).toBe(false);
  });
});

describe("the FTP test through Plan Changes", () => {
  const rules = (value: CreationDraftInput): SupportingEventRules => ({
    availability: value.answers.availability,
    restriction: value.answers.restriction,
    commitments: value.answers.commitments,
  });
  const testDraft = (value: CreationDraftInput) =>
    build({ ...value, answers: { ...value.answers, ...testFirst } });
  const change = (value: CreationDraftInput, intent: ScheduleIntent, todayDateKey = 19980105) =>
    applyScheduleIntent({ draft: testDraft(value), intent, todayDateKey, rules: rules(value) })
      .after;
  const dated = (draft: CreationDraft) =>
    workouts(draft).map((workout) => [workout.name, workout.date, workout.minutes]);
  const fixed = input();
  const pool = input({ availability: flexible });
  const fullTest = {
    name: "FTP test",
    kind: "ftp-test",
    minutes: 60,
    content: workoutContent("ftp-test", 60),
  };

  it.each([
    { kind: "longest-workout", minutes: 90 },
    { kind: "weekday-duration", day: 6, minutes: 75 },
    { kind: "hard-weekday", day: 3 },
    { kind: "weekly-duration", hours: 2 },
  ] satisfies ScheduleIntent[])("keeps the test where it is under %o", (intent) => {
    expect(tests(change(fixed, intent))).toEqual(tests(testDraft(fixed)));
  });

  it.each([
    [{ kind: "hard-weekday", day: 1 }, ["Endurance ride", "1998-01-05", 100]],
    [{ kind: "weekday-duration", day: 1, minutes: 45 }, ["Endurance ride", "1998-01-05", 45]],
    [{ kind: "weekday-unavailable", day: 1 }, null],
  ] satisfies [ScheduleIntent, unknown][])(
    "trades days with the next workout that fits in a fixed week under %o",
    (intent, traded) => {
      const after = change(fixed, intent);
      expect(after.weeks[0]?.workouts).toContainEqual(
        expect.objectContaining({ ...fullTest, date: "1998-01-07", pinned: false }),
      );
      expect(dated(after).slice(0, 3)).toEqual(
        traded === null
          ? [
              ["FTP test", "1998-01-07", 60],
              ["Long ride", "1998-01-10", 100],
              ["Endurance ride", "1998-01-14", 100],
            ]
          : [traded, ["FTP test", "1998-01-07", 60], ["Long ride", "1998-01-10", 100]],
      );
    },
  );

  it.each([
    { kind: "hard-weekday", day: 1 },
    { kind: "weekday-unavailable", day: 1 },
    { kind: "weekday-duration", day: 1, minutes: 45 },
  ] satisfies ScheduleIntent[])(
    "moves the pinned test to the next day that fits in a flexible week under %o",
    (intent) => {
      const after = change(pool, intent);
      expect(tests(after)).toEqual([
        expect.objectContaining({ ...fullTest, date: "1998-01-06", pinned: true }),
      ]);
      expect(after.weeks[0]?.workouts.slice(1).map((workout) => workout.date)).toEqual([
        null,
        null,
      ]);
    },
  );

  it.each([
    { mode: "fixed", value: fixed, intent: { kind: "longest-workout", minutes: 45 } },
    { mode: "fixed", value: fixed, intent: { kind: "weekly-duration", hours: 0.75 } },
    { mode: "flexible", value: pool, intent: { kind: "longest-workout", minutes: 45 } },
    { mode: "flexible", value: pool, intent: { kind: "weekly-duration", hours: 0.75 } },
  ] satisfies { mode: string; value: CreationDraftInput; intent: ScheduleIntent }[])(
    "removes the test in a $mode week when no day can hold it under $intent.kind",
    ({ value, intent }) => {
      const draft = testDraft(value);
      const result = applyScheduleIntent({
        draft,
        intent,
        todayDateKey: 19980105,
        rules: rules(value),
      });
      expect(tests(result.after)).toEqual([]);
      expect(result.diff).toContainEqual({
        workoutId: "w1-ftp-test",
        before: tests(draft)[0],
        after: null,
        ...(intent.kind === "weekly-duration" ? { reason: "weekly-hours" } : {}),
      });
    },
  );

  it("never moves the test into the last 7 days before the Event, and says so", () => {
    const value = input({
      availability: flexible,
      goal: { kind: "event", name: "Hill climb", date: "1998-01-18" },
      commitments: confirmed([{ kind: "time-off", start: "1998-01-06", end: "1998-01-11" }]),
    });
    const draft = testDraft(value);
    expect(tests(draft)).toMatchObject([{ date: "1998-01-05" }]);
    const result = applyScheduleIntent({
      draft,
      intent: { kind: "hard-weekday", day: 1 },
      todayDateKey: 19980105,
      rules: rules(value),
    });
    expect(tests(result.after)).toEqual([]);
    expect(result.diff).toContainEqual({
      workoutId: "w1-ftp-test",
      before: tests(draft)[0],
      after: null,
      reason: "race-window",
    });
  });

  it.each([
    ["can't ride Wednesdays", { kind: "weekday-unavailable", day: 3 }],
    ["no hard on Wednesdays", { kind: "hard-weekday", day: 3 }],
    ["Wednesdays 45 min", { kind: "weekday-duration", day: 3, minutes: 45 }],
  ] satisfies [string, LimitIntent][])(
    "keeps an earlier '%s' when a later Change moves the test",
    (_label, first) => {
      const once = applyScheduleIntent({
        draft: testDraft(fixed),
        intent: first,
        todayDateKey: 19980105,
        rules: rules(fixed),
      }).after;
      const twice = applyScheduleIntent({
        draft: once,
        intent: { kind: "hard-weekday", day: 1 },
        todayDateKey: 19980105,
        rules: { ...rules(fixed), changes: [first] },
      }).after;
      expect(tests(twice)).toEqual([expect.objectContaining({ ...fullTest, date: "1998-01-10" })]);
      expect(dated(twice)[0]).toEqual(["Long ride", "1998-01-05", 100]);
    },
  );

  it("keeps an earlier Important event's week when a later Change moves the test", () => {
    const value = input({
      commitments: confirmed([{ kind: "time-off", start: "1998-01-06", end: "1998-01-11" }]),
    });
    const race: SupportingEventIntent = {
      kind: "supporting-event",
      operation: "add",
      name: "Club race",
      date: "1998-01-17",
      role: "Important",
    };
    const added = applySupportingEventIntent({
      draft: testDraft(value),
      intent: race,
      eventId: "club",
      todayDateKey: 19980105,
      rules: rules(value),
    });
    if (added.status !== "changed") throw new Error(added.explanation);
    const after = applyScheduleIntent({
      draft: added.after,
      intent: { kind: "hard-weekday", day: 1 },
      todayDateKey: 19980105,
      rules: rules(value),
    }).after;
    expect(tests(after)).toEqual([expect.objectContaining({ ...fullTest, date: "1998-01-21" })]);
  });

  const cappedLimits = confirmed([
    { kind: "weekday-duration", day: 1, minutes: 60 },
    { kind: "weekday-duration", day: 3, minutes: 45 },
  ]);

  it("replaces the target day's workout outright when no trade fits in a fixed Plan", () => {
    const capped = input({ commitments: cappedLimits });
    const draft = testDraft(capped);
    const result = applyScheduleIntent({
      draft,
      intent: { kind: "hard-weekday", day: 1 },
      todayDateKey: 19980105,
      rules: rules(capped),
    });
    expect(tests(result.after)).toEqual([
      expect.objectContaining({ ...fullTest, date: "1998-01-10", pinned: false }),
    ]);
    expect(result.after.weeks[0]?.workouts.map((workout) => workout.name)).toEqual([
      "Endurance ride",
      "FTP test",
    ]);
    expect(workouts(result.after).filter((workout) => workout.minutes > 60)).not.toContainEqual(
      expect.objectContaining({ date: "1998-01-05" }),
    );
    expect(result.diff).toContainEqual({
      workoutId: "w1-template-2",
      before: expect.objectContaining({ name: "Long ride", date: "1998-01-10", minutes: 100 }),
      after: null,
    });
  });

  it("says only the race window could take the test when the outright replacement falls in it", () => {
    const value = input({
      commitments: cappedLimits,
      goal: { kind: "event", name: "Hill climb", date: "1998-01-16" },
    });
    const draft = testDraft(value);
    expect(tests(draft)).toMatchObject([{ date: "1998-01-05" }]);
    const result = applyScheduleIntent({
      draft,
      intent: { kind: "hard-weekday", day: 1 },
      todayDateKey: 19980105,
      rules: rules(value),
    });
    expect(tests(result.after)).toEqual([]);
    expect(dated(result.after)).toContainEqual(["Easy ride", "1998-01-10", 45]);
    expect(result.diff).toContainEqual({
      workoutId: "w1-ftp-test",
      before: tests(draft)[0],
      after: null,
      reason: "race-window",
    });
  });

  it("trades only with a workout that fits the test's old day, and tries the next slot", () => {
    const capped = input({ commitments: cappedLimits });
    const club = applySupportingEventIntent({
      draft: testDraft(capped),
      intent: {
        kind: "supporting-event",
        operation: "add",
        name: "Club ride",
        date: "1998-01-05",
        role: "Training",
      },
      eventId: "club",
      todayDateKey: 19980105,
      rules: rules(capped),
    });
    if (club.status !== "changed") throw new Error(club.explanation);
    expect(dated(club.after).slice(0, 6)).toEqual([
      ["Endurance ride", "1998-01-07", 45],
      ["Long ride", "1998-01-10", 100],
      ["Club ride", "1998-01-05", 45],
      ["FTP test", "1998-01-12", 60],
      ["Endurance ride", "1998-01-14", 45],
      ["Long ride", "1998-01-17", 100],
    ]);
  });

  const clubRace = (value: CreationDraftInput) => {
    const draft = testDraft(value);
    const result = applySupportingEventIntent({
      draft,
      intent: {
        kind: "supporting-event",
        operation: "add",
        name: "Club race",
        date: "1998-01-10",
        role: "Important",
      },
      eventId: "club",
      todayDateKey: 19980105,
      rules: rules(value),
    });
    if (result.status !== "changed") throw new Error(result.explanation);
    return { draft, ...result };
  };
  const weekMinutes = (draft: CreationDraft) =>
    draft.weeks.map((week) => week.workouts.reduce((sum, workout) => sum + workout.minutes, 0));

  it("swaps the test in for the hard session of a flexible week with no room to add it, at 3 hours a week", () => {
    const value = input({
      availability: { ...flexible, weeklyHoursLimit: 3, longestWorkoutHours: 1 },
    });
    const { draft, after, diff } = clubRace(value);
    expect(weekMinutes(draft).slice(1)).toEqual([155, 180, 105]);
    expect(hardCounts(draft)).toEqual([2, 2, 1, 0]);
    expect(tests(after)).toEqual([
      expect.objectContaining({ ...fullTest, date: "1998-01-12", pinned: true }),
    ]);
    expect(weekMinutes(after).slice(1)).toEqual([165, 180, 105]);
    expect(hardCounts(after)).toEqual([0, 2, 1, 0]);
    expect(diff).toContainEqual({
      workoutId: "w2-template-1",
      before: expect.objectContaining({ name: "Controlled effort", kind: "hard", minutes: 50 }),
      after: null,
    });
  });

  it("removes the test when no week has room for it within its hours, even with the swap", () => {
    const value = input({ availability: { ...flexible, weeklyHoursLimit: 3 } });
    const cut = { kind: "weekly-duration", hours: 2.5 } as const;
    const draft = applyScheduleIntent({
      draft: testDraft(value),
      intent: cut,
      todayDateKey: 19980105,
      rules: rules(value),
    }).after;
    expect(tests(draft)).toMatchObject([{ date: "1998-01-05" }]);
    const result = applySupportingEventIntent({
      draft,
      intent: {
        kind: "supporting-event",
        operation: "add",
        name: "Club race",
        date: "1998-01-10",
        role: "Important",
      },
      eventId: "club",
      todayDateKey: 19980105,
      rules: { ...rules(value), changes: [cut] },
    });
    if (result.status !== "changed") throw new Error(result.explanation);
    expect(weekMinutes(result.after).slice(1)).toEqual(weekMinutes(draft).slice(1));
    expect(tests(result.after)).toEqual([]);
    expect(result.diff).toContainEqual({
      workoutId: "w1-ftp-test",
      before: tests(draft)[0],
      after: null,
      reason: "weekly-hours",
    });
  });

  const shortFirstDays = input({
    availability: {
      mode: "fixed",
      weeklyHoursLimit: 3,
      longestWorkoutHours: 2,
      usableWeekdays: [1, 2, 3, 4, 6],
    },
    restriction: { kind: "max-duration", hours: 0.75, endDate: "1998-01-07" },
    commitments: confirmed([{ kind: "hard-weekday", day: 6 }]),
  });
  const eventChange = (
    draft: CreationDraft,
    intent: SupportingEventIntent,
    eventId: string,
    todayDateKey: number,
    completedWorkoutIds: ReadonlySet<string> = new Set(),
  ) => {
    const result = applySupportingEventIntent({
      draft,
      intent,
      eventId,
      todayDateKey,
      completedWorkoutIds,
      rules: rules(shortFirstDays),
    });
    if (result.status !== "changed") throw new Error(result.explanation);
    return result;
  };
  const testOnMonday12 = (todayDateKey: number, completedWorkoutIds: ReadonlySet<string>) => {
    const draft = testDraft(shortFirstDays);
    expect(tests(draft)).toMatchObject([{ date: "1998-01-08" }]);
    const club = { kind: "supporting-event", name: "Club ride", role: "Training" } as const;
    const moved = eventChange(
      draft,
      { ...club, operation: "add", date: "1998-01-08" },
      "club",
      todayDateKey,
      completedWorkoutIds,
    ).after;
    const freed = eventChange(
      moved,
      { kind: "supporting-event", operation: "remove", eventId: "club" },
      "club",
      todayDateKey,
      completedWorkoutIds,
    ).after;
    expect(tests(freed)).toMatchObject([{ date: "1998-01-12" }]);
    expect(dated(freed).map(([, date]) => date)).not.toContain("1998-01-08");
    return freed;
  };

  it("says the only days left are in weeks that have already had their hard session", () => {
    const race = (draft: CreationDraft, date: string) =>
      eventChange(
        draft,
        { kind: "supporting-event", operation: "add", name: "Club race", date, role: "Important" },
        `club-${date}`,
        19980106,
      );
    const draft = testOnMonday12(19980106, new Set());
    const first = race(draft, "1998-01-17").after;
    expect(tests(first)).toMatchObject([{ date: "1998-01-20" }]);
    const second = race(first, "1998-01-24").after;
    const [moved] = tests(second);
    expect(moved).toMatchObject({ date: "1998-01-26" });
    const third = race(second, "1998-01-31");
    expect(tests(third.after)).toEqual([]);
    expect(third.diff).toContainEqual({
      workoutId: moved?.id,
      before: moved,
      after: null,
      reason: "hard-week-done",
    });
  });

  it("takes the place of the nearest hard session in the week it moves into, and Undo restores it", () => {
    const draft = testDraft(pool);
    const result = applySupportingEventIntent({
      draft,
      intent: {
        kind: "supporting-event",
        operation: "add",
        name: "Club race",
        date: "1998-01-10",
        role: "Important",
      },
      eventId: "club",
      todayDateKey: 19980105,
      rules: rules(pool),
    });
    if (result.status !== "changed") throw new Error(result.explanation);
    expect(hardCounts(result.after)).toEqual([0, 1, 1, 0]);
    expect(result.after.weeks[1]?.workouts).toContainEqual(
      expect.objectContaining({ id: "w2-template-1", name: "Endurance ride", kind: "endurance" }),
    );
    const undone = applyScheduleIntent({
      draft: result.after,
      previousDraft: draft,
      intent: { kind: "inverse", changeId: "change" },
      todayDateKey: 19980105,
    }).after;
    expect(undone.weeks[1]?.workouts).toEqual(draft.weeks[1]?.workouts);
  });

  it.each([
    ["a past test", 19980106, new Set<string>()],
    ["a done test", 19980105, new Set(["w1-ftp-test"])],
  ] as const)("never touches %s", (_label, todayDateKey, completedWorkoutIds) => {
    for (const value of [fixed, pool]) {
      const draft = testDraft(value);
      const after = applyScheduleIntent({
        draft,
        intent: { kind: "weekday-unavailable", day: 1 },
        todayDateKey,
        completedWorkoutIds,
        rules: rules(value),
      }).after;
      expect(tests(after)).toEqual(tests(draft));
    }
  });

  it.each([
    ["on Tue 6 Jan, after Monday's hard ride", 19980106, new Set<string>()],
    ["on Mon 5 Jan, with Monday's hard ride done", 19980105, new Set(["w1-template-1"])],
  ] as const)(
    "never moves the test back into a week whose hard ride is past or done, %s",
    (_label, todayDateKey, completedWorkoutIds) => {
      const draft = testOnMonday12(todayDateKey, completedWorkoutIds);
      const after = applyScheduleIntent({
        draft,
        intent: { kind: "weekday-duration", day: 1, minutes: 45 },
        todayDateKey,
        completedWorkoutIds,
        rules: rules(shortFirstDays),
      }).after;
      expect(hardCounts(after)).toEqual([1, 1, 1, 0]);
      expect(dated(after).slice(3, 6)).toEqual([
        ["FTP test", "1998-01-13", 60],
        ["Endurance ride", "1998-01-14", 40],
        ["Long ride", "1998-01-17", 75],
      ]);
    },
  );

  it("brings a moved test back through Undo, pin and all", () => {
    const draft = testDraft(pool);
    const moved = change(pool, { kind: "hard-weekday", day: 1 });
    expect(tests(moved)).toMatchObject([{ date: "1998-01-06" }]);
    const undone = applyScheduleIntent({
      draft: moved,
      previousDraft: draft,
      intent: { kind: "inverse", changeId: "change" },
      todayDateKey: 19980105,
    }).after;
    expect(tests(undone)).toEqual(tests(draft));
  });

  it("moves the test out of a day a fixed-week event takes", () => {
    const result = applySupportingEventIntent({
      draft: testDraft(fixed),
      intent: {
        kind: "supporting-event",
        operation: "add",
        name: "Club ride",
        date: "1998-01-05",
        role: "Training",
      },
      eventId: "club",
      todayDateKey: 19980105,
      rules: rules(fixed),
    });
    if (result.status !== "changed") throw new Error(result.explanation);
    expect(dated(result.after).slice(0, 3)).toEqual([
      ["FTP test", "1998-01-07", 60],
      ["Long ride", "1998-01-10", 100],
      ["Club ride", "1998-01-05", 45],
    ]);
    expect(tests(result.after)).toMatchObject([fullTest]);
  });

  it("moves the pinned test out of an Important event's week", () => {
    const result = applySupportingEventIntent({
      draft: testDraft(pool),
      intent: {
        kind: "supporting-event",
        operation: "add",
        name: "Club race",
        date: "1998-01-10",
        role: "Important",
      },
      eventId: "club",
      todayDateKey: 19980105,
      rules: rules(pool),
    });
    if (result.status !== "changed") throw new Error(result.explanation);
    expect(tests(result.after)).toEqual([
      expect.objectContaining({ ...fullTest, date: "1998-01-12", pinned: true }),
    ]);
  });
});
