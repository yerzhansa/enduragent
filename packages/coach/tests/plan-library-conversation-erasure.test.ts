import { describe, expect, it, onTestFinished } from "vitest";
import type { ConversationHistoryScope } from "@enduragent/coach-contract";
import { createPlanCreationRepository } from "@enduragent/kernel/planning";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCyclingPlanFtpAdapter } from "@enduragent/sport-cycling";
import { erasureCutoffMs } from "../src/coach-timeline/delete-history.js";
import { createPlanChangeOperations } from "../src/plan-change-operations.js";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import { activatePlanCreation, FITNESS_GOAL } from "./helpers/plan-creation-v2.js";

const TIMEZONE = "Europe/Madrid";
const FIRST_ERASE = Date.parse("1998-06-05T12:00:00.000Z");
const LATER_ERASE = Date.parse("1998-09-05T12:00:00.000Z");
const DAY_MS = 86_400_000;

async function subject() {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  let sequence = 100;
  let nowMs = LATER_ERASE - 200 * DAY_MS;
  const identity = {
    deviceId: async () => "erasure-test-device",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({ physicalMs: nowMs, counter: ++sequence }),
  };
  const dependencies = {
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey: () => 19980902,
    now: () => nowMs,
    calendarConnected: async () => false,
  };
  const eventSources = { read: async () => [] };
  const creation = createPlanCreationOperations({
    ...dependencies,
    repository: createPlanCreationRepository(store),
    calendarConnected: () => false,
    eventCandidates: { read: async () => [] },
    eventSources,
    today: () => "1998-09-02",
    timezone: () => TIMEZONE,
  });
  const changes = createPlanChangeOperations({
    ...dependencies,
    ftp: createCyclingPlanFtpAdapter({
      readManual: async () => null,
      readIntervalsFtp: async () => null,
      readIntervalsEftp: async () => null,
      saveManual: async () => {},
      refreshIntervals: async () => {},
    }),
    logger: { warn: () => {} },
    eventSources,
  });
  const { planId } = await activatePlanCreation(
    creation,
    {
      goal: FITNESS_GOAL,
      week: {
        mode: "fixed",
        usableWeekdays: [2, 4, 6],
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        baseline: "regular",
        source: { kind: "athlete" },
      },
      limits: { rules: [] },
      overrides: { start: "1998-09-02" },
    },
    () => `creation-${++sequence}`,
  );
  const timeline = createCoachTimelineRepository(store);
  const preview = async (minutes: number, expectedVersion: number) => {
    const result = await changes["plan_change.preview"]({
      commandId: `preview-${++sequence}`,
      planId,
      expectedVersion,
      intent: { kind: "longest-workout", minutes },
    });
    if (result.status !== "previewed") throw new Error(`Expected a preview: ${result.status}`);
    return result.change.changeId;
  };
  const decide = async (
    changeId: string,
    expectedVersion: number,
    decision: "apply" | "cancel",
  ) => {
    const result = await changes["plan_change.apply"]({
      commandId: `apply-${++sequence}`,
      planId,
      changeId,
      expectedVersion,
      decision,
    });
    if (result.status !== (decision === "apply" ? "applied" : "cancelled")) {
      throw new Error(`Expected ${decision}: ${result.status}`);
    }
  };
  return {
    setNow: (value: number) => {
      nowMs = value;
    },
    preview,
    decide,
    erase: (scope: ConversationHistoryScope, erasedAtMs: number) =>
      timeline.recordErasure({
        scope,
        beforeMs: erasureCutoffMs(scope, erasedAtMs, TIMEZONE),
        erasedAtMs,
      }),
    erasedBeforeMs: () => timeline.readErasedBeforeMs(),
    library: () => creation["plan.list"]({}),
  };
}

describe("the conversation erasure cut-off", () => {
  it("is absent before Delete history runs", async () => {
    const test = await subject();

    expect(await test.erasedBeforeMs()).toBeUndefined();
    expect((await test.library()).conversationErasedChangeIds).toBeUndefined();
  });

  it("covers everything up to the moment Delete everything ran", async () => {
    const test = await subject();
    await test.erase("everything", FIRST_ERASE);

    expect(await test.erasedBeforeMs()).toBe(FIRST_ERASE + 1);
  });

  it("starts at the cut-off day for the narrower scopes", async () => {
    const test = await subject();
    await test.erase("older-than-90-days", LATER_ERASE);

    expect(await test.erasedBeforeMs()).toBe(
      erasureCutoffMs("older-than-90-days", LATER_ERASE, TIMEZONE),
    );
  });

  it("never moves back when a narrower delete follows Delete everything", async () => {
    const test = await subject();
    await test.erase("everything", FIRST_ERASE);
    await test.erase("older-than-1-year", LATER_ERASE);

    expect(await test.erasedBeforeMs()).toBe(FIRST_ERASE + 1);
  });

  it("moves forward when a later delete covers more", async () => {
    const test = await subject();
    await test.erase("older-than-90-days", FIRST_ERASE);
    await test.erase("everything", LATER_ERASE);

    expect(await test.erasedBeforeMs()).toBe(LATER_ERASE + 1);
  });
});

describe("plan.list Changes erased from the conversation", () => {
  it("lists Changes settled before Delete everything, and not one still pending then", async () => {
    const test = await subject();
    test.setNow(LATER_ERASE - 2 * DAY_MS);
    const applied = await test.preview(150, 1);
    await test.decide(applied, 1, "apply");
    const cancelled = await test.preview(120, 2);
    await test.decide(cancelled, 2, "cancel");
    const pending = await test.preview(90, 2);
    await test.erase("everything", LATER_ERASE);
    test.setNow(LATER_ERASE + DAY_MS);
    await test.decide(pending, 2, "apply");

    const library = await test.library();
    expect(library.changes.map((change) => [change.changeId, change.status])).toEqual(
      expect.arrayContaining([
        [applied, "applied"],
        [cancelled, "cancelled"],
        [pending, "applied"],
      ]),
    );
    expect(library.conversationErasedChangeIds).toEqual([applied, cancelled]);
  });

  it("keeps Changes settled after the cut-off of an older-than delete", async () => {
    const test = await subject();
    test.setNow(LATER_ERASE - 120 * DAY_MS);
    const old = await test.preview(150, 1);
    await test.decide(old, 1, "apply");
    test.setNow(LATER_ERASE - 10 * DAY_MS);
    const recent = await test.preview(120, 2);
    await test.decide(recent, 2, "apply");
    await test.erase("older-than-90-days", LATER_ERASE);

    expect((await test.library()).conversationErasedChangeIds).toEqual([old]);
  });
});
