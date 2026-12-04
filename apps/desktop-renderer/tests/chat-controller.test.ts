import { describe, expect, it, vi } from "vitest";
import {
  CoachClientCallAbortedError,
  CoachClientCallTimeoutError,
  CoachClientDisconnectedError,
  CoachClientProtocolError,
  CoachRpcRemoteError,
  type CoachClient,
  type CoachClientCallOptions,
} from "@enduragent/coach-client";
import { PlanCreationPendingCheckSchema } from "@enduragent/coach-contract";
import type {
  ListPlansResult,
  ChatAttachmentComposerReadModel,
  ChatQueueSnapshot,
  CoachDecisionReadModel,
  CoachTurnEventNotificationEnvelope,
  PlanCreationActivateRpcParams,
  PlanCreationActivateRpcResult,
  PlanCreationAnswerRpcParams,
  PlanCreationAnswerRpcResult,
  PlanCreationAnswerSummary,
  PlanningRequestDelivery,
  PlanCreationCardModel,
  PlanCreationDiscardRpcParams,
  PlanCreationDiscardRpcResult,
  PlanCreationPreviewRpcParams,
  PlanCreationPreviewRpcResult,
  PlanCreationCheckSubmission,
  PlanCreationStartRpcParams,
  PlanCreationStartRpcResult,
  QueuedChatMessage,
  TurnEvent,
} from "@enduragent/coach-contract";
import { createChatController } from "../src/chat/controller";
import {
  CHAT_ATTACHMENT_FAILURE_COPY,
  CHAT_CONNECTION_INTERRUPTED_COPY,
  CHAT_DRAFT_SAVE_FAILURE_COPY,
  CHAT_EMPTY_RESPONSE_COPY,
  CHAT_PLAN_CREATION_FAILURE_COPY,
  CHAT_PROTOCOL_FAILURE_COPY,
  CHAT_QUEUE_REMOVE_FAILURE_COPY,
  CHAT_RESPONSE_STOPPED_COPY,
  NEW_CONVERSATION_MEMORY_WARNING_COPY,
  NEW_CONVERSATION_NOT_STARTED_COPY,
  NEW_CONVERSATION_SUCCESS_COPY,
  NEW_CONVERSATION_UNCERTAIN_COPY,
  FEEDBACK_FAILED_COPY,
  FEEDBACK_SENT_COPY,
  FEEDBACK_TOO_LONG_COPY,
  FEEDBACK_USAGE_COPY,
  type ChatViewControls,
} from "../src/chat/controller-helpers";
import type { TranscriptPage } from "../src/chat/hydration";
import { COACH_RESPONSE_CODE_UNIT_LIMIT, COACH_TURN_EVENT_LIMIT } from "../src/chat/limits";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import { planCreationDraft } from "./plan-creation-draft-fixtures";
import { EMPTY_PLAN_CHANGE_SURFACE } from "../src/state/chat-slice";
import { CHAT_WORKING_COPY, EMPTY_CHAT_STATE, type ChatState } from "../src/turn-state";

const questionStep = { current: 1, total: 9 } as const;

function goalQuestion(
  prompt: string,
): Extract<NonNullable<PlanCreationCardModel["openQuestion"]>, { readonly kind: "goal-question" }> {
  return {
    kind: "goal-question",
    step: questionStep,
    prompt,
    candidates: [],
    eventNotListedOption: {
      label: "Event not listed",
      detail: "Tell me the event name and its exact date.",
      placeholder: "Event name",
      nameLabel: "Event name",
      dateLabel: "Event date",
    },
    fitnessOption: {
      label: "Improve without an event",
      detail: "Build fitness.",
    },
  };
}

function startTimingQuestion(): Extract<
  NonNullable<PlanCreationCardModel["openQuestion"]>,
  { readonly kind: "start-timing-question" }
> {
  return {
    kind: "start-timing-question",
    step: { current: 5, total: 9 },
    prompt: "When could this Plan start?",
    earliestAllowed: "1998-10-01",
    options: [
      {
        timing: "first-day-of-week",
        label: "First day of your week",
        detail: "One calendar row is one Training Week.",
      },
      { timing: "earliest", label: "Pick another day", detail: "Start on that day." },
    ],
    dateLabel: "Plan starts",
  };
}

function planLengthSummary(weeks: 4 | 8 | 12 | 16): PlanCreationAnswerSummary {
  return {
    answerKey: "plan-length",
    title: "Plan length",
    detail: `${weeks} weeks`,
    source: { kind: "athlete" },
    question: {
      kind: "plan-length-question",
      step: { current: 2, total: 9 },
      prompt: "How long should this Fitness Plan be?",
      options: [
        { weeks: 4, label: "4 weeks", detail: "A short block." },
        { weeks: 8, label: "8 weeks", detail: "One training cycle." },
        { weeks: 12, label: "12 weeks", detail: "Steady progression." },
        { weeks: 16, label: "16 weeks", detail: "The longest build." },
      ],
    },
    answer: { kind: "plan-length", weeks },
  };
}

function fitnessGoalSummary(outcome: string): PlanCreationAnswerSummary {
  return {
    answerKey: "goal",
    title: "Goal",
    detail: outcome,
    source: { kind: "athlete" },
    question: goalQuestion("Goal?"),
    answer: { kind: "goal", goal: { kind: "fitness", outcome } },
  };
}

function envelope(
  event: TurnEvent,
  requestId = 1,
  requestMethod: CoachTurnEventNotificationEnvelope["params"]["requestMethod"] = "chat",
): CoachTurnEventNotificationEnvelope {
  return {
    jsonrpc: "2.0",
    method: "coach.turnEvent",
    params: {
      requestId,
      requestMethod,
      turnId: event.turnId,
      event,
    },
  };
}

function errorEvent(message = "Safe athlete message"): Extract<TurnEvent, { type: "error" }> {
  return {
    type: "error",
    turnId: "turn-1",
    chatId: "desktop",
    error_class: "unknown",
    kind: "provider-down",
    athleteMessage: message,
    overflowAttempts: 0,
    timeoutAttempts: 0,
    rateLimitAttempts: 0,
    duration_ms: 1,
    compactions: 0,
  };
}

function imageComposer(imagesEnabled: boolean): ChatAttachmentComposerReadModel {
  const common = {
    schemaVersion: 1 as const,
    attachmentId: "attachment-image",
    displayName: "recovery-note.jpg",
    kind: "image" as const,
    extension: "jpg" as const,
    byteSize: 128,
  };
  const sharedCapabilities: Pick<
    ChatAttachmentComposerReadModel["capabilities"],
    "schemaVersion" | "documents" | "completedActivities" | "plannedWorkouts"
  > = {
    schemaVersion: 1,
    documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
    completedActivities: {
      enabled: true,
      extensions: ["fit", "tcx", "gpx"],
    },
    plannedWorkouts: {
      enabled: true,
      extensions: ["zwo", "erg", "mrc"],
    },
  };
  const sharedDraft = {
    schemaVersion: 1 as const,
    chatId: "desktop",
    text: "Keep this draft.",
    state: "restored" as const,
    updatedAt: "1998-08-24T08:00:00.000Z",
  };
  if (imagesEnabled) {
    return {
      schemaVersion: 1,
      capabilities: {
        ...sharedCapabilities,
        active: {
          provider: "anthropic",
          model: "claude-sonnet-5",
          transport: "ai-sdk",
        },
        images: {
          enabled: true,
          mediaTypes: ["image/png", "image/jpeg", "image/webp"],
          reason: "supported",
          source: "maintained_catalogue",
          checkedAt: "1998-08-24T08:00:00.000Z",
        },
      },
      draft: {
        ...sharedDraft,
        attachments: [
          {
            ...common,
            status: "ready",
            preview: { kind: "image", mediaType: "image/jpeg", width: 1, height: 1 },
          },
        ],
      },
    };
  }
  return {
    schemaVersion: 1,
    capabilities: {
      ...sharedCapabilities,
      active: {
        provider: "deepseek",
        model: "deepseek-chat",
        transport: "ai-sdk",
      },
      images: {
        enabled: false,
        mediaTypes: [],
        reason: "model_incompatible",
        source: "maintained_catalogue",
        checkedAt: "1998-08-24T08:05:00.000Z",
      },
    },
    draft: {
      ...sharedDraft,
      attachments: [{ ...common, status: "blocked", reason: "model_incompatible" }],
    },
  };
}

function planningDelivery(
  state: PlanningRequestDelivery["state"] = "delivered",
): PlanningRequestDelivery {
  return {
    requestId: "request-plan-1",
    source: {
      kind: "workout_review",
      intent: "Review Tempo 3 × 12 in Plan.",
      chatId: "desktop",
      messageId: "message-plan-1",
      attachmentId: "attachment-workout",
    },
    state,
    attemptCount: 1,
    failureCode: state === "failed" ? "planning_unavailable" : null,
    retryable: state === "failed" || state === "pending",
    createdAtMs: 1,
    updatedAtMs: 2,
    deliveredAtMs: state === "delivered" ? 2 : null,
    planningRequest:
      state === "delivered"
        ? {
            requestId: "request-plan-1",
            kind: "workout_review",
            target: "active_plan",
            intent: "Review Tempo 3 × 12 in Plan.",
            planConversationId: "plan-conversation-1",
            proposalId: "proposal-1",
            requestedDateKey: null,
            resolvedDateKey: null,
            source: { chatId: "desktop", messageId: "message-plan-1", available: true },
            lifecycle: "open",
            attention: "needs_review",
            revision: 1,
            createdAtMs: 1,
            updatedAtMs: 2,
            terminalResult: null,
          }
        : null,
  };
}

function deliver(options: CoachClientCallOptions<"chat"> | undefined, event: TurnEvent): void {
  const requestMethod = (
    options as
      | (CoachClientCallOptions<"chat"> & {
          requestMethod?: CoachTurnEventNotificationEnvelope["params"]["requestMethod"];
        })
      | undefined
  )?.requestMethod;
  options?.onNotificationEnvelope?.(envelope(event, 1, requestMethod));
  options?.onEvent?.(event);
}

function rejectWhenAborted(options: CoachClientCallOptions<"chat"> | undefined): Promise<never> {
  return new Promise((_, reject) => {
    const signal = options?.signal;
    if (signal === undefined) {
      reject(new TypeError("missing call abort signal"));
      return;
    }
    const rejectAbort = (): void => reject(new CoachClientCallAbortedError("chat"));
    if (signal.aborted) rejectAbort();
    else signal.addEventListener("abort", rejectAbort, { once: true });
  });
}

const emptyComposer = (): ChatAttachmentComposerReadModel => ({
  schemaVersion: 1,
  capabilities: {
    schemaVersion: 1,
    active: { provider: "test", model: "text-only", transport: "test" },
    documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
    completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
    plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
    images: {
      enabled: false,
      mediaTypes: [],
      reason: "model_incompatible",
      source: "maintained_catalogue",
      checkedAt: "2001-01-01T00:00:00.000Z",
    },
  },
  draft: null,
});

function client(
  implementation: (
    request: { chatId: string; message: string },
    options: CoachClientCallOptions<"chat"> | undefined,
  ) => Promise<{ text: string }>,
  sessions: {
    readonly hasSession?: (request: { chatId: string }) => Promise<{ hasSession: boolean }>;
    readonly resetSession?: (request: { chatId: string }) => Promise<{ memoryFlushed: boolean }>;
    readonly stopChat?: (request: {
      chatId: string;
      turnId: string;
    }) => Promise<{ stopped: boolean }>;
    readonly composer?: () => Promise<ChatAttachmentComposerReadModel>;
    readonly saveAttachmentDraftText?: (text: string) => Promise<ChatAttachmentComposerReadModel>;
    readonly mutateAttachment?: (
      method: "removeChatAttachment" | "retryChatAttachment" | "selectChatAttachmentWorkout",
    ) => Promise<ChatAttachmentComposerReadModel>;
    readonly clearAttachmentDraft?: () => Promise<ChatAttachmentComposerReadModel>;
    readonly getChatQueue?: () => Promise<ChatQueueSnapshot>;
    readonly discardQueuedTurn?: () => Promise<ChatQueueSnapshot>;
    readonly enqueueChatMessage?: (request: {
      readonly chatId: string;
      readonly submissionId: string;
      readonly text: string;
      readonly attachmentIds?: readonly string[];
    }) => Promise<ChatQueueSnapshot>;
    readonly resumeChatQueue?: () => Promise<{
      readonly snapshot: ChatQueueSnapshot;
      readonly response?: { readonly text: string };
    }>;
    readonly getCoachDecision?: () => Promise<{
      readonly decision: CoachDecisionReadModel | null;
    }>;
    readonly listPlanningRequests?: () => Promise<{
      readonly deliveries: readonly PlanningRequestDelivery[];
      readonly planCreation?: PlanCreationCardModel | null;
    }>;
    readonly previewPlanCreation?: (
      request: PlanCreationPreviewRpcParams,
    ) => Promise<PlanCreationPreviewRpcResult>;
    readonly answerProgress?: (
      options: CoachClientCallOptions<"plan_creation.answer"> | undefined,
    ) => void;
    readonly startPlanCreation?: (
      request: PlanCreationStartRpcParams,
    ) => Promise<PlanCreationStartRpcResult>;
    readonly answerPlanCreation?: (
      request: PlanCreationAnswerRpcParams,
    ) => Promise<PlanCreationAnswerRpcResult>;
    readonly listPlans?: () => Promise<ListPlansResult>;
    readonly activatePlanCreation?: (
      request: PlanCreationActivateRpcParams,
    ) => Promise<PlanCreationActivateRpcResult>;
    readonly discardPlanCreation?: (
      request: PlanCreationDiscardRpcParams,
    ) => Promise<PlanCreationDiscardRpcResult>;
  } = {},
): CoachClient {
  let queueRevision = 0;
  const queued: QueuedChatMessage[] = [];
  let retryRequired: ChatQueueSnapshot["retryRequired"];
  let claimSequence = 0;
  const snapshot = (): ChatQueueSnapshot => ({
    schemaVersion: 1,
    revision: queueRevision,
    items: queued.map((item, position) => ({ ...item, position })),
    ...(retryRequired === undefined ? {} : { retryRequired }),
  });
  const acknowledge = (items: readonly QueuedChatMessage[]): void => {
    const ids = new Set(items.map((item) => item.queuedMessageId));
    for (let index = queued.length - 1; index >= 0; index -= 1) {
      if (ids.has(queued[index]!.queuedMessageId)) queued.splice(index, 1);
    }
    queueRevision += 1;
  };
  const requireRetry = (items: readonly QueuedChatMessage[], turnId: string): void => {
    const ids = items.map((item) => item.queuedMessageId);
    retryRequired = {
      claimId: retryRequired?.claimId ?? `claim-${++claimSequence}`,
      queuedMessageIds: ids,
      turnId,
      status: "retry-required",
    };
    queueRevision += 1;
  };
  const call = vi.fn((method, request, options) => {
    const hideQueueCall = (): void => {
      call.mock.calls.pop();
    };
    if (method === "getChatAttachmentComposer") {
      hideQueueCall();
      return (sessions.composer?.() ?? Promise.resolve(emptyComposer())) as never;
    }
    if (method === "listPlanningRequests") {
      hideQueueCall();
      return (sessions
        .listPlanningRequests?.()
        .then((result) => ({ planCreation: null, ...result })) ??
        Promise.resolve({ deliveries: [], planCreation: null })) as never;
    }
    if (method === "plan_creation.preview") {
      return (sessions.previewPlanCreation?.(request as PlanCreationPreviewRpcParams) ??
        Promise.resolve({
          status: "rejected",
          reason: "no-unfinished-creation",
          planCreation: null,
        })) as never;
    }
    if (method === "plan_creation.start") {
      return (sessions.startPlanCreation?.(request as PlanCreationStartRpcParams) ??
        Promise.resolve({ status: "rejected", reason: "command-conflict" })) as never;
    }
    if (method === "plan_creation.answer") {
      sessions.answerProgress?.(options);
      return (sessions.answerPlanCreation?.(request as PlanCreationAnswerRpcParams) ??
        Promise.resolve({
          status: "rejected",
          reason: "no-unfinished-creation",
          planCreation: null,
        })) as never;
    }
    if (method === "plan.list") {
      return (sessions.listPlans?.() ?? Promise.resolve(emptyLibrary())) as never;
    }
    if (method === "plan_creation.activate") {
      return (sessions.activatePlanCreation?.(request as PlanCreationActivateRpcParams) ??
        Promise.reject(new Error("No activation configured"))) as never;
    }
    if (method === "plan_creation.discard") {
      return (sessions.discardPlanCreation?.(request as PlanCreationDiscardRpcParams) ??
        Promise.resolve({
          status: "rejected",
          reason: "no-unfinished-creation",
          planCreation: null,
        })) as never;
    }
    if (method === "saveChatAttachmentDraftText") {
      hideQueueCall();
      const value = request as { text: string };
      return (sessions.saveAttachmentDraftText?.(value.text) ??
        Promise.resolve(emptyComposer())) as never;
    }
    if (
      method === "removeChatAttachment" ||
      method === "retryChatAttachment" ||
      method === "selectChatAttachmentWorkout" ||
      method === "clearChatAttachmentDraft"
    ) {
      hideQueueCall();
      return (
        method === "clearChatAttachmentDraft" && sessions.clearAttachmentDraft !== undefined
          ? sessions.clearAttachmentDraft()
          : method !== "clearChatAttachmentDraft" && sessions.mutateAttachment !== undefined
            ? sessions.mutateAttachment(method)
            : Promise.resolve(emptyComposer())
      ) as never;
    }
    if (method === "getChatQueue") {
      hideQueueCall();
      if (sessions.getChatQueue !== undefined) return sessions.getChatQueue() as never;
      return Promise.resolve(snapshot()) as never;
    }
    if (method === "enqueueChatMessage") {
      hideQueueCall();
      const value = request as {
        chatId: string;
        submissionId: string;
        text: string;
        attachmentIds?: readonly string[];
      };
      if (sessions.enqueueChatMessage !== undefined) {
        return sessions.enqueueChatMessage(value) as never;
      }
      if (!queued.some((item) => item.submissionId === value.submissionId)) {
        queued.push({
          queuedMessageId: `queued-${value.submissionId}`,
          messageId: `message-${value.submissionId}`,
          submissionId: value.submissionId,
          text: value.text,
          kind: value.text.trimStart().startsWith("/") ? "slash-command" : "ordinary",
          attachmentIds: [...(value.attachmentIds ?? [])],
          position: queued.length,
          restored: false,
        });
        queueRevision += 1;
      }
      return Promise.resolve(snapshot()) as never;
    }
    if (method === "removeQueuedChatMessage") {
      hideQueueCall();
      const value = request as { queuedMessageId: string };
      acknowledge(queued.filter((item) => item.queuedMessageId === value.queuedMessageId));
      return Promise.resolve(snapshot()) as never;
    }
    if (method === "discardQueuedTurn") {
      if (sessions.discardQueuedTurn !== undefined) return sessions.discardQueuedTurn() as never;
      const claimId = (request as { claimId: string }).claimId;
      if (retryRequired?.claimId !== claimId) {
        return Promise.reject(new Error("The recovery claim changed before discard.")) as never;
      }
      const ids = new Set(retryRequired.queuedMessageIds);
      retryRequired = undefined;
      acknowledge(queued.filter((item) => ids.has(item.queuedMessageId)));
      return Promise.resolve(snapshot()) as never;
    }
    if (
      method === "resumeChatQueue" ||
      method === "runQueuedCommand" ||
      method === "retryQueuedTurn"
    ) {
      hideQueueCall();
      if (method === "resumeChatQueue" && sessions.resumeChatQueue !== undefined) {
        return sessions.resumeChatQueue() as never;
      }
      const group = (() => {
        if (method === "retryQueuedTurn") {
          const claimId = (request as { claimId: string }).claimId;
          if (retryRequired?.claimId !== claimId) return [];
          const ids = new Set(retryRequired.queuedMessageIds);
          return queued.filter((item) => ids.has(item.queuedMessageId));
        }
        const head = queued[0];
        if (head === undefined) return [];
        const commandIndex = queued.findIndex((item) => item.kind === "slash-command");
        return head.kind === "slash-command"
          ? [head]
          : queued.slice(0, commandIndex === -1 ? queued.length : commandIndex);
      })();
      if (group.length === 0) return Promise.resolve({ snapshot: snapshot() }) as never;
      let turnId = retryRequired?.turnId ?? "turn-1";
      let interrupted = false;
      const queueOptions = {
        ...(options as CoachClientCallOptions<"chat">),
        requestMethod: method,
        onEvent(event: TurnEvent) {
          turnId = event.turnId;
          if (event.type === "interrupted") interrupted = true;
          (options as CoachClientCallOptions<"chat"> | undefined)?.onEvent?.(event);
        },
      };
      const response = call(
        "chat",
        { chatId: "desktop", message: group.map((item) => item.text).join("\n\n") },
        queueOptions,
      ) as Promise<{ text: string }>;
      return response.then(
        (value) => {
          if (interrupted) {
            requireRetry(group, turnId);
          } else {
            retryRequired = undefined;
            acknowledge(group);
          }
          return { snapshot: snapshot(), response: value };
        },
        (error: unknown) => {
          requireRetry(group, turnId);
          throw error;
        },
      ) as never;
    }
    if (method === "hasSession") {
      return (sessions.hasSession ?? (async () => ({ hasSession: false })))(
        request as { chatId: string },
      ) as never;
    }
    if (method === "resetSession") {
      return (sessions.resetSession ?? (async () => ({ memoryFlushed: true })))(
        request as { chatId: string },
      ) as never;
    }
    if (method === "stopChat") {
      return (sessions.stopChat ?? (async () => ({ stopped: false })))(
        request as { chatId: string; turnId: string },
      ) as never;
    }
    if (method === "getCoachDecision") {
      return (sessions.getCoachDecision?.() ?? Promise.resolve({ decision: null })) as never;
    }
    if (method !== "chat") throw new TypeError();
    return implementation(
      request as { chatId: string; message: string },
      options as CoachClientCallOptions<"chat">,
    ) as never;
  });
  return {
    handshake: {} as CoachClient["handshake"],
    call,
    close: vi.fn(async () => {}),
  };
}

function emptyLibrary(): ListPlansResult {
  return {
    calendarConnected: false,
    legacy: null,
    creation: null,
    active: null,
    closed: [],
    changes: [],
    changesPaused: null,
    pendingChangeCheck: null,
  };
}

function replies(
  gate?: () => Promise<void>,
): (
  request: { chatId: string; message: string },
  options: CoachClientCallOptions<"chat"> | undefined,
) => Promise<{ text: string }> {
  let turn = 0;
  return async (_request, options) => {
    turn += 1;
    if (turn === 1 && gate !== undefined) await gate();
    const text = `Reply ${turn}`;
    deliver(options, { type: "final-text", turnId: `turn-${turn}`, text });
    options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: turn, result: { text } });
    return { text };
  };
}

function chatMessages(fake: CoachClient): readonly string[] {
  return vi
    .mocked(fake.call)
    .mock.calls.filter(([method]) => method === "chat")
    .map(([, request]) => (request as { message: string }).message);
}

function subject(
  first: CoachClient,
  reconnected: CoachClient = first,
  refreshImplementation: () => Promise<void> = async () => {},
  spendRefreshImplementation: () => Promise<void> = async () => {},
  canChat: () => boolean = () => true,
  settleSubmissions = true,
  initialQueueSnapshot: ChatQueueSnapshot = { schemaVersion: 1, revision: 0, items: [] },
  submitAthleteFeedback?: (
    text: string,
  ) => Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: "invalid" | "rejected" | "unavailable" }
  >,
  readTranscriptPage?: () => Promise<TranscriptPage>,
) {
  const states: ChatState[] = [];
  const controls: ChatViewControls[] = [];
  const settlements = new Set<{ remaining: number; resolve: () => void }>();
  const refresh = vi.fn(refreshImplementation);
  const refreshSpend = vi.fn(spendRefreshImplementation);
  const refreshPlan = vi.fn(async () => {});
  const refreshPlanLibrary = vi.fn(async () => {});
  const readPlanLibrary = vi.fn((): ListPlansResult => ({
    calendarConnected: false,
    legacy: null,
    active: null,
    creation: null,
    closed: [],
    pendingChangeCheck: null,
    changesPaused: null,
    changes: [],
  }));
  const openChat = vi.fn();
  const readPlanChange = vi.fn(() => EMPTY_PLAN_CHANGE_SURFACE);
  const openListeners = new Set<() => void>();
  const provider: DesktopCoachClientProvider = {
    getClient: vi.fn(async () => first),
    reconnect: vi.fn(async () => reconnected),
    onConnectionOpen: (listener) => {
      openListeners.add(listener);
      return () => openListeners.delete(listener);
    },
    close: vi.fn(async () => {}),
  };
  const openConnection = (): void => {
    for (const listener of openListeners) listener();
  };
  const controller = createChatController({
    clients: provider,
    view: {
      render: (state, nextControls) => {
        states.push(structuredClone(state));
        if (nextControls !== undefined) controls.push(structuredClone(nextControls));
        if (state.status !== "streaming") {
          for (const settlement of settlements) {
            settlement.remaining -= 1;
            if (settlement.remaining === 0) {
              settlements.delete(settlement);
              settlement.resolve();
            }
          }
        }
      },
    },
    refreshTrainingContext: refresh,
    refreshPlan,
    refreshPlanLibrary,
    readPlanLibrary,
    readPlanChange,
    publishPlanChange: (next) => readPlanChange.mockReturnValue(next),
    openChat,
    refreshSpend,
    canChat,
    initialQueueSnapshot,
    submitAthleteFeedback,
    ...(readTranscriptPage === undefined ? {} : { readTranscriptPage }),
  });
  const submittedController = {
    ...controller,
    async submit(message: string, attachmentIds: readonly string[] = []): Promise<boolean> {
      const alreadyStreaming = states.at(-1)?.status === "streaming";
      const acknowledged = await controller.submit(message, attachmentIds);
      if (
        !settleSubmissions ||
        !acknowledged ||
        alreadyStreaming ||
        states.at(-1)?.status !== "streaming"
      ) {
        return acknowledged;
      }
      await new Promise<void>((resolve) => settlements.add({ remaining: 2, resolve }));
      return acknowledged;
    },
  };
  return {
    controller: submittedController,
    provider,
    openConnection,
    openListeners,
    states,
    controls,
    refresh,
    refreshSpend,
    refreshPlan,
    refreshPlanLibrary,
    readPlanLibrary,
    readPlanChange,
    openChat,
  };
}

async function settleTimers(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe("chat controller", () => {
  it("keeps submit, reset, and queued drain inert while setup is not ready", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ready = false;
    const fake = client(replies(() => gate));
    const { controller, states } = subject(
      fake,
      fake,
      async () => {},
      async () => {},
      () => ready,
      false,
    );

    await controller.submit("Blocked");
    expect(chatMessages(fake)).toEqual([]);
    expect(controller.openNewConversation()).toBe(false);

    ready = true;
    const first = controller.submit("Allowed");
    await Promise.resolve();
    await controller.submit("Queued");
    ready = false;
    release();
    await first;

    expect(chatMessages(fake)).toEqual(["Allowed\n\nQueued"]);
    await vi.waitFor(() => expect(states.at(-1)?.queued).toEqual([]));
    expect(states.at(-1)?.queued).toEqual([]);
    expect(controller.openNewConversation()).toBe(false);
  });

  it("resumes a readiness-blocked queue exactly once", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ready = true;
    const fake = client(replies(() => gate));
    const { controller, states } = subject(
      fake,
      fake,
      async () => {},
      async () => {},
      () => ready,
      false,
    );

    const first = controller.submit("Allowed");
    await Promise.resolve();
    await controller.submit("Queued");
    ready = false;
    release();
    await first;

    expect(chatMessages(fake)).toEqual(["Allowed\n\nQueued"]);
    await vi.waitFor(() => expect(states.at(-1)?.queued).toEqual([]));
    expect(states.at(-1)?.queued).toEqual([]);

    ready = true;
    await Promise.all([controller.resume(), controller.resume(), controller.resume()]);

    expect(chatMessages(fake)).toEqual(["Allowed\n\nQueued"]);
    expect(states.at(-1)?.queued).toEqual([]);
  });

  it("renders the reauthentication copy instead of the generic failure copy", async () => {
    const reauthenticationCopy =
      "Your ChatGPT sign-in is no longer valid. Open Setup and sign in again.";
    const fake = client(async (_request, options) => {
      deliver(options, {
        ...errorEvent(reauthenticationCopy),
        kind: "provider-auth",
      });
      options?.onTerminalEnvelope?.({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32603, message: "Internal error" },
      });
      throw new Error("remote detail");
    });
    const { controller, states } = subject(fake);

    await controller.submit("Help");

    expect(states.at(-1)?.messages.at(-1)?.text).toBe("");
    expect(states.at(-1)?.activeTurn?.error?.athleteMessage).toBe(reauthenticationCopy);
    expect(states.at(-1)?.progress).toBeNull();
    expect(states.at(-1)?.status).toBe("idle");
  });

  it("keeps a transient provider failure retryable without reauthentication copy", async () => {
    const transientCopy = "The model provider is having trouble — try again in a few minutes.";
    const fake = client(async (_request, options) => {
      deliver(options, errorEvent(transientCopy));
      options?.onTerminalEnvelope?.({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32603, message: "Internal error" },
      });
      throw new Error("remote detail");
    });
    const { controller, states } = subject(fake);

    await controller.submit("Help");

    expect(states.at(-1)?.messages.at(-1)?.text).toBe("");
    expect(states.at(-1)?.activeTurn?.error?.athleteMessage).toBe(transientCopy);
    expect(states.at(-1)?.activeTurn?.error?.athleteMessage).not.toContain("sign in again");
  });

  it("keeps an OpenRouter credits failure on the athlete's message without retrying it", async () => {
    const creditsCopy =
      "Your OpenRouter account doesn't have enough credits. Add credits on OpenRouter, then send your message again.";
    const fake = client(async (_request, options) => {
      deliver(options, {
        ...errorEvent(creditsCopy),
        kind: "openrouter-credits",
        message: { key: "coach.error.openRouterCredits", vars: { openrouter: "OpenRouter" } },
      });
      options?.onTerminalEnvelope?.({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32603, message: "Internal error" },
      });
      throw new Error("remote detail");
    });
    const { controller, states } = subject(fake);

    await controller.submit("Plan my week");
    await controller.resume();

    expect(states.at(-1)?.activeTurn).toMatchObject({
      userMessage: "Plan my week",
      error: {
        kind: "openrouter-credits",
        athleteMessage: creditsCopy,
        message: { key: "coach.error.openRouterCredits" },
      },
    });
    expect(states.at(-1)?.messages.some((message) => message.text === "Plan my week")).toBe(true);
    expect(JSON.stringify(states.at(-1))).not.toContain("remote detail");
    expect(chatMessages(fake)).toEqual(["Plan my week"]);
  });

  it("does not wait for spend refresh before settling a completed chat", async () => {
    const gate = new Promise<void>(() => {});
    const fake = client(async (_request, options) => {
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
      return { text: "Done" };
    });
    const { controller, refreshSpend } = subject(
      fake,
      fake,
      async () => {},
      () => gate,
    );
    await expect(controller.submit("Continue")).resolves.toBe(true);
    expect(refreshSpend).toHaveBeenCalledTimes(1);
  });

  it("publishes working feedback immediately for an accepted submit", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fake = client(async (_request, options) => {
      await gate;
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
      return { text: "Done" };
    });
    const { controller, states } = subject(fake);

    const submission = controller.submit("Continue");

    await vi.waitFor(() =>
      expect(states.at(-1)).toMatchObject({
        status: "streaming",
        progress: CHAT_WORKING_COPY,
        messages: [
          { role: "athlete", text: "Continue" },
          { role: "coach", text: "", delivery: "streaming" },
        ],
      }),
    );

    release();
    await submission;
  });

  it("stops only the active response and retries on the same connected client", async () => {
    let firstOptions: CoachClientCallOptions<"chat"> | undefined;
    let finishFirst!: (value: { text: string }) => void;
    let callCount = 0;
    const firstResult = new Promise<{ text: string }>((resolve) => {
      finishFirst = resolve;
    });
    const fake = client(
      async (_request, options) => {
        callCount += 1;
        if (callCount === 1) {
          firstOptions = options;
          deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
          deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial response" });
          return firstResult;
        }
        deliver(options, { type: "final-text", turnId: "turn-2", text: "Recovered" });
        options?.onTerminalEnvelope?.({
          jsonrpc: "2.0",
          id: 2,
          result: { text: "Recovered" },
        });
        return { text: "Recovered" };
      },
      {
        stopChat: async () => {
          deliver(firstOptions, {
            type: "interrupted",
            turnId: "turn-1",
            chatId: "desktop",
            text: "Partial response",
          });
          firstOptions?.onTerminalEnvelope?.({
            jsonrpc: "2.0",
            id: 1,
            result: { text: "Partial response" },
          });
          finishFirst({ text: "Partial response" });
          return { stopped: true };
        },
      },
    );
    const { controller, provider, states } = subject(fake);

    const submission = controller.submit("Stop this");
    await vi.waitFor(() => expect(states.at(-1)?.messages.at(-1)?.text).toBe("Partial response"));
    controller.stop();
    await submission;

    expect(vi.mocked(fake.call).mock.calls.map(([method]) => method)).toEqual(["chat", "stopChat"]);
    expect(vi.mocked(fake.call).mock.calls[1]?.[1]).toEqual({
      chatId: "desktop",
      turnId: "turn-1",
    });
    expect(states.at(-1)).toMatchObject({
      status: "interrupted",
      progress: CHAT_RESPONSE_STOPPED_COPY,
    });
    expect(states.at(-1)?.messages.at(-1)).toMatchObject({
      text: "Partial response",
      delivery: "interrupted",
    });
    expect(firstOptions?.signal?.aborted).toBe(false);

    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    await controller.retryQueuedTurn("claim-1");

    expect(provider.reconnect).not.toHaveBeenCalled();
    expect(states.at(-1)?.messages.at(-1)).toMatchObject({
      text: "Recovered",
      delivery: "complete",
    });
  });

  it("discards a stopped reply, keeps what was said, and sends the message that waited", async () => {
    let firstOptions: CoachClientCallOptions<"chat"> | undefined;
    let finishFirst!: (value: { text: string }) => void;
    let callCount = 0;
    const firstResult = new Promise<{ text: string }>((resolve) => {
      finishFirst = resolve;
    });
    const fake = client(
      async (_request, options) => {
        callCount += 1;
        if (callCount === 1) {
          firstOptions = options;
          deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
          deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial response" });
          return firstResult;
        }
        deliver(options, { type: "turn-start", turnId: "turn-2", chatId: "desktop" });
        deliver(options, { type: "final-text", turnId: "turn-2", text: "Second reply" });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 2, result: { text: "Second reply" } });
        return { text: "Second reply" };
      },
      {
        stopChat: async () => {
          deliver(firstOptions, {
            type: "interrupted",
            turnId: "turn-1",
            chatId: "desktop",
            text: "Partial response",
          });
          firstOptions?.onTerminalEnvelope?.({
            jsonrpc: "2.0",
            id: 1,
            result: { text: "Partial response" },
          });
          finishFirst({ text: "Partial response" });
          return { stopped: true };
        },
      },
    );
    const { controller, states } = subject(fake);

    const submission = controller.submit("Stop this");
    await vi.waitFor(() => expect(states.at(-1)?.messages.at(-1)?.text).toBe("Partial response"));
    await controller.submit("Send me next");
    controller.stop();
    await submission;
    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    expect(states.at(-1)?.queued.map((item) => item.text)).toEqual(["Stop this", "Send me next"]);

    await Promise.all([controller.discardRetry(), controller.discardRetry()]);
    await vi.waitFor(() =>
      expect(states.at(-1)?.messages.at(-1)).toMatchObject({
        text: "Second reply",
        delivery: "complete",
      }),
    );

    expect(
      vi.mocked(fake.call).mock.calls.filter(([method]) => method === "discardQueuedTurn"),
    ).toEqual([["discardQueuedTurn", { chatId: "desktop", claimId: "claim-1" }]]);
    expect(chatMessages(fake)).toEqual(["Stop this", "Send me next"]);
    expect(
      states.at(-1)?.messages.map(({ role, text, delivery }) => ({ role, text, delivery })),
    ).toEqual([
      { role: "athlete", text: "Stop this", delivery: "complete" },
      { role: "coach", text: "Partial response", delivery: "interrupted" },
      { role: "athlete", text: "Send me next", delivery: "complete" },
      { role: "coach", text: "Second reply", delivery: "complete" },
    ]);
    expect(states.at(-1)).toMatchObject({
      status: "idle",
      progress: null,
      queued: [],
      retryRequired: null,
    });
    await controller.retry();
    expect(chatMessages(fake)).toEqual(["Stop this", "Send me next"]);
    expect(controller.openNewConversation()).toBe(true);
  });

  it("drops a failed message on Discard, even after a failed retry, and never sends it again", async () => {
    let attempt = 0;
    const fake = client(async (_request, options) => {
      attempt += 1;
      if (attempt <= 2) {
        deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
        throw new Error("synthetic model failure");
      }
      deliver(options, { type: "turn-start", turnId: "turn-2", chatId: "desktop" });
      deliver(options, { type: "final-text", turnId: "turn-2", text: "Fresh reply" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 3, result: { text: "Fresh reply" } });
      return { text: "Fresh reply" };
    });
    const { controller, states } = subject(fake);

    await controller.submit("This one fails");
    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    await controller.retryQueuedTurn("claim-1");
    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    expect(controller.openNewConversation()).toBe(true);
    controller.cancelNewConversation();

    await controller.discardRetry();
    expect(states.at(-1)).toMatchObject({
      status: "idle",
      progress: null,
      activeTurn: null,
      messages: [],
      queued: [],
      retryRequired: null,
    });

    await controller.submit("Fresh question");
    expect(chatMessages(fake)).toEqual(["This one fails", "This one fails", "Fresh question"]);
    expect(states.at(-1)?.messages.map(({ role, text }) => ({ role, text }))).toEqual([
      { role: "athlete", text: "Fresh question" },
      { role: "coach", text: "Fresh reply" },
    ]);
  });

  it("drops a message that failed twice before Coach started, once it is discarded", async () => {
    const fake = client(async () => {
      throw new Error("synthetic attachment preparation failure");
    });
    const { controller, states } = subject(fake);
    await controller.submit("Read my ride file");
    await controller.retry();
    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");

    await controller.discardRetry();

    expect(states.at(-1)).toMatchObject({ messages: [], retryRequired: null, status: "idle" });
  });

  it("keeps the retry and says so when Discard cannot be saved", async () => {
    const fake = client(
      async (_request, options) => {
        deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
        throw new Error("synthetic model failure");
      },
      { discardQueuedTurn: async () => Promise.reject(new Error("storage unavailable")) },
    );
    const { controller, states, controls } = subject(fake);
    await controller.submit("Keep me");

    await controller.discardRetry();

    expect(controls.at(-1)?.queueMutationError).toBe(CHAT_QUEUE_REMOVE_FAILURE_COPY);
    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    expect(states.at(-1)?.messages.find((message) => message.role === "athlete")?.text).toBe(
      "Keep me",
    );
  });

  it("ignores Retry while a Discard is saving and keeps the stopped lines", async () => {
    let firstOptions: CoachClientCallOptions<"chat"> | undefined;
    let finishFirst!: (value: { text: string }) => void;
    const firstResult = new Promise<{ text: string }>((resolve) => {
      finishFirst = resolve;
    });
    let calls = 0;
    const fake = client(
      async (_request, options) => {
        calls += 1;
        if (calls === 1) {
          firstOptions = options;
          deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
          deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial" });
          return firstResult;
        }
        deliver(options, { type: "turn-start", turnId: "turn-2", chatId: "desktop" });
        deliver(options, { type: "final-text", turnId: "turn-2", text: "Next reply" });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 2, result: { text: "Next reply" } });
        return { text: "Next reply" };
      },
      {
        stopChat: async () => {
          deliver(firstOptions, {
            type: "interrupted",
            turnId: "turn-1",
            chatId: "desktop",
            text: "Partial",
          });
          firstOptions?.onTerminalEnvelope?.({
            jsonrpc: "2.0",
            id: 1,
            result: { text: "Partial" },
          });
          finishFirst({ text: "Partial" });
          return { stopped: true };
        },
      },
    );
    const { controller, states } = subject(fake);
    const submission = controller.submit("Stop this");
    await vi.waitFor(() => expect(states.at(-1)?.messages.at(-1)?.text).toBe("Partial"));
    await controller.submit("Send me next");
    controller.stop();
    await submission;

    const stoppedAt = states.length;
    await Promise.all([controller.discardRetry(), controller.retry()]);
    await vi.waitFor(() =>
      expect(states.at(-1)?.messages.at(-1)).toMatchObject({ delivery: "complete" }),
    );

    const retried = states
      .slice(stoppedAt)
      .some(
        (state) => state.status === "streaming" && state.activeTurn?.userMessage === "Stop this",
      );
    expect(retried).toBe(false);
    expect(chatMessages(fake)).toEqual(["Stop this", "Send me next"]);
    expect(states.at(-1)?.messages.map(({ text }) => text)).toEqual([
      "Stop this",
      "Partial",
      "Send me next",
      "Next reply",
    ]);
  });

  it("clears a failed Discard's error once the message is retried", async () => {
    let attempt = 0;
    const fake = client(
      async (_request, options) => {
        attempt += 1;
        deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
        if (attempt === 1) throw new Error("synthetic model failure");
        deliver(options, { type: "final-text", turnId: "turn-1", text: "Recovered" });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 2, result: { text: "Recovered" } });
        return { text: "Recovered" };
      },
      { discardQueuedTurn: async () => Promise.reject(new Error("storage unavailable")) },
    );
    const { controller, states, controls } = subject(fake);
    await controller.submit("Keep me");
    await controller.discardRetry();
    expect(controls.at(-1)?.queueMutationError).toBe(CHAT_QUEUE_REMOVE_FAILURE_COPY);

    await controller.retry();

    expect(states.at(-1)?.retryRequired).toBeNull();
    expect(controls.at(-1)?.queueMutationError).toBeNull();
  });

  it("clears a failed Discard's error when the athlete retries and that retry fails too", async () => {
    const fake = client(
      async (_request, options) => {
        deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
        throw new Error("synthetic model failure");
      },
      { discardQueuedTurn: async () => Promise.reject(new Error("storage unavailable")) },
    );
    const { controller, states, controls } = subject(fake);
    await controller.submit("Keep me");
    await controller.discardRetry();
    expect(controls.at(-1)?.queueMutationError).toBe(CHAT_QUEUE_REMOVE_FAILURE_COPY);

    await controller.retry();

    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    expect(controls.at(-1)?.queueMutationError).toBeNull();
  });

  it("discards a retry restored at relaunch and sends the message waiting behind it", async () => {
    const waiting = {
      queuedMessageId: "queued-2",
      messageId: "message-2",
      submissionId: "submission-2",
      text: "Send me next",
      kind: "ordinary" as const,
      attachmentIds: [],
      position: 0,
      restored: true,
    };
    const discardQueuedTurn = vi.fn(async () => ({
      schemaVersion: 1 as const,
      revision: 3,
      items: [waiting],
    }));
    const resumeChatQueue = vi.fn(async () => ({
      snapshot: { schemaVersion: 1 as const, revision: 4, items: [] },
    }));
    const restored: ChatQueueSnapshot = {
      schemaVersion: 1,
      revision: 2,
      items: [
        { ...waiting, queuedMessageId: "queued-1", messageId: "message-1", text: "Stale" },
        { ...waiting, position: 1 },
      ],
      retryRequired: {
        claimId: "claim-1",
        queuedMessageIds: ["queued-1"],
        turnId: "turn-1",
        status: "retry-required",
      },
    };
    const { controller, states } = subject(
      client(replies(), {
        discardQueuedTurn,
        resumeChatQueue,
        getChatQueue: async () => restored,
      }),
      undefined,
      async () => {},
      async () => {},
      () => true,
      true,
      restored,
    );
    await controller.start();

    await controller.discardRetry();

    expect(discardQueuedTurn).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(resumeChatQueue).toHaveBeenCalledOnce());
    expect(states.at(-1)).toMatchObject({ retryRequired: null, progress: null });
  });

  it("restores stopped copy when relaunch hydrates a retry-required queue", () => {
    const { states } = subject(
      client(replies()),
      client(replies()),
      async () => {},
      async () => {},
      () => true,
      true,
      {
        schemaVersion: 1,
        revision: 1,
        items: [
          {
            queuedMessageId: "queued-1",
            messageId: "message-1",
            submissionId: "submission-1",
            text: "Try this again",
            kind: "ordinary",
            attachmentIds: [],
            position: 0,
            restored: true,
          },
        ],
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["queued-1"],
          turnId: "turn-1",
          status: "retry-required",
        },
      },
    );
    expect(states[0]).toMatchObject({
      status: "idle",
      progress: CHAT_RESPONSE_STOPPED_COPY,
      retryRequired: { claimId: "claim-1" },
    });
  });

  it("ignores Stop after a response has completed", async () => {
    const fake = client(replies());
    const { controller, states } = subject(fake);

    await controller.submit("Continue");
    controller.stop();

    expect(states.at(-1)?.status).toBe("idle");
    expect(states.at(-1)?.messages.at(-1)).toMatchObject({
      text: "Reply 1",
      delivery: "complete",
    });
  });

  it("clears only generic working feedback on the first substantive delta", async () => {
    const fake = client(async (_request, options) => {
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: " \n" });
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Ride easy." });
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Ride easy." });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Ride easy." } });
      return { text: "Ride easy." };
    });
    const { controller, states } = subject(fake);

    await controller.submit("Continue");

    const whitespace = states.find((state) => state.activeTurn?.draft === " \n");
    expect(whitespace?.progress).toBe(CHAT_WORKING_COPY);
    expect(whitespace?.messages.at(-1)?.text).toBe("");
    const firstText = states.find((state) => state.activeTurn?.draft === " \nRide easy.");
    expect(firstText?.progress).toBeNull();
    expect(firstText?.messages.at(-1)?.text).toBe(" \nRide easy.");
  });

  it("renders ordered deltas immediately and canonical final text once without turn-start", async () => {
    const fake = client(async (_request, options) => {
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Hel" });
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "lo" });
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Hello." });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Hello." } });
      return { text: "Hello." };
    });
    const { controller, states, refresh, refreshSpend } = subject(fake);
    await controller.submit("Original message ");
    expect(states.some((state) => state.messages.at(-1)?.text === "Hel")).toBe(true);
    expect(states.at(-1)?.messages.filter((message) => message.text === "Hello.")).toHaveLength(1);
    expect(states.at(-1)?.session.presence).toBe("present");
    expect(vi.mocked(fake.call).mock.calls[0]?.slice(0, 2)).toEqual([
      "chat",
      { chatId: "desktop", message: "Original message " },
    ]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refreshSpend).toHaveBeenCalledTimes(1);
  });

  it.each(["response", "final-text"])(
    "retains a descriptor from the %s with its wire text",
    async (source) => {
      const message = { key: "coach.fallback.stepLimit" };
      const text =
        "I ran out of steps gathering data — ask me to continue and I'll pick up where I left off.";
      const response = { text, ...(source === "response" ? { message } : {}) };
      const fake = client(async (_request, options) => {
        deliver(options, {
          type: "final-text",
          turnId: "turn-1",
          text,
          ...(source === "final-text" ? { message } : {}),
        });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: response });
        return response;
      });
      const { controller, states } = subject(fake);

      await controller.submit("Continue");

      expect(states.at(-1)?.messages.at(-1)).toMatchObject({
        text,
        message,
        delivery: "complete",
      });
    },
  );

  it("admits cumulative text deltas at the exact response boundary", async () => {
    const first = "🚴".repeat(30_000);
    const second = "b".repeat(COACH_RESPONSE_CODE_UNIT_LIMIT - first.length);
    let signal: AbortSignal | undefined;
    const fake = client(async (_request, options) => {
      signal = options?.signal;
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: first });
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: second });
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
      return { text: "Done" };
    });
    const { controller, states, controls } = subject(fake);

    await controller.submit("Continue");

    expect(
      states.some((state) => state.activeTurn?.draft.length === COACH_RESPONSE_CODE_UNIT_LIMIT),
    ).toBe(true);
    expect(controls.filter((control) => control.appendDelta).at(-1)?.appendDelta).toEqual({
      messageId: "message-3",
      previousTextLength: first.length,
      nextTextLength: COACH_RESPONSE_CODE_UNIT_LIMIT,
      delta: second,
    });
    expect(states.at(-1)?.messages.at(-1)?.text).toBe("Done");
    expect(signal?.aborted).toBe(false);
  });

  it("rejects one cumulative delta code unit over the response boundary", async () => {
    const admitted = "a".repeat(COACH_RESPONSE_CODE_UNIT_LIMIT);
    let signal: AbortSignal | undefined;
    const fake = client(async (_request, options) => {
      signal = options?.signal;
      const aborted = rejectWhenAborted(options);
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: admitted });
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "b" });
      return aborted;
    });
    const { controller, states } = subject(fake);

    await controller.submit("Continue");

    expect(states.at(-1)).toMatchObject({
      status: "interrupted",
      progress: CHAT_PROTOCOL_FAILURE_COPY,
    });
    expect(states.at(-1)?.messages.at(-1)?.text).toBe(admitted);
    expect(signal?.aborted).toBe(true);
  });

  it("admits final text at the exact response boundary", async () => {
    const finalText = "🚴".repeat(COACH_RESPONSE_CODE_UNIT_LIMIT / 2);
    let signal: AbortSignal | undefined;
    const fake = client(async (_request, options) => {
      signal = options?.signal;
      deliver(options, { type: "final-text", turnId: "turn-1", text: finalText });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: finalText } });
      return { text: finalText };
    });
    const { controller, states } = subject(fake);

    await controller.submit("Continue");

    expect(states.at(-1)?.messages.at(-1)).toMatchObject({
      text: finalText,
      delivery: "complete",
    });
    expect(signal?.aborted).toBe(false);
  });

  it("rejects final text one code unit over the response boundary", async () => {
    const oversized = `${"🚴".repeat(COACH_RESPONSE_CODE_UNIT_LIMIT / 2)}x`;
    let signal: AbortSignal | undefined;
    const fake = client(async (_request, options) => {
      signal = options?.signal;
      const aborted = rejectWhenAborted(options);
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Preserved" });
      deliver(options, { type: "final-text", turnId: "turn-1", text: oversized });
      return aborted;
    });
    const { controller, states } = subject(fake);

    await controller.submit("Continue");

    expect(states.at(-1)).toMatchObject({
      status: "interrupted",
      progress: CHAT_PROTOCOL_FAILURE_COPY,
    });
    expect(states.at(-1)?.messages.at(-1)?.text).toBe("Preserved");
    expect(states.some((state) => state.messages.at(-1)?.text === oversized)).toBe(false);
    expect(signal?.aborted).toBe(true);
  });

  it("admits the final event at the exact turn-event boundary", async () => {
    let signal: AbortSignal | undefined;
    const fake = client(async (_request, options) => {
      signal = options?.signal;
      for (let index = 0; index < COACH_TURN_EVENT_LIMIT - 1; index += 1) {
        deliver(options, { type: "step-text", turnId: "turn-1", text: "Checking" });
      }
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
      return { text: "Done" };
    });
    const { controller, states } = subject(fake);

    await controller.submit("Continue");

    expect(states.at(-1)?.messages.at(-1)).toMatchObject({
      text: "Done",
      delivery: "complete",
    });
    expect(signal?.aborted).toBe(false);
  });

  it("rejects one turn event over the boundary and preserves admitted text", async () => {
    let signal: AbortSignal | undefined;
    const fake = client(async (_request, options) => {
      signal = options?.signal;
      const aborted = rejectWhenAborted(options);
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Preserved" });
      for (let index = 1; index < COACH_TURN_EVENT_LIMIT; index += 1) {
        deliver(options, { type: "step-text", turnId: "turn-1", text: "Checking" });
      }
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Rejected" });
      return aborted;
    });
    const { controller, states } = subject(fake);

    await controller.submit("Continue");

    expect(states.at(-1)).toMatchObject({
      status: "interrupted",
      progress: CHAT_PROTOCOL_FAILURE_COPY,
    });
    expect(states.at(-1)?.messages.at(-1)?.text).toBe("Preserved");
    expect(states.some((state) => state.messages.at(-1)?.text === "Rejected")).toBe(false);
    expect(signal?.aborted).toBe(true);
  });

  it("preserves partial text and the contract athlete message without automatic retry", async () => {
    const fake = client(async (_request, options) => {
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial" });
      deliver(options, errorEvent());
      options?.onTerminalEnvelope?.({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32603, message: "Internal error" },
      });
      throw new Error("remote detail");
    });
    const { controller, states } = subject(fake);
    await controller.submit("Help");
    expect(states.at(-1)?.messages.at(-1)?.text).toBe("Partial");
    expect(states.at(-1)?.activeTurn?.error?.athleteMessage).toBe("Safe athlete message");
    await vi.waitFor(() => expect(fake.call).toHaveBeenCalledTimes(1));
  });

  it("reconciles a safe final after an error and clears the error once the reply completes", async () => {
    const fake = client(async (_request, options) => {
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Draft" });
      deliver(options, errorEvent());
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Safe fallback" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Safe fallback" } });
      return { text: "Safe fallback" };
    });
    const { controller, states } = subject(fake);
    await controller.submit("Help");
    expect(
      states.some((state) => state.activeTurn?.error?.athleteMessage === "Safe athlete message"),
    ).toBe(true);
    expect(states.at(-1)?.messages.at(-1)?.text).toBe("Safe fallback");
    expect(states.at(-1)).toMatchObject({ status: "idle", activeTurn: { error: null } });
  });

  it.each(["missing", "mismatch"])(
    "treats a %s final confirmation as a safe protocol interruption",
    async (variant) => {
      const fake = client(async (_request, options) => {
        deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Draft" });
        if (variant === "mismatch") {
          deliver(options, { type: "final-text", turnId: "turn-1", text: "Canonical" });
        }
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Other" } });
        return { text: "Other" };
      });
      const { controller, states } = subject(fake);
      await controller.submit("Help");
      expect(states.at(-1)).toMatchObject({
        status: "interrupted",
        progress: CHAT_PROTOCOL_FAILURE_COPY,
      });
      expect(states.at(-1)?.messages.at(-1)?.text).toBe(
        variant === "mismatch" ? "Canonical" : "Draft",
      );
    },
  );

  it.each([
    { finalText: "", partial: "" },
    { finalText: " \n\t", partial: "Preserved partial" },
  ])(
    "keeps a matching whitespace-only terminal retryable without completing %#",
    async ({ finalText, partial }) => {
      const fake = client(async (_request, options) => {
        if (partial.length > 0) {
          deliver(options, { type: "text_delta", turnId: "turn-1", delta: partial });
        }
        deliver(options, { type: "final-text", turnId: "turn-1", text: finalText });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: finalText } });
        return { text: finalText };
      });
      const { controller, states } = subject(fake);
      await controller.start();

      await controller.submit("Help");

      expect(states.at(-1)).toMatchObject({
        status: "interrupted",
        progress: CHAT_EMPTY_RESPONSE_COPY,
        session: { presence: "absent" },
      });
      expect(states.at(-1)?.messages).toMatchObject([
        { role: "athlete", text: "Help", delivery: "complete" },
        { role: "coach", text: partial, delivery: "interrupted" },
      ]);
      expect(
        states.some(
          (state) =>
            state.messages.at(-1)?.delivery === "complete" &&
            !/\S/u.test(state.messages.at(-1)?.text ?? ""),
        ),
      ).toBe(false);
    },
  );

  it("accepts one matching first turn-start and rejects a late start", async () => {
    const fake = client(async (_request, options) => {
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Draft" });
      deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Final" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Final" } });
      return { text: "Final" };
    });
    const { controller, states } = subject(fake);
    await controller.submit("Help");
    expect(states.at(-1)?.progress).toBe(CHAT_PROTOCOL_FAILURE_COPY);
  });

  it("preserves a disconnected draft and retries explicitly without duplicating the user row", async () => {
    let attempt = 0;
    const fake = client(async (_request, options) => {
      attempt += 1;
      if (attempt === 1) {
        deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial" });
        throw new CoachClientDisconnectedError(1006, "synthetic");
      }
      deliver(options, { type: "final-text", turnId: "turn-2", text: "Recovered" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 2, result: { text: "Recovered" } });
      return { text: "Recovered" };
    });
    const { controller, provider, states, refresh } = subject(fake);
    await controller.submit("Same message");
    expect(states.at(-1)?.progress).toBe(CHAT_CONNECTION_INTERRUPTED_COPY);
    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    const retry = controller.retryQueuedTurn("claim-1");
    expect(states.at(-1)?.progress).toBe(CHAT_WORKING_COPY);
    expect(states.at(-1)?.messages.filter((message) => message.role === "athlete")).toHaveLength(1);
    await retry;
    expect(provider.reconnect).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toEqual(["Same message", "Same message"]);
    expect(states.at(-1)?.messages.filter((message) => message.role === "athlete")).toHaveLength(1);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it.each([
    new CoachClientCallTimeoutError("chat", 11 * 60_000),
    new CoachClientCallAbortedError("chat"),
  ])(
    "preserves a draft after $name and makes one new call only on explicit retry",
    async (failure) => {
      let attempt = 0;
      const fake = client(async (_request, options) => {
        attempt += 1;
        if (attempt === 1) {
          deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial" });
          throw failure;
        }
        deliver(options, { type: "final-text", turnId: "turn-2", text: "Recovered" });
        options?.onTerminalEnvelope?.({
          jsonrpc: "2.0",
          id: 2,
          result: { text: "Recovered" },
        });
        return { text: "Recovered" };
      });
      const { controller, provider, states } = subject(fake);

      await controller.submit("Same message");

      expect(states.at(-1)?.status).toBe("interrupted");
      expect(states.at(-1)?.progress).toBe(CHAT_CONNECTION_INTERRUPTED_COPY);
      expect(states.at(-1)?.messages.at(-1)?.text).toBe("Partial");
      expect(chatMessages(fake)).toHaveLength(1);
      expect(provider.reconnect).not.toHaveBeenCalled();

      expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
      await controller.retryQueuedTurn("claim-1");

      expect(chatMessages(fake)).toHaveLength(2);
      expect(provider.reconnect).not.toHaveBeenCalled();
      expect(states.at(-1)?.messages.filter((message) => message.role === "athlete")).toHaveLength(
        1,
      );
      expect(states.at(-1)?.messages.at(-1)?.text).toBe("Recovered");
    },
  );

  it("retries a durable interrupted turn through the current client", async () => {
    let attempt = 0;
    const fake = client(async (_request, options) => {
      attempt += 1;
      if (attempt === 1) throw new CoachClientDisconnectedError(1006, "synthetic");
      deliver(options, { type: "final-text", turnId: "turn-2", text: "Recovered" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 2, result: { text: "Recovered" } });
      return { text: "Recovered" };
    });
    const { controller, provider, states } = subject(fake);
    await controller.submit("Same message");
    await vi.waitFor(() => expect(states.at(-1)?.status).toBe("interrupted"));
    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    await controller.retry();
    expect(provider.reconnect).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toHaveLength(2);
    expect(states.at(-1)?.messages.at(-1)?.text).toBe("Recovered");
  });

  it("queues one explicit retry while terminal state refresh is still running", async () => {
    let release!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let refreshCalls = 0;
    let attempt = 0;
    const fake = client(async (_request, options) => {
      attempt += 1;
      if (attempt === 1) {
        deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial" });
        throw new CoachClientDisconnectedError(1006, "synthetic");
      }
      deliver(options, { type: "final-text", turnId: "turn-2", text: "Recovered" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 2, result: { text: "Recovered" } });
      return { text: "Recovered" };
    });
    let interrupted!: () => void;
    const interruptedState = new Promise<void>((resolve) => {
      interrupted = resolve;
    });
    const provider: DesktopCoachClientProvider = {
      getClient: vi.fn(async () => fake),
      reconnect: vi.fn(async () => fake),
      onConnectionOpen: () => () => {},
      close: vi.fn(async () => {}),
    };
    let latestState = EMPTY_CHAT_STATE;
    const controller = createChatController({
      clients: provider,
      view: {
        render(state) {
          latestState = structuredClone(state);
          if (state.status === "interrupted") interrupted();
        },
      },
      refreshTrainingContext: vi.fn(async () => {
        refreshCalls += 1;
        if (refreshCalls === 1) await refreshGate;
      }),
      refreshSpend: vi.fn(async () => {}),
      initialQueueSnapshot: { schemaVersion: 1, revision: 0, items: [] },
    });
    const submission = controller.submit("Same message");
    await interruptedState;
    expect(latestState.retryRequired?.claimId).toBe("claim-1");
    const retry = controller.retryQueuedTurn("claim-1");
    const duplicate = controller.retryQueuedTurn("claim-1");
    expect(latestState.progress).toBe(CHAT_WORKING_COPY);
    expect(latestState.messages.filter((message) => message.role === "athlete")).toHaveLength(1);
    expect(controller.openNewConversation()).toBe(false);
    release();
    await Promise.all([submission, retry, duplicate]);
    expect(provider.reconnect).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toHaveLength(2);
  });

  it("allows one in-flight call and treats client protocol rejection as explicit-retry state", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fake = client(async () => {
      await gate;
      throw new CoachClientProtocolError();
    });
    const { controller, states } = subject(fake);
    const first = controller.submit("One");
    const second = controller.submit("Two");
    await vi.waitFor(() => expect(fake.call).toHaveBeenCalledTimes(1));
    release();
    await Promise.all([first, second]);
    expect(states.at(-1)?.progress).toBe(CHAT_PROTOCOL_FAILURE_COPY);
    expect(states.at(-1)?.messages.at(-1)?.text).toBe("");
  });

  it("does not dispatch blank-only input", async () => {
    const fake = client(async () => ({ text: "unused" }));
    const { controller } = subject(fake);
    await controller.submit("  \n");
    expect(fake.call).not.toHaveBeenCalled();
  });

  it("restores the durable Composer and sends an attachment-only Message", async () => {
    const surface: ChatAttachmentComposerReadModel = {
      schemaVersion: 1,
      capabilities: {
        schemaVersion: 1,
        active: { provider: "test", model: "text-only", transport: "test" },
        documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
        completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
        plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
        images: {
          enabled: false,
          mediaTypes: [],
          reason: "model_incompatible",
          source: "maintained_catalogue",
          checkedAt: "2026-08-26T00:00:00.000Z",
        },
      },
      draft: {
        schemaVersion: 1,
        chatId: "desktop",
        text: "",
        state: "restored",
        updatedAt: "2026-08-26T00:00:00.000Z",
        attachments: [
          {
            schemaVersion: 1,
            attachmentId: "attachment-1",
            displayName: "notes.txt",
            kind: "document",
            extension: "txt",
            byteSize: 42,
            status: "ready",
            preview: { kind: "document", extractedTextChars: 42, visualPageCount: 0 },
          },
        ],
      },
    };
    const fake = client(replies(), { composer: async () => surface });
    const { controller, controls, states } = subject(fake);
    await controller.start();
    expect(controls.at(-1)?.attachments?.value).toEqual(surface);

    await expect(controller.submit("", ["attachment-1"])).resolves.toBe(true);
    expect(chatMessages(fake)).toEqual([""]);
    expect(states.at(-1)?.messages).toContainEqual(
      expect.objectContaining({
        role: "athlete",
        text: "",
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "notes.txt",
            kind: "document",
            extension: "txt",
          },
        ],
      }),
    );
    await expect(controller.submit("/status", ["attachment-1"])).resolves.toBe(false);
  });

  it("refreshes the durable Composer after attachment capabilities change", async () => {
    let imagesEnabled = true;
    const fake = client(replies(), { composer: async () => imageComposer(imagesEnabled) });
    const { controller, controls } = subject(fake);
    await controller.start();
    expect(controls.at(-1)?.attachments?.value).toEqual(imageComposer(true));

    imagesEnabled = false;
    await controller.refreshAttachments();

    expect(controls.at(-1)?.attachments).toMatchObject({
      error: null,
      value: {
        capabilities: {
          active: { provider: "deepseek", model: "deepseek-chat" },
          images: { enabled: false, reason: "model_incompatible" },
        },
        draft: {
          text: "Keep this draft.",
          attachments: [
            {
              attachmentId: "attachment-image",
              status: "blocked",
              reason: "model_incompatible",
            },
          ],
        },
      },
    });
  });

  it("opens reset confirmation for an attachment-only draft", async () => {
    const fake = client(replies(), { composer: async () => imageComposer(true) });
    const { controller, states } = subject(fake);
    await controller.start();

    expect(states.at(-1)?.messages).toEqual([]);
    expect(controller.openNewConversation()).toBe(true);
    expect(states.at(-1)?.session.resetPhase).toBe("confirming");
  });

  it("keeps reset behind an in-flight attachment mutation", async () => {
    const surface = imageComposer(true);
    const cleared = { ...surface, draft: null };
    let resolveMutation!: (value: ChatAttachmentComposerReadModel) => void;
    const mutation = new Promise<ChatAttachmentComposerReadModel>((resolve) => {
      resolveMutation = resolve;
    });
    const fake = client(replies(), {
      composer: async () => surface,
      mutateAttachment: async () => mutation,
      resetSession: async () => ({ memoryFlushed: true }),
      clearAttachmentDraft: async () => cleared,
    });
    const { controller, controls } = subject(fake);
    await controller.start();

    controller.removeAttachment("attachment-image");
    await vi.waitFor(() => expect(controls.at(-1)?.attachments?.busy).toBe(true));
    expect(controller.openNewConversation()).toBe(false);

    resolveMutation(surface);
    await vi.waitFor(() => expect(controls.at(-1)?.attachments?.busy).toBe(false));
    expect(controller.openNewConversation()).toBe(true);
    await controller.confirmNewConversation();

    expect(controls.at(-1)?.attachments?.value).toEqual(cleared);
  });

  it("keeps a settled drop refresh from restoring the draft after reset", async () => {
    const surface = imageComposer(true);
    const cleared = { ...surface, draft: null };
    let composerReads = 0;
    let resolveStaleRefresh!: (value: ChatAttachmentComposerReadModel) => void;
    const staleRefresh = new Promise<ChatAttachmentComposerReadModel>((resolve) => {
      resolveStaleRefresh = resolve;
    });
    const fake = client(replies(), {
      composer: () => {
        composerReads += 1;
        return composerReads === 1 ? Promise.resolve(surface) : staleRefresh;
      },
      resetSession: async () => ({ memoryFlushed: true }),
      clearAttachmentDraft: async () => cleared,
    });
    const { controller, controls } = subject(fake);
    await controller.start();

    expect(controller.beginDroppedAttachmentAdmission("drop-1")).toBe(true);
    expect(controller.openNewConversation()).toBe(false);
    controller.settleDroppedAttachmentAdmission("drop-1", [
      {
        selectionId: "selection-drop-1",
        displayName: "recovery-note.jpg",
        status: "accepted",
        attachmentId: "attachment-image",
      },
    ]);
    await vi.waitFor(() => expect(composerReads).toBe(2));
    expect(controller.openNewConversation()).toBe(true);
    expect(controller.beginDroppedAttachmentAdmission("drop-2")).toBe(false);

    await controller.confirmNewConversation();
    resolveStaleRefresh(surface);
    await staleRefresh;
    await Promise.resolve();

    expect(controls.at(-1)?.attachments?.value).toEqual(cleared);
  });

  it("keeps an older composer read from replacing a newer one", async () => {
    const initial = imageComposer(true);
    const oldSurface = imageComposer(true);
    const newSurface = imageComposer(false);
    let composerReads = 0;
    let resolveOldRead!: (value: ChatAttachmentComposerReadModel) => void;
    let resolveNewRead!: (value: ChatAttachmentComposerReadModel) => void;
    const oldRead = new Promise<ChatAttachmentComposerReadModel>((resolve) => {
      resolveOldRead = resolve;
    });
    const newRead = new Promise<ChatAttachmentComposerReadModel>((resolve) => {
      resolveNewRead = resolve;
    });
    const fake = client(replies(), {
      composer: () => {
        composerReads += 1;
        if (composerReads === 1) return Promise.resolve(initial);
        return composerReads === 2 ? oldRead : newRead;
      },
    });
    const { controller, controls } = subject(fake);
    await controller.start();

    const firstRefresh = controller.refreshAttachments();
    const secondRefresh = controller.refreshAttachments();
    await vi.waitFor(() => expect(composerReads).toBe(3));
    resolveNewRead(newSurface);
    await secondRefresh;
    resolveOldRead(oldSurface);
    await firstRefresh;

    expect(controls.at(-1)?.attachments?.value).toEqual(newSurface);
  });

  it("keeps an older composer read from replacing a later attachment mutation", async () => {
    const oldSurface = imageComposer(true);
    const mutatedSurface = imageComposer(false);
    let composerReads = 0;
    let resolveOldRead!: (value: ChatAttachmentComposerReadModel) => void;
    const oldRead = new Promise<ChatAttachmentComposerReadModel>((resolve) => {
      resolveOldRead = resolve;
    });
    const fake = client(replies(), {
      composer: () => {
        composerReads += 1;
        return composerReads === 1 ? Promise.resolve(oldSurface) : oldRead;
      },
      mutateAttachment: async () => mutatedSurface,
    });
    const { controller, controls } = subject(fake);
    await controller.start();

    const staleRefresh = controller.refreshAttachments();
    await vi.waitFor(() => expect(composerReads).toBe(2));
    controller.removeAttachment("attachment-image");
    await vi.waitFor(() => expect(controls.at(-1)?.attachments?.value).toEqual(mutatedSurface));
    resolveOldRead(oldSurface);
    await staleRefresh;

    expect(controls.at(-1)?.attachments?.value).toEqual(mutatedSurface);
  });

  it("reads which old handoffs became Plan requests, without resuming legacy Plan requests", async () => {
    const restored = planningDelivery();
    const cancelled: PlanningRequestDelivery = {
      ...planningDelivery("cancelled"),
      requestId: "request-plan-2",
      source: {
        kind: "plan_change",
        intent: "Keep Friday easy.",
        chatId: "desktop",
        messageId: "message-plan-2",
        attachmentId: null,
      },
    };
    const listPlanningRequests = vi.fn(async () => ({ deliveries: [restored, cancelled] }));
    const fake = client(replies(), { listPlanningRequests });
    const { controller, controls } = subject(fake);

    await controller.start();

    expect(vi.mocked(fake.call).mock.calls.map(([method]) => method)).not.toContain(
      "resumePlanningRequests",
    );
    expect(listPlanningRequests).toHaveBeenCalledOnce();
    expect(controls.at(-1)?.sentHandoffMessageIds).toEqual(["message-plan-1"]);
    expect(controls.at(-1)?.planCreationLoadError).toBeNull();
  });

  it("gates coaching work only while a Plan Creation Card is visible", async () => {
    const planCreation: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 1,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [planLengthSummary(12)],
      openQuestion: goalQuestion("Goal?"),
    };
    const ready: PlanCreationCardModel = {
      ...planCreation,
      version: 2,
      readiness: "ready",
      openQuestion: null,
    };
    const listPlanningRequests = vi
      .fn()
      .mockResolvedValueOnce({ deliveries: [], planCreation })
      .mockResolvedValueOnce({ deliveries: [], planCreation: ready });
    const fake = client(replies(), {
      listPlanningRequests,
    });
    const { controller, controls } = subject(fake);
    await controller.start();
    expect(controls.at(-1)?.planCreation).toMatchObject({ loaded: true, value: planCreation });
    await expect(controller.submit("blocked")).resolves.toBe(false);

    controller.pausePlanCreation();
    expect(controls.at(-1)?.planCreation).toMatchObject({ paused: true, editingKey: null });
    await expect(controller.submit("paused")).resolves.toBe(true);

    controller.continuePlanCreation();
    expect(controls.at(-1)?.planCreation).toMatchObject({ paused: false, editingKey: null });
    await expect(controller.submit("blocked again")).resolves.toBe(false);

    controller.editPlanCreation("plan-length");
    controller.pausePlanCreation();
    expect(controls.at(-1)?.planCreation).toMatchObject({ paused: true, editingKey: null });
    await expect(controller.submit("paused after edit")).resolves.toBe(true);
    controller.continuePlanCreation();

    controller.pausePlanCreation();
    controller.editPlanCreation("plan-length");
    expect(controls.at(-1)?.planCreation).toMatchObject({
      paused: false,
      editingKey: "plan-length",
    });
    await expect(controller.submit("blocked by edit")).resolves.toBe(false);
    controller.cancelPlanCreationEdit();
    expect(controls.at(-1)?.planCreation).toMatchObject({ paused: true, editingKey: null });
    controller.cancelPlanCreationEdit("edit");
    expect(controls.at(-1)?.planCreation).toMatchObject({
      paused: true,
      editingKey: null,
      focusRequest: { target: "edit" },
    });

    controller.refreshPlanCreation();
    await vi.waitFor(() => expect(controls.at(-1)?.planCreation?.value).toEqual(ready));
    await expect(controller.submit("ready")).resolves.toBe(true);

    controller.editPlanCreation("plan-length");
    await expect(controller.submit("ready edit blocks")).resolves.toBe(false);
    controller.pausePlanCreation();
    expect(controls.at(-1)?.planCreation).toMatchObject({ paused: false, editingKey: null });
    controller.continuePlanCreation();
    await expect(controller.submit("ready after Later")).resolves.toBe(true);
    expect(chatMessages(fake)).toEqual([
      "paused",
      "paused after edit",
      "ready",
      "ready after Later",
    ]);
  });

  it.each(["missing", "stale", "empty", "commitments-pending"] as const)(
    "does not open activation for a %s Draft",
    async (kind) => {
      const draft = planCreationDraft();
      const card: PlanCreationCardModel = {
        creationId: "01J00000000000000000000000",
        version: 3,
        status: "review",
        readiness: "ready",
        answeredSummaries: [],
        openQuestion: null,
        draft:
          kind === "missing"
            ? null
            : kind === "empty"
              ? { ...draft, weeks: draft.weeks.map((week) => ({ ...week, workouts: [] })) }
              : draft,
        calendarWindow: null,
        draftStale: kind === "stale",
        pendingCheck: null,
        pendingCommitment:
          kind === "commitments-pending"
            ? {
                text: "Keep Sundays free.",
                rules: [],
                status: "clarify",
                unparsed: ["Keep Sundays free."],
              }
            : null,
      };
      const activatePlanCreation =
        vi.fn<(request: PlanCreationActivateRpcParams) => Promise<PlanCreationActivateRpcResult>>();
      const { controller, controls } = subject(
        client(replies(), {
          listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
          activatePlanCreation,
        }),
      );
      await controller.start();
      await controller.openPlanCreationActivate();
      expect(controls.at(-1)?.planCreation?.activateConfirmationOpen).toBe(false);
      await controller.confirmPlanCreationActivate();
      expect(controls.at(-1)?.planCreation).toMatchObject({
        value: card,
        activateConfirmationOpen: false,
      });
      expect(activatePlanCreation).not.toHaveBeenCalled();
    },
  );

  it("never sends activation while the fresh Plan read is pending or rejected", async () => {
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "review",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
      draft: planCreationDraft(),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    let rejectRead!: (error: Error) => void;
    const read = new Promise<ListPlansResult>((_, reject) => {
      rejectRead = reject;
    });
    const listPlans = vi.fn(() => read);
    const activatePlanCreation =
      vi.fn<(request: PlanCreationActivateRpcParams) => Promise<PlanCreationActivateRpcResult>>();
    const { controller, controls } = subject(
      client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
        listPlans,
        activatePlanCreation,
      }),
    );
    await controller.start();
    const opening = controller.openPlanCreationActivate();
    expect(controls.at(-1)?.planCreation).toMatchObject({
      activateConfirmationOpen: false,
      activePlanKnowledge: { kind: "unknown" },
      busy: true,
    });
    await controller.confirmPlanCreationActivate();
    expect(activatePlanCreation).not.toHaveBeenCalled();
    rejectRead(
      new Error("Activation could not be saved locally. Your previous Plan is unchanged."),
    );
    await opening;
    expect(listPlans).toHaveBeenCalledOnce();
    expect(controls.at(-1)?.planCreation).toMatchObject({
      activePlanKnowledge: { kind: "unknown" },
      error: "The current Plan could not be read. Refresh the Plan library before activating.",
      activateConfirmationOpen: false,
      busy: false,
    });
    await controller.confirmPlanCreationActivate();
    expect(activatePlanCreation).not.toHaveBeenCalled();
    controller.cancelPlanCreationActivate();
    expect(controls.at(-1)?.planCreation?.activateConfirmationOpen).toBe(false);
  });

  it("opens Activate's confirm once the Plan list reads, without the legacy Plan state", async () => {
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "review",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
      draft: planCreationDraft(),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const listPlans = vi.fn(async () => emptyLibrary());
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
      listPlans,
    });
    const { controller, controls } = subject(fake);
    await controller.start();

    await controller.openPlanCreationActivate();

    expect(controls.at(-1)?.planCreation).toMatchObject({
      activateConfirmationOpen: true,
      error: null,
      busy: false,
    });
    expect(listPlans).toHaveBeenCalledOnce();
    expect(vi.mocked(fake.call).mock.calls.map(([method]) => method)).not.toContain("getPlanState");
  });

  it("activates only after confirmation, blocks duplicate submission, and refreshes the Plan", async () => {
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "review",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
      draft: planCreationDraft(),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    let finishActivation!: (result: PlanCreationActivateRpcResult) => void;
    const pending = new Promise<PlanCreationActivateRpcResult>((resolve) => {
      finishActivation = resolve;
    });
    const activatePlanCreation = vi.fn(async (_request: PlanCreationActivateRpcParams) => pending);
    const { controller, controls, refreshPlan } = subject(
      client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
        activatePlanCreation,
      }),
    );
    await controller.start();
    await controller.confirmPlanCreationActivate();
    expect(activatePlanCreation).not.toHaveBeenCalled();
    await controller.openPlanCreationActivate();
    expect(controls.at(-1)?.planCreation?.activateConfirmationOpen).toBe(true);
    await expect(controller.submit("blocked by confirmation")).resolves.toBe(false);
    const first = controller.confirmPlanCreationActivate();
    const second = controller.confirmPlanCreationActivate();
    await vi.waitFor(() => expect(activatePlanCreation).toHaveBeenCalledOnce());
    expect(activatePlanCreation).toHaveBeenCalledWith({
      commandId: expect.any(String),
      creationId: card.creationId,
      expectedVersion: card.version,
      incumbent: null,
    });
    expect(controls.at(-1)?.planCreation).toMatchObject({
      busy: true,
      activateConfirmationOpen: true,
    });
    finishActivation({
      creationId: card.creationId,
      planId: "01J00000000000000000000001",
      closedPlanId: null,
      activatedAt: "1998-09-07",
    });
    await Promise.all([first, second]);
    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: null,
      busy: false,
      activateConfirmationOpen: false,
      notice: "Plan activated locally.",
    });
    expect(refreshPlan).toHaveBeenCalledOnce();
  });

  it("keeps an unconfirmed activation open and retries the exact command", async () => {
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "review",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
      draft: planCreationDraft(),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const activatePlanCreation = vi
      .fn<(request: PlanCreationActivateRpcParams) => Promise<PlanCreationActivateRpcResult>>()
      .mockRejectedValueOnce(
        new Error("Activation could not be saved locally. Your previous Plan is unchanged."),
      )
      .mockResolvedValueOnce({
        creationId: card.creationId,
        planId: "01J00000000000000000000001",
        closedPlanId: null,
        activatedAt: "1998-09-07",
      });
    const { controller, controls, refreshPlan, refreshPlanLibrary } = subject(
      client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
        activatePlanCreation,
      }),
    );
    await controller.start();
    await controller.openPlanCreationActivate();
    await controller.confirmPlanCreationActivate();
    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: card,
      busy: false,
      activateConfirmationOpen: true,
      error:
        "The activation result could not be confirmed. The Plan library will show the current state after refresh.",
    });
    expect(refreshPlan).not.toHaveBeenCalled();
    expect(refreshPlanLibrary).toHaveBeenCalledOnce();
    await controller.confirmPlanCreationActivate();
    expect(activatePlanCreation).toHaveBeenCalledTimes(2);
    expect(activatePlanCreation.mock.calls[1]?.[0]).toEqual(
      activatePlanCreation.mock.calls[0]?.[0],
    );
    expect(controls.at(-1)?.planCreation?.value).toBeNull();
    expect(refreshPlan).toHaveBeenCalledOnce();
  });

  it("starts a fresh activation command after a definitive rejection", async () => {
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "review",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
      draft: planCreationDraft(),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const activatePlanCreation = vi
      .fn<(request: PlanCreationActivateRpcParams) => Promise<PlanCreationActivateRpcResult>>()
      .mockRejectedValue(
        new CoachRpcRemoteError(-32000, "Plan changed", { code: "version-conflict" }),
      );
    const { controller, controls, refreshPlanLibrary } = subject(
      client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
        activatePlanCreation,
      }),
    );
    await controller.start();
    await controller.openPlanCreationActivate();
    await controller.confirmPlanCreationActivate();
    await controller.confirmPlanCreationActivate();
    expect(activatePlanCreation).toHaveBeenCalledTimes(2);
    expect(activatePlanCreation.mock.calls[1]?.[0].commandId).not.toEqual(
      activatePlanCreation.mock.calls[0]?.[0].commandId,
    );
    expect(controls.at(-1)?.planCreation?.error).toBe(
      "The Plan changed. Read the Plan library and confirm again.",
    );
    expect(refreshPlanLibrary).toHaveBeenCalledTimes(2);
  });

  it("rereads the Draft and shows the daemon message when commitments need correction", async () => {
    const stale: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "review",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
      draft: planCreationDraft(),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const current: PlanCreationCardModel = {
      ...stale,
      version: 4,
      pendingCheck: null,
      pendingCommitment: {
        text: "Keep Sundays free.",
        rules: [],
        status: "clarify",
        unparsed: ["Keep Sundays free."],
      },
    };
    const message = "Correct your written commitments before activating this Plan.";
    const activatePlanCreation = vi
      .fn<(request: PlanCreationActivateRpcParams) => Promise<PlanCreationActivateRpcResult>>()
      .mockRejectedValue(new CoachRpcRemoteError(-32000, message, { code: "commitments-pending" }));
    const listPlanningRequests = vi
      .fn(async () => ({ deliveries: [], planCreation: current }))
      .mockResolvedValueOnce({ deliveries: [], planCreation: stale });
    const { controller, controls } = subject(
      client(replies(), { listPlanningRequests, activatePlanCreation }),
    );
    await controller.start();
    await controller.openPlanCreationActivate();
    expect(controls.at(-1)?.planCreation?.activateConfirmationOpen).toBe(true);
    await controller.confirmPlanCreationActivate();
    expect(activatePlanCreation).toHaveBeenCalledOnce();
    expect(listPlanningRequests).toHaveBeenCalledTimes(2);
    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: current,
      error: message,
      busy: false,
      activateConfirmationOpen: false,
    });
    await controller.openPlanCreationActivate();
    await controller.confirmPlanCreationActivate();
    expect(activatePlanCreation).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it("cancels activation without changing the Draft and does not restore a dialog after relaunch", async () => {
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "review",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
      draft: planCreationDraft(),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const activatePlanCreation =
      vi.fn<(request: PlanCreationActivateRpcParams) => Promise<PlanCreationActivateRpcResult>>();
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
      activatePlanCreation,
    });
    const first = subject(fake);
    await first.controller.start();
    await first.controller.openPlanCreationActivate();
    first.controller.cancelPlanCreationActivate();
    expect(first.controls.at(-1)?.planCreation).toMatchObject({
      value: card,
      activateConfirmationOpen: false,
      focusRequest: { target: "activate" },
    });
    await first.controller.openPlanCreationActivate();
    const relaunched = subject(fake);
    await relaunched.controller.start();
    expect(relaunched.controls.at(-1)?.planCreation).toMatchObject({
      value: card,
      activateConfirmationOpen: false,
    });
    expect(activatePlanCreation).not.toHaveBeenCalled();
  });

  it("guards an in-flight discard, sends the displayed revision, and clears the Card", async () => {
    const completeCard: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "in-progress",
      readiness: "ready",
      answeredSummaries: [planLengthSummary(12)],
      openQuestion: null,
    };
    const nextCard: PlanCreationCardModel = {
      ...completeCard,
      creationId: "01J00000000000000000000001",
      version: 1,
      readiness: "incomplete",
      answeredSummaries: [],
      openQuestion: goalQuestion("Next goal?"),
    };
    let finishDiscard!: (result: PlanCreationDiscardRpcResult) => void;
    const discardResult = new Promise<PlanCreationDiscardRpcResult>((resolve) => {
      finishDiscard = resolve;
    });
    const discardPlanCreation = vi.fn(
      async (_request: PlanCreationDiscardRpcParams) => discardResult,
    );
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: completeCard }),
      discardPlanCreation,
      startPlanCreation: async () => ({
        status: "started",
        outcome: "created",
        planCreation: nextCard,
      }),
    });
    const { controller, controls, openChat } = subject(fake);
    await controller.start();

    controller.openPlanCreationDiscard();
    expect(controls.at(-1)?.planCreation?.discardConfirmationOpen).toBe(true);
    await expect(controller.submit("blocked by confirmation")).resolves.toBe(false);

    const first = controller.confirmPlanCreationDiscard();
    const second = controller.confirmPlanCreationDiscard();
    await vi.waitFor(() => expect(discardPlanCreation).toHaveBeenCalledOnce());
    expect(discardPlanCreation).toHaveBeenCalledWith({
      commandId: expect.any(String),
      creationId: completeCard.creationId,
      expectedVersion: completeCard.version,
    });
    expect(controls.at(-1)?.planCreation).toMatchObject({
      busy: true,
      discardConfirmationOpen: true,
    });

    expect(openChat).not.toHaveBeenCalled();
    const focusRequest = controls.at(-1)?.planCreation?.focusRequest;
    openChat.mockImplementation(() => {
      expect(controls.at(-1)?.planCreation?.focusRequest).toEqual(focusRequest);
    });
    finishDiscard({ status: "discarded" });
    await Promise.all([first, second]);
    expect(openChat).toHaveBeenCalledOnce();

    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: null,
      busy: false,
      discardConfirmationOpen: false,
      discardEvents: [{ eventId: completeCard.creationId, afterMessageId: null }],
      focusRequest: { target: "start", revision: 1 },
    });
    await expect(controller.submit("Chat continues")).resolves.toBe(true);
    expect(chatMessages(fake)).toEqual(["Chat continues"]);
    await expect(controller.submit("/plan")).resolves.toBe(true);
    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: nextCard,
      discardEvents: [{ eventId: completeCard.creationId, afterMessageId: null }],
    });
  });

  it("retries a failed discard with the identical command and no premature consequence", async () => {
    const card: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "in-progress",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
    };
    const discardPlanCreation = vi
      .fn<(request: PlanCreationDiscardRpcParams) => Promise<PlanCreationDiscardRpcResult>>()
      .mockRejectedValueOnce(new Error("Synthetic response loss"))
      .mockResolvedValueOnce({ status: "discarded" });
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
      discardPlanCreation,
    });
    const { controller, controls } = subject(fake);
    await controller.start();
    controller.openPlanCreationDiscard();
    await controller.confirmPlanCreationDiscard();
    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: card,
      busy: false,
      discardConfirmationOpen: true,
      discardEvents: [],
      error: expect.any(String),
    });
    const request = discardPlanCreation.mock.calls[0]?.[0];
    expect(request).toMatchObject({ creationId: card.creationId, expectedVersion: card.version });
    await controller.confirmPlanCreationDiscard();
    expect(discardPlanCreation).toHaveBeenCalledTimes(2);
    expect(discardPlanCreation.mock.calls[1]?.[0]).toEqual(request);
    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: null,
      busy: false,
      discardConfirmationOpen: false,
      error: null,
      discardEvents: [{ eventId: card.creationId, afterMessageId: null }],
      focusRequest: { target: "start" },
    });
  });

  it("cancels discard with focus restoration and keeps Chat gated only while open", async () => {
    const completeCard: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "in-progress",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
    };
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: completeCard }),
    });
    const { controller, controls } = subject(fake);
    await controller.start();

    controller.openPlanCreationDiscard();
    await expect(controller.submit("blocked")).resolves.toBe(false);
    controller.cancelPlanCreationDiscard();

    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: completeCard,
      discardConfirmationOpen: false,
      focusRequest: { target: "discard", revision: 1 },
    });
    await expect(controller.submit("allowed")).resolves.toBe(true);
    expect(chatMessages(fake)).toEqual(["allowed"]);
  });

  it("installs the returned Card and publishes an inline notice after discard rejection", async () => {
    const card: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [],
      openQuestion: startTimingQuestion(),
    };
    const returned = { ...card, version: 4 };
    const discardPlanCreation = vi
      .fn<(request: PlanCreationDiscardRpcParams) => Promise<PlanCreationDiscardRpcResult>>()
      .mockResolvedValueOnce({
        status: "rejected",
        reason: "stale-version",
        planCreation: returned,
      })
      .mockResolvedValueOnce({
        status: "rejected",
        reason: "no-unfinished-creation",
        planCreation: null,
      });
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
      discardPlanCreation,
    });
    const { controller, controls } = subject(fake);
    await controller.start();
    const questionFocusRevision = controls.at(-1)?.planCreation?.focusRevision;

    controller.openPlanCreationDiscard();
    await controller.confirmPlanCreationDiscard();

    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: returned,
      busy: false,
      discardConfirmationOpen: false,
      notice: "Plan Creation changed before it could be discarded. The latest version is shown.",
      focusRequest: { target: "discard", revision: 1 },
      focusRevision: questionFocusRevision,
    });

    controller.openPlanCreationDiscard();
    await controller.confirmPlanCreationDiscard();

    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: null,
      busy: false,
      discardConfirmationOpen: false,
      notice: "There is no unfinished Plan Creation to discard.",
      focusRequest: { target: "start", revision: 2 },
    });
  });

  it("requests composer focus when refresh removes a Card behind its discard dialog", async () => {
    const card: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 3,
      status: "in-progress",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
    };
    const listPlanningRequests = vi
      .fn()
      .mockResolvedValueOnce({ deliveries: [], planCreation: card })
      .mockResolvedValueOnce({ deliveries: [], planCreation: null });
    const fake = client(replies(), { listPlanningRequests });
    const { controller, controls } = subject(fake);
    await controller.start();

    controller.openPlanCreationDiscard();
    controller.refreshPlanCreation();
    await vi.waitFor(() => expect(listPlanningRequests).toHaveBeenCalledTimes(2));

    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: null,
      discardConfirmationOpen: false,
      notice: "There is no unfinished Plan Creation to discard.",
      focusRequest: { target: "start", revision: 1 },
    });
  });

  it("restores a paused question by creation and answer identity after relaunch", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    });
    const planCreation: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 4,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [planLengthSummary(12)],
      openQuestion: startTimingQuestion(),
    };
    const listPlanningRequests = vi.fn(async () => ({ deliveries: [], planCreation }));
    const fake = client(replies(), { listPlanningRequests });
    const first = subject(fake);
    await first.controller.start();
    first.controller.pausePlanCreation();
    first.controller.refreshPlanCreation();
    await vi.waitFor(() => expect(listPlanningRequests).toHaveBeenCalledTimes(2));
    expect(first.controls.at(-1)?.planCreation).toMatchObject({
      paused: true,
      editingKey: null,
    });
    first.controller.dispose();

    const relaunched = subject(fake);
    await relaunched.controller.start();
    expect(relaunched.controls.at(-1)?.planCreation).toMatchObject({
      value: planCreation,
      paused: true,
      editingKey: null,
    });
    await expect(relaunched.controller.submit("Composer remains available")).resolves.toBe(true);
    relaunched.controller.continuePlanCreation();
    expect(relaunched.controls.at(-1)?.planCreation).toMatchObject({ paused: false });
    await expect(relaunched.controller.submit("Question blocks again")).resolves.toBe(false);
    vi.unstubAllGlobals();
  });

  it("does not start Plan Creation while a Coach decision blocks work", async () => {
    const startPlanCreation =
      vi.fn<(request: PlanCreationStartRpcParams) => Promise<PlanCreationStartRpcResult>>();
    const fake = client(replies(), {
      getCoachDecision: async () => ({
        decision: {
          decisionId: "decision-1",
          chatId: "desktop",
          messageId: "message-1",
          question: "Choose tomorrow's priority.",
          status: "unanswered",
          options: [],
        },
      }),
      listPlanningRequests: async () => ({ deliveries: [], planCreation: null }),
      startPlanCreation,
    });
    const { controller } = subject(fake);

    await controller.start();
    await controller.startPlanCreation();

    expect(startPlanCreation).not.toHaveBeenCalled();
  });

  it("waits for Plan Creation restoration before queue drains and submissions", async () => {
    const restoredMessage: QueuedChatMessage = {
      queuedMessageId: "queued-restored",
      messageId: "message-restored",
      submissionId: "submission-restored",
      text: "Keep this queued",
      kind: "ordinary",
      attachmentIds: [],
      position: 0,
      restored: true,
    };
    const restoredQueue: ChatQueueSnapshot = {
      schemaVersion: 1,
      revision: 4,
      items: [restoredMessage],
    };
    const planCreation: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 1,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [planLengthSummary(12)],
      openQuestion: goalQuestion("Goal?"),
    };
    let finishPlanningLoad!: (result: {
      deliveries: readonly PlanningRequestDelivery[];
      planCreation: PlanCreationCardModel | null;
    }) => void;
    const planningLoad = new Promise<{
      deliveries: readonly PlanningRequestDelivery[];
      planCreation: PlanCreationCardModel | null;
    }>((resolve) => {
      finishPlanningLoad = resolve;
    });
    const getChatQueue = vi.fn(async () => restoredQueue);
    const getCoachDecision = vi.fn(async () => ({ decision: null }));
    const resumeChatQueue = vi.fn(async () => ({
      snapshot: { schemaVersion: 1 as const, revision: 5, items: [] },
    }));
    const enqueueChatMessage = vi.fn(async () => restoredQueue);
    const fake = client(replies(), {
      getChatQueue,
      getCoachDecision,
      resumeChatQueue,
      enqueueChatMessage,
      listPlanningRequests: async () => planningLoad,
    });
    const { controller, states, controls } = subject(
      fake,
      fake,
      async () => {},
      async () => {},
      () => true,
      true,
      restoredQueue,
    );

    const starting = controller.start();
    const submission = controller.submit("Do not enqueue this yet");
    await vi.waitFor(() => {
      expect(getChatQueue).toHaveBeenCalledOnce();
      expect(getCoachDecision).toHaveBeenCalledOnce();
    });
    await Promise.resolve();
    expect(resumeChatQueue).not.toHaveBeenCalled();
    expect(enqueueChatMessage).not.toHaveBeenCalled();

    finishPlanningLoad({ deliveries: [], planCreation });
    await expect(submission).resolves.toBe(false);
    await starting;

    expect(resumeChatQueue).not.toHaveBeenCalled();
    expect(enqueueChatMessage).not.toHaveBeenCalled();
    expect(states.at(-1)?.queued).toEqual([
      {
        id: "queued-restored",
        text: "Keep this queued",
        command: false,
        restored: true,
        attachmentIds: [],
      },
    ]);
    expect(controls.at(-1)?.planCreation).toMatchObject({ loaded: true, value: planCreation });
  });

  it("retries Card commands with stable ids, installs monotonically, and unblocks Chat", async () => {
    const goalCard: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 1,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [],
      openQuestion: goalQuestion("Goal?"),
    };
    const completeCard: PlanCreationCardModel = {
      ...goalCard,
      version: 2,
      readiness: "ready",
      answeredSummaries: [fitnessGoalSummary("Build power")],
      openQuestion: null,
    };
    const listPlanningRequests = vi
      .fn()
      .mockResolvedValueOnce({ deliveries: [], planCreation: null })
      .mockResolvedValue({ deliveries: [], planCreation: goalCard });
    const startPlanCreation = vi
      .fn<(request: PlanCreationStartRpcParams) => Promise<PlanCreationStartRpcResult>>()
      .mockRejectedValueOnce(new Error("interrupted"))
      .mockResolvedValue({ status: "started", outcome: "created", planCreation: goalCard });
    const answerPlanCreation = vi
      .fn<(request: PlanCreationAnswerRpcParams) => Promise<PlanCreationAnswerRpcResult>>()
      .mockRejectedValueOnce(new Error("interrupted"))
      .mockResolvedValue({ status: "answered", planCreation: completeCard });
    const fake = client(replies(), {
      listPlanningRequests,
      startPlanCreation,
      answerPlanCreation,
    });
    const { controller, controls } = subject(fake);
    await controller.start();
    await controller.startPlanCreation();
    await controller.startPlanCreation();
    expect(startPlanCreation.mock.calls[0]?.[0].commandId).toBe(
      startPlanCreation.mock.calls[1]?.[0].commandId,
    );
    const answer = {
      kind: "goal" as const,
      goal: { kind: "fitness" as const, outcome: "Build power" },
    };
    await controller.answerPlanCreation(answer);
    await controller.answerPlanCreation(answer);
    expect(answerPlanCreation.mock.calls[0]?.[0].commandId).toBe(
      answerPlanCreation.mock.calls[1]?.[0].commandId,
    );
    expect(controls.at(-1)?.planCreation?.value).toEqual(completeCard);
    controller.refreshPlanCreation();
    await vi.waitFor(() => expect(listPlanningRequests).toHaveBeenCalledTimes(2));
    expect(controls.at(-1)?.planCreation?.value).toEqual(completeCard);
    await expect(controller.submit("Chat continues")).resolves.toBe(true);
    expect(chatMessages(fake)).toEqual(["Chat continues"]);
  });

  it.each(["question", "pending", "review", "paused", "paused-pending", "change"] as const)(
    "does not interpret composer text when the creation surface is %s",
    async (surface) => {
      const card: PlanCreationCardModel = {
        creationId: "01J00000000000000000000000",
        version: 10,
        status: "in-progress",
        readiness: "ready",
        answeredSummaries: [],
        openQuestion:
          surface === "question" || surface === "paused" || surface === "paused-pending"
            ? {
                kind: "commitments-question",
                step: { current: 8, total: 10 },
                prompt: "Any fixed commitments?",
                noneOption: { label: "No fixed commitments", detail: "Nothing fixed." },
                authoredOption: {
                  label: "Add commitments or time off",
                  detail: "Add scheduling details.",
                  editorLabel: "Commitments or time off",
                  placeholder: "Your limits",
                },
              }
            : null,
        draft: null,
        calendarWindow: null,
        draftStale: false,
        pendingCheck: null,
        pendingCommitment:
          surface === "pending" || surface === "change" || surface === "paused-pending"
            ? {
                text: "Wed 30 min",
                rules: [{ kind: "weekday-duration", day: 3, minutes: 30 }],
                status: "confirm",
                unparsed: [],
              }
            : null,
      };
      const answerPlanCreation = vi
        .fn<(request: PlanCreationAnswerRpcParams) => Promise<PlanCreationAnswerRpcResult>>()
        .mockResolvedValue({ status: "answered", planCreation: { ...card, version: 11 } });
      const fake = client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
        answerPlanCreation,
      });
      const { controller, readPlanChange } = subject(fake);
      if (surface === "change")
        readPlanChange.mockReturnValue({ ...EMPTY_PLAN_CHANGE_SURFACE, open: true });
      await controller.start();
      if (surface === "paused" || surface === "paused-pending") controller.pausePlanCreation();
      const blocked = surface === "question" || surface === "pending" || surface === "change";
      await expect(controller.submit("Wed at most 45 min")).resolves.toBe(!blocked);
      expect(answerPlanCreation).not.toHaveBeenCalled();
      expect(chatMessages(fake)).toEqual(blocked ? [] : ["Wed at most 45 min"]);
      controller.dispose();
    },
  );

  it("records a typed creation answer after Continue while a Change remains pending", async () => {
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 10,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [],
      openQuestion: {
        kind: "commitments-question",
        step: { current: 8, total: 10 },
        prompt: "Any fixed commitments?",
        noneOption: { label: "No fixed commitments", detail: "Nothing fixed." },
        authoredOption: {
          label: "Add commitments or time off",
          detail: "Add scheduling details.",
          editorLabel: "Commitments or time off",
          placeholder: "Your limits",
        },
      },
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const answerPlanCreation = vi
      .fn<(request: PlanCreationAnswerRpcParams) => Promise<PlanCreationAnswerRpcResult>>()
      .mockResolvedValue({ status: "answered", planCreation: { ...card, version: 11 } });
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
      answerPlanCreation,
    });
    const { controller, controls, readPlanLibrary, readPlanChange } = subject(fake);
    readPlanLibrary.mockReturnValue({
      ...readPlanLibrary(),
      active: {
        supportingEventCandidates: [],
        planId: "plan-active",
        version: 7,
        name: "Build fitness",
        start: "1998-09-07",
        end: "1998-10-04",
        weeks: 4,
        status: "active",
        closeReason: null,
        closedAt: null,
        activatedAt: "1998-09-07",
        todayChoice: null,
        calendar: { status: "pending", window: null, currentThrough: null, error: null },
        creationId: null,
      },
      changes: [
        {
          changeId: "change-preview",
          planId: "plan-active",
          baseRevisionNumber: 1,
          status: "pending",
          title: "Limit weekday duration",
          intent: { kind: "weekday-duration", day: 2, minutes: 45 },
          diff: [],
          totals: {
            before: { plan: 120, weeks: [{ number: 1, minutes: 120 }] },
            after: { plan: 90, weeks: [{ number: 1, minutes: 90 }] },
          },
          supersedes: null,
          supersededBy: null,
          resultRevisionNumber: null,
          undo: null,
          confidence: "High",
          premises: [],
        },
      ],
    });
    readPlanChange.mockReturnValue({
      ...EMPTY_PLAN_CHANGE_SURFACE,
      planId: "plan-active",
      open: true,
      textRouting: true,
    });
    await controller.start();
    controller.pausePlanCreation();
    expect(controls.at(-1)?.planCreation?.paused).toBe(true);

    controller.continuePlanCreation();
    await controller.answerPlanCreation({
      kind: "check-submit",
      submission: { field: "commitments", text: "Wed at most 45 min" },
    });

    expect(controls.at(-1)?.planCreation?.paused).toBe(false);
    expect(answerPlanCreation).toHaveBeenCalledWith(
      expect.objectContaining({
        answer: {
          kind: "check-submit",
          submission: { field: "commitments", text: "Wed at most 45 min" },
        },
      }),
    );
    expect(fake.call).not.toHaveBeenCalledWith("plan_change.preview", expect.anything());
    expect(chatMessages(fake)).toEqual([]);
    expect(readPlanLibrary().changes[0]?.status).toBe("pending");
    expect(readPlanChange()).toMatchObject({ open: true, textRouting: false });
    controller.dispose();
  });

  it("keeps unrelated composer messages in ordinary chat", async () => {
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 10,
      status: "review",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
      draft: planCreationDraft(),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const answerPlanCreation =
      vi.fn<(request: PlanCreationAnswerRpcParams) => Promise<PlanCreationAnswerRpcResult>>();
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
      answerPlanCreation,
    });
    const { controller } = subject(fake);
    await controller.start();
    await expect(controller.submit("How is my fitness?")).resolves.toBe(true);
    expect(answerPlanCreation).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toEqual(["How is my fitness?"]);
    controller.dispose();
  });

  it.each(["commitments-confirm", "commitments-cancel"] as const)(
    "resolves a pending correction from Draft review with %s",
    async (kind) => {
      const card: PlanCreationCardModel = {
        creationId: "01J00000000000000000000000",
        version: 10,
        status: "review",
        readiness: "ready",
        answeredSummaries: [],
        openQuestion: null,
        draft: planCreationDraft(),
        calendarWindow: null,
        draftStale: false,
        pendingCheck: null,
        pendingCommitment: {
          text: "Wed 30 min",
          rules: [{ kind: "weekday-duration", day: 3, minutes: 30 }],
          status: "confirm",
          unparsed: [],
        },
      };
      const answerPlanCreation = vi
        .fn<(request: PlanCreationAnswerRpcParams) => Promise<PlanCreationAnswerRpcResult>>()
        .mockResolvedValue({
          status: "answered",
          planCreation: { ...card, version: 11, pendingCommitment: null },
        });
      const previewPlanCreation =
        vi.fn<(request: PlanCreationPreviewRpcParams) => Promise<PlanCreationPreviewRpcResult>>();
      const { controller, controls } = subject(
        client(replies(), {
          listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
          answerPlanCreation,
          previewPlanCreation,
        }),
      );
      await controller.start();
      await controller.buildPlanCreationDraft();
      expect(previewPlanCreation).not.toHaveBeenCalled();
      controller.editPlanCreation("commitments");
      expect(controls.at(-1)?.planCreation?.editingKey).toBe("commitments");
      controller.cancelPlanCreationEdit();
      await controller.answerPlanCreation({ kind });
      expect(answerPlanCreation).toHaveBeenCalledWith(
        expect.objectContaining({ answer: { kind } }),
      );
      expect(controls.at(-1)?.planCreation?.value?.pendingCommitment).toBeNull();
      expect(controls.at(-1)?.planCreation?.focusRequest).toMatchObject({ target: "composer" });
      controller.dispose();
    },
  );

  it("leaves focus with the next question when a resolved correction reopens one", async () => {
    const question: NonNullable<PlanCreationCardModel["openQuestion"]> = {
      kind: "plan-length-question",
      step: { current: 2, total: 9 },
      prompt: "How long should this Fitness Plan be?",
      options: [{ weeks: 4, label: "4 weeks", detail: "A short block." }],
    };
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 10,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [],
      openQuestion: null,
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: {
        text: "Some evenings are busy",
        rules: [],
        status: "clarify",
        unparsed: ["Some evenings are busy"],
      },
    };
    const answerPlanCreation = vi
      .fn<(request: PlanCreationAnswerRpcParams) => Promise<PlanCreationAnswerRpcResult>>()
      .mockResolvedValue({
        status: "answered",
        planCreation: { ...card, version: 11, pendingCommitment: null, openQuestion: question },
      });
    const { controller, controls } = subject(
      client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
        answerPlanCreation,
      }),
    );
    await controller.start();
    await controller.answerPlanCreation({ kind: "commitments-cancel" });
    expect(controls.at(-1)?.planCreation?.value?.openQuestion?.kind).toBe("plan-length-question");
    expect(controls.at(-1)?.planCreation?.focusRequest?.target).not.toBe("composer");
    controller.dispose();
  });

  it("rereads pending correction and displays the daemon explanation after rejected Draft build", async () => {
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 10,
      status: "review",
      readiness: "ready",
      answeredSummaries: [],
      openQuestion: null,
      draft: planCreationDraft(),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const pending: PlanCreationCardModel = {
      ...card,
      version: 11,
      pendingCheck: null,
      pendingCommitment: { text: "busy", rules: [], status: "clarify", unparsed: ["busy"] },
    };
    const explanation = "Clarify or cancel the pending commitment correction.";
    const previewPlanCreation = vi
      .fn<(request: PlanCreationPreviewRpcParams) => Promise<PlanCreationPreviewRpcResult>>()
      .mockResolvedValue({
        status: "rejected",
        reason: "commitments-pending",
        explanation,
        planCreation: pending,
      });
    const listPlanningRequests = vi
      .fn(async () => ({ deliveries: [], planCreation: pending }))
      .mockResolvedValueOnce({ deliveries: [], planCreation: card });
    const { controller, controls } = subject(
      client(replies(), { listPlanningRequests, previewPlanCreation }),
    );
    await controller.start();
    await controller.buildPlanCreationDraft();
    expect(listPlanningRequests).toHaveBeenCalledTimes(2);
    expect(controls.at(-1)?.planCreation).toMatchObject({ value: pending, error: explanation });
    controller.dispose();
  });

  it("retries Draft preview with a stable command and restores review on relaunch", async () => {
    const ready: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 10,
      status: "in-progress",
      readiness: "ready",
      answeredSummaries: [planLengthSummary(4)],
      openQuestion: null,
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const review: PlanCreationCardModel = {
      ...ready,
      version: 11,
      status: "review",
      draft: planCreationDraft(ready.answeredSummaries),
    };
    const previewPlanCreation = vi
      .fn<(request: PlanCreationPreviewRpcParams) => Promise<PlanCreationPreviewRpcResult>>()
      .mockRejectedValueOnce(new Error("interrupted"))
      .mockResolvedValue({ status: "previewed", planCreation: review });
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: ready }),
      previewPlanCreation,
    });
    const { controller, controls } = subject(fake);
    await controller.start();
    await controller.buildPlanCreationDraft();
    expect(controls.at(-1)?.planCreation?.value).toEqual(ready);
    await controller.buildPlanCreationDraft();
    expect(previewPlanCreation).toHaveBeenCalledTimes(2);
    expect(previewPlanCreation.mock.calls[0]?.[0]).toEqual({
      commandId: expect.any(String),
      creationId: ready.creationId,
      expectedVersion: ready.version,
    });
    expect(previewPlanCreation.mock.calls[1]?.[0]).toEqual(previewPlanCreation.mock.calls[0]?.[0]);
    expect(controls.at(-1)?.planCreation?.value).toEqual(review);
    await expect(controller.submit("Chat continues during review")).resolves.toBe(true);

    const relaunched = subject(
      client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: review }),
      }),
    );
    await relaunched.controller.start();
    expect(relaunched.controls.at(-1)?.planCreation?.value).toEqual(review);
  });

  it("retains the previous stale Draft when no Workouts fit a rebuild", async () => {
    const draft = planCreationDraft([planLengthSummary(4)]);
    const review: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 12,
      status: "review",
      readiness: "ready",
      answeredSummaries: [planLengthSummary(8)],
      openQuestion: null,
      draft,
      calendarWindow: null,
      draftStale: true,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const previewPlanCreation = vi
      .fn<(request: PlanCreationPreviewRpcParams) => Promise<PlanCreationPreviewRpcResult>>()
      .mockResolvedValue({
        status: "rejected",
        reason: "no-workouts",
        explanation: "Confirmed limits leave no Workouts.",
        planCreation: review,
      });
    const { controller, controls } = subject(
      client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: review }),
        previewPlanCreation,
      }),
    );
    await controller.start();
    await controller.buildPlanCreationDraft();
    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: review,
      notice:
        "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.",
      busy: false,
    });
    expect(controls.at(-1)?.planCreation?.value?.draft).toEqual(draft);
  });

  it("submits an edited answer at the current version and closes the editor", async () => {
    const ready: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 10,
      status: "in-progress",
      readiness: "ready",
      answeredSummaries: [planLengthSummary(12)],
      openQuestion: null,
    };
    const changed: PlanCreationCardModel = {
      ...ready,
      version: 11,
      answeredSummaries: [planLengthSummary(16)],
    };
    const answerPlanCreation = vi.fn(async () => ({
      status: "answered" as const,
      planCreation: changed,
    }));
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: ready }),
      answerPlanCreation,
    });
    const { controller, controls } = subject(fake);
    await controller.start();

    controller.editPlanCreation("plan-length");
    await controller.answerPlanCreation({ kind: "plan-length", weeks: 16 });

    expect(answerPlanCreation).toHaveBeenCalledWith({
      commandId: expect.any(String),
      creationId: ready.creationId,
      expectedVersion: 10,
      answer: { kind: "plan-length", weeks: 16 },
    });
    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: changed,
      paused: false,
      editingKey: null,
    });
  });

  it("installs changed review answers without changing the Draft snapshot", async () => {
    const originalAnswers = [planLengthSummary(4)];
    const review: PlanCreationCardModel = {
      creationId: "01J00000000000000000000000",
      version: 11,
      status: "review",
      readiness: "ready",
      answeredSummaries: originalAnswers,
      openQuestion: null,
      draft: planCreationDraft(originalAnswers),
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const changed: PlanCreationCardModel = {
      ...review,
      version: 12,
      answeredSummaries: [planLengthSummary(8)],
      draftStale: true,
    };
    const answerPlanCreation = vi
      .fn<(request: PlanCreationAnswerRpcParams) => Promise<PlanCreationAnswerRpcResult>>()
      .mockResolvedValue({ status: "answered", planCreation: changed });
    const { controller, controls } = subject(
      client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: review }),
        answerPlanCreation,
      }),
    );
    await controller.start();
    controller.editPlanCreation("plan-length");
    await controller.answerPlanCreation({ kind: "plan-length", weeks: 8 });

    expect(answerPlanCreation).toHaveBeenCalledWith({
      commandId: expect.any(String),
      creationId: review.creationId,
      expectedVersion: review.version,
      answer: { kind: "plan-length", weeks: 8 },
    });
    expect(controls.at(-1)?.planCreation).toMatchObject({ value: changed, editingKey: null });
    expect(controls.at(-1)?.planCreation?.value?.draft?.answeredSummaries).toEqual(originalAnswers);
  });

  it("preserves Edit and focus state when an identical Plan Creation model is restored", async () => {
    const ready: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 10,
      status: "in-progress",
      readiness: "ready",
      answeredSummaries: [planLengthSummary(12)],
      openQuestion: null,
    };
    const listPlanningRequests = vi.fn(async () => ({ deliveries: [], planCreation: ready }));
    const fake = client(replies(), { listPlanningRequests });
    const { controller, controls } = subject(fake);
    await controller.start();

    controller.editPlanCreation("plan-length");
    const focusRevision = controls.at(-1)?.planCreation?.focusRevision;
    controller.refreshPlanCreation();
    await vi.waitFor(() => expect(listPlanningRequests).toHaveBeenCalledTimes(2));

    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: ready,
      paused: false,
      editingKey: "plan-length",
      focusRevision,
    });
  });

  it("keeps a rejected Edit open with its error and current answer", async () => {
    const ready: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 10,
      status: "in-progress",
      readiness: "ready",
      answeredSummaries: [planLengthSummary(12)],
      openQuestion: null,
    };
    const answerPlanCreation = vi.fn(async () => ({
      status: "rejected" as const,
      reason: "stale-version" as const,
      planCreation: ready,
    }));
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: ready }),
      answerPlanCreation,
    });
    const { controller, controls } = subject(fake);
    await controller.start();

    controller.editPlanCreation("plan-length");
    await controller.answerPlanCreation({ kind: "plan-length", weeks: 16 });

    expect(controls.at(-1)?.planCreation).toMatchObject({
      value: ready,
      paused: false,
      editingKey: "plan-length",
      error: CHAT_PLAN_CREATION_FAILURE_COPY,
    });
    expect(controls.at(-1)?.planCreation?.value?.answeredSummaries[0]?.answer).toEqual({
      kind: "plan-length",
      weeks: 12,
    });
  });

  it("clears and replaces server-authoritative Plan Creation cards", async () => {
    const first: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 4,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [planLengthSummary(12)],
      openQuestion: goalQuestion("First goal?"),
    };
    const replacement: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000001",
      version: 1,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [],
      openQuestion: goalQuestion("Replacement goal?"),
    };
    const listPlanningRequests = vi
      .fn()
      .mockResolvedValueOnce({ deliveries: [], planCreation: first })
      .mockResolvedValueOnce({ deliveries: [], planCreation: replacement })
      .mockResolvedValueOnce({ deliveries: [], planCreation: null });
    const fake = client(replies(), { listPlanningRequests });
    const { controller, controls } = subject(fake);

    await controller.start();
    expect(controls.at(-1)?.planCreation?.value).toEqual(first);
    controller.pausePlanCreation();
    controller.editPlanCreation("plan-length");
    expect(controls.at(-1)?.planCreation).toMatchObject({ editingKey: "plan-length" });
    controller.refreshPlanCreation();
    await vi.waitFor(() => expect(listPlanningRequests).toHaveBeenCalledTimes(2));
    expect(controls.at(-1)?.planCreation?.value).toEqual(replacement);
    expect(controls.at(-1)?.planCreation).toMatchObject({ paused: false, editingKey: null });
    controller.pausePlanCreation();
    controller.refreshPlanCreation();
    await vi.waitFor(() => expect(listPlanningRequests).toHaveBeenCalledTimes(3));
    expect(controls.at(-1)?.planCreation?.value).toBeNull();
    expect(controls.at(-1)?.planCreation).toMatchObject({ paused: false, editingKey: null });
  });

  it("keeps interrupted recovery inert while a Plan Creation question is open", async () => {
    const planCreation: PlanCreationCardModel = {
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
      creationId: "01J00000000000000000000000",
      version: 1,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [],
      openQuestion: goalQuestion("Goal?"),
    };
    const listPlanningRequests = vi
      .fn()
      .mockResolvedValueOnce({ deliveries: [], planCreation: null })
      .mockResolvedValueOnce({ deliveries: [], planCreation });
    const resumeChatQueue = vi.fn(async () =>
      Promise.reject(new CoachClientDisconnectedError(1006, "synthetic")),
    );
    const fake = client(replies(), { listPlanningRequests, resumeChatQueue });
    const { controller, provider, states, controls } = subject(fake);

    await controller.start();
    await controller.submit("Interrupt this message");
    expect(states.at(-1)).toMatchObject({ status: "interrupted", retryRequired: null });
    controller.refreshPlanCreation();
    await vi.waitFor(() => expect(controls.at(-1)?.planCreation?.value).toEqual(planCreation));

    await controller.retryInterrupted();

    expect(provider.reconnect).not.toHaveBeenCalled();
    expect(resumeChatQueue).toHaveBeenCalledOnce();
  });

  it("says when the Plan creation read fails and reads it again on Retry", async () => {
    const listPlanningRequests = vi
      .fn<() => Promise<{ readonly deliveries: readonly PlanningRequestDelivery[] }>>()
      .mockRejectedValueOnce(new Error("planning unavailable"))
      .mockResolvedValueOnce({ deliveries: [] });
    const fake = client(replies(), { listPlanningRequests });
    const { controller, controls } = subject(fake);

    await controller.start();
    expect(controls.at(-1)?.planCreationLoadError).toBe(
      "We couldn’t check for an unfinished Plan Creation. Reconnect and try again.",
    );

    controller.retryPlanCreationLoad();
    await vi.waitFor(() => expect(controls.at(-1)?.planCreation?.loaded).toBe(true));
    expect(listPlanningRequests).toHaveBeenCalledTimes(2);
    expect(controls.at(-1)?.planCreationLoadError).toBeNull();
  });

  it("serializes the latest durable draft save before enqueueing Send", async () => {
    let releaseSave!: () => void;
    const saved = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const order: string[] = [];
    const fake = client(
      async () => {
        order.push("chat");
        return { text: "Done" };
      },
      {
        saveAttachmentDraftText: async () => {
          order.push("save-start");
          await saved;
          order.push("save-end");
          return {
            schemaVersion: 1,
            capabilities: {
              schemaVersion: 1,
              active: { provider: "test", model: "text-only", transport: "test" },
              documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
              completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
              plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
              images: {
                enabled: false,
                mediaTypes: [],
                reason: "model_incompatible",
                source: "maintained_catalogue",
                checkedAt: "2026-08-26T00:00:00.000Z",
              },
            },
            draft: null,
          };
        },
      },
    );
    const { controller } = subject(
      fake,
      fake,
      async () => {},
      async () => {},
      () => true,
      false,
    );
    controller.saveAttachmentDraftText("Latest draft");
    const submission = controller.submit("Latest draft");
    await vi.waitFor(() => expect(order).toEqual(["save-start"]));
    releaseSave();
    await submission;
    expect(order).toEqual(["save-start", "save-end", "chat"]);
  });

  it("reports a disconnected plain-text draft save separately from attachments and clears it after recovery", async () => {
    let attempt = 0;
    const saveText = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new CoachClientDisconnectedError(1006, "private close reason");
      }
      return emptyComposer();
    });
    const fake = client(replies(), {
      composer: async () => {
        throw new CoachClientDisconnectedError(1006, "private close reason");
      },
      saveAttachmentDraftText: saveText,
    });
    const { controller, controls } = subject(fake);

    controller.saveAttachmentDraftText("test");
    await vi.waitFor(() => {
      expect(controls.at(-1)?.attachments).toMatchObject({
        draftError: CHAT_DRAFT_SAVE_FAILURE_COPY,
        error: null,
      });
    });

    controller.saveAttachmentDraftText("test again");
    await vi.waitFor(() => {
      expect(saveText).toHaveBeenCalledTimes(2);
      expect(controls.at(-1)?.attachments).toMatchObject({ draftError: null, error: null });
    });

    await controller.refreshAttachments();
    expect(controls.at(-1)?.attachments).toMatchObject({
      draftError: null,
      error: CHAT_ATTACHMENT_FAILURE_COPY,
    });
    controller.saveAttachmentDraftText("test after attachment failure");
    await vi.waitFor(() => expect(saveText).toHaveBeenCalledTimes(3));
    expect(controls.at(-1)?.attachments).toMatchObject({
      draftError: null,
      error: CHAT_ATTACHMENT_FAILURE_COPY,
    });
  });

  it("starts one exact session probe and deduplicates repeated starts", async () => {
    const fake = client(async () => ({ text: "unused" }), {
      hasSession: async () => ({ hasSession: true }),
    });
    const { controller, states } = subject(fake);

    const first = controller.start();
    const duplicate = controller.start();

    expect(duplicate).toBe(first);
    await first;
    expect(vi.mocked(fake.call).mock.calls).toEqual([
      ["getCoachDecision", { chatId: "desktop" }],
      ["hasSession", { chatId: "desktop" }],
    ]);
    expect(states.at(-1)?.session.presence).toBe("present");
  });

  it("keeps reset unavailable after an absent probe and exposes no probe failure", async () => {
    const absent = client(async () => ({ text: "unused" }));
    const first = subject(absent);
    await first.controller.start();
    expect(first.states.at(-1)?.session.presence).toBe("absent");
    expect(first.controls.at(-1)?.newConversationDisabled).toBe(true);
    expect(first.controller.openNewConversation()).toBe(false);
    expect(first.provider.reconnect).not.toHaveBeenCalled();

    const failed = client(async () => ({ text: "unused" }), {
      hasSession: async () => Promise.reject(new Error("private probe detail")),
    });
    const second = subject(failed);
    await second.controller.start();
    expect(second.states.at(-1)?.session).toEqual(EMPTY_CHAT_STATE.session);
    expect(second.provider.reconnect).not.toHaveBeenCalled();
    expect(
      vi
        .mocked(failed.call)
        .mock.calls.filter(([method]) => method !== "hasSession" && method !== "getCoachDecision"),
    ).toEqual([]);
  });

  it("does not project local content before durable admission succeeds", async () => {
    const fake = client(async () => ({ text: "unused" }));
    const { controller, provider, states, controls } = subject(fake);
    await controller.start();

    let rejectClient!: (reason?: unknown) => void;
    const clientGate = new Promise<CoachClient>((_resolve, reject) => {
      rejectClient = reject;
    });
    vi.mocked(provider.getClient).mockReturnValueOnce(clientGate);

    const submission = controller.submit("Keep this visible");
    expect(states.at(-1)?.session.presence).toBe("absent");
    expect(states.at(-1)?.messages).toEqual([]);
    expect(controls.at(-1)?.newConversationDisabled).toBe(true);
    expect(controller.openNewConversation()).toBe(false);

    rejectClient(new Error("synthetic pre-client failure"));
    await expect(submission).rejects.toThrow("synthetic pre-client failure");

    expect(states.at(-1)?.session.presence).toBe("absent");
    expect(states.at(-1)?.messages).toEqual([]);
    expect(controls.at(-1)?.newConversationDisabled).toBe(true);
    expect(controller.openNewConversation()).toBe(false);
    expect(states.at(-1)?.session).toMatchObject({ presence: "absent", resetPhase: "idle" });
    expect(vi.mocked(fake.call).mock.calls.filter(([method]) => method === "chat")).toEqual([]);
    expect(vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession")).toEqual(
      [],
    );
  });

  it("ignores a delayed false probe after a locally completed chat", async () => {
    let resolveProbe!: (value: { hasSession: boolean }) => void;
    const probe = new Promise<{ hasSession: boolean }>((resolve) => {
      resolveProbe = resolve;
    });
    const fake = client(
      async (_request, options) => {
        deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
        return { text: "Done" };
      },
      { hasSession: async () => probe },
    );
    const { controller, states, controls } = subject(fake);

    const starting = controller.start();
    await vi.waitFor(() => expect(controls.at(-1)?.decisionLoading).toBe(false));
    await controller.submit("Continue");
    resolveProbe({ hasSession: false });
    await starting;

    expect(states.at(-1)?.session.presence).toBe("present");
    expect(controller.openNewConversation()).toBe(true);
  });

  it("ignores a delayed true probe after a successful reset", async () => {
    let resolveProbe!: (value: { hasSession: boolean }) => void;
    const probe = new Promise<{ hasSession: boolean }>((resolve) => {
      resolveProbe = resolve;
    });
    const fake = client(
      async (_request, options) => {
        deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
        return { text: "Done" };
      },
      {
        hasSession: async () => probe,
        resetSession: async () => ({ memoryFlushed: true }),
      },
    );
    const { controller, states, controls } = subject(fake);

    const starting = controller.start();
    await vi.waitFor(() => expect(controls.at(-1)?.decisionLoading).toBe(false));
    await controller.submit("Continue");
    expect(controller.openNewConversation()).toBe(true);
    await controller.confirmNewConversation();
    resolveProbe({ hasSession: true });
    await starting;

    expect(states.at(-1)?.session.presence).toBe("absent");
    expect(states.at(-1)?.messages).toEqual([]);
    expect(controller.openNewConversation()).toBe(false);
  });

  it("rejects confirmation while chat streaming or terminal refresh is active", async () => {
    let releaseChat!: () => void;
    const chatGate = new Promise<void>((resolve) => {
      releaseChat = resolve;
    });
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const fake = client(async (_request, options) => {
      await chatGate;
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
      return { text: "Done" };
    });
    const { controller, refresh } = subject(fake, fake, () => refreshGate);

    const submission = controller.submit("Continue");
    await Promise.resolve();
    expect(controller.openNewConversation()).toBe(false);
    releaseChat();
    while (refresh.mock.calls.length === 0) await Promise.resolve();
    expect(controller.openNewConversation()).toBe(false);
    releaseRefresh();
    await submission;
    expect(controller.openNewConversation()).toBe(true);
  });

  it("keeps reset unavailable until every accepted chat cleanup settles", async () => {
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const fake = client(async (_request, options) => {
      deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
      return { text: "Done" };
    });
    const { controller, provider, states, controls, refresh } = subject(
      fake,
      fake,
      () => refreshGate,
    );

    const chatA = controller.submit("Chat A");
    while (refresh.mock.calls.length === 0) await Promise.resolve();
    expect(states.at(-1)?.status).toBe("idle");

    vi.mocked(provider.getClient).mockRejectedValueOnce(new Error("synthetic admission failure"));
    const chatB = controller.submit("Chat B");
    await expect(chatB).rejects.toThrow("synthetic admission failure");

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(controls.at(-1)?.newConversationDisabled).toBe(true);
    expect(controller.openNewConversation()).toBe(false);
    expect(vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession")).toEqual(
      [],
    );

    releaseRefresh();
    await chatA;

    await vi.waitFor(() => expect(controls.at(-1)?.newConversationDisabled).toBe(false));
    expect(controller.openNewConversation()).toBe(true);
    expect(vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession")).toEqual(
      [],
    );
  });

  it("keeps New chat open while a durable retry waits, then confirmation blocks submit and retry", async () => {
    let attempt = 0;
    const fake = client(async (_request, options) => {
      attempt += 1;
      if (attempt === 1) {
        deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial" });
        throw new CoachClientDisconnectedError(1006, "synthetic");
      }
      deliver(options, { type: "final-text", turnId: "turn-2", text: "Recovered" });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 2, result: { text: "Recovered" } });
      return { text: "Recovered" };
    });
    const { controller, states } = subject(fake);
    await controller.submit("Original");
    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    expect(controller.openNewConversation()).toBe(true);
    vi.mocked(fake.call).mockClear();

    await Promise.all([
      controller.submit("Blocked"),
      controller.retryInterrupted(),
      controller.retryQueuedTurn("claim-1"),
      controller.discardRetry(),
    ]);
    expect(fake.call).not.toHaveBeenCalled();

    controller.cancelNewConversation();
    expect(controller.openNewConversation()).toBe(true);
    controller.cancelNewConversation();
    expect(vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession")).toEqual(
      [],
    );
  });

  it.each([
    [true, NEW_CONVERSATION_SUCCESS_COPY],
    [false, NEW_CONVERSATION_MEMORY_WARNING_COPY],
  ] as const)(
    "clears only after reset success when memoryFlushed is %s",
    async (memoryFlushed, announcement) => {
      let settleReset!: (value: { memoryFlushed: boolean }) => void;
      const resetGate = new Promise<{ memoryFlushed: boolean }>((resolve) => {
        settleReset = resolve;
      });
      const fake = client(
        async (_request, options) => {
          deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
          options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
          return { text: "Done" };
        },
        { resetSession: async () => resetGate },
      );
      const { controller, states, refreshSpend } = subject(fake);
      await controller.submit("Original");
      const transcript = states.at(-1)?.messages;
      refreshSpend.mockClear();
      expect(controller.openNewConversation()).toBe(true);

      const first = controller.confirmNewConversation();
      const duplicate = controller.confirmNewConversation();
      expect(duplicate).toBe(first);
      await Promise.resolve();
      expect(
        vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession"),
      ).toEqual([["resetSession", { chatId: "desktop" }]]);
      expect(states.at(-1)?.messages).toEqual(transcript);
      expect(states.at(-1)?.session.resetPhase).toBe("resetting");

      settleReset({ memoryFlushed });
      await first;
      expect(states.at(-1)).toMatchObject({
        status: "idle",
        messages: [],
        activeTurn: null,
        progress: null,
        session: {
          presence: "absent",
          resetPhase: "idle",
          announcement,
        },
      });
      expect(refreshSpend).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    new Error("private reset detail"),
    new CoachClientCallTimeoutError("resetSession", 660_000),
    new CoachClientDisconnectedError(1006, "synthetic"),
    new CoachClientProtocolError(),
  ])("settles a reset that never started after $name without resending it", async (failure) => {
    const fake = client(
      async (_request, options) => {
        deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
        deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
        return { text: "Done" };
      },
      {
        hasSession: async () => ({ hasSession: true }),
        resetSession: async () => Promise.reject(failure),
      },
    );
    const { controller, states } = subject(
      fake,
      fake,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async () => ({
        schemaVersion: 1,
        status: "page",
        turns: [
          {
            turnId: "turn-1",
            completedAt: "1998-08-25T08:00:00.000Z",
            athleteText: "Original",
            coachText: "Done",
          },
        ],
        nextCursor: null,
      }),
    );
    await controller.submit("Original");
    const before = structuredClone(states.at(-1)!);
    expect(controller.openNewConversation()).toBe(true);
    await controller.confirmNewConversation();

    expect(states.at(-1)).toMatchObject({
      status: before.status,
      messages: before.messages,
      session: {
        resetPhase: "idle",
        announcement: NEW_CONVERSATION_NOT_STARTED_COPY,
      },
    });
    expect(controller.openNewConversation()).toBe(true);
    expect(
      vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession"),
    ).toHaveLength(1);
  });

  it("finishes a reset that landed before its reply failed", async () => {
    let turns: Extract<TranscriptPage, { readonly status: "page" }>["turns"] = [
      {
        turnId: "turn-old",
        completedAt: "1998-08-25T08:00:00.000Z",
        athleteText: "Earlier question",
        coachText: "Earlier answer",
      },
    ];
    const clearAttachmentDraft = vi.fn(async () => emptyComposer());
    const fake = client(replies(), {
      resetSession: async () => {
        turns = [];
        throw new CoachClientDisconnectedError(1006, "synthetic");
      },
      clearAttachmentDraft,
    });
    const { controller, states, controls } = subject(
      fake,
      fake,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async () => ({ schemaVersion: 1, status: "page", turns, nextCursor: null }),
    );
    await controller.start();
    expect(states.at(-1)?.messages.map((message) => message.text)).toEqual([
      "Earlier question",
      "Earlier answer",
    ]);
    expect(controller.openNewConversation()).toBe(true);
    await controller.confirmNewConversation();

    expect(states.at(-1)).toMatchObject({
      messages: [],
      session: {
        presence: "absent",
        resetPhase: "idle",
        resetCount: 1,
        announcement: NEW_CONVERSATION_MEMORY_WARNING_COPY,
      },
    });
    expect(controls.at(-1)?.newConversationCheck).toBe("hidden");
    expect(clearAttachmentDraft).toHaveBeenCalledOnce();
    expect(
      vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession"),
    ).toHaveLength(1);
  });

  it("lets Check again finish a landed reset whose draft clear failed", async () => {
    const surface = imageComposer(true);
    let clearFails = true;
    const clearAttachmentDraft = vi.fn(async () => {
      if (clearFails) throw new Error("private attachment clear failure");
      return emptyComposer();
    });
    const fake = client(replies(), {
      composer: async () => surface,
      resetSession: async () => ({ memoryFlushed: true }),
      clearAttachmentDraft,
    });
    const { controller, states, controls } = subject(fake);
    await controller.start();
    await controller.submit("Original");
    const beforeMessages = structuredClone(states.at(-1)?.messages);
    expect(controller.openNewConversation()).toBe(true);

    await controller.confirmNewConversation();

    expect(states.at(-1)).toMatchObject({
      messages: beforeMessages,
      session: {
        presence: "present",
        resetPhase: "uncertain",
        announcement: NEW_CONVERSATION_UNCERTAIN_COPY,
      },
    });
    expect(controls.at(-1)?.attachments?.value).toEqual(surface);
    expect(controls.at(-1)?.newConversationCheck).toBe("ready");
    expect(controller.openNewConversation()).toBe(false);

    clearFails = false;
    await controller.checkNewConversation();

    expect(states.at(-1)).toMatchObject({
      messages: [],
      session: {
        resetPhase: "idle",
        resetCount: 1,
        announcement: NEW_CONVERSATION_MEMORY_WARNING_COPY,
      },
    });
    expect(controls.at(-1)?.attachments?.value).toEqual(emptyComposer());
    expect(controls.at(-1)?.newConversationCheck).toBe("hidden");
    expect(
      vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession"),
    ).toHaveLength(1);
  });

  it("keeps what the athlete sent and typed while uncertain when Check again lands", async () => {
    let checkFails = true;
    let turns: Extract<TranscriptPage, { readonly status: "page" }>["turns"] = [];
    const clearAttachmentDraft = vi.fn(async () => emptyComposer());
    const fake = client(
      async (request, options) => {
        const turnId = request.message === "Original" ? "turn-1" : "turn-2";
        deliver(options, { type: "turn-start", turnId, chatId: "desktop" });
        deliver(options, { type: "final-text", turnId, text: `Reply to ${request.message}` });
        options?.onTerminalEnvelope?.({
          jsonrpc: "2.0",
          id: 1,
          result: { text: `Reply to ${request.message}` },
        });
        turns = [
          ...turns,
          {
            turnId,
            completedAt: "1998-08-25T08:00:00.000Z",
            athleteText: request.message,
            coachText: `Reply to ${request.message}`,
          },
        ];
        return { text: `Reply to ${request.message}` };
      },
      {
        hasSession: async () => {
          if (checkFails) throw new Error("private blocked read");
          return { hasSession: true };
        },
        resetSession: async () => {
          turns = [];
          throw new CoachClientDisconnectedError(1006, "synthetic");
        },
        clearAttachmentDraft,
      },
    );
    const { controller, states, controls } = subject(
      fake,
      fake,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async () => ({ schemaVersion: 1, status: "page", turns, nextCursor: null }),
    );
    await controller.start();
    await controller.submit("Original");
    expect(controller.openNewConversation()).toBe(true);
    await controller.confirmNewConversation();
    expect(states.at(-1)?.session.resetPhase).toBe("uncertain");
    expect(controls.at(-1)?.newConversationCheck).toBe("ready");

    await controller.submit("After the failure");
    controller.saveAttachmentDraftText("Words typed after the failure");
    await vi.waitFor(() => expect(controls.at(-1)?.newConversationCheck).toBe("ready"));
    checkFails = false;
    await controller.checkNewConversation();

    expect(states.at(-1)?.session).toMatchObject({
      resetPhase: "idle",
      resetCount: 0,
      announcement: NEW_CONVERSATION_MEMORY_WARNING_COPY,
    });
    expect(states.at(-1)?.messages.map((message) => message.text)).toEqual([
      "After the failure",
      "Reply to After the failure",
    ]);
    expect(clearAttachmentDraft).not.toHaveBeenCalled();
    expect(
      vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession"),
    ).toHaveLength(1);
  });

  it("reports a reset that never started when history had not loaded yet", async () => {
    const oldTurn = {
      turnId: "turn-old",
      completedAt: "1998-08-25T08:00:00.000Z",
      athleteText: "Earlier question",
      coachText: "Earlier answer",
    };
    let historyFails = true;
    const fake = client(replies(), {
      hasSession: async () => ({ hasSession: true }),
      resetSession: async () => Promise.reject(new Error("private reset detail")),
    });
    const { controller, states } = subject(
      fake,
      fake,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async () => {
        if (historyFails) throw new Error("private history failure");
        return { schemaVersion: 1, status: "page", turns: [oldTurn], nextCursor: null };
      },
    );
    await controller.start();
    expect(controller.openNewConversation()).toBe(true);
    historyFails = false;

    await controller.confirmNewConversation();

    expect(states.at(-1)?.session).toMatchObject({
      resetPhase: "idle",
      resetCount: 0,
      announcement: NEW_CONVERSATION_NOT_STARTED_COPY,
    });
  });

  it("stays uncertain when the newest page no longer reaches what was showing", async () => {
    let page: Extract<TranscriptPage, { readonly status: "page" }> = {
      schemaVersion: 1,
      status: "page",
      turns: [
        {
          turnId: "turn-old",
          completedAt: "1998-08-25T08:00:00.000Z",
          athleteText: "Earlier question",
          coachText: "Earlier answer",
        },
      ],
      nextCursor: null,
    };
    const fake = client(replies(), {
      resetSession: async () => {
        page = {
          schemaVersion: 1,
          status: "page",
          turns: [
            {
              turnId: "turn-newer",
              completedAt: "1998-08-25T09:00:00.000Z",
              athleteText: "Newer question",
              coachText: "Newer answer",
            },
          ],
          nextCursor: "older",
        };
        throw new Error("private reset detail");
      },
    });
    const { controller, states, controls } = subject(
      fake,
      fake,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async () => page,
    );
    await controller.start();
    expect(controller.openNewConversation()).toBe(true);

    await controller.confirmNewConversation();

    expect(states.at(-1)?.session.resetPhase).toBe("uncertain");
    expect(states.at(-1)?.messages.map((message) => message.text)).toEqual([
      "Earlier question",
      "Earlier answer",
    ]);
    expect(controls.at(-1)?.newConversationCheck).toBe("ready");
  });

  it("runs one Check again at a time and ignores its result after dispose", async () => {
    let settleCheck!: (value: { hasSession: boolean }) => void;
    let gateChecks = false;
    const fake = client(replies(), {
      hasSession: async () => {
        if (!gateChecks) throw new Error("private blocked read");
        return new Promise<{ hasSession: boolean }>((resolve) => {
          settleCheck = resolve;
        });
      },
      resetSession: async () => Promise.reject(new Error("private reset detail")),
    });
    const { controller, states, controls } = subject(fake);
    await controller.submit("Original");
    expect(controller.openNewConversation()).toBe(true);
    await controller.confirmNewConversation();
    expect(controls.at(-1)?.newConversationCheck).toBe("ready");
    gateChecks = true;
    vi.mocked(fake.call).mockClear();

    const first = controller.checkNewConversation();
    const second = controller.checkNewConversation();
    await Promise.resolve();

    expect(second).toBe(first);
    expect(controls.at(-1)?.newConversationCheck).toBe("busy");
    expect(controls.at(-1)?.workBlocked).toBe(true);
    expect(
      vi.mocked(fake.call).mock.calls.filter(([method]) => method === "hasSession"),
    ).toHaveLength(1);
    const renders = states.length;
    controller.dispose();
    settleCheck({ hasSession: false });
    await first;

    expect(states).toHaveLength(renders);
    expect(vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession")).toEqual(
      [],
    );
  });

  it("starts a New chat over an unresolved durable retry and never sends the stale message", async () => {
    const fake = client(async (_request, options) => {
      deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial" });
      throw new CoachClientDisconnectedError(1006, "synthetic");
    });
    const { controller, states } = subject(fake);
    await controller.submit("Original");
    expect(states.at(-1)?.retryRequired?.claimId).toBe("claim-1");
    expect(controller.openNewConversation()).toBe(true);

    await controller.confirmNewConversation();
    expect(states.at(-1)).toMatchObject({
      status: "idle",
      messages: [],
      queued: [],
      retryRequired: null,
      session: { resetPhase: "idle" },
    });
    vi.mocked(fake.call).mockClear();
    await Promise.all([controller.retry(), controller.retryQueuedTurn("claim-1")]);

    expect(chatMessages(fake)).toEqual([]);
  });

  it("holds one reset pending while repeated confirm, submit, and retry dispatch no chat", async () => {
    let settleReset!: (value: { memoryFlushed: boolean }) => void;
    const resetGate = new Promise<{ memoryFlushed: boolean }>((resolve) => {
      settleReset = resolve;
    });
    const fake = client(replies(), { resetSession: async () => resetGate });
    const { controller } = subject(fake);
    await controller.submit("Original");
    expect(controller.openNewConversation()).toBe(true);
    vi.mocked(fake.call).mockClear();

    const reset = controller.confirmNewConversation();
    const duplicate = controller.confirmNewConversation();
    await Promise.all([controller.submit("Blocked"), controller.retryInterrupted()]);
    await Promise.resolve();

    expect(duplicate).toBe(reset);
    expect(vi.mocked(fake.call).mock.calls).toEqual([["resetSession", { chatId: "desktop" }]]);
    settleReset({ memoryFlushed: true });
    await reset;
    expect(vi.mocked(fake.call).mock.calls.filter(([method]) => method === "chat")).toEqual([]);
  });

  it("fences late probe and reset settlements after dispose without refreshing spend", async () => {
    let settleProbe!: (value: { hasSession: boolean }) => void;
    let settleReset!: (value: { memoryFlushed: boolean }) => void;
    const probeGate = new Promise<{ hasSession: boolean }>((resolve) => {
      settleProbe = resolve;
    });
    const resetGate = new Promise<{ memoryFlushed: boolean }>((resolve) => {
      settleReset = resolve;
    });
    const fake = client(
      async (_request, options) => {
        deliver(options, { type: "final-text", turnId: "turn-1", text: "Done" });
        options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text: "Done" } });
        return { text: "Done" };
      },
      {
        hasSession: async () => probeGate,
        resetSession: async () => resetGate,
      },
    );
    const { controller, states, controls, refreshSpend } = subject(fake);
    const starting = controller.start();
    await vi.waitFor(() => expect(controls.at(-1)?.decisionLoading).toBe(false));
    await controller.submit("Original");
    expect(controller.openNewConversation()).toBe(true);
    refreshSpend.mockClear();
    const resetting = controller.confirmNewConversation();
    await Promise.resolve();
    const renderCount = states.length;
    controller.dispose();

    settleProbe({ hasSession: true });
    settleReset({ memoryFlushed: true });
    await Promise.all([starting, resetting]);

    expect(states).toHaveLength(renderCount);
    expect(refreshSpend).not.toHaveBeenCalled();
    expect(
      vi.mocked(fake.call).mock.calls.filter(([method]) => method === "hasSession"),
    ).toHaveLength(1);
    expect(
      vi.mocked(fake.call).mock.calls.filter(([method]) => method === "resetSession"),
    ).toHaveLength(1);
  });
});

describe("Plan creation and feedback slash commands", () => {
  const creation: PlanCreationCardModel = {
    creationId: "library-creation",
    version: 1,
    status: "in-progress",
    readiness: "incomplete",
    answeredSummaries: [planLengthSummary(12)],
    openQuestion: goalQuestion("Goal?"),
    draft: null,
    calendarWindow: null,
    draftStale: false,
    pendingCheck: null,
    pendingCommitment: null,
  };

  it("starts Plan Creation with /plan and clears the saved composer without sending to the coach", async () => {
    const start = vi.fn(async (): Promise<PlanCreationStartRpcResult> => ({
      status: "started",
      outcome: "created",
      planCreation: creation,
    }));
    const saveText = vi.fn(async () => emptyComposer());
    const fake = client(replies(), {
      startPlanCreation: start,
      saveAttachmentDraftText: saveText,
    });
    const { controller, controls } = subject(fake);
    await controller.start();

    await expect(controller.submit("/plan")).resolves.toBe(true);

    expect(start).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledWith({ commandId: expect.any(String) });
    expect(saveText).toHaveBeenCalledWith("");
    expect(controls.at(-1)?.planCreation?.value).toEqual(creation);
    expect(chatMessages(fake)).toEqual([]);
    controller.dispose();
  });

  it("resumes a paused Plan question with /plan without starting another creation", async () => {
    const start =
      vi.fn<(request: PlanCreationStartRpcParams) => Promise<PlanCreationStartRpcResult>>();
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: creation }),
      startPlanCreation: start,
    });
    const { controller, controls } = subject(fake);
    await controller.start();
    controller.pausePlanCreation();
    expect(controls.at(-1)?.planCreation?.paused).toBe(true);
    const revision = controls.at(-1)?.planCreation?.focusRevision ?? 0;

    await expect(controller.submit("/plan")).resolves.toBe(true);

    expect(controls.at(-1)?.planCreation).toMatchObject({ value: creation, paused: false });
    expect(controls.at(-1)?.planCreation?.focusRevision).toBeGreaterThan(revision);
    expect(start).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toEqual([]);
    controller.dispose();
  });

  it("ignores /plan during an open question without sending to the coach", async () => {
    const start =
      vi.fn<(request: PlanCreationStartRpcParams) => Promise<PlanCreationStartRpcResult>>();
    const saveText = vi.fn(async () => emptyComposer());
    const fake = client(replies(), {
      listPlanningRequests: async () => ({ deliveries: [], planCreation: creation }),
      startPlanCreation: start,
      saveAttachmentDraftText: saveText,
    });
    const { controller, controls } = subject(fake);
    await controller.start();
    const before = controls.at(-1)?.planCreation;

    await expect(controller.submit("/plan")).resolves.toBe(false);

    expect(controls.at(-1)?.planCreation).toEqual(before);
    expect(start).not.toHaveBeenCalled();
    expect(saveText).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toEqual([]);
    controller.dispose();
  });

  function opensPlanCreation(
    open: () => void,
  ): (
    request: { chatId: string; message: string },
    options: CoachClientCallOptions<"chat"> | undefined,
  ) => Promise<{ text: string }> {
    return async (_request, options) => {
      open();
      const text = "Plan creation is open, and its first question is waiting.";
      deliver(options, { type: "plan-creation-opened", turnId: "turn-1" });
      deliver(options, { type: "final-text", turnId: "turn-1", text });
      options?.onTerminalEnvelope?.({ jsonrpc: "2.0", id: 1, result: { text } });
      return { text };
    };
  }

  it("shows the Plan creation the coach opened from plain words, without starting another", async () => {
    let unfinished: PlanCreationCardModel | null = null;
    const start =
      vi.fn<(request: PlanCreationStartRpcParams) => Promise<PlanCreationStartRpcResult>>();
    const fake = client(
      opensPlanCreation(() => {
        unfinished = creation;
      }),
      {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: unfinished }),
        startPlanCreation: start,
      },
    );
    const { controller, controls } = subject(fake);
    await controller.start();
    expect(controls.at(-1)?.planCreation?.value ?? null).toBeNull();

    await controller.submit("Can you make me a plan for a hilly 100 km ride?");

    await vi.waitFor(() =>
      expect(controls.at(-1)?.planCreation).toMatchObject({ value: creation, paused: false }),
    );
    expect(start).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toEqual(["Can you make me a plan for a hilly 100 km ride?"]);
    controller.dispose();
  });

  it("brings a paused Plan question back when the coach opens Plan creation from plain words", async () => {
    const start =
      vi.fn<(request: PlanCreationStartRpcParams) => Promise<PlanCreationStartRpcResult>>();
    const fake = client(
      opensPlanCreation(() => undefined),
      {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: creation }),
        startPlanCreation: start,
      },
    );
    const { controller, controls } = subject(fake);
    await controller.start();
    controller.pausePlanCreation();
    expect(controls.at(-1)?.planCreation?.paused).toBe(true);

    await controller.submit("Let's build a new plan");

    await vi.waitFor(() =>
      expect(controls.at(-1)?.planCreation).toMatchObject({ value: creation, paused: false }),
    );
    expect(start).not.toHaveBeenCalled();
    controller.dispose();
  });

  it("opens Plan creation for the Calendar button even before Chat finished loading it", async () => {
    let releaseLoad = (): void => undefined;
    const loaded = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    const start = vi.fn(async (): Promise<PlanCreationStartRpcResult> => ({
      status: "started",
      outcome: "created",
      planCreation: creation,
    }));
    const fake = client(replies(), {
      listPlanningRequests: async () => {
        await loaded;
        return { deliveries: [], planCreation: null };
      },
      startPlanCreation: start,
    });
    const { controller, controls } = subject(fake);
    const starting = controller.start();
    const opening = controller.openPlanCreation();
    releaseLoad();
    await starting;

    await expect(opening).resolves.toBe(true);

    expect(start).toHaveBeenCalledOnce();
    expect(controls.at(-1)?.planCreation).toMatchObject({ value: creation, paused: false });
    expect(chatMessages(fake)).toEqual([]);
    controller.dispose();
  });

  it("sends /feedback to the mailbox without calling the coach", async () => {
    const mailbox = vi.fn(async () => ({ ok: true as const }));
    const request = vi.fn(async () => ({ status: 204 }));
    vi.stubGlobal("fetch", request);
    const fake = client(replies());
    const { controller, states } = subject(
      fake,
      fake,
      async () => {},
      async () => {},
      () => true,
      true,
      { schemaVersion: 1, revision: 0, items: [] },
      mailbox,
    );
    await controller.start();

    await expect(controller.submit("/feedback the watts look high")).resolves.toBe(true);

    expect(mailbox.mock.calls).toEqual([["the watts look high"]]);
    expect(request).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toEqual([]);
    expect(
      vi.mocked(fake.call).mock.calls.filter(([method]) => method === "enqueueChatMessage"),
    ).toEqual([]);
    expect(states.at(-1)?.session.announcement).toBe(FEEDBACK_SENT_COPY);
    vi.unstubAllGlobals();
    controller.dispose();
  });

  it("keeps an empty or overlong /feedback draft and does not POST", async () => {
    const mailbox = vi.fn(async () => ({ ok: true as const }));
    const request = vi.fn(async () => ({ status: 204 }));
    vi.stubGlobal("fetch", request);
    const fake = client(replies());
    const { controller, states } = subject(
      fake,
      fake,
      async () => {},
      async () => {},
      () => true,
      true,
      { schemaVersion: 1, revision: 0, items: [] },
      mailbox,
    );
    await controller.start();

    await expect(controller.submit("/feedback")).resolves.toBe(false);
    expect(states.at(-1)?.session.announcement).toBe(FEEDBACK_USAGE_COPY);
    await expect(controller.submit(`/feedback ${"x".repeat(4001)}`)).resolves.toBe(false);
    expect(states.at(-1)?.session.announcement).toBe(FEEDBACK_TOO_LONG_COPY);
    expect(mailbox).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toEqual([]);
    vi.unstubAllGlobals();
    controller.dispose();
  });

  it("keeps /feedback text when the mailbox is unavailable", async () => {
    const mailbox = vi.fn(async () => {
      throw new Error("offline");
    });
    const request = vi.fn(async () => ({ status: 204 }));
    vi.stubGlobal("fetch", request);
    const fake = client(replies());
    const { controller, states } = subject(
      fake,
      fake,
      async () => {},
      async () => {},
      () => true,
      true,
      { schemaVersion: 1, revision: 0, items: [] },
      mailbox,
    );
    await controller.start();

    await expect(controller.submit("/feedback the watts look high")).resolves.toBe(false);

    expect(mailbox.mock.calls).toEqual([["the watts look high"]]);
    expect(request).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toEqual([]);
    expect(states.at(-1)?.session.announcement).toBe(FEEDBACK_FAILED_COPY);
    vi.unstubAllGlobals();
    controller.dispose();
  });

  it("keeps /feedback text when the desktop mailbox bridge is missing", async () => {
    const request = vi.fn(async () => ({ status: 204 }));
    vi.stubGlobal("fetch", request);
    const fake = client(replies());
    const { controller, states } = subject(fake);
    await controller.start();

    await expect(controller.submit("/feedback the watts look high")).resolves.toBe(false);

    expect(request).not.toHaveBeenCalled();
    expect(chatMessages(fake)).toEqual([]);
    expect(states.at(-1)?.session.announcement).toBe(FEEDBACK_FAILED_COPY);
    vi.unstubAllGlobals();
    controller.dispose();
  });
});

describe("typed Plan creation answer checks", () => {
  const submissions = [
    { field: "commitments", text: "Wednesday at most 45 minutes" },
    { field: "success", text: "Finish the ride feeling strong" },
    { field: "event", text: "Highland Tour", date: "1998-10-18" },
  ] satisfies PlanCreationCheckSubmission[];

  it.each(submissions)(
    "retains $field text through busy, error, retry, edit and cancellation",
    async (submission) => {
      const busy = PlanCreationPendingCheckSchema.parse({
        schemaVersion: 1,
        checkId: "check-creation-test",
        commandId: "command-creation-test",
        sourceVersion: 1,
        attempt: 1,
        submission,
        state: "busy",
      });
      const card: PlanCreationCardModel = {
        creationId: "01J00000000000000000000000",
        version: 1,
        status: "in-progress",
        readiness: "incomplete",
        answeredSummaries: [],
        openQuestion: goalQuestion("What are you preparing for?"),
        draft: null,
        draftStale: false,
        calendarWindow: null,
        pendingCommitment: null,
        pendingCheck: null,
      };
      let release = () => {};
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      const failed = PlanCreationPendingCheckSchema.parse({
        ...busy,
        state: "error",
        message: "The coach could not respond. Try again.",
      });
      const ready = PlanCreationPendingCheckSchema.parse({
        ...busy,
        state: "ready",
        result: {
          outcome: "ask",
          title: "Tell me a little more",
          body: "Add the missing detail to continue.",
          value: null,
        },
      });
      const answerPlanCreation = vi.fn(
        async (request: PlanCreationAnswerRpcParams): Promise<PlanCreationAnswerRpcResult> => {
          if (request.answer.kind === "check-submit") {
            await wait;
            return { status: "answered", planCreation: { ...card, pendingCheck: failed } };
          }
          return {
            status: "answered",
            planCreation: {
              ...card,
              pendingCheck:
                request.answer.kind === "check-action" && request.answer.action === "retry"
                  ? ready
                  : null,
            },
          };
        },
      );
      const fake = client(replies(), {
        listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
        answerProgress: (options) =>
          options?.onEvent?.({
            type: "answer-check",
            planCreation: { ...card, pendingCheck: busy },
          }),
        answerPlanCreation,
      });
      const { controller, controls } = subject(fake);
      await controller.start();
      const submitting = controller.answerPlanCreation({ kind: "check-submit", submission });
      await vi.waitFor(() =>
        expect(controls.at(-1)?.planCreation?.value?.pendingCheck?.state).toBe("busy"),
      );
      expect(controls.at(-1)?.planCreation?.value?.answeredSummaries).toEqual([]);
      await expect(controller.submit("A competing message")).resolves.toBe(false);
      release();
      await submitting;
      expect(controls.at(-1)?.planCreation?.value?.pendingCheck).toEqual(failed);
      await controller.answerPlanCreation({
        kind: "check-action",
        checkId: busy.checkId,
        action: "retry",
      });
      expect(controls.at(-1)?.planCreation?.value?.pendingCheck).toEqual(ready);
      const answerKey = submission.field === "event" ? "goal" : submission.field;
      controller.editPlanCreation(answerKey);
      expect(controls.at(-1)?.planCreation?.editingKey).toBe(answerKey);
      expect(controls.at(-1)?.planCreation?.value?.pendingCheck?.submission).toEqual(submission);
      controller.cancelPlanCreationEdit();
      expect(controls.at(-1)?.planCreation?.editingKey).toBeNull();
      await controller.answerPlanCreation({
        kind: "check-action",
        checkId: busy.checkId,
        action: "cancel",
      });
      expect(controls.at(-1)?.planCreation?.value?.pendingCheck).toBeNull();
      expect(answerPlanCreation.mock.calls.map(([request]) => request.answer)).toEqual([
        { kind: "check-submit", submission },
        { kind: "check-action", checkId: busy.checkId, action: "retry" },
        { kind: "check-action", checkId: busy.checkId, action: "cancel" },
      ]);
      controller.dispose();
    },
  );

  it.each(submissions)(
    "confirms a restored $field check before allowing the next message",
    async (submission) => {
      const check = PlanCreationPendingCheckSchema.parse({
        schemaVersion: 1,
        checkId: "check-restored-test",
        commandId: "command-restored-test",
        sourceVersion: 1,
        attempt: 1,
        submission,
        state: "ready",
        result: {
          outcome: "understood",
          title: "Review your answer",
          body: "Confirm the answer to continue.",
          value:
            submission.field === "commitments"
              ? [{ kind: "weekday-duration", day: 3, minutes: 45 }]
              : submission.field === "success"
                ? submission.text
                : { name: submission.text, date: submission.date },
        },
      });
      const card: PlanCreationCardModel = {
        creationId: "01J00000000000000000000000",
        version: 1,
        status: "in-progress",
        readiness: "ready",
        answeredSummaries: [],
        openQuestion: null,
        draft: null,
        draftStale: false,
        calendarWindow: null,
        pendingCommitment: null,
        pendingCheck: check,
      };
      const answerPlanCreation = vi.fn(async (): Promise<PlanCreationAnswerRpcResult> => ({
        status: "answered",
        planCreation: { ...card, version: 2, pendingCheck: null },
      }));
      const { controller, controls } = subject(
        client(replies(), {
          listPlanningRequests: async () => ({ deliveries: [], planCreation: card }),
          answerPlanCreation,
        }),
      );
      await controller.start();
      await expect(controller.submit("Wait for confirmation")).resolves.toBe(false);
      await controller.answerPlanCreation({
        kind: "check-action",
        checkId: check.checkId,
        action: "confirm",
      });
      expect(answerPlanCreation).toHaveBeenCalledWith(
        expect.objectContaining({
          answer: { kind: "check-action", checkId: check.checkId, action: "confirm" },
        }),
      );
      expect(controls.at(-1)?.planCreation?.value?.pendingCheck).toBeNull();
      expect(controls.at(-1)?.planCreation?.focusRequest?.target).toBe("composer");
      await expect(controller.submit("Now continue")).resolves.toBe(true);
      controller.dispose();
    },
  );
});

const FIRST_STOP_ANSWERS = [
  {
    outcome: "request failed",
    answer: async (): Promise<{ stopped: boolean }> => {
      throw new CoachRpcRemoteError(-32000, "Stop failed", null);
    },
  },
  { outcome: "was refused", answer: async () => ({ stopped: false }) },
];

describe("chat draft reconnect and stop retry", () => {
  it.each(FIRST_STOP_ANSWERS)("sends Stop again after a stop $outcome", async ({ answer }) => {
    let firstOptions: CoachClientCallOptions<"chat"> | undefined;
    let finishFirst!: (value: { text: string }) => void;
    const firstResult = new Promise<{ text: string }>((resolve) => {
      finishFirst = resolve;
    });
    let stopAttempts = 0;
    const fake = client(
      async (_request, options) => {
        firstOptions = options;
        deliver(options, { type: "turn-start", turnId: "turn-1", chatId: "desktop" });
        deliver(options, { type: "text_delta", turnId: "turn-1", delta: "Partial response" });
        return firstResult;
      },
      {
        stopChat: async () => {
          stopAttempts += 1;
          if (stopAttempts === 1) return answer();
          deliver(firstOptions, {
            type: "interrupted",
            turnId: "turn-1",
            chatId: "desktop",
            text: "Partial response",
          });
          firstOptions?.onTerminalEnvelope?.({
            jsonrpc: "2.0",
            id: 1,
            result: { text: "Partial response" },
          });
          finishFirst({ text: "Partial response" });
          return { stopped: true };
        },
      },
    );
    const { controller, states } = subject(fake);

    const submission = controller.submit("Stop this");
    await vi.waitFor(() => expect(states.at(-1)?.messages.at(-1)?.text).toBe("Partial response"));
    controller.stop();
    await vi.waitFor(() => expect(stopAttempts).toBe(1));
    await settleTimers();
    expect(states.at(-1)?.status).toBe("streaming");
    controller.stop();

    await vi.waitFor(() =>
      expect(stopAttempts, "the second Stop press never reaches the coach").toBe(2),
    );
    await submission;
    expect(states.at(-1)?.messages.at(-1)).toMatchObject({ delivery: "interrupted" });
  });

  it("saves a draft again when a new connection opens after its save failed, then clears the error", async () => {
    let attempt = 0;
    const saveText = vi.fn(async (_text: string) => {
      attempt += 1;
      if (attempt === 1) throw new CoachClientDisconnectedError(1006, "");
      return emptyComposer();
    });
    const fake = client(replies(), { saveAttachmentDraftText: saveText });
    const { controller, controls, openConnection } = subject(fake);

    controller.saveAttachmentDraftText("Unsaved question");
    await vi.waitFor(() =>
      expect(controls.at(-1)?.attachments).toMatchObject({
        draftError: CHAT_DRAFT_SAVE_FAILURE_COPY,
      }),
    );

    openConnection();

    await vi.waitFor(() => {
      expect(saveText).toHaveBeenCalledTimes(2);
      expect(controls.at(-1)?.attachments).toMatchObject({ draftError: null });
    });
    expect(saveText).toHaveBeenLastCalledWith("Unsaved question");
  });

  it("keeps the error and asks again on the next connection when the saved-again draft also fails", async () => {
    let attempt = 0;
    const saveText = vi.fn(async (_text: string) => {
      attempt += 1;
      if (attempt < 3) throw new CoachClientDisconnectedError(1006, "");
      return emptyComposer();
    });
    const fake = client(replies(), { saveAttachmentDraftText: saveText });
    const { controller, controls, openConnection } = subject(fake);

    controller.saveAttachmentDraftText("Unsaved question");
    await vi.waitFor(() => expect(saveText).toHaveBeenCalledTimes(1));
    openConnection();
    await vi.waitFor(() => expect(saveText).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(controls.at(-1)?.attachments).toMatchObject({
        draftError: CHAT_DRAFT_SAVE_FAILURE_COPY,
      }),
    );

    openConnection();

    await vi.waitFor(() => {
      expect(saveText).toHaveBeenCalledTimes(3);
      expect(controls.at(-1)?.attachments).toMatchObject({ draftError: null });
    });
    expect(saveText.mock.calls.map(([text]) => text)).toEqual([
      "Unsaved question",
      "Unsaved question",
      "Unsaved question",
    ]);
  });

  it("does not save on a new connection when nothing failed, or when a newer draft save started after the failure", async () => {
    let failNext = false;
    let releaseNewer!: () => void;
    const newerHeld = new Promise<void>((resolve) => {
      releaseNewer = resolve;
    });
    const saveText = vi.fn(async (text: string) => {
      if (failNext) {
        failNext = false;
        throw new CoachClientDisconnectedError(1006, "");
      }
      if (text === "Newer text") await newerHeld;
      return emptyComposer();
    });
    const fake = client(replies(), { saveAttachmentDraftText: saveText });
    const { controller, controls, openConnection } = subject(fake);

    controller.saveAttachmentDraftText("Saved text");
    await vi.waitFor(() => expect(saveText).toHaveBeenCalledTimes(1));
    openConnection();
    await settleTimers();
    expect(saveText).toHaveBeenCalledTimes(1);

    failNext = true;
    controller.saveAttachmentDraftText("Failed text");
    await vi.waitFor(() =>
      expect(controls.at(-1)?.attachments).toMatchObject({
        draftError: CHAT_DRAFT_SAVE_FAILURE_COPY,
      }),
    );
    controller.saveAttachmentDraftText("Newer text");
    await vi.waitFor(() => expect(saveText).toHaveBeenCalledTimes(3));
    openConnection();
    releaseNewer();

    await vi.waitFor(() =>
      expect(controls.at(-1)?.attachments).toMatchObject({ draftError: null }),
    );
    expect(saveText.mock.calls.map(([text]) => text)).toEqual([
      "Saved text",
      "Failed text",
      "Newer text",
    ]);
  });

  it("stops following new connections once disposed", async () => {
    const saveText = vi.fn(async (_text: string) => {
      throw new CoachClientDisconnectedError(1006, "");
    });
    const fake = client(replies(), { saveAttachmentDraftText: saveText });
    const { controller, openListeners } = subject(fake);
    controller.saveAttachmentDraftText("Unsaved question");
    await vi.waitFor(() => expect(saveText).toHaveBeenCalledTimes(1));
    const [listener] = [...openListeners];

    controller.dispose();
    listener?.();
    await settleTimers();

    expect(openListeners.size).toBe(0);
    expect(saveText).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed draft save once that message is sent, so a new connection does not put it back", async () => {
    let attempt = 0;
    const saveText = vi.fn(async (_text: string) => {
      attempt += 1;
      if (attempt === 1) {
        throw new CoachClientCallTimeoutError("saveChatAttachmentDraftText", 30_000);
      }
      return emptyComposer();
    });
    const fake = client(replies(), { saveAttachmentDraftText: saveText });
    const { controller, controls, openConnection } = subject(fake);
    controller.saveAttachmentDraftText("Sent question");
    await vi.waitFor(() =>
      expect(controls.at(-1)?.attachments).toMatchObject({
        draftError: CHAT_DRAFT_SAVE_FAILURE_COPY,
      }),
    );

    await controller.submit("Sent question");
    openConnection();
    await settleTimers();

    expect(saveText).toHaveBeenCalledTimes(1);
    expect(controls.at(-1)?.attachments).toMatchObject({ draftError: null });
  });

  it("forgets a failed draft save when a new conversation clears the draft", async () => {
    const saveText = vi.fn(async (_text: string) => {
      throw new CoachClientDisconnectedError(1006, "");
    });
    const fake = client(replies(), {
      saveAttachmentDraftText: saveText,
      resetSession: async () => ({ memoryFlushed: true }),
    });
    const { controller, controls, openConnection } = subject(fake);
    await controller.start();
    await controller.submit("Earlier question");
    controller.saveAttachmentDraftText("Old question");
    await vi.waitFor(() =>
      expect(controls.at(-1)?.attachments).toMatchObject({
        draftError: CHAT_DRAFT_SAVE_FAILURE_COPY,
      }),
    );

    expect(controller.openNewConversation()).toBe(true);
    await controller.confirmNewConversation();
    openConnection();
    await settleTimers();

    expect(saveText).toHaveBeenCalledTimes(1);
    expect(controls.at(-1)?.attachments).toMatchObject({ draftError: null });
  });

  it("does not retry a failed draft save when a new connection opens mid-submit", async () => {
    let failDraft = true;
    const saveText = vi.fn(async (_text: string) => {
      if (failDraft) {
        failDraft = false;
        throw new CoachClientDisconnectedError(1006, "");
      }
      return emptyComposer();
    });
    const fake = client(replies(), { saveAttachmentDraftText: saveText });
    const { controller, provider, controls, openConnection } = subject(fake);
    controller.saveAttachmentDraftText("Sent while reconnecting");
    await vi.waitFor(() =>
      expect(controls.at(-1)?.attachments).toMatchObject({
        draftError: CHAT_DRAFT_SAVE_FAILURE_COPY,
      }),
    );

    vi.mocked(provider.getClient).mockImplementationOnce(async () => {
      queueMicrotask(openConnection);
      return fake;
    });
    await controller.submit("Sent while reconnecting");
    await settleTimers();
    openConnection();
    await settleTimers();

    expect(saveText).toHaveBeenCalledTimes(1);
    expect(controls.at(-1)?.attachments).toMatchObject({ draftError: null });
  });

  it("clears the server draft when /plan opens a new connection after a failed draft save", async () => {
    let failDraft = true;
    const saveText = vi.fn(async (text: string) => {
      if (failDraft) {
        failDraft = false;
        throw new CoachClientDisconnectedError(1006, "");
      }
      return {
        ...emptyComposer(),
        draft:
          text.length === 0
            ? null
            : {
                schemaVersion: 1 as const,
                chatId: "desktop",
                text,
                state: "active" as const,
                updatedAt: "1998-08-26T08:00:00.000Z",
                attachments: [],
              },
      };
    });
    const card: PlanCreationCardModel = {
      creationId: "01J00000000000000000000001",
      version: 1,
      status: "in-progress",
      readiness: "incomplete",
      answeredSummaries: [],
      openQuestion: null,
      draft: null,
      calendarWindow: null,
      draftStale: false,
      pendingCheck: null,
      pendingCommitment: null,
    };
    const fake = client(replies(), {
      saveAttachmentDraftText: saveText,
      startPlanCreation: async () => ({
        status: "started",
        outcome: "created",
        planCreation: card,
      }),
    });
    const { controller, provider, controls, openConnection } = subject(fake);
    await controller.start();
    controller.saveAttachmentDraftText("/plan");
    await vi.waitFor(() =>
      expect(controls.at(-1)?.attachments).toMatchObject({
        draftError: CHAT_DRAFT_SAVE_FAILURE_COPY,
      }),
    );

    vi.mocked(provider.getClient).mockImplementationOnce(async () => {
      queueMicrotask(openConnection);
      return fake;
    });
    await expect(controller.submit("/plan")).resolves.toBe(true);
    await settleTimers();

    expect(saveText.mock.calls.map(([text]) => text)).toEqual(["/plan", ""]);
    expect(controls.at(-1)?.attachments).toMatchObject({ draftError: null });
  });

  it("does not retry a pre-reset failed draft while a New Conversation check is uncertain", async () => {
    let checkFails = false;
    const clearAttachmentDraft = vi.fn(async () => emptyComposer());
    const saveText = vi.fn(async (_text: string) => {
      throw new CoachClientDisconnectedError(1006, "");
    });
    const fake = client(replies(), {
      saveAttachmentDraftText: saveText,
      clearAttachmentDraft,
      resetSession: async () => {
        checkFails = true;
        throw new CoachClientDisconnectedError(1006, "");
      },
      hasSession: async () => {
        if (checkFails) throw new CoachClientDisconnectedError(1006, "");
        return { hasSession: false };
      },
    });
    const { controller, states, controls, openConnection } = subject(fake);
    await controller.start();
    await controller.submit("Earlier question");
    controller.saveAttachmentDraftText("Pre-reset draft");
    await vi.waitFor(() =>
      expect(controls.at(-1)?.attachments).toMatchObject({
        draftError: CHAT_DRAFT_SAVE_FAILURE_COPY,
      }),
    );

    expect(controller.openNewConversation()).toBe(true);
    await controller.confirmNewConversation();
    await vi.waitFor(() => expect(states.at(-1)?.session.resetPhase).toBe("uncertain"));

    openConnection();
    await settleTimers();
    expect(saveText).toHaveBeenCalledTimes(1);

    checkFails = false;
    await controller.checkNewConversation();
    expect(states.at(-1)?.session.resetPhase).toBe("idle");
    expect(clearAttachmentDraft).toHaveBeenCalledTimes(1);
    controller.dispose();
  });
});
