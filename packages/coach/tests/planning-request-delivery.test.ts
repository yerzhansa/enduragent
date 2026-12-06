import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PlanCreationCardModelSchema,
  type CreatePlanningRequestPayload,
} from "@enduragent/coach-contract";
import { createPlanningRequestRepository } from "@enduragent/kernel/planning";
import {
  createChatPlanOutboxRepository,
  runMigrations,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { createNodeCrypto } from "@enduragent/kernel-node/ingest";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createPlanningRequestDeliveryService } from "../src/planning-request-delivery.js";

function requestPayload(
  overrides: Partial<CreatePlanningRequestPayload> = {},
): CreatePlanningRequestPayload {
  return {
    requestId: "request-1",
    kind: "plan_change",
    intent: "Move the tempo Workout to Wednesday.",
    source: {
      chatId: "chat-1",
      messageId: "message-1",
    },
    sourceSnapshot: {
      capturedAt: "1998-08-24T08:00:00.000Z",
      attachment: null,
      selectedWorkout: null,
    },
    requestedDate: "1998-08-26",
    ...overrides,
  };
}

describe("Planning request list", () => {
  let store: SqlStore & MigratorStore;
  let instant: number;

  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
    instant = 100;
  });

  afterEach(async () => store.close());

  const crypto = createNodeCrypto();
  const outbox = () => createChatPlanOutboxRepository(store, crypto);
  const requests = () => createPlanningRequestRepository(store, crypto);

  const seedDelivered = async (payload: CreatePlanningRequestPayload) => {
    await outbox().createOrGet({ payload, createdAtMs: instant++ });
    await outbox().beginDelivery({ requestId: payload.requestId, attemptedAtMs: instant++ });
    await requests().createOrGet({
      payload,
      target: "active_plan",
      createdAtMs: instant,
      deviceId: "device-1",
      hlcPhysicalMs: instant++,
      hlcCounter: 0,
    });
    await outbox().markDelivered({ requestId: payload.requestId, deliveredAtMs: instant++ });
  };

  const service = (
    readPlanCreationCard: Parameters<
      typeof createPlanningRequestDeliveryService
    >[0]["readPlanCreationCard"] = async () => null,
  ) =>
    createPlanningRequestDeliveryService({
      outbox: outbox(),
      requests: requests(),
      readPlanCreationCard,
    });

  it("lists current handoffs for one Chat after relaunch", async () => {
    await seedDelivered(requestPayload());
    await seedDelivered(
      requestPayload({
        requestId: "request-2",
        source: { chatId: "chat-2", messageId: "message-2" },
      }),
    );

    const planCreation = PlanCreationCardModelSchema.parse({
      creationId: "01J60HFQ7T0000000000000001",
      version: 1,
      status: "in-progress",
      step: "goal",
      goal: null,
      candidates: [],
      week: {
        value: null,
        prefill: null,
        history: null,
        evidence: null,
        window: { start: "1998-07-13", end: "1998-08-23" },
      },
      limits: null,
      overrides: {},
      ftp: { kind: "none", reason: "not-connected" },
      startDefault: "1998-08-31",
      draft: null,
      draftProblem: null,
      quickChanges: [],
      calendarWindow: null,
    });
    const result = await service(async () => planCreation).listPlanningRequests?.({
      chatId: "chat-1",
    });
    expect(result?.planCreation).toEqual(planCreation);
    expect(result?.deliveries).toHaveLength(1);
    expect(result?.deliveries[0]).toMatchObject({
      requestId: "request-1",
      source: {
        kind: "plan_change",
        intent: "Move the tempo Workout to Wednesday.",
        chatId: "chat-1",
        messageId: "message-1",
        attachmentId: null,
      },
      state: "delivered",
      planningRequest: { source: { chatId: "chat-1", messageId: "message-1" } },
    });
  });
});
