import {
  ListPlanningRequestsRpcParamsSchema,
  ListPlanningRequestsRpcResultSchema,
  PlanningRequestDeliverySchema,
  type PlanningRequestDelivery,
  type PlanCreationCardModel,
  type PlanningRequestOperations,
} from "@enduragent/coach-contract";
import type { PlanningRequestRepository } from "@enduragent/kernel/planning";
import type { ChatPlanOutboxRecord, ChatPlanOutboxRepository } from "@enduragent/kernel/store";

export interface PlanningRequestDeliveryServiceInput {
  readonly outbox: ChatPlanOutboxRepository;
  readonly requests: PlanningRequestRepository;
  readonly readPlanCreationCard: () => Promise<PlanCreationCardModel | null>;
}

function retryable(record: ChatPlanOutboxRecord): boolean {
  return record.state === "pending" || (record.state === "failed" && record.retryable);
}

async function project(
  requests: PlanningRequestRepository,
  record: ChatPlanOutboxRecord,
): Promise<PlanningRequestDelivery> {
  const planningRecord = await requests.read(record.requestId);
  const matchedPlanningRecord =
    planningRecord?.payloadHash === record.payloadHash ? planningRecord : undefined;
  const delivery = {
    requestId: record.requestId,
    source:
      record.payload === null
        ? null
        : {
            kind: record.payload.kind,
            intent: record.payload.intent,
            chatId: record.payload.source.chatId,
            messageId: record.payload.source.messageId,
            attachmentId: record.payload.source.attachmentId ?? null,
          },
    state: record.state,
    attemptCount: record.attemptCount,
    failureCode: record.state === "failed" ? record.failureCode : null,
    retryable: retryable(record),
    createdAtMs: record.createdAtMs,
    updatedAtMs: record.updatedAtMs,
    deliveredAtMs: record.state === "delivered" ? record.deliveredAtMs : null,
    planningRequest: matchedPlanningRecord?.request ?? null,
  };
  if (record.state === "delivered" && matchedPlanningRecord === undefined) {
    throw new Error("delivered Planning request is missing");
  }
  return PlanningRequestDeliverySchema.parse(delivery);
}

export function createPlanningRequestDeliveryService(
  input: PlanningRequestDeliveryServiceInput,
): PlanningRequestOperations {
  return {
    async listPlanningRequests(request) {
      const parsed = ListPlanningRequestsRpcParamsSchema.parse(request);
      const records = await input.outbox.readByChatId(parsed.chatId);
      return ListPlanningRequestsRpcResultSchema.parse({
        deliveries: await Promise.all(records.map((record) => project(input.requests, record))),
        planCreation: await input.readPlanCreationCard(),
      });
    },
  };
}
