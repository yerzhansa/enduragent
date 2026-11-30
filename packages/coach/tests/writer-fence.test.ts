import { describe, expect, it, onTestFinished } from "vitest";
import type { PlanCreationAnswerInput } from "@enduragent/coach-contract";
import { createLegacyWriterFence, createPlanCreationRepository } from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";

const AUTHORITY_SINCE_MS = 904_694_400_000;

async function fixture(
  status: "empty" | "in-progress" | "review" | "active" | "closed" | "discarded",
) {
  const store = openSqliteStorage(":memory:");
  onTestFinished(() => store.close());
  await runMigrations(store, MIGRATIONS);
  let sequence = 100;
  let clockCounter = 0;
  const identity = {
    deviceId: async () => "writer-fence-test-device",
    newUlid: () => String(++sequence).padStart(26, "0"),
    hlcStamp: () => ({ physicalMs: 904_694_400_000, counter: ++clockCounter }),
  };
  const dependencies = {
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey: () => 19980902,
    now: () => 904_694_400_000,
  };
  const creation = createPlanCreationOperations({
    ...dependencies,
    repository: createPlanCreationRepository(store),
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    today: () => "1998-09-02",
  });
  const seed = async () => {
    if (status === "empty") return { creationId: null, planId: null };
    const start = await creation["plan_creation.start"]({ commandId: "start" });
    if (start.status !== "started") throw new Error("Expected creation");
    let card = start.planCreation;
    if (status === "in-progress") return { creationId: card.creationId, planId: null };
    if (status === "discarded") {
      await creation["plan_creation.discard"]({
        commandId: "discard",
        creationId: card.creationId,
        expectedVersion: card.version,
      });
      return { creationId: card.creationId, planId: null };
    }
    const answers: PlanCreationAnswerInput[] = [
      { kind: "goal", goal: { kind: "fitness" } },
      { kind: "plan-length", weeks: 4 },
      { kind: "schedule-mode", mode: "fixed" },
      {
        kind: "availability",
        mode: "fixed",
        weeklyHoursLimit: 8,
        longestWorkoutHours: 3,
        usableWeekdays: [6, 2, 4],
      },
      { kind: "start-timing", timing: { kind: "as-soon-as-possible" } },
      { kind: "commitments", commitments: { kind: "none" } },
      { kind: "baseline", baseline: "regular" },
      { kind: "success", success: { kind: "fitness-choice", choice: "climb-stronger" } },
      { kind: "restriction", restriction: { kind: "none" } },
    ];
    for (const answer of answers) {
      const result = await creation["plan_creation.answer"]({
        commandId: `answer-${++sequence}`,
        creationId: card.creationId,
        expectedVersion: card.version,
        answer,
      });
      if (result.status !== "answered") throw new Error("Expected answer");
      card = result.planCreation;
    }
    const draftResult = await creation["plan_creation.preview"]({
      commandId: "draft",
      creationId: card.creationId,
      expectedVersion: card.version,
    });
    if (draftResult.status !== "previewed" || draftResult.planCreation.draft === null)
      throw new Error("Expected Draft");
    if (status === "review") return { creationId: card.creationId, planId: null };
    const activated = await creation["plan_creation.activate"]({
      commandId: "activate",
      creationId: card.creationId,
      expectedVersion: draftResult.planCreation.version,
      incumbent: null,
    });
    expect(activated.planId).toBeTruthy();
    const listed = await creation["plan.list"]({});
    if (listed.active === null) throw new Error("Expected active Plan summary");
    const planId = listed.active.planId;
    if (status === "closed") {
      await creation["plan.close"]({ commandId: "close", planId, expectedVersion: 1 });
    }
    return { creationId: card.creationId, planId };
  };
  const ids = await seed();
  return { store, ...ids };
}

describe("legacy writer fence", () => {
  it("leaves the memory gates open before any Chat Plan Creation", async () => {
    const test = await fixture("empty");
    const fence = createLegacyWriterFence(test.store);
    await expect(fence.read()).resolves.toEqual({
      activePlanId: null,
      creationId: null,
      chatAuthoritySinceMs: null,
    });
    await expect(fence.fenced()).resolves.toBe(false);
  });

  it.each<"in-progress" | "review">(["in-progress", "review"])(
    "fences legacy writes while a Chat Plan Creation is %s",
    async (status) => {
      const test = await fixture(status);
      const fence = createLegacyWriterFence(test.store);
      await expect(fence.read()).resolves.toEqual({
        activePlanId: null,
        creationId: test.creationId,
        chatAuthoritySinceMs: AUTHORITY_SINCE_MS,
      });
      await expect(fence.fenced()).resolves.toBe(true);
    },
  );

  it("fences legacy writes while a Chat Plan is active", async () => {
    const test = await fixture("active");
    const fence = createLegacyWriterFence(test.store);
    await expect(fence.read()).resolves.toEqual({
      activePlanId: test.planId,
      creationId: null,
      chatAuthoritySinceMs: AUTHORITY_SINCE_MS,
    });
    await expect(fence.fenced()).resolves.toBe(true);
  });

  it.each<"closed" | "discarded">(["closed", "discarded"])(
    "keeps Chat authority after the Chat Plan is %s",
    async (status) => {
      const test = await fixture(status);
      const fence = createLegacyWriterFence(test.store);
      await expect(fence.read()).resolves.toEqual({
        activePlanId: null,
        creationId: null,
        chatAuthoritySinceMs: AUTHORITY_SINCE_MS,
      });
      await expect(fence.fenced()).resolves.toBe(true);
    },
  );
});
