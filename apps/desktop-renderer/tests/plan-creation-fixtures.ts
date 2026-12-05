import {
  PlanCreationCardModelSchema,
  type PlanCreationCardDraft,
  type PlanCreationCardModel,
  type PlanCreationHistory,
  type PlanCreationInput,
  type PlanCreationWeek,
} from "@enduragent/coach-contract";

export const CREATION_ID = "01J00000000000000000000000";
export const CANDIDATE_ID = "01J0000000000000000000000A";
export const SECOND_CANDIDATE_ID = "01J0000000000000000000000B";

export const HISTORY_WEEK: PlanCreationWeek = {
  mode: "fixed",
  usableWeekdays: [2, 4, 6, 7],
  weeklyHoursLimit: 7,
  longestWorkoutHours: 3,
  baseline: "regular",
  source: { kind: "history", windowStart: "1998-10-19", windowEnd: "1998-11-29" },
};

export const HISTORY: PlanCreationHistory = {
  weeks: [
    { start: "1998-10-19", rides: 4, seconds: 21_960 },
    { start: "1998-10-26", rides: 4, seconds: 24_840 },
    { start: "1998-11-02", rides: 3, seconds: 18_000 },
    { start: "1998-11-09", rides: 4, seconds: 25_560 },
    { start: "1998-11-16", rides: 4, seconds: 23_040 },
    { start: "1998-11-23", rides: 4, seconds: 25_200 },
  ],
  longestRideSeconds: 10_920,
};

const PHASES = [
  { block: "base", emphasis: "base-building", easier: false },
  { block: "base", emphasis: "aerobic-development", easier: true },
  { block: "build", emphasis: "threshold", easier: false },
] as const;

export function planCreationDraft(
  input: PlanCreationInput,
  overrides: Partial<PlanCreationCardDraft> = {},
): PlanCreationCardDraft {
  return {
    kind: "draft",
    input,
    goal: { kind: "event", name: "Valley Gran Fondo", date: "1998-12-27" },
    mode: "fixed",
    start: "1998-12-07",
    end: "1998-12-27",
    spanKind: "Event preparation",
    computedWeeks: 3,
    weeks: PHASES.map((phase, index) => ({
      number: index + 1,
      start: `1998-12-${String(7 + index * 7).padStart(2, "0")}`,
      end: `1998-12-${String(13 + index * 7).padStart(2, "0")}`,
      notes: [],
      phase,
      workouts: [
        {
          id: `w${index + 1}-hard`,
          name: "Controlled effort",
          kind: "hard",
          date: `1998-12-${String(8 + index * 7).padStart(2, "0")}`,
          minutes: 75,
          pinned: false,
          power: null,
          guidance: "Use comfortable perceived effort or your known heart-rate guidance",
          content: {
            version: 1,
            zone: "sweet-spot",
            load: 80,
            why: "sustained-power",
            blocks: [
              {
                kind: "step",
                step: { part: "warm-up", seconds: 900, target: { kind: "steady", percent: 55 } },
              },
              {
                kind: "repeat",
                times: 3,
                steps: [
                  { part: "interval", seconds: 780, target: { kind: "range", low: 88, high: 94 } },
                  { part: "recovery", seconds: 300, target: { kind: "steady", percent: 50 } },
                ],
              },
              {
                kind: "step",
                step: { part: "cool-down", seconds: 360, target: { kind: "steady", percent: 50 } },
              },
            ],
          },
        },
        {
          id: `w${index + 1}-long`,
          name: "Long ride",
          kind: "long",
          date: `1998-12-${String(13 + index * 7).padStart(2, "0")}`,
          minutes: 155,
          pinned: false,
          power: null,
          guidance: "Ride steady and easy",
        },
      ],
    })),
    notes: [],
    guidance: "Use comfortable perceived effort or your known heart-rate guidance",
    ftp: 248,
    supportingEvents: [],
    builderId: "cycling-creation-draft",
    builderVersion: "6",
    inputFingerprint: "a".repeat(64),
    outputFingerprint: "b".repeat(64),
    ...overrides,
  };
}

type Step = PlanCreationCardModel["step"];

export function planCreationCard(
  step: Step,
  overrides: Partial<PlanCreationCardModel> = {},
): PlanCreationCardModel {
  const goal =
    step === "goal" ? null : { kind: "event-candidate" as const, candidateId: CANDIDATE_ID };
  const week = step === "goal" || step === "week" ? null : HISTORY_WEEK;
  const limits = step === "draft" ? { rules: [] } : null;
  const base: PlanCreationCardModel = {
    creationId: CREATION_ID,
    version: 3,
    status: step === "draft" ? "review" : "in-progress",
    step,
    goal,
    candidates: [
      {
        candidateId: CANDIDATE_ID,
        name: "Valley Gran Fondo",
        date: "1998-12-27",
        priority: "A",
        weeksAway: 3,
      },
      {
        candidateId: SECOND_CANDIDATE_ID,
        name: "Spring Crit Series",
        date: "1999-02-14",
        priority: "B",
        weeksAway: 10,
      },
    ],
    week: {
      value: week,
      prefill: HISTORY_WEEK,
      history: HISTORY,
      evidence: { fullestWeeksMeanSeconds: 25_200, riddenWeeks: 6, rideDayMinWeeks: 3 },
      window: { start: "1998-10-19", end: "1998-11-29" },
    },
    limits,
    overrides: {},
    ftp: { kind: "intervals", watts: 248 },
    startDefault: "1998-12-07",
    draft: null,
    draftProblem: null,
    quickChanges: [],
    calendarWindow: null,
  };
  const merged = { ...base, ...overrides };
  const draft =
    merged.step === "draft" && merged.draft === null && merged.draftProblem === null
      ? planCreationDraft({
          version: 2,
          goal: merged.goal ?? { kind: "event-candidate", candidateId: CANDIDATE_ID },
          week: merged.week.value ?? HISTORY_WEEK,
          limits: merged.limits ?? { rules: [] },
          overrides: {
            ...merged.overrides,
            ftp: merged.overrides.ftp ?? { kind: "intervals-ftp" },
          },
          history: HISTORY,
        })
      : merged.draft;
  return PlanCreationCardModelSchema.parse({
    ...merged,
    draft,
    quickChanges:
      overrides.quickChanges ??
      (draft === null ? [] : ["one-less-hard-day", "longer-weekend-ride", "start-a-week-later"]),
  });
}
