import { describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import {
  PlanCreationDraftSchema,
  type PlanChangeIntent,
  type PlanCreationCardModel,
  type PlanCreationFtpChoice,
  type PlanCreationFtpFacts,
  type PlanCreationInputGoal,
  type PlanCreationLimitRule,
  type PlanCreationOverrides,
} from "@enduragent/coach-contract";
import { createPlanCreationRepository, createPlanRepository } from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCyclingPlanFtpAdapter, workoutContent } from "@enduragent/sport-cycling";
import { createPlanChangeOperations } from "../src/plan-change-operations.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import {
  effectiveFtpChoice,
  intervalsFtpWatts,
  planCreationFtpFacts,
  validFtpOverride,
  type FtpFacts,
} from "../src/plan-creation-ftp.js";
import {
  activatePlanCreationCard,
  FITNESS_GOAL,
  FITNESS_INPUTS,
  FIXED_WEEK,
  fillPlanCreation,
  type PlanCreationTestInputs,
} from "./helpers/plan-creation-v2.js";
import { listWithEveryChange } from "./helpers/every-change.js";

const today = "1998-01-05";
const id = (value: string) => `${"0".repeat(26 - value.length)}${value}`;

const estimate: FtpFacts = { kind: "no-ftp", estimateWatts: 276 };
const intervalsFtp: FtpFacts = { kind: "has-ftp", watts: 281 };
const noEstimate: FtpFacts = { kind: "no-ftp", estimateWatts: null };
const noRide: FtpFacts = { kind: "no-ride-settings" };
const notConnected: FtpFacts = { kind: "not-connected" };

const intervalsFacts: PlanCreationFtpFacts = { kind: "intervals", watts: 281 };
const estimateFacts: PlanCreationFtpFacts = { kind: "estimate", watts: 276 };
const noneFacts: PlanCreationFtpFacts = { kind: "none", reason: "no-estimate" };

const eftp: PlanCreationFtpChoice = { kind: "eftp", watts: 276 };
const testFirst: PlanCreationFtpChoice = { kind: "test-first" };
const byFeel: PlanCreationFtpChoice = { kind: "by-feel" };
const fromIntervals: PlanCreationFtpChoice = { kind: "intervals-ftp" };
const typed = (watts: number): PlanCreationFtpChoice => ({ kind: "typed", watts });

const fixedInputs: PlanCreationTestInputs = {
  ...FITNESS_INPUTS,
  week: {
    ...FIXED_WEEK,
    mode: "fixed",
    weeklyHoursLimit: 6,
    longestWorkoutHours: 2,
    usableWeekdays: [1, 3, 6],
  },
};
const flexibleInputs = (
  weeklyHoursLimit: number,
  longestWorkoutHours: number,
): PlanCreationTestInputs => ({
  ...FITNESS_INPUTS,
  week: {
    mode: "flexible",
    weeklyHoursLimit,
    longestWorkoutHours,
    baseline: "regular",
    source: { kind: "athlete" },
  },
});

async function harness(initial: FtpFacts) {
  let facts: FtpFacts = initial;
  let sequence = 100;
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  const identity = {
    deviceId: async () => "ftp-test-device",
    newUlid: () => id(`${++sequence}`),
    hlcStamp: () => ({ physicalMs: 883_958_400_000, counter: sequence }),
  };
  const host = createPlanCreationOperations({
    store,
    repository: createPlanCreationRepository(store),
    identity,
    crypto: globalThis.crypto,
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    ftpFacts: { read: async () => facts },
    today: () => today,
    todayDateKey: () => 19980105,
    now: () => Date.parse(`${today}T12:00:00Z`),
  });
  const nextId = () => `command-${++sequence}`;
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
  return {
    host,
    store,
    nextId,
    fill: (inputs: PlanCreationTestInputs) => fillPlanCreation(host, inputs, nextId),
    setOverrides: (card: PlanCreationCardModel, value: PlanCreationOverrides) =>
      host["plan_creation.set"]({
        commandId: nextId(),
        creationId: card.creationId,
        expectedVersion: card.version,
        key: "overrides",
        value,
      }),
    reread: async () => {
      const read = await host.readCard();
      if (read === null) throw new Error("Expected a creation");
      return read;
    },
    activate: (card: PlanCreationCardModel) => activatePlanCreationCard(host, card, nextId),
    change: async (intent: PlanChangeIntent, expectedVersion: number) => {
      const planId = (await host["plan.list"]({})).active?.planId ?? "";
      const preview = await changes["plan_change.preview"]({
        commandId: nextId(),
        planId,
        expectedVersion,
        intent,
      });
      if (preview.status !== "previewed")
        throw new Error(`Expected a preview: ${JSON.stringify(preview)}`);
      const applied = await changes["plan_change.apply"]({
        commandId: nextId(),
        planId,
        changeId: preview.change.changeId,
        expectedVersion,
        decision: "apply",
      });
      const rows = await createPlanRepository(store).readWorkouts(planId);
      return { preview: preview.change, applied, rows };
    },
    setFacts: (next: FtpFacts) => {
      facts = next;
    },
  };
}

const dateKeyOf = (date: string) => Number(date.replaceAll("-", ""));

describe("FTP facts and the FTP choice", () => {
  it.each([
    ["no facts", undefined, { kind: "none", reason: "not-connected" }],
    ["no connection", notConnected, { kind: "none", reason: "not-connected" }],
    ["no Ride settings", noRide, { kind: "none", reason: "no-ride-settings" }],
    ["no FTP and no eFTP", noEstimate, noneFacts],
    ["only an eFTP", estimate, estimateFacts],
    ["an FTP", intervalsFtp, intervalsFacts],
  ] satisfies readonly [string, FtpFacts | undefined, PlanCreationFtpFacts][])(
    "shows intervals.icu with %s on the card as %o",
    (_label, facts, card) => {
      expect(planCreationFtpFacts(facts)).toEqual(card);
    },
  );

  it.each([
    [intervalsFacts, fromIntervals],
    [estimateFacts, eftp],
    [noneFacts, byFeel],
    [{ kind: "none", reason: "not-connected" }, byFeel],
    [{ kind: "none", reason: "no-ride-settings" }, byFeel],
  ] satisfies readonly [PlanCreationFtpFacts, PlanCreationFtpChoice][])(
    "derives the FTP from %o as %o when none is chosen",
    (facts, choice) => {
      expect(effectiveFtpChoice(undefined, facts)).toEqual(choice);
    },
  );

  it.each([intervalsFacts, estimateFacts, noneFacts])("lets a chosen FTP win over %o", (facts) => {
    expect(effectiveFtpChoice(typed(250), facts)).toEqual(typed(250));
    expect(effectiveFtpChoice(testFirst, facts)).toEqual(testFirst);
  });

  it.each([
    [fromIntervals, intervalsFacts, true],
    [fromIntervals, estimateFacts, false],
    [fromIntervals, noneFacts, false],
    [eftp, estimateFacts, true],
    [{ kind: "eftp", watts: 280 }, estimateFacts, false],
    [eftp, intervalsFacts, false],
    [eftp, noneFacts, false],
    [typed(250), intervalsFacts, true],
    [typed(250), estimateFacts, true],
    [typed(250), { kind: "none", reason: "no-ride-settings" }, true],
    [testFirst, intervalsFacts, true],
    [testFirst, noneFacts, true],
    [byFeel, intervalsFacts, true],
    [byFeel, estimateFacts, true],
    [byFeel, { kind: "none", reason: "not-connected" }, true],
  ] satisfies readonly [PlanCreationFtpChoice, PlanCreationFtpFacts, boolean][])(
    "judges %o beside %o as valid: %s",
    (choice, facts, valid) => {
      expect(validFtpOverride(choice, facts)).toBe(valid);
    },
  );

  it.each([
    [intervalsFacts, 281],
    [estimateFacts, null],
    [noneFacts, null],
  ] satisfies readonly [PlanCreationFtpFacts, number | null][])(
    "reads intervals.icu's FTP from %o as %s",
    (facts, watts) => {
      expect(intervalsFtpWatts(facts)).toBe(watts);
    },
  );
});

describe("The FTP choice in Plan creation", () => {
  it.each([
    ["an FTP", intervalsFtp, intervalsFacts, fromIntervals, 281],
    ["only an eFTP", estimate, estimateFacts, eftp, 276],
    ["no FTP and no eFTP", noEstimate, noneFacts, byFeel, null],
    ["no Ride settings", noRide, { kind: "none", reason: "no-ride-settings" }, byFeel, null],
    ["no connection", notConnected, { kind: "none", reason: "not-connected" }, byFeel, null],
  ] satisfies readonly [
    string,
    FtpFacts,
    PlanCreationFtpFacts,
    PlanCreationFtpChoice,
    number | null,
  ][])(
    "builds the Draft on the derived FTP when intervals.icu has %s",
    async (_label, facts, card, choice, watts) => {
      const test = await harness(facts);

      const filled = await test.fill(fixedInputs);

      expect(filled).toMatchObject({ ftp: card, overrides: {}, step: "draft" });
      expect(filled.draft).toMatchObject({ ftp: watts, input: { overrides: { ftp: choice } } });
    },
  );

  it.each([
    [estimate, eftp, 276],
    [estimate, typed(376), 376],
    [estimate, testFirst, null],
    [estimate, byFeel, null],
    [noEstimate, byFeel, null],
    [noRide, typed(250), 250],
    [notConnected, typed(50), 50],
    [intervalsFtp, fromIntervals, 281],
    [intervalsFtp, typed(300), 300],
  ] satisfies readonly [FtpFacts, PlanCreationFtpChoice, number | null][])(
    "beside %o takes the chosen %o into the Draft",
    async (facts, ftp, watts) => {
      const test = await harness(facts);
      const card = await test.fill(fixedInputs);

      const result = await test.setOverrides(card, { ftp });

      expect(result).toMatchObject({
        status: "set",
        planCreation: {
          overrides: { ftp },
          draft: { ftp: watts, input: { overrides: { ftp } } },
        },
      });
    },
  );

  it.each([
    ["an eFTP that is not intervals.icu's", estimate, { kind: "eftp", watts: 280 }],
    ["an eFTP without one", noEstimate, eftp],
    ["an eFTP while not connected", notConnected, eftp],
    ["an eFTP beside intervals.icu's FTP", intervalsFtp, eftp],
    ["intervals.icu's FTP beside only an eFTP", estimate, fromIntervals],
    ["intervals.icu's FTP with no Ride settings", noRide, fromIntervals],
  ] satisfies readonly [string, FtpFacts, PlanCreationFtpChoice][])(
    "refuses %s and keeps the card as it was",
    async (_label, facts, ftp) => {
      const test = await harness(facts);
      const card = await test.fill(fixedInputs);

      expect(await test.setOverrides(card, { ftp })).toEqual({
        status: "rejected",
        reason: "invalid-input",
        planCreation: card,
      });
    },
  );

  it.each([
    ["typed", estimate, typed(376)],
    ["by-feel", noEstimate, byFeel],
    ["test-first", estimate, testFirst],
  ] satisfies readonly [string, FtpFacts, PlanCreationFtpChoice][])(
    "keeps a %s choice when intervals.icu gets an FTP later, so the earlier Draft still activates",
    async (_label, facts, ftp) => {
      const test = await harness(facts);
      const earlier = await test.fill({ ...fixedInputs, overrides: { ftp } });
      test.setFacts(intervalsFtp);

      const current = await test.reread();

      expect(current).toMatchObject({ ftp: intervalsFacts, overrides: { ftp } });
      expect(current.draft?.input.overrides.ftp).toEqual(ftp);
      expect(current.draft?.outputFingerprint).toBe(earlier.draft?.outputFingerprint);
      expect((await test.activate(earlier)).result.activatedAt).toBe(today);
    },
  );

  it.each([
    ["gains an FTP", estimate, eftp, intervalsFtp, fromIntervals, 281],
    ["loses its FTP", intervalsFtp, fromIntervals, noEstimate, byFeel, null],
  ] satisfies readonly [
    string,
    FtpFacts,
    PlanCreationFtpChoice,
    FtpFacts,
    PlanCreationFtpChoice,
    number | null,
  ][])(
    "rebuilds on the derived FTP when intervals.icu %s, and refuses the earlier Draft as changed",
    async (_label, from, before, to, after, watts) => {
      const test = await harness(from);
      const earlier = await test.fill(fixedInputs);
      expect(earlier.draft?.input.overrides.ftp).toEqual(before);
      test.setFacts(to);

      const current = await test.reread();

      expect(current.overrides).toEqual({});
      expect(current.draft).toMatchObject({ ftp: watts, input: { overrides: { ftp: after } } });
      expect(
        await test.host["plan_creation.activate"]({
          commandId: test.nextId(),
          creationId: earlier.creationId,
          expectedVersion: earlier.version,
          incumbent: null,
          outputFingerprint: earlier.draft?.outputFingerprint ?? "",
        }),
      ).toEqual({ status: "draft-changed", planCreation: current });
      const { planId } = await test.activate(current);
      const revision = z
        .object({ snapshot_json: z.string() })
        .parse(
          await test.store.get(
            "SELECT snapshot_json FROM plan_revision WHERE plan_id=? AND revision_number=1",
            [planId],
          ),
        );
      expect(PlanCreationDraftSchema.parse(JSON.parse(revision.snapshot_json))).toEqual(
        current.draft,
      );
    },
  );

  const hillClimb: PlanCreationInputGoal = {
    kind: "event-manual",
    name: "Hill climb",
    date: "1998-02-01",
  };

  it.each([
    [
      "a no-hard limit until 8 Jan",
      FITNESS_GOAL,
      { kind: "no-hard-training", end: "1998-01-08" },
      ["1998-01-10"],
    ],
    ["a no-hard limit with no end", FITNESS_GOAL, { kind: "no-hard-training" }, []],
    ["a 45-minute duration limit", FITNESS_GOAL, { kind: "max-duration", minutes: 45 }, []],
    [
      "a no-hard limit into an Event's last week",
      hillClimb,
      { kind: "no-hard-training", end: "1998-01-27" },
      [],
    ],
    [
      "a no-hard limit to the day before an Event",
      hillClimb,
      { kind: "no-hard-training", end: "1998-01-31" },
      [],
    ],
  ] satisfies readonly [string, PlanCreationInputGoal, PlanCreationLimitRule, string[]][])(
    "puts the FTP test on the first day it fits under %s, or leaves it out",
    async (_label, goal, rule, dates) => {
      const test = await harness(estimate);

      const card = await test.fill({
        ...fixedInputs,
        goal,
        limits: { rules: [rule] },
        overrides: { ftp: testFirst },
      });

      expect(card.draft).not.toBeNull();
      expect(
        card.draft?.weeks
          .flatMap((week) => week.workouts)
          .filter((workout) => workout.kind === "ftp-test")
          .map((workout) => workout.date),
      ).toEqual(dates);
    },
  );

  it("builds the FTP test first, then activates it as the Plan's first workout", async () => {
    const test = await harness(estimate);
    const card = await test.fill({ ...fixedInputs, overrides: { ftp: testFirst } });

    expect(card.draft?.weeks[0]?.workouts[0]).toMatchObject({
      name: "FTP test",
      kind: "ftp-test",
      date: today,
      minutes: 60,
    });
    const { planId } = await test.activate(card);
    const workouts = await createPlanRepository(test.store).readWorkouts(planId);
    expect(workouts[0]).toMatchObject({ name: "FTP test", dateKey: 19980105, durationS: 3600 });
    expect(JSON.parse(workouts[0]?.structureJson ?? "{}")).toMatchObject({
      content: workoutContent("ftp-test", 60),
    });
  });
});

describe("The active Plan's FTP test under Plan Changes", () => {
  const activated = async (inputs: PlanCreationTestInputs = fixedInputs) => {
    const test = await harness(estimate);
    const card = await test.fill({ ...inputs, overrides: { ftp: testFirst } });
    await test.activate(card);
    return { ...test, card };
  };
  const latest = async (test: Awaited<ReturnType<typeof harness>>) => {
    const row = await test.store.get(
      "SELECT snapshot_json FROM plan_revision ORDER BY revision_number DESC LIMIT 1",
    );
    return PlanCreationDraftSchema.parse(
      JSON.parse(z.string().parse(row?.snapshot_json)),
    ).weeks.flatMap((week) => week.workouts);
  };

  it.each([
    ["fixed", fixedInputs, 19980107],
    ["flexible", flexibleInputs(6, 2), 19980106],
  ] satisfies readonly [string, PlanCreationTestInputs, number][])(
    "moves an active %s Plan's FTP test to the next day that holds it when a Change makes its day no-hard, and Undo brings it back",
    async (_mode, inputs, movedTo) => {
      const test = await activated(inputs);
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

  it.each([
    ["can't ride Wednesdays", { kind: "weekday-unavailable", day: 3 }],
    ["no hard on Wednesdays", { kind: "hard-weekday", day: 3 }],
  ] satisfies [string, PlanChangeIntent][])(
    "keeps an earlier '%s' when a later Change moves the active Plan's FTP test",
    async (_label, first) => {
      const test = await activated();
      await test.change(first, 1);
      const { rows } = await test.change({ kind: "hard-weekday", day: 1 }, 2);
      expect(rows.find((row) => row.name === "FTP test")).toMatchObject({
        dateKey: 19980110,
        durationS: 3600,
      });
    },
  );

  it("removes the active Plan's FTP test when no week has room for it, and plan.list says why", async () => {
    const test = await activated();
    const { preview, rows } = await test.change({ kind: "weekly-duration", hours: 0.75 }, 1);
    expect(rows.some((row) => row.name === "FTP test")).toBe(false);
    const listed = await listWithEveryChange(test.host);
    expect(
      listed.changes
        .find((change) => change.changeId === preview.changeId)
        ?.diff.find((row) => row.before?.kind === "ftp-test"),
    ).toMatchObject({ after: null, reason: "weekly-hours" });
  });

  it("drops a 3-hour flexible week's hard pool ride for the moved test, and Undo brings the ride back", async () => {
    const test = await activated(flexibleInputs(3, 1));
    const week = test.card.draft?.weeks[1];
    const pool = week?.workouts.find((workout) => workout.date === null && workout.kind === "hard");
    if (week === undefined || pool === undefined) throw new Error("Expected a hard pool ride");
    expect(await latest(test)).toContainEqual(pool);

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

    expect(raced.preview.diff.find((row) => row.workoutId === pool.id)).toEqual({
      workoutId: pool.id,
      before: pool,
      after: null,
    });
    expect(raced.applied).toMatchObject({ status: "applied" });
    expect(raced.rows.find((row) => row.name === "FTP test")).toMatchObject({
      dateKey: dateKeyOf(week.start),
    });
    expect((await latest(test)).map((workout) => workout.id)).not.toContain(pool.id);
    const undone = await test.change({ kind: "inverse", changeId: raced.preview.changeId }, 2);
    expect(undone.applied).toMatchObject({ status: "applied" });
    expect(await latest(test)).toContainEqual(pool);
    expect(undone.rows.find((row) => row.name === "FTP test")).toMatchObject({
      dateKey: 19980105,
    });
  });

  it("lifts an undone Change's limit when a later Change moves the test", async () => {
    const test = await activated();
    const first = await test.change({ kind: "weekday-unavailable", day: 3 }, 1);
    await test.change({ kind: "inverse", changeId: first.preview.changeId }, 2);
    const { rows } = await test.change({ kind: "hard-weekday", day: 1 }, 3);
    expect(rows.find((row) => row.name === "FTP test")).toMatchObject({
      dateKey: 19980107,
      durationS: 3600,
    });
  });
});
