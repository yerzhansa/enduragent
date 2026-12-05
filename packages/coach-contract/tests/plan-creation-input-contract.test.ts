import { describe, expect, it } from "vitest";
import {
  PLAN_CREATION_INPUT_KEYS,
  PLAN_CREATION_WEEK_PRESETS,
  PLAN_CREATION_WEEK_PRESET_IDS,
  PlanCreationAnswerSchema,
  PlanCreationDraftSchema,
  PlanCreationHistorySchema,
  PlanCreationInputGoalSchema,
  PlanCreationInputSchema,
  PlanCreationLimitRuleSchema,
  PlanCreationLimitsSchema,
  PlanCreationOverridesSchema,
  PlanCreationWeekSchema,
  type PlanCreationInput,
  type PlanCreationWeek,
} from "../src/index.js";

const ULID = "01J0000000000000000000000A";

const week = {
  mode: "fixed",
  usableWeekdays: [2, 4, 6, 7],
  weeklyHoursLimit: 7,
  longestWorkoutHours: 3,
  baseline: "regular",
  source: { kind: "history", windowStart: "1998-10-19", windowEnd: "1998-11-29" },
} satisfies Extract<PlanCreationWeek, { mode: "fixed" }>;

const input: PlanCreationInput = {
  version: 2,
  goal: { kind: "focus", focus: "raise-ftp", weeks: 8 },
  week,
  limits: {
    rules: [
      { kind: "weekday-duration", day: 3, minutes: 45 },
      { kind: "weekday-unavailable", day: 1 },
      { kind: "hard-weekday", day: 5 },
      { kind: "fixed-ride", day: 6, minutes: 120, effort: "hard" },
      { kind: "time-off", start: "1998-12-24", end: "1998-12-27" },
      { kind: "date-duration", date: "1998-12-08", minutes: 45 },
      { kind: "no-training" },
      { kind: "no-hard-training", start: "1998-12-09", end: "1998-12-15" },
      { kind: "max-duration", minutes: 90, end: "1998-12-20" },
    ],
  },
  overrides: { start: "1998-12-07", ftp: { kind: "typed", watts: 248 }, maxHardSessionsPerWeek: 2 },
  history: {
    weeks: ["10-19", "10-26", "11-02", "11-09", "11-16", "11-23"].map((day, index) => ({
      start: `1998-${day}`,
      rides: 4,
      seconds: 22_000 + index * 600,
    })),
    longestRideSeconds: 10_920,
  },
};

const legacyDraft = {
  kind: "draft",
  answeredSummaries: [],
  goal: { kind: "fitness", weeks: 4 },
  mode: "flexible",
  start: "1998-09-02",
  end: "1998-09-29",
  spanKind: "Fitness Plan",
  computedWeeks: 4,
  weeks: [
    {
      number: 1,
      start: "1998-09-02",
      end: "1998-09-08",
      notes: [],
      workouts: [
        {
          id: "w1-template-1",
          name: "Controlled effort",
          kind: "hard",
          date: null,
          minutes: 45,
          pinned: false,
          power: null,
          guidance: "Use comfortable perceived effort or your known heart-rate guidance",
        },
      ],
    },
  ],
  notes: [],
  guidance: "Use comfortable perceived effort or your known heart-rate guidance",
  ftp: null,
  supportingEvents: [],
  builderId: "cycling-creation-draft",
  builderVersion: "5",
  inputFingerprint: "a".repeat(64),
  outputFingerprint: "b".repeat(64),
};

describe("Plan creation v2 input contract", () => {
  it("names the four inputs and round-trips a full input", () => {
    expect(PLAN_CREATION_INPUT_KEYS).toEqual(["goal", "week", "limits", "overrides"]);
    expect(PlanCreationInputSchema.parse(JSON.parse(JSON.stringify(input)))).toEqual(input);
    expect(PlanCreationInputSchema.safeParse({ ...input, version: 1 }).success).toBe(false);
    expect(PlanCreationInputSchema.safeParse({ ...input, extra: true }).success).toBe(false);
    expect(PlanCreationInputSchema.parse({ ...input, history: null }).history).toBeNull();
  });

  it("accepts each goal and keeps a focus between 4 and 24 weeks", () => {
    for (const goal of [
      { kind: "event-candidate", candidateId: ULID },
      { kind: "event-manual", name: "Valley Gran Fondo", date: "1999-03-27" },
      { kind: "focus", focus: "endurance", weeks: 4 },
      { kind: "focus", focus: "climbing", weeks: 24 },
      { kind: "focus", focus: "general", weeks: 10 },
    ]) {
      expect(PlanCreationInputGoalSchema.parse(goal)).toEqual(goal);
    }
    for (const goal of [
      { kind: "focus", focus: "general", weeks: 3 },
      { kind: "focus", focus: "general", weeks: 25 },
      { kind: "focus", focus: "general", weeks: 8.5 },
      { kind: "focus", focus: "speed", weeks: 8 },
      { kind: "fitness" },
      { kind: "event-candidate", candidateId: "not-a-ulid" },
      { kind: "event-manual", name: "", date: "1999-03-27" },
    ]) {
      expect(PlanCreationInputGoalSchema.safeParse(goal).success, JSON.stringify(goal)).toBe(false);
    }
  });

  it("makes a Usual Week that cannot hold an illegal state", () => {
    const { usableWeekdays, ...flexibleWeek } = week;
    expect(usableWeekdays).toHaveLength(4);
    expect(PlanCreationWeekSchema.parse({ ...flexibleWeek, mode: "flexible" })).toEqual({
      ...flexibleWeek,
      mode: "flexible",
    });
    for (const source of [
      { kind: "preference", preferenceId: ULID },
      { kind: "preset", preset: "4-days-6h" },
      { kind: "athlete" },
    ]) {
      expect(PlanCreationWeekSchema.parse({ ...week, source }).source).toEqual(source);
    }
    for (const invalid of [
      { ...week, mode: "flexible" },
      { ...flexibleWeek, mode: "fixed" },
      { ...week, usableWeekdays: [] },
      { ...week, usableWeekdays: [2, 2] },
      { ...week, usableWeekdays: [0] },
      { ...week, usableWeekdays: [8] },
      { ...week, weeklyHoursLimit: 0.5, longestWorkoutHours: 0.5 },
      { ...week, weeklyHoursLimit: 30.5 },
      { ...week, weeklyHoursLimit: 7.25 },
      { ...week, longestWorkoutHours: 8.5, weeklyHoursLimit: 10 },
      { ...week, longestWorkoutHours: 2.75 },
      { ...week, weeklyHoursLimit: 2, longestWorkoutHours: 2.5 },
      { ...week, baseline: "beginner" },
      { ...week, source: { kind: "history", windowStart: "1998-11-29", windowEnd: "1998-10-19" } },
      { ...week, source: { kind: "preset", preset: "6-days-10h" } },
      { ...week, source: { kind: "derived" } },
    ]) {
      expect(PlanCreationWeekSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }
  });

  it("keeps every starting week as data that parses as a Usual Week", () => {
    expect(Object.keys(PLAN_CREATION_WEEK_PRESETS)).toEqual([...PLAN_CREATION_WEEK_PRESET_IDS]);
    expect(PLAN_CREATION_WEEK_PRESETS).toEqual({
      "3-days-4h": {
        mode: "fixed",
        usableWeekdays: [2, 4, 6],
        weeklyHoursLimit: 4,
        longestWorkoutHours: 2,
      },
      "4-days-6h": {
        mode: "fixed",
        usableWeekdays: [2, 4, 6, 7],
        weeklyHoursLimit: 6,
        longestWorkoutHours: 2.5,
      },
      "5-days-8h": {
        mode: "fixed",
        usableWeekdays: [2, 3, 4, 6, 7],
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
      },
    });
    for (const preset of PLAN_CREATION_WEEK_PRESET_IDS) {
      expect(
        PlanCreationWeekSchema.safeParse({
          ...PLAN_CREATION_WEEK_PRESETS[preset],
          baseline: "starting-again",
          source: { kind: "preset", preset },
        }).success,
      ).toBe(true);
    }
  });

  it("reads every Athlete Rule kind and rejects broken windows and minutes", () => {
    expect(PlanCreationLimitsSchema.parse(input.limits)).toEqual(input.limits);
    expect(PlanCreationLimitsSchema.parse({ rules: [] })).toEqual({ rules: [] });
    for (const rule of [
      { kind: "no-training", start: "1998-12-09" },
      { kind: "no-hard-training", end: "1998-12-09" },
      { kind: "max-duration", minutes: 1440, start: "1998-12-09", end: "1998-12-09" },
      { kind: "time-off", start: "1998-12-09", end: "1998-12-09" },
    ]) {
      expect(PlanCreationLimitRuleSchema.parse(rule)).toEqual(rule);
    }
    for (const rule of [
      { kind: "weekday-duration", day: 3, minutes: 0 },
      { kind: "weekday-duration", day: 3, minutes: 1441 },
      { kind: "weekday-duration", day: 3, minutes: 37.5 },
      { kind: "date-duration", date: "1998-12-08", minutes: -5 },
      { kind: "fixed-ride", day: 6, minutes: 120 },
      { kind: "fixed-ride", day: 6, minutes: 120, effort: "tempo" },
      { kind: "time-off", start: "1998-12-27", end: "1998-12-24" },
      { kind: "no-training", start: "1998-12-27", end: "1998-12-24" },
      { kind: "no-hard-training", start: "1998-12-27", end: "1998-12-24" },
      { kind: "max-duration", minutes: 60, start: "1998-12-27", end: "1998-12-24" },
      { kind: "max-duration", hours: 1 },
      { kind: "weekday-unavailable", day: 0 },
      { kind: "hard-weekday", day: 3, note: "knee" },
      { kind: "none" },
    ]) {
      expect(PlanCreationLimitRuleSchema.safeParse(rule).success, JSON.stringify(rule)).toBe(false);
    }
    const rule = { kind: "weekday-unavailable", day: 1 };
    expect(PlanCreationLimitsSchema.safeParse({ rules: Array(32).fill(rule) }).success).toBe(true);
    expect(PlanCreationLimitsSchema.safeParse({ rules: Array(33).fill(rule) }).success).toBe(false);
  });

  it("keeps overrides optional and bounded", () => {
    expect(PlanCreationOverridesSchema.parse({})).toEqual({});
    for (const ftp of [
      { kind: "eftp", watts: 276 },
      { kind: "typed", watts: 50 },
      { kind: "test-first" },
      { kind: "by-feel" },
      { kind: "intervals-ftp" },
    ]) {
      expect(PlanCreationOverridesSchema.parse({ ftp }).ftp).toEqual(ftp);
    }
    for (const invalid of [
      { maxHardSessionsPerWeek: 0 },
      { maxHardSessionsPerWeek: 4 },
      { ftp: { kind: "typed", watts: 601 } },
      { start: "1998-02-30" },
      { primaryGoal: "Go fast" },
    ]) {
      expect(PlanCreationOverridesSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("holds exactly six weeks of history evidence", () => {
    expect(PlanCreationHistorySchema.parse(input.history)).toEqual(input.history);
    const weeks = input.history?.weeks ?? [];
    expect(
      PlanCreationHistorySchema.safeParse({ weeks: weeks.slice(1), longestRideSeconds: 0 }).success,
    ).toBe(false);
    expect(
      PlanCreationHistorySchema.safeParse({
        weeks: [...weeks.slice(1), { ...weeks[0], seconds: -1 }],
        longestRideSeconds: 0,
      }).success,
    ).toBe(false);
  });

  it("parses a legacy Draft unchanged and a Draft that carries its input", () => {
    expect(PlanCreationDraftSchema.parse(legacyDraft)).toEqual(legacyDraft);
    expect(PlanCreationDraftSchema.parse(legacyDraft)).not.toHaveProperty("input");
    expect(PlanCreationDraftSchema.parse({ ...legacyDraft, input }).input).toEqual(input);
    expect(
      PlanCreationDraftSchema.safeParse({ ...legacyDraft, input: { ...input, version: 1 } })
        .success,
    ).toBe(false);
  });

  it("still reads a v1 FTP answer through the moved FTP choice", () => {
    expect(
      PlanCreationAnswerSchema.parse({ kind: "ftp", ftp: { kind: "eftp", watts: 276 } }),
    ).toEqual({ kind: "ftp", ftp: { kind: "eftp", watts: 276 } });
    expect(
      PlanCreationAnswerSchema.safeParse({ kind: "ftp", ftp: { kind: "typed", watts: 49 } })
        .success,
    ).toBe(false);
  });
});
