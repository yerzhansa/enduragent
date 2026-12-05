import { describe, expect, it } from "vitest";
import {
  COACH_RPC_METHOD_NAMES,
  COACH_RPC_METHOD_REGISTRY,
  CoachRpcRequestEnvelopeSchema,
  ListPlanningRequestsRpcResultSchema,
  NoRpcEventSchema,
  PLAN_CREATION_QUICK_CHANGES,
  PlanCreationActivateRpcParamsSchema,
  PlanCreationActivateRpcResultSchema,
  PlanCreationCardDraftSchema,
  PlanCreationCardModelSchema,
  PlanCreationDiscardRpcParamsSchema,
  PlanCreationDiscardRpcResultSchema,
  PlanCreationDraftSchema,
  PlanCreationPreviewRpcParamsSchema,
  PlanCreationPreviewRpcResultSchema,
  PlanCreationQuickChangeRpcParamsSchema,
  PlanCreationReadLimitsRpcParamsSchema,
  PlanCreationReadLimitsRpcResultSchema,
  PlanCreationSetRpcParamsSchema,
  PlanCreationSetRpcResultSchema,
  PlanCreationStartRpcParamsSchema,
  PlanCreationStartRpcResultSchema,
  planCreationStep,
  type PlanCreationInput,
  type PlanCreationWeek,
} from "../src/index.js";

const creationId = "01J00000000000000000000000";
const candidateId = "01J0000000000000000000000A";
const command = { commandId: "set-1", creationId, expectedVersion: 3 };
const fingerprint = "c".repeat(64);

const week = {
  mode: "fixed",
  usableWeekdays: [2, 4, 6, 7],
  weeklyHoursLimit: 7,
  longestWorkoutHours: 3,
  baseline: "regular",
  source: { kind: "history", windowStart: "1998-10-19", windowEnd: "1998-11-29" },
} satisfies PlanCreationWeek;

const history = {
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

const input: PlanCreationInput = {
  version: 2,
  goal: { kind: "event-candidate", candidateId },
  week,
  limits: { rules: [] },
  overrides: { ftp: { kind: "intervals-ftp" } },
  history,
};

const legacySummary = {
  answerKey: "goal",
  title: "Main Goal",
  detail: "Build fitness",
  source: { kind: "athlete" },
  question: { kind: "goal-question", step: { current: 1, total: 9 }, prompt: "Goal?" },
  answer: { kind: "goal", goal: { kind: "fitness" } },
};

const draftBody = {
  kind: "draft",
  goal: { kind: "event", name: "Valley Gran Fondo", date: "1999-03-27" },
  mode: "fixed",
  start: "1998-12-07",
  end: "1999-03-27",
  spanKind: "Event preparation",
  computedWeeks: 16,
  weeks: [
    {
      number: 1,
      start: "1998-12-07",
      end: "1998-12-13",
      notes: [],
      workouts: [
        {
          id: "w1-template-1",
          name: "Controlled effort",
          kind: "hard",
          date: "1998-12-08",
          minutes: 70,
          pinned: false,
          power: null,
          guidance: "Use comfortable perceived effort or your known heart-rate guidance",
        },
      ],
    },
  ],
  notes: [],
  guidance: "Use comfortable perceived effort or your known heart-rate guidance",
  ftp: 248,
  supportingEvents: [],
  builderId: "cycling-creation-draft",
  builderVersion: "6",
  inputFingerprint: "a".repeat(64),
  outputFingerprint: "b".repeat(64),
};
const legacyDraft = { ...draftBody, answeredSummaries: [legacySummary] };
const draft = { ...draftBody, input };

const card = {
  creationId,
  version: 3,
  status: "in-progress",
  step: "draft",
  goal: input.goal,
  candidates: [
    {
      candidateId,
      name: "Valley Gran Fondo",
      date: "1999-03-27",
      priority: "A",
      weeksAway: 16,
    },
  ],
  week: {
    value: week,
    prefill: week,
    history,
    evidence: { fullestWeeksMeanSeconds: 25_200, riddenWeeks: 6, rideDayMinWeeks: 3 },
    window: { start: "1998-10-19", end: "1998-11-29" },
  },
  limits: { rules: [] },
  overrides: {},
  ftp: { kind: "intervals", watts: 248 },
  startDefault: "1998-12-07",
  draft,
  draftProblem: null,
  quickChanges: [...PLAN_CREATION_QUICK_CHANGES],
  calendarWindow: null,
};

const goalStep = {
  ...card,
  step: "goal",
  goal: null,
  week: { ...card.week, value: null },
  limits: null,
  draft: null,
  quickChanges: [],
};

describe("Plan creation card", () => {
  it("derives the step from the first missing input", () => {
    expect(PlanCreationCardModelSchema.parse(card)).toEqual(card);
    expect(PlanCreationCardModelSchema.parse(goalStep).step).toBe("goal");
    const steps = [
      [{ goal: null, week: { value: week }, limits: { rules: [] } }, "goal"],
      [{ goal: input.goal, week: { value: null }, limits: { rules: [] } }, "week"],
      [{ goal: input.goal, week: { value: week }, limits: null }, "limits"],
      [{ goal: input.goal, week: { value: week }, limits: { rules: [] } }, "draft"],
    ] as const;
    for (const [inputs, step] of steps) expect(planCreationStep(inputs)).toBe(step);
    expect(PlanCreationCardModelSchema.safeParse({ ...goalStep, step: "week" }).success).toBe(
      false,
    );
    expect(
      PlanCreationCardModelSchema.safeParse({
        ...card,
        step: "limits",
        limits: null,
        draft: null,
        quickChanges: [],
      }).success,
    ).toBe(true);
  });

  it("carries exactly one Draft or Draft problem, and only on the draft step", () => {
    const problem = { reason: "no-workouts", explanation: "No day in the Plan has room." };
    expect(
      PlanCreationCardModelSchema.safeParse({
        ...card,
        draft: null,
        draftProblem: problem,
        quickChanges: [],
      }).success,
    ).toBe(true);
    for (const forged of [
      { ...card, draft: null },
      { ...card, draftProblem: problem },
      { ...goalStep, draft },
      { ...goalStep, draftProblem: problem },
      { ...card, draft: null, draftProblem: problem },
    ])
      expect(PlanCreationCardModelSchema.safeParse(forged).success).toBe(false);
  });

  it("keeps the v1 question, check, commitment and readiness fields out", () => {
    for (const field of [
      { openQuestion: null },
      { pendingCheck: null },
      { pendingCommitment: null },
      { readiness: "ready" },
      { answeredSummaries: [] },
      { draftStale: false },
      { ftpWatts: 248 },
    ])
      expect(PlanCreationCardModelSchema.safeParse({ ...card, ...field }).success).toBe(false);
  });

  it("lists synced races with priority and weeks away", () => {
    const race = card.candidates[0];
    for (const priority of ["A", "B", "C", null])
      expect(
        PlanCreationCardModelSchema.safeParse({ ...card, candidates: [{ ...race, priority }] })
          .success,
      ).toBe(true);
    for (const forged of [
      { ...race, priority: "D" },
      { ...race, weeksAway: -1 },
      { ...race, sourceLabel: "Intervals.icu event" },
    ])
      expect(PlanCreationCardModelSchema.safeParse({ ...card, candidates: [forged] }).success).toBe(
        false,
      );
  });

  it("names where the FTP comes from", () => {
    for (const ftp of [
      { kind: "intervals", watts: 248 },
      { kind: "estimate", watts: 231 },
      { kind: "none", reason: "not-connected" },
      { kind: "none", reason: "no-ride-settings" },
      { kind: "none", reason: "no-estimate" },
    ])
      expect(PlanCreationCardModelSchema.safeParse({ ...card, ftp }).success).toBe(true);
    for (const ftp of [{ kind: "intervals" }, { kind: "none" }, { kind: "typed", watts: 250 }])
      expect(PlanCreationCardModelSchema.safeParse({ ...card, ftp }).success).toBe(false);
  });

  it("hydrates through planning requests", () => {
    expect(
      ListPlanningRequestsRpcResultSchema.parse({ deliveries: [], planCreation: card })
        .planCreation,
    ).toEqual(card);
  });
});

describe("Plan creation Draft", () => {
  it("reads a legacy Draft unchanged and keeps its summaries untyped", () => {
    const parsed = PlanCreationDraftSchema.parse(legacyDraft);
    expect(parsed).toEqual(legacyDraft);
    expect(
      PlanCreationDraftSchema.parse({
        ...legacyDraft,
        answeredSummaries: [{ ...legacySummary, answer: { kind: "success", anything: true } }],
      }).answeredSummaries?.[0]?.answer,
    ).toEqual({ kind: "success", anything: true });
    expect(
      PlanCreationDraftSchema.safeParse({
        ...legacyDraft,
        answeredSummaries: Array(17).fill(legacySummary),
      }).success,
    ).toBe(false);
  });

  it("parses a v2 Draft without summaries and requires its input on the Card", () => {
    expect(PlanCreationDraftSchema.parse(draft)).not.toHaveProperty("answeredSummaries");
    expect(PlanCreationCardDraftSchema.parse(draft)).toEqual(draft);
    expect(PlanCreationCardDraftSchema.safeParse(draftBody).success).toBe(false);
    expect(PlanCreationCardDraftSchema.safeParse({ ...draft, answeredSummaries: [] }).success).toBe(
      false,
    );
    expect(PlanCreationCardDraftSchema.safeParse({ ...draft, extra: true }).success).toBe(false);
  });

  it("defaults Supporting Events for existing revisions", () => {
    const { supportingEvents: _events, ...earlier } = legacyDraft;
    expect(PlanCreationDraftSchema.parse(earlier).supportingEvents).toEqual([]);
  });
});

describe("Plan creation commands", () => {
  it("sets one typed input per key", () => {
    const values = {
      goal: [{ kind: "focus", focus: "endurance", weeks: 10 }, week],
      week: [week, { kind: "focus", focus: "general", weeks: 8 }],
      limits: [{ rules: [{ kind: "weekday-unavailable", day: 4 }] }, { rules: "none" }],
      overrides: [{ start: "1998-12-14", maxHardSessionsPerWeek: 1 }, { maxHard: 1 }],
    } as const;
    for (const [key, [valid, invalid]] of Object.entries(values)) {
      expect(PlanCreationSetRpcParamsSchema.parse({ ...command, key, value: valid })).toEqual({
        ...command,
        key,
        value: valid,
      });
      expect(
        PlanCreationSetRpcParamsSchema.safeParse({ ...command, key, value: invalid }).success,
      ).toBe(false);
    }
    for (const forged of [
      { ...command, key: "success", value: {} },
      { ...command, key: "goal", value: { kind: "fitness" } },
      { ...command, key: "limits", value: { rules: [] }, text: "Away Thursday" },
      { ...command, key: "week", value: week, expectedVersion: 0 },
      { ...command, key: "week", value: week, commandId: "" },
      { ...command, answer: { kind: "goal", goal: { kind: "fitness" } } },
    ])
      expect(PlanCreationSetRpcParamsSchema.safeParse(forged).success).toBe(false);
    expect(PlanCreationSetRpcResultSchema.parse({ status: "set", planCreation: card })).toEqual({
      status: "set",
      planCreation: card,
    });
    for (const reason of [
      "stale-version",
      "command-conflict",
      "no-unfinished-creation",
      "invalid-input",
    ])
      expect(
        PlanCreationSetRpcResultSchema.safeParse({ status: "rejected", reason, planCreation: null })
          .success,
      ).toBe(true);
    for (const reason of ["answer-not-expected", "invalid-answer", "commitments-pending"])
      expect(
        PlanCreationSetRpcResultSchema.safeParse({ status: "rejected", reason, planCreation: null })
          .success,
      ).toBe(false);
  });

  it("names the three quick changes as typed commands", () => {
    for (const change of PLAN_CREATION_QUICK_CHANGES)
      expect(PlanCreationQuickChangeRpcParamsSchema.parse({ ...command, change }).change).toBe(
        change,
      );
    expect(
      PlanCreationQuickChangeRpcParamsSchema.safeParse({ ...command, change: "fewer-hours" })
        .success,
    ).toBe(false);
    expect(
      PlanCreationQuickChangeRpcParamsSchema.safeParse({
        ...command,
        change: "start-a-week-later",
        message: "Start a week later",
      }).success,
    ).toBe(false);
  });

  it("reads limits from bounded text and returns rules without storing words", () => {
    expect(PlanCreationReadLimitsRpcParamsSchema.parse({ text: "  Away Thursday  " })).toEqual({
      text: "Away Thursday",
    });
    for (const text of ["", "   ", "x".repeat(2001)])
      expect(PlanCreationReadLimitsRpcParamsSchema.safeParse({ text }).success).toBe(false);
    expect(
      PlanCreationReadLimitsRpcParamsSchema.safeParse({ text: "Away Thursday", creationId })
        .success,
    ).toBe(false);
    const read = {
      status: "read",
      rules: [
        { kind: "no-hard-training", end: "1998-12-20" },
        { kind: "time-off", start: "1998-12-24", end: "1998-12-27" },
        { kind: "fixed-ride", day: 6, minutes: 120, effort: "easy" },
      ],
      unmatched: ["the dentist"],
    };
    expect(PlanCreationReadLimitsRpcResultSchema.parse(read)).toEqual(read);
    expect(
      PlanCreationReadLimitsRpcResultSchema.parse({ ...read, unmatched: ["  the dentist  "] }),
    ).toEqual(read);
    expect(PlanCreationReadLimitsRpcResultSchema.parse({ ...read, unmatched: [] })).toEqual({
      ...read,
      unmatched: [],
    });
    expect(PlanCreationReadLimitsRpcResultSchema.parse({ status: "failed" })).toEqual({
      status: "failed",
    });
    for (const forged of [
      { ...read, unread: true },
      { ...read, unmatched: "the dentist" },
      { ...read, unmatched: [""] },
      { ...read, unmatched: ["x".repeat(201)] },
      { ...read, unmatched: Array(6).fill("the dentist") },
      { ...read, text: "Away Thursday" },
      { ...read, rules: [{ kind: "injury", note: "knee" }] },
      { status: "read", rules: [] },
    ])
      expect(PlanCreationReadLimitsRpcResultSchema.safeParse(forged).success).toBe(false);
  });

  it("previews a Draft as a query with optional unconfirmed limits", () => {
    const query = { creationId, expectedVersion: 3 };
    expect(PlanCreationPreviewRpcParamsSchema.parse(query)).toEqual(query);
    expect(
      PlanCreationPreviewRpcParamsSchema.parse({ ...query, limits: { rules: [] } }).limits,
    ).toEqual({ rules: [] });
    expect(
      PlanCreationPreviewRpcParamsSchema.safeParse({ ...query, commandId: "preview" }).success,
    ).toBe(false);
    expect(PlanCreationPreviewRpcResultSchema.parse({ status: "previewed", draft })).toEqual({
      status: "previewed",
      draft,
    });
    expect(
      PlanCreationPreviewRpcResultSchema.safeParse({ status: "previewed", draft: legacyDraft })
        .success,
    ).toBe(false);
    expect(
      PlanCreationPreviewRpcResultSchema.parse({ status: "no-workouts", explanation: "No room." })
        .status,
    ).toBe("no-workouts");
    for (const reason of ["stale-version", "no-unfinished-creation", "not-ready"])
      expect(
        PlanCreationPreviewRpcResultSchema.safeParse({
          status: "rejected",
          reason,
          planCreation: card,
        }).success,
      ).toBe(true);
    expect(
      PlanCreationPreviewRpcResultSchema.safeParse({
        status: "rejected",
        reason: "commitments-pending",
        explanation: "Clarify or cancel the pending commitment correction.",
        planCreation: card,
      }).success,
    ).toBe(false);
  });

  it("activates against the Draft the athlete saw", () => {
    const params = { ...command, incumbent: null, outputFingerprint: fingerprint };
    expect(PlanCreationActivateRpcParamsSchema.parse(params)).toEqual(params);
    const { outputFingerprint: _fingerprint, ...withoutFingerprint } = params;
    for (const forged of [
      withoutFingerprint,
      { ...params, outputFingerprint: "C".repeat(64) },
      { ...params, incumbent: { planId: "plan", version: 1 } },
      { ...params, draft },
    ])
      expect(PlanCreationActivateRpcParamsSchema.safeParse(forged).success).toBe(false);
    const activated = {
      status: "activated",
      creationId,
      planId: candidateId,
      closedPlanId: null,
      activatedAt: "1998-12-05",
    };
    expect(PlanCreationActivateRpcResultSchema.parse(activated)).toEqual(activated);
    expect(
      PlanCreationActivateRpcResultSchema.parse({ status: "draft-changed", planCreation: card })
        .status,
    ).toBe("draft-changed");
    expect(
      PlanCreationActivateRpcResultSchema.safeParse({
        status: "draft-changed",
        planCreation: goalStep,
      }).success,
    ).toBe(false);
    for (const reason of ["not-ready", "no-workouts"])
      expect(
        PlanCreationActivateRpcResultSchema.safeParse({
          status: "rejected",
          reason,
          planCreation: null,
        }).success,
      ).toBe(true);
    for (const reason of ["commitments-pending", "draft-changed"])
      expect(
        PlanCreationActivateRpcResultSchema.safeParse({
          status: "rejected",
          reason,
          planCreation: null,
        }).success,
      ).toBe(false);
    const { status: _status, ...v1Result } = activated;
    expect(PlanCreationActivateRpcResultSchema.safeParse(v1Result).success).toBe(false);
  });

  it("keeps start and discard unchanged", () => {
    expect(PlanCreationStartRpcParamsSchema.parse({ commandId: "start" })).toEqual({
      commandId: "start",
    });
    const started = { status: "started", outcome: "created", planCreation: goalStep };
    expect(PlanCreationStartRpcResultSchema.parse(started)).toEqual(started);
    expect(PlanCreationDiscardRpcParamsSchema.parse(command)).toEqual(command);
    expect(PlanCreationDiscardRpcResultSchema.parse({ status: "discarded" })).toEqual({
      status: "discarded",
    });
  });

  it("registers the v2 methods with strict envelopes and no progress events", () => {
    const methods = [
      "plan_creation.start",
      "plan_creation.set",
      "plan_creation.quick_change",
      "plan_creation.read_limits",
      "plan_creation.preview",
      "plan_creation.discard",
      "plan_creation.activate",
    ] as const;
    expect(COACH_RPC_METHOD_NAMES.filter((name) => name.startsWith("plan_creation."))).toEqual(
      methods,
    );
    expect(COACH_RPC_METHOD_NAMES).not.toContain("plan_creation.answer");
    for (const method of methods)
      expect(COACH_RPC_METHOD_REGISTRY[method].eventSchema).toBe(NoRpcEventSchema);
    const params = {
      "plan_creation.start": { commandId: "start" },
      "plan_creation.set": { ...command, key: "week", value: week },
      "plan_creation.quick_change": { ...command, change: "start-a-week-later" },
      "plan_creation.read_limits": { text: "Away Thursday" },
      "plan_creation.preview": { creationId, expectedVersion: 3 },
      "plan_creation.discard": command,
      "plan_creation.activate": { ...command, incumbent: null, outputFingerprint: fingerprint },
    } as const;
    for (const method of methods) {
      const envelope = { jsonrpc: "2.0", id: 1, method, params: params[method] };
      expect(CoachRpcRequestEnvelopeSchema.parse(envelope)).toEqual(envelope);
      expect(CoachRpcRequestEnvelopeSchema.safeParse({ ...envelope, extra: true }).success).toBe(
        false,
      );
    }
    expect(
      CoachRpcRequestEnvelopeSchema.safeParse({
        jsonrpc: "2.0",
        id: 1,
        method: "plan_creation.answer",
        params: { ...command, answer: { kind: "goal", goal: { kind: "fitness" } } },
      }).success,
    ).toBe(false);
  });
});
