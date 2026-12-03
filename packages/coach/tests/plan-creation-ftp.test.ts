import { createHash } from "node:crypto";
import { describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import {
  PlanCreationDraftSchema,
  type PlanCreationAnswerInput,
  type PlanCreationAnswerRpcResult,
  type PlanCreationCardModel,
  type PlanChangeIntent,
} from "@enduragent/coach-contract";
import { canonicalJson } from "@enduragent/kernel/archive";
import { createPlanCreationRepository, createPlanRepository } from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCyclingPlanFtpAdapter, workoutContent } from "@enduragent/sport-cycling";
import { createPlanChangeOperations } from "../src/plan-change-operations.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import type { FtpFacts } from "../src/plan-creation-ftp.js";

const today = "1998-01-05";
const id = (value: string) => `${"0".repeat(26 - value.length)}${value}`;

const fitnessGoal: PlanCreationAnswerInput = { kind: "goal", goal: { kind: "fitness" } };
const fixedAvailability: PlanCreationAnswerInput = {
  kind: "availability",
  mode: "fixed",
  weeklyHoursLimit: 6,
  longestWorkoutHours: 2,
  usableWeekdays: [1, 3, 6],
};
const noRestriction: PlanCreationAnswerInput = {
  kind: "restriction",
  restriction: { kind: "none" },
};
const fitnessAnswers: readonly PlanCreationAnswerInput[] = [
  fitnessGoal,
  { kind: "plan-length", weeks: 4 },
  { kind: "schedule-mode", mode: "fixed" },
  fixedAvailability,
  { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
  { kind: "commitments", commitments: { kind: "none" } },
  { kind: "baseline", baseline: "regular" },
  { kind: "success", success: { kind: "fitness-choice", choice: "climb-stronger" } },
];
const eventAnswers: readonly PlanCreationAnswerInput[] = [
  ...fitnessAnswers.slice(2, 7),
  { kind: "success", success: { kind: "event-finish", choice: "finish-fast" } },
];
const ftp = (choice: Extract<PlanCreationAnswerInput, { kind: "ftp" }>["ftp"]) =>
  ({ kind: "ftp", ftp: choice }) satisfies PlanCreationAnswerInput;

const estimate: FtpFacts = { kind: "no-ftp", estimateWatts: 276 };
const intervalsFtp: FtpFacts = { kind: "has-ftp", watts: 281 };
const noEstimate: FtpFacts = { kind: "no-ftp", estimateWatts: null };

const testRow = {
  choice: "test-first",
  label: "Plan a 20-minute test first",
  detail:
    "Your Plan starts with the test on Mon 5 Jan. Targets are by feel until it sets your FTP.",
};
const intervalsRow = {
  choice: "intervals-ftp",
  label: "Use 281 W from intervals.icu",
  detail: "Your FTP in intervals.icu. The app doesn’t change it.",
};
const intervalsTestRow = {
  choice: "test-first",
  label: "Plan a 20-minute test first",
  detail:
    "Your Plan starts with the test on Mon 5 Jan. Targets use 281 W until you confirm the FTP it proposes.",
};
const intervalsNote =
  "intervals.icu now has an FTP: 281 W, so the Plan uses it. Every target is a % of FTP.";
const byFeelRow = {
  choice: "by-feel",
  label: "Build without an FTP for now (targets by feel)",
  detail: "Workouts go to intervals.icu without watts. Set an FTP later and they get targets.",
};
const typedRow = (estimateWatts: number | null) => ({
  label: "Type my FTP",
  detail: "Whole watts, from 50 to 600.",
  estimateWatts,
});
const estimateNote =
  "intervals.icu has no FTP for you, only an estimate. Every target is a % of FTP, so this number sets every workout.";
const noEstimateNote =
  "intervals.icu has no FTP and no estimate from your rides yet. Every target is a % of FTP.";
const noRideNote =
  "intervals.icu has no cycling settings yet, so the app can’t save an FTP there. Add Ride in your intervals.icu sport settings, then sync.";
const notConnectedNote =
  "intervals.icu isn’t connected, so the app can’t see an FTP or an estimate. If intervals.icu has an FTP when you connect, the app uses it. Every target is a % of FTP.";

async function harness(initial?: FtpFacts) {
  let facts: FtpFacts = initial ?? intervalsFtp;
  let day = today;
  let sequence = 100;
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  const repository = createPlanCreationRepository(store);
  const identity = {
    deviceId: async () => "ftp-test-device",
    newUlid: () => id(`${++sequence}`),
    hlcStamp: () => ({ physicalMs: 883_958_400_000, counter: sequence }),
  };
  const host = createPlanCreationOperations({
    store,
    repository,
    identity,
    crypto: globalThis.crypto,
    eventCandidates: {
      read: async () => [{ name: "Hill climb", date: "1998-02-01", sourceLabel: "Calendar" }],
    },
    eventSources: { read: async () => [] },
    ...(initial === undefined ? {} : { ftpFacts: { read: async () => facts } }),
    today: () => day,
    todayDateKey: () => Number(day.replaceAll("-", "")),
    now: () => Date.parse(`${day}T12:00:00Z`),
  });
  const started = await host["plan_creation.start"]({ commandId: "start" });
  if (started.status !== "started") throw new Error("Expected creation");
  let card = started.planCreation;
  const submit = (answer: PlanCreationAnswerInput): Promise<PlanCreationAnswerRpcResult> =>
    host["plan_creation.answer"]({
      commandId: `answer-${++sequence}`,
      creationId: card.creationId,
      expectedVersion: card.version,
      answer,
    });
  const answer = async (value: PlanCreationAnswerInput): Promise<PlanCreationCardModel> => {
    const result = await submit(value);
    if (result.status !== "answered") throw new Error(`Expected answered, got ${result.reason}`);
    card = result.planCreation;
    return card;
  };
  const answerAll = async (values: readonly PlanCreationAnswerInput[]) => {
    for (const value of values) await answer(value);
    return card;
  };
  const preview = async () => {
    const result = await host["plan_creation.preview"]({
      commandId: `preview-${++sequence}`,
      creationId: card.creationId,
      expectedVersion: card.version,
    });
    if (result.status !== "previewed" || result.planCreation.draft === null)
      throw new Error(`Expected a Draft, got ${JSON.stringify(result)}`);
    card = result.planCreation;
    return { card, draft: result.planCreation.draft };
  };
  const reread = async () => {
    const read = await host.readCard();
    if (read === null) throw new Error("Expected a creation");
    card = read;
    return card;
  };
  const changes = createPlanChangeOperations({
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey: () => 19980105,
    now: () => Date.parse(`${today}T12:00:00Z`),
    calendarConnected: async () => false,
    ftp: createCyclingPlanFtpAdapter({
      readManual: async () => null,
      readIntervalsFtp: async () => null,
      readIntervalsEftp: async () => null,
      saveManual: async () => {},
      refreshIntervals: async () => {},
    }),
    logger: { warn: () => {} },
    eventSources: { read: async () => [] },
  });
  const change = async (intent: PlanChangeIntent, expectedVersion: number) => {
    const listed = await host["plan.list"]({});
    const planId = listed.active?.planId ?? "";
    const preview = await changes["plan_change.preview"]({
      commandId: `change-${++sequence}`,
      planId,
      expectedVersion,
      intent,
    });
    if (preview.status !== "previewed")
      throw new Error(`Expected a preview: ${JSON.stringify(preview)}`);
    const applied = await changes["plan_change.apply"]({
      commandId: `apply-${++sequence}`,
      planId,
      changeId: preview.change.changeId,
      expectedVersion,
      decision: "apply",
    });
    const rows = await createPlanRepository(store).readWorkouts(planId);
    return { preview: preview.change, applied, rows };
  };
  return {
    host,
    store,
    change,
    card: () => card,
    answer,
    answerAll,
    submit,
    preview,
    reread,
    setFacts: (next: FtpFacts) => {
      facts = next;
    },
    setToday: (next: string) => {
      day = next;
    },
  };
}

describe("Plan creation's FTP question", () => {
  it("is never asked while the live FTP input is left at its default", async () => {
    const test = await harness();
    expect(test.card().openQuestion?.step).toEqual({ current: 1, total: 9 });
    await test.answerAll(fitnessAnswers);
    expect(test.card().openQuestion).toMatchObject({
      kind: "restriction-question",
      step: { current: 9, total: 9 },
    });
    expect(await test.answer(noRestriction)).toMatchObject({
      readiness: "ready",
      openQuestion: null,
    });
  });

  it.each([
    ["has an FTP", intervalsFtp, 9],
    ["has only an eFTP", estimate, 10],
    ["has no FTP and no eFTP", noEstimate, 10],
    ["has no Ride settings", { kind: "no-ride-settings" }, 10],
    ["is not connected", { kind: "not-connected" }, 10],
  ] satisfies readonly [string, FtpFacts, number][])(
    "counts every Fitness question as N of N when intervals.icu %s",
    async (_label, facts, total) => {
      const test = await harness(facts);
      const steps = [test.card().openQuestion?.step];
      for (const value of [...fitnessAnswers, noRestriction])
        steps.push((await test.answer(value)).openQuestion?.step);
      const asked = steps.filter((step) => step !== undefined);
      expect(asked).toEqual(
        Array.from({ length: total }, (_, index) => ({ current: index + 1, total })),
      );
      expect(test.card().openQuestion?.kind ?? null).toBe(total === 10 ? "ftp-question" : null);
    },
  );

  it("counts an Event Plan as 9 of 9 after the goal question", async () => {
    const test = await harness(noEstimate);
    const goal = test.card().openQuestion;
    if (goal?.kind !== "goal-question") throw new Error("Expected the goal question");
    expect(goal.step).toEqual({ current: 1, total: 10 });
    const candidateId = goal.candidates[0]?.candidateId ?? "";
    const steps = [];
    for (const value of [
      { kind: "goal", goal: { kind: "event-candidate", candidateId } } as const,
      ...eventAnswers,
      noRestriction,
    ])
      steps.push((await test.answer(value)).openQuestion?.step);
    expect(steps).toEqual(
      Array.from({ length: 8 }, (_, index) => ({ current: index + 2, total: 9 })),
    );
    expect(test.card().openQuestion?.kind).toBe("ftp-question");
  });

  it.each([
    [
      "an eFTP",
      estimate,
      [
        {
          choice: "eftp",
          watts: 276,
          label: "Use 276 W as my FTP",
          detail:
            "intervals.icu’s estimate from your rides (eFTP). Set as your FTP in intervals.icu when you approve your first two weeks.",
        },
        testRow,
      ],
      typedRow(276),
      estimateNote,
    ],
    ["no FTP and no eFTP", noEstimate, [testRow, byFeelRow], typedRow(null), noEstimateNote],
    ["no Ride settings", { kind: "no-ride-settings" }, [testRow, byFeelRow], undefined, noRideNote],
    [
      "no connection",
      { kind: "not-connected" },
      [testRow, byFeelRow],
      typedRow(null),
      notConnectedNote,
    ],
  ] satisfies readonly [string, FtpFacts, unknown[], unknown, string][])(
    "offers the rows for %s, with Type my FTP last",
    async (_label, facts, options, typedOption, note) => {
      const test = await harness(facts);
      await test.answerAll([...fitnessAnswers, noRestriction]);
      expect(test.card().openQuestion).toEqual({
        kind: "ftp-question",
        step: { current: 10, total: 10 },
        prompt: "Set your FTP before the Plan is built",
        options,
        ...(typedOption === undefined ? {} : { typedOption }),
        note,
      });
    },
  );

  it.each([
    [
      "a no-hard restriction with no end date",
      estimate,
      { kind: "no-hard-training" },
      "No test: your restriction “No hard training for now” covers the whole Plan.",
    ],
    [
      "a no-hard restriction to the Plan's end",
      noEstimate,
      { kind: "no-hard-training", endDate: "1998-02-01" },
      "No test: your restriction “No hard training until 1 Feb 1998” covers the whole Plan.",
    ],
    [
      "a 45-minute duration limit",
      { kind: "not-connected" },
      { kind: "max-duration", hours: 0.75 },
      "No test: no training day in your Plan has 60 minutes for it.",
    ],
  ] satisfies readonly [
    string,
    FtpFacts,
    Extract<PlanCreationAnswerInput, { kind: "restriction" }>["restriction"],
    string,
  ][])(
    "leaves the test out under %s and says why first",
    async (_label, facts, restriction, line) => {
      const test = await harness(facts);
      await test.answerAll([...fitnessAnswers, { kind: "restriction", restriction }]);
      const question = test.card().openQuestion;
      if (question?.kind !== "ftp-question") throw new Error("Expected the FTP question");
      expect(question.options.map((option) => option.choice)).not.toContain("test-first");
      expect(question.note.startsWith(`${line} intervals.icu`)).toBe(true);
      expect((await test.submit(ftp({ kind: "test-first" }))).status).toBe("rejected");
    },
  );

  it.each([
    [
      "inside the race window",
      "1998-01-27",
      "No test: the only days that could hold it are in the last 7 days before your Event.",
    ],
    [
      "the day before the Event",
      "1998-01-31",
      "No test: your restriction “No hard training until 31 Jan 1998” covers the whole Plan.",
    ],
  ])(
    "leaves the test out of an Event Plan whose restriction ends %s",
    async (_label, endDate, line) => {
      const test = await harness(noEstimate);
      const goal = test.card().openQuestion;
      if (goal?.kind !== "goal-question") throw new Error("Expected the goal question");
      await test.answerAll([
        {
          kind: "goal",
          goal: { kind: "event-candidate", candidateId: goal.candidates[0]?.candidateId ?? "" },
        },
        ...eventAnswers,
        { kind: "restriction", restriction: { kind: "no-hard-training", endDate } },
      ]);
      const question = test.card().openQuestion;
      if (question?.kind !== "ftp-question") throw new Error("Expected the FTP question");
      expect(question.options.map((option) => option.choice)).not.toContain("test-first");
      expect(question.note).toBe(`${line} ${noEstimateNote}`);
    },
  );

  it("names the first usable day after a dated restriction", async () => {
    const test = await harness(noEstimate);
    await test.answerAll([
      ...fitnessAnswers,
      { kind: "restriction", restriction: { kind: "no-hard-training", endDate: "1998-01-08" } },
    ]);
    expect(test.card().openQuestion).toMatchObject({
      options: [
        { choice: "test-first", detail: expect.stringContaining("on Sat 10 Jan.") },
        { choice: "by-feel" },
      ],
    });
    expect(await test.answer(ftp({ kind: "test-first" }))).toMatchObject({
      answeredSummaries: expect.arrayContaining([
        expect.objectContaining({ answerKey: "ftp", detail: "Test first, on Sat 10 Jan" }),
      ]),
    });
  });

  it("leaves only Build without when there are no Ride settings and no day fits the test", async () => {
    const test = await harness({ kind: "no-ride-settings" });
    await test.answerAll([
      ...fitnessAnswers,
      { kind: "restriction", restriction: { kind: "no-hard-training" } },
    ]);
    expect(test.card().openQuestion).toMatchObject({ options: [byFeelRow] });
    expect(test.card().openQuestion).not.toHaveProperty("typedOption");
  });

  it("is never asked after No training for now", async () => {
    const test = await harness(noEstimate);
    await test.answerAll(fitnessAnswers);
    expect(test.card().openQuestion?.step).toEqual({ current: 9, total: 10 });
    expect(
      await test.answer({ kind: "restriction", restriction: { kind: "no-training" } }),
    ).toMatchObject({ readiness: "ready", openQuestion: null });
    expect((await test.submit(ftp({ kind: "by-feel" }))).status).toBe("rejected");
  });

  it.each([
    [estimate, ftp({ kind: "eftp", watts: 276 }), "276 W, set in intervals.icu when you approve"],
    [estimate, ftp({ kind: "typed", watts: 376 }), "376 W, set in intervals.icu when you approve"],
    [estimate, ftp({ kind: "test-first" }), "Test first, on Mon 5 Jan"],
    [noEstimate, ftp({ kind: "by-feel" }), "None for now, targets by feel"],
    [
      { kind: "not-connected" },
      ftp({ kind: "typed", watts: 50 }),
      "50 W, set in intervals.icu when you approve",
    ],
  ] satisfies readonly [FtpFacts, PlanCreationAnswerInput, string][])(
    "records %o's answer %o as %s",
    async (facts, answer, detail) => {
      const test = await harness(facts);
      await test.answerAll([...fitnessAnswers, noRestriction]);
      const card = await test.answer(answer);
      expect(card).toMatchObject({ readiness: "ready", openQuestion: null });
      expect(card.answeredSummaries.at(-1)).toMatchObject({
        answerKey: "ftp",
        title: "FTP",
        detail,
        source: { kind: "athlete" },
        answer,
        question: { kind: "ftp-question" },
      });
    },
  );

  it.each([
    ["an eFTP that is not intervals.icu's", estimate, ftp({ kind: "eftp", watts: 280 })],
    ["Build without beside an eFTP", estimate, ftp({ kind: "by-feel" })],
    ["an eFTP without one", noEstimate, ftp({ kind: "eftp", watts: 276 })],
    [
      "a typed FTP with no Ride settings",
      { kind: "no-ride-settings" },
      ftp({ kind: "typed", watts: 250 }),
    ],
    ["an eFTP while not connected", { kind: "not-connected" }, ftp({ kind: "eftp", watts: 276 })],
    ["intervals.icu's FTP without one", estimate, ftp({ kind: "intervals-ftp" })],
  ] satisfies readonly [string, FtpFacts, PlanCreationAnswerInput][])(
    "refuses %s",
    async (_label, facts, answer) => {
      const test = await harness(facts);
      await test.answerAll([...fitnessAnswers, noRestriction]);
      expect(await test.submit(answer)).toMatchObject({
        status: "rejected",
        reason: "invalid-answer",
        planCreation: { openQuestion: { kind: "ftp-question" } },
      });
    },
  );

  it("keeps an answered FTP when intervals.icu gets an FTP later, so the Draft stays current", async () => {
    const test = await harness(noEstimate);
    await test.answerAll([...fitnessAnswers, noRestriction, ftp({ kind: "by-feel" })]);
    const { draft } = await test.preview();
    test.setFacts(intervalsFtp);
    const card = await test.reread();
    expect(card).toMatchObject({ draftStale: false, readiness: "ready", openQuestion: null });
    expect(card.answeredSummaries.map((summary) => summary.answerKey)).toContain("ftp");
    expect(draft.answeredSummaries.at(-1)).toMatchObject({ answerKey: "ftp" });
    const activated = await test.host["plan_creation.activate"]({
      commandId: "activate",
      creationId: card.creationId,
      expectedVersion: card.version,
      incumbent: null,
    });
    expect(activated.activatedAt).toBe(today);
  });

  it("asks the question once intervals.icu loses its FTP, which makes an earlier Draft stale", async () => {
    const test = await harness(intervalsFtp);
    await test.answerAll([...fitnessAnswers, noRestriction]);
    await test.preview();
    test.setFacts(noEstimate);
    expect(await test.reread()).toMatchObject({
      draftStale: true,
      readiness: "incomplete",
      openQuestion: { kind: "ftp-question", step: { current: 10, total: 10 } },
    });
  });

  it("builds the FTP test first, then activates it as the Plan's first workout", async () => {
    const test = await harness(estimate);
    await test.answerAll([...fitnessAnswers, noRestriction, ftp({ kind: "test-first" })]);
    const { card, draft } = await test.preview();
    expect(draft.builderVersion).toBe("5");
    expect(draft.weeks[0]?.workouts).toMatchObject([
      { name: "FTP test", kind: "ftp-test", date: today, minutes: 60 },
      { name: "Endurance ride", date: "1998-01-07" },
      { name: "Long ride", date: "1998-01-10" },
    ]);
    const activated = await test.host["plan_creation.activate"]({
      commandId: "activate",
      creationId: card.creationId,
      expectedVersion: card.version,
      incumbent: null,
    });
    const workouts = await createPlanRepository(test.store).readWorkouts(activated.planId);
    expect(workouts[0]).toMatchObject({ name: "FTP test", durationS: 3600 });
    expect(JSON.parse(workouts[0]?.structureJson ?? "{}")).toMatchObject({
      content: workoutContent("ftp-test", 60),
    });
  });

  it("asks again when an edit leaves the test no day, and drops it from the summaries", async () => {
    const test = await harness(estimate);
    await test.answerAll([...fitnessAnswers, noRestriction, ftp({ kind: "test-first" })]);
    expect(test.card().readiness).toBe("ready");
    const card = await test.answer({
      kind: "restriction",
      restriction: { kind: "no-hard-training" },
    });
    expect(card.openQuestion).toMatchObject({
      kind: "ftp-question",
      step: { current: 10, total: 10 },
      options: [{ choice: "eftp" }],
      note: expect.stringMatching(/^No test: your restriction/u),
    });
    expect(card.answeredSummaries.map((summary) => summary.answerKey)).not.toContain("ftp");
  });

  it("keeps the start timing summary while the FTP question is open", async () => {
    const pick: PlanCreationAnswerInput = {
      kind: "start-timing",
      timing: { kind: "earliest", date: "1998-01-07" },
    };
    const answers = fitnessAnswers.map((value) => (value.kind === "start-timing" ? pick : value));
    const startDetail = (card: PlanCreationCardModel) =>
      card.answeredSummaries.find((summary) => summary.answerKey === "start-timing")?.detail;
    const without = await harness(intervalsFtp);
    const asked = await harness(noEstimate);
    expect(startDetail(await without.answerAll([...answers, noRestriction]))).toBe(
      "Starts 7 Jan 1998",
    );
    expect(startDetail(await asked.answerAll([...answers, noRestriction]))).toBe(
      "Starts 7 Jan 1998",
    );
  });
  it.each([
    ["an eFTP", estimate, ftp({ kind: "eftp", watts: 276 })],
    ["a typed", estimate, ftp({ kind: "typed", watts: 376 })],
    ["a by-feel", noEstimate, ftp({ kind: "by-feel" })],
  ] satisfies readonly [string, FtpFacts, PlanCreationAnswerInput][])(
    "counts %s answer as intervals.icu's FTP once intervals.icu has one, with no re-ask and no stale Draft",
    async (_label, facts, answer) => {
      const test = await harness(facts);
      await test.answerAll([...fitnessAnswers, noRestriction, answer]);
      await test.preview();
      test.setFacts(intervalsFtp);
      const card = await test.reread();
      expect(card).toMatchObject({ draftStale: false, readiness: "ready", openQuestion: null });
      const recorded = {
        answerKey: "ftp",
        detail: "281 W from intervals.icu",
        answer: ftp({ kind: "intervals-ftp" }),
      };
      expect(card.answeredSummaries.at(-1)).toMatchObject({
        ...recorded,
        question: {
          kind: "ftp-question",
          options: [intervalsRow, intervalsTestRow],
          note: intervalsNote,
        },
      });
      expect(card.answeredSummaries.at(-1)?.question).not.toHaveProperty("typedOption");
      expect(card.draft?.answeredSummaries.at(-1)).toMatchObject(recorded);
      const edited = await test.answer(ftp({ kind: "intervals-ftp" }));
      expect(edited).toMatchObject({ draftStale: false, readiness: "ready" });
      expect(edited.draft?.answeredSummaries.at(-1)).toMatchObject(recorded);
      const rebuilt = await test.preview();
      expect(rebuilt.draft.answeredSummaries.at(-1)).toMatchObject(recorded);
    },
  );

  it.each([
    ["an eFTP", estimate, ftp({ kind: "eftp", watts: 276 })],
    ["a typed", estimate, ftp({ kind: "typed", watts: 376 })],
    ["a by-feel", noEstimate, ftp({ kind: "by-feel" })],
  ] satisfies readonly [string, FtpFacts, PlanCreationAnswerInput][])(
    "stores %s answer activated after intervals.icu gains 281 W as intervals.icu's FTP on the Plan",
    async (_label, facts, answer) => {
      const test = await harness(facts);
      await test.answerAll([...fitnessAnswers, noRestriction, answer]);
      await test.preview();
      test.setFacts(intervalsFtp);
      const card = await test.reread();
      if (card.draft === null) throw new Error("Expected a Draft");
      const activated = await test.host["plan_creation.activate"]({
        commandId: "activate",
        creationId: card.creationId,
        expectedVersion: card.version,
        incumbent: null,
      });
      const revision = z
        .object({ snapshot_json: z.string(), fingerprint: z.string() })
        .parse(
          await test.store.get(
            "SELECT snapshot_json,fingerprint FROM plan_revision WHERE plan_id=? AND revision_number=1",
            [activated.planId],
          ),
        );
      const stored = PlanCreationDraftSchema.parse(JSON.parse(revision.snapshot_json));
      expect(stored.answeredSummaries.at(-1)).toMatchObject({
        answerKey: "ftp",
        detail: "281 W from intervals.icu",
        answer: ftp({ kind: "intervals-ftp" }),
      });
      const { inputFingerprint: _input, outputFingerprint, ...content } = stored;
      expect(stored).toEqual({ ...card.draft, outputFingerprint });
      expect(outputFingerprint).toBe(
        createHash("sha256").update(canonicalJson(content)).digest("hex"),
      );
      expect(revision.fingerprint).toBe(outputFingerprint);
      expect(
        await test.store.all(
          "SELECT date_key,name,duration_s,structure_json FROM plan_workout WHERE plan_id=? ORDER BY date_key",
          [activated.planId],
        ),
      ).toEqual(
        card.draft.weeks
          .flatMap((week) => week.workouts)
          .flatMap((workout) =>
            workout.date === null
              ? []
              : [
                  {
                    date_key: Number(workout.date.replaceAll("-", "")),
                    name: workout.name,
                    duration_s: workout.minutes * 60,
                    structure_json: canonicalJson(workout),
                  },
                ],
          ),
      );
    },
  );

  it("replays an answer given after intervals.icu gains 281 W with the Draft it returned", async () => {
    const test = await harness(estimate);
    await test.answerAll([...fitnessAnswers, noRestriction, ftp({ kind: "eftp", watts: 276 })]);
    await test.preview();
    test.setFacts(intervalsFtp);
    const card = await test.reread();
    const request = {
      commandId: "answer-again",
      creationId: card.creationId,
      expectedVersion: card.version,
      answer: noRestriction,
    };
    const answered = await test.host["plan_creation.answer"](request);
    expect(answered).toMatchObject({
      status: "answered",
      planCreation: { status: "review", draftStale: false },
    });
    const replayed = await test.host["plan_creation.answer"](request);
    if (replayed.status !== "answered") throw new Error("Expected the recorded answer");
    expect(replayed.planCreation.draft?.answeredSummaries.at(-1)).toMatchObject({
      detail: "281 W from intervals.icu",
      answer: ftp({ kind: "intervals-ftp" }),
    });
    expect(replayed).toEqual(answered);
  });

  it("dates the recorded test-first answer from the current Draft, not from today", async () => {
    const test = await harness(estimate);
    await test.answerAll([...fitnessAnswers, noRestriction, ftp({ kind: "test-first" })]);
    const { draft } = await test.preview();
    expect(draft.answeredSummaries.at(-1)).toMatchObject({ detail: "Test first, on Mon 5 Jan" });
    test.setToday("1998-01-06");
    const card = await test.reread();
    expect(card.draftStale).toBe(false);
    expect(card.answeredSummaries.at(-1)).toMatchObject({ detail: "Test first, on Mon 5 Jan" });
    expect(card.draft?.answeredSummaries.at(-1)).toMatchObject({
      detail: "Test first, on Mon 5 Jan",
    });
    const rebuilt = await test.preview();
    expect(rebuilt.draft.answeredSummaries.at(-1)).toMatchObject({
      detail: "Test first, on Wed 7 Jan",
    });
    expect(rebuilt.card.answeredSummaries.at(-1)).toMatchObject({
      detail: "Test first, on Wed 7 Jan",
    });
  });

  it("keeps a test-first answer once intervals.icu has an FTP", async () => {
    const test = await harness(estimate);
    await test.answerAll([...fitnessAnswers, noRestriction, ftp({ kind: "test-first" })]);
    await test.preview();
    test.setFacts(intervalsFtp);
    expect((await test.reread()).answeredSummaries.at(-1)).toMatchObject({
      detail: "Test first, on Mon 5 Jan",
      answer: ftp({ kind: "test-first" }),
    });
  });

  it("offers only intervals.icu's FTP when the test loses its day after intervals.icu got one", async () => {
    const test = await harness(estimate);
    await test.answerAll([...fitnessAnswers, noRestriction, ftp({ kind: "test-first" })]);
    test.setFacts(intervalsFtp);
    const card = await test.answer({
      kind: "restriction",
      restriction: { kind: "no-hard-training" },
    });
    expect(card.openQuestion).toEqual({
      kind: "ftp-question",
      step: { current: 10, total: 10 },
      prompt: "Set your FTP before the Plan is built",
      options: [intervalsRow],
      note: `No test: your restriction “No hard training for now” covers the whole Plan. ${intervalsNote}`,
    });
  });

  it("asks again when intervals.icu loses the FTP an answer used", async () => {
    const test = await harness(estimate);
    await test.answerAll([...fitnessAnswers, noRestriction, ftp({ kind: "eftp", watts: 276 })]);
    test.setFacts(intervalsFtp);
    await test.reread();
    await test.answer(ftp({ kind: "intervals-ftp" }));
    test.setFacts(estimate);
    expect(await test.reread()).toMatchObject({
      readiness: "incomplete",
      openQuestion: {
        kind: "ftp-question",
        options: [{ choice: "eftp" }, { choice: "test-first" }],
      },
    });
  });

  it.each([
    ["fixed", fitnessAnswers, 19980107],
    [
      "flexible",
      fitnessAnswers.map((value): PlanCreationAnswerInput =>
        value.kind === "schedule-mode"
          ? { kind: "schedule-mode", mode: "flexible" }
          : value.kind === "availability"
            ? {
                kind: "availability",
                mode: "flexible",
                weeklyHoursLimit: 6,
                longestWorkoutHours: 2,
              }
            : value,
      ),
      19980106,
    ],
  ] as const)(
    "moves an active %s Plan's FTP test when a Change makes its day no-hard, and Undo brings it back",
    async (_mode, answers, movedTo) => {
      const test = await harness(estimate);
      await test.answerAll([...answers, noRestriction, ftp({ kind: "test-first" })]);
      const { card } = await test.preview();
      await test.host["plan_creation.activate"]({
        commandId: "activate",
        creationId: card.creationId,
        expectedVersion: card.version,
        incumbent: null,
      });
      const moved = await test.change({ kind: "hard-weekday", day: 1 }, 1);
      expect(moved.applied).toMatchObject({ status: "applied" });
      const movedTest = moved.rows.find((row) => row.name === "FTP test");
      expect(movedTest).toMatchObject({ dateKey: movedTo, durationS: 3600 });
      const undone = await test.change({ kind: "inverse", changeId: moved.preview.changeId }, 2);
      expect(undone.applied).toMatchObject({ status: "applied" });
      expect(undone.rows.find((row) => row.name === "FTP test")).toMatchObject({
        id: movedTest?.id,
        dateKey: 19980105,
      });
    },
  );
  const activated = async (facts: FtpFacts) => {
    const test = await harness(facts);
    await test.answerAll([...fitnessAnswers, noRestriction, ftp({ kind: "test-first" })]);
    const { card } = await test.preview();
    await test.host["plan_creation.activate"]({
      commandId: "activate",
      creationId: card.creationId,
      expectedVersion: card.version,
      incumbent: null,
    });
    return test;
  };

  it.each([
    ["can't ride Wednesdays", { kind: "weekday-unavailable", day: 3 }],
    ["no hard on Wednesdays", { kind: "hard-weekday", day: 3 }],
  ] satisfies [string, PlanChangeIntent][])(
    "keeps an earlier '%s' when a later Change moves the active Plan's FTP test",
    async (_label, first) => {
      const test = await activated(estimate);
      await test.change(first, 1);
      const { rows } = await test.change({ kind: "hard-weekday", day: 1 }, 2);
      expect(rows.find((row) => row.name === "FTP test")).toMatchObject({
        dateKey: 19980110,
        durationS: 3600,
      });
    },
  );

  it("removes the active Plan's FTP test when no week has room for it, and plan.list says why", async () => {
    const test = await activated(estimate);
    const { preview, rows } = await test.change({ kind: "weekly-duration", hours: 0.75 }, 1);
    expect(rows.some((row) => row.name === "FTP test")).toBe(false);
    const listed = await test.host["plan.list"]({});
    expect(
      listed.changes
        .find((change) => change.changeId === preview.changeId)
        ?.diff.find((row) => row.before?.kind === "ftp-test"),
    ).toMatchObject({ after: null, reason: "weekly-hours" });
  });

  it("applies the swap that drops a 3-hour flexible week's pool ride, and Undo brings the ride back", async () => {
    const test = await harness(estimate);
    await test.answerAll([
      ...fitnessAnswers.map((value): PlanCreationAnswerInput =>
        value.kind === "schedule-mode"
          ? { kind: "schedule-mode", mode: "flexible" }
          : value.kind === "availability"
            ? {
                kind: "availability",
                mode: "flexible",
                weeklyHoursLimit: 3,
                longestWorkoutHours: 1,
              }
            : value,
      ),
      noRestriction,
      ftp({ kind: "test-first" }),
    ]);
    const { card } = await test.preview();
    await test.host["plan_creation.activate"]({
      commandId: "activate",
      creationId: card.creationId,
      expectedVersion: card.version,
      incumbent: null,
    });
    const latest = async () => {
      const row = await test.store.get(
        "SELECT snapshot_json FROM plan_revision ORDER BY revision_number DESC LIMIT 1",
      );
      return PlanCreationDraftSchema.parse(
        JSON.parse(z.string().parse(row?.snapshot_json)),
      ).weeks.flatMap((week) => week.workouts);
    };
    const pool = (await latest()).find((workout) => workout.id === "w2-template-1");
    expect(pool).toMatchObject({ name: "Controlled effort", date: null });
    const raced = await test.change(
      {
        kind: "supporting-event",
        operation: "add",
        name: "Club race",
        date: "1998-01-10",
        role: "Important",
      },
      1,
    );
    expect(raced.preview.diff.find((row) => row.workoutId === "w2-template-1")).toEqual({
      workoutId: "w2-template-1",
      before: pool,
      after: null,
    });
    expect(raced.applied).toMatchObject({ status: "applied" });
    expect(raced.rows.find((row) => row.name === "FTP test")).toMatchObject({
      dateKey: 19980112,
    });
    expect((await latest()).map((workout) => workout.id)).not.toContain("w2-template-1");
    const undone = await test.change({ kind: "inverse", changeId: raced.preview.changeId }, 2);
    expect(undone.applied).toMatchObject({ status: "applied" });
    expect(await latest()).toContainEqual(pool);
    expect(undone.rows.find((row) => row.name === "FTP test")).toMatchObject({
      dateKey: 19980105,
    });
  });

  it("lifts an undone Change's limit when a later Change moves the test", async () => {
    const test = await activated(estimate);
    const first = await test.change({ kind: "weekday-unavailable", day: 3 }, 1);
    await test.change({ kind: "inverse", changeId: first.preview.changeId }, 2);
    const { rows } = await test.change({ kind: "hard-weekday", day: 1 }, 3);
    expect(rows.find((row) => row.name === "FTP test")).toMatchObject({
      dateKey: 19980107,
      durationS: 3600,
    });
  });
});
