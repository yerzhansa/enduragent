import { describe, expect, it, onTestFinished } from "vitest";
import { createLegacyWriterFence, createPlanCreationRepository } from "@enduragent/kernel/planning";
import { runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createPlanCreationOperations } from "../src/plan-creation-operations.js";
import { loadV1Fixture, V1_FIXTURE_NOW } from "./helpers/plan-creation-v1-fixtures.js";
import {
  activatePlanCreation,
  FITNESS_INPUTS,
  fillPlanCreation,
  startPlanCreation,
} from "./helpers/plan-creation-v2.js";

const AUTHORITY_SINCE_MS = 904_694_400_000;

async function fixture(
  status: "empty" | "in-progress" | "draft" | "legacy-review" | "active" | "closed" | "discarded",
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
  const creation = createPlanCreationOperations({
    store,
    identity,
    crypto: globalThis.crypto,
    todayDateKey: () => 19980902,
    now: () => 904_694_400_000,
    repository: createPlanCreationRepository(store),
    eventCandidates: { read: async () => [] },
    eventSources: { read: async () => [] },
    today: () => "1998-09-02",
  });
  const nextId = () => `command-${++sequence}`;
  const seed = async () => {
    switch (status) {
      case "empty":
        return { creationId: null, planId: null };
      case "legacy-review": {
        const legacy = await loadV1Fixture(store, "in-review-event");
        return { creationId: legacy.creationId ?? null, planId: null };
      }
      case "in-progress":
        return {
          creationId: (await startPlanCreation(creation, nextId())).creationId,
          planId: null,
        };
      case "draft": {
        const card = await fillPlanCreation(creation, FITNESS_INPUTS, nextId);
        expect(card.draft).not.toBeNull();
        return { creationId: card.creationId, planId: null };
      }
      case "discarded": {
        const card = await startPlanCreation(creation, nextId());
        await creation["plan_creation.discard"]({
          commandId: nextId(),
          creationId: card.creationId,
          expectedVersion: card.version,
        });
        return { creationId: card.creationId, planId: null };
      }
      case "active":
      case "closed": {
        const { planId, card } = await activatePlanCreation(creation, FITNESS_INPUTS, nextId);
        if (status === "closed") {
          const listed = await creation["plan.list"]({});
          if (listed.active === null) throw new Error("Expected active Plan summary");
          await creation["plan.close"]({
            commandId: nextId(),
            planId,
            expectedVersion: listed.active.version,
          });
        }
        return { creationId: card.creationId, planId };
      }
    }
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

  it.each<"in-progress" | "draft">(["in-progress", "draft"])(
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

  it("fences legacy writes while a migrated v1 Plan Creation is in review", async () => {
    const test = await fixture("legacy-review");
    const fence = createLegacyWriterFence(test.store);
    await expect(fence.read()).resolves.toEqual({
      activePlanId: null,
      creationId: test.creationId,
      chatAuthoritySinceMs: V1_FIXTURE_NOW,
    });
    expect(test.creationId).not.toBeNull();
    await expect(fence.fenced()).resolves.toBe(true);
  });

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
