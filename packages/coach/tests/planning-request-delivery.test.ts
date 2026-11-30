import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CreatePlanningRequestPayload } from "@enduragent/coach-contract";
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

    const planCreation = {
      creationId: "01J60HFQ7T0000000000000001",
      version: 1,
      status: "in-progress" as const,
      draft: null,
      draftStale: false,
      calendarWindow: null,
      pendingCommitment: null,
      pendingCheck: null,
      readiness: "incomplete" as const,
      answeredSummaries: [],
      openQuestion: {
        kind: "goal-question" as const,
        step: { current: 1, total: 9 },
        prompt: "Goal?",
        candidates: [],
        eventNotListedOption: {
          label: "Event not listed" as const,
          detail: "Tell me the event name and its exact date.",
          placeholder: "Event name",
          nameLabel: "Event name",
          dateLabel: "Event date",
        },
        fitnessOption: {
          label: "Improve without an event",
          detail: "Build fitness for a fixed number of weeks.",
        },
      },
    };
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
