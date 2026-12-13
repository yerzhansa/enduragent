import type {
  ChatQueueRunResult,
  ChatQueueSnapshot,
  CoachDecisionReadModel,
  CoachEngine,
  PlanIntakePatch,
  QueuedChatMessage,
  TurnEvent,
} from "@enduragent/coach-contract";
import type { CoachAgent, DeferredPlanTurn } from "./agent/coach-agent.js";
import { createChatQueueHolds, type TurnRun } from "./chat-queue-hold.js";
import type {
  ChatAttachmentActivitySummary,
  ChatSenderPort,
  ClaimedTurn,
  EngineHostPorts,
} from "./host-ports.js";

interface QueueEventChannel {
  readonly events: TurnEvent[];
  readonly subscribers: Set<(event: TurnEvent) => void>;
}

interface QueueRun extends QueueEventChannel {
  readonly task: Promise<ChatQueueRunResult>;
}

interface QueueRetryRun extends QueueRun {
  readonly claimId: string;
}

type QueueOperations = Pick<
  CoachEngine,
  | "enqueueChatMessage"
  | "getChatQueue"
  | "removeQueuedChatMessage"
  | "resumeChatQueue"
  | "runQueuedCommand"
  | "retryQueuedTurn"
  | "discardQueuedTurn"
>;

const newTurnRun = (): TurnRun => ({ interrupted: false, accepted: false, failedKind: undefined });

export function createChatQueueRunner(
  ports: EngineHostPorts,
  agent: CoachAgent,
  onDeferredPlanTurn: (turn: DeferredPlanTurn) => void,
) {
  const sender = ports.chatSender;
  const queueRuns = new Map<string, QueueRun>();
  const queueRetryRuns = new Map<string, QueueRetryRun>();
  const queueAuthorities = new Map<string, Promise<void>>();
  const withQueueAuthority = async <T>(chatId: string, work: () => Promise<T>): Promise<T> => {
    const previous = queueAuthorities.get(chatId) ?? Promise.resolve();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(
      () => gate,
      () => gate,
    );
    queueAuthorities.set(chatId, tail);
    await Promise.allSettled([previous]);
    try {
      return await work();
    } finally {
      release?.();
      if (queueAuthorities.get(chatId) === tail) queueAuthorities.delete(chatId);
    }
  };
  const queuePort = <K extends keyof EngineHostPorts["chatStore"]>(
    name: K,
  ): NonNullable<EngineHostPorts["chatStore"][K]> => {
    const operation = ports.chatStore[name];
    if (typeof operation !== "function")
      throw new Error("Durable chat queue storage is unavailable.");
    return operation as NonNullable<EngineHostPorts["chatStore"][K]>;
  };
  const holds = createChatQueueHolds(ports);
  const recordSent = (chatId: string, claimId: string): void => {
    try {
      const count = ports.chatStore.markChatQueueSent?.(chatId, claimId) ?? 0;
      if (count > 0) ports.usage.messagesSent?.(count);
    } catch (error) {
      ports.logger.warn("chat_queue_message_sent_failed", error);
    }
  };
  const snapshot = async (chatId: string): Promise<ChatQueueSnapshot> => {
    const completedClaim = ports.chatStore.getCompletedChatQueueClaim?.(chatId);
    if (completedClaim !== undefined && completedClaim !== null) {
      if (sender?.chatId === chatId) await sender.turnStored(completedClaim.turnId);
      await ports.chatAttachments?.completeQueuedTurn({
        chatId,
        messageIds: completedClaim.messageIds,
      });
    }
    return holds.reconcile(chatId, queuePort("reconcileChatQueue").call(ports.chatStore, chatId));
  };
  const activityContext = (
    activities: readonly ChatAttachmentActivitySummary[],
  ): string | undefined =>
    activities.length === 0
      ? undefined
      : [
          "Canonical Training activities imported for this athlete turn.",
          "Use only these normalized local fields; raw attachment bytes were not provided.",
          JSON.stringify(activities),
        ].join("\n");
  const deliverQueueEvent = (subscriber: (event: TurnEvent) => void, event: TurnEvent): void => {
    try {
      subscriber(event);
    } catch (error) {
      ports.logger.warn("chat_queue_event_consumer_failed", error);
    }
  };
  const subscribeQueueRun = (
    channel: QueueEventChannel,
    onEvent: ((event: TurnEvent) => void) | undefined,
  ): void => {
    if (onEvent === undefined) return;
    if (channel.subscribers.has(onEvent)) return;
    for (const event of channel.events) {
      deliverQueueEvent(onEvent, event);
    }
    channel.subscribers.add(onEvent);
  };
  const publishQueueRun = (channel: QueueEventChannel, event: TurnEvent): void => {
    channel.events.push(event);
    for (const subscriber of Array.from(channel.subscribers)) {
      deliverQueueEvent(subscriber, event);
    }
  };
  const answer = async (
    chatId: string,
    turn: ClaimedTurn,
    run: TurnRun,
    publish: (event: TurnEvent) => void,
  ) => {
    const { messages } = turn;
    const capabilities = messages.some((item) => item.attachmentIds.length > 0)
      ? await ports.attachmentCapabilities?.resolve()
      : undefined;
    const prepared = await ports.chatAttachments?.prepareQueuedTurn({
      chatId,
      messages: messages.map(({ messageId, attachmentIds }) => ({ messageId, attachmentIds })),
      ...(capabilities === undefined ? {} : { capabilities }),
    });
    const attachmentContext = [
      prepared === undefined ? undefined : activityContext(prepared.activities),
      prepared?.attachmentContext,
    ]
      .filter((value): value is string => value !== undefined && value.length > 0)
      .join("\n\n");
    let decision: CoachDecisionReadModel | undefined;
    let planIntakePatch: PlanIntakePatch | undefined;
    const text = await agent.chat(
      chatId,
      messages.map((item) => item.text).join("\n\n"),
      {
        languageDetectionText: messages.at(-1)?.text ?? "",
        resumesTurn: turn.started !== "new",
        refusedBefore: turn.started === "after-refusal",
        ...(turn.isOption ? { athleteText: "" } : {}),
        ...(attachmentContext.length === 0 ? {} : { attachmentContext }),
        ...(prepared?.nativeMedia === undefined ? {} : { nativeMedia: prepared.nativeMedia }),
        ...(prepared?.untrustedAttachmentText === undefined
          ? {}
          : { untrustedAttachmentText: prepared.untrustedAttachmentText }),
        ...(prepared?.attachments === undefined || prepared.attachments.length === 0
          ? {}
          : { attachments: prepared.attachments }),
      },
      (event) => {
        if (event.type === "interrupted") run.interrupted = true;
        if (event.type === "error") run.failedKind = event.kind;
        publish(event);
        if (
          !run.accepted &&
          event.type !== "turn-start" &&
          event.type !== "error" &&
          event.type !== "interrupted"
        ) {
          run.accepted = true;
          if (!turn.isOption) recordSent(chatId, turn.claimId);
        }
      },
      (requested) => {
        decision = requested;
      },
      turn.turnId,
      (patch) => {
        planIntakePatch = patch;
      },
      onDeferredPlanTurn,
    );
    return {
      text,
      ...(decision === undefined ? {} : { decision }),
      ...(planIntakePatch === undefined ? {} : { planIntakePatch }),
    };
  };
  const runClaimed = async (
    { chatId, claimed, refused }: ChatSenderPort,
    onEvent: ((event: TurnEvent) => void) | undefined,
  ): Promise<ChatQueueRunResult> => {
    const turn = claimed();
    if (turn === null) return { snapshot: await snapshot(chatId) };
    const run = newTurnRun();
    try {
      const response = await answer(chatId, turn, run, (event) => onEvent?.(event));
      return { snapshot: await snapshot(chatId), response };
    } catch (error) {
      const hold = holds.refusal(run);
      if (hold === null) await snapshot(chatId);
      else refused(turn.claimId, hold);
      throw error;
    }
  };
  const runQueue = (
    chatId: string,
    mode: "resume" | "command" | "retry",
    exactId: string | undefined,
    onEvent: ((event: TurnEvent) => void) | undefined,
    retryRunOverride?: QueueRetryRun,
    recheckHeldAi = false,
  ): Promise<ChatQueueRunResult> => {
    const active = queueRuns.get(chatId);
    if (active !== undefined) {
      if (mode !== "retry" || exactId === undefined) {
        subscribeQueueRun(active, onEvent);
        return active.task;
      }
      const existing = queueRetryRuns.get(chatId);
      if (existing?.claimId === exactId) {
        subscribeQueueRun(existing, onEvent);
        return existing.task;
      }
      if (existing !== undefined) return snapshot(chatId).then((value) => ({ snapshot: value }));
      const events: TurnEvent[] = [];
      const subscribers = new Set<(event: TurnEvent) => void>();
      if (onEvent !== undefined) subscribers.add(onEvent);
      let retryRun: QueueRetryRun | undefined;
      const task = (async (): Promise<ChatQueueRunResult> => {
        const before = await snapshot(chatId);
        const recovery = before.retryRequired;
        if (recovery === undefined || recovery.claimId !== exactId) return { snapshot: before };
        agent.stopChat(chatId, recovery.turnId);
        await Promise.allSettled([active.task]);
        if (queueRuns.get(chatId) === active) queueRuns.delete(chatId);
        if (queueRetryRuns.get(chatId) === retryRun) queueRetryRuns.delete(chatId);
        return runQueue(chatId, "retry", exactId, undefined, retryRun);
      })();
      retryRun = { claimId: exactId, task, events, subscribers };
      queueRetryRuns.set(chatId, retryRun);
      const release = (): void => {
        if (queueRetryRuns.get(chatId)?.task === task) queueRetryRuns.delete(chatId);
      };
      void task.then(release, release);
      return task;
    }
    const events = retryRunOverride?.events ?? [];
    const subscribers = retryRunOverride?.subscribers ?? new Set<(event: TurnEvent) => void>();
    if (onEvent !== undefined && retryRunOverride === undefined) {
      subscribers.add(onEvent);
    }
    const channel: QueueEventChannel = { events, subscribers };
    const task = withQueueAuthority(chatId, async (): Promise<ChatQueueRunResult> => {
      const admission = holds.beforeClaim(chatId, await snapshot(chatId), recheckHeldAi);
      if (admission.refusal !== undefined) return admission;
      const before = admission.snapshot;
      const pendingDecision = await ports.coachDecisions?.getDecision(chatId);
      if (
        pendingDecision?.status === "unanswered" ||
        (pendingDecision?.status === "answered" &&
          pendingDecision.continuation.status === "pending")
      ) {
        return { snapshot: before };
      }
      let claimId: string;
      let turnId: string;
      let selected: readonly QueuedChatMessage[];
      if (mode === "retry") {
        const recovery = before.retryRequired;
        if (recovery === undefined || recovery.claimId !== exactId) return { snapshot: before };
        claimId = recovery.claimId;
        turnId = recovery.turnId;
        selected = before.items.slice(0, recovery.queuedMessageIds.length);
        queuePort("retryChatQueueClaim").call(ports.chatStore, chatId, claimId, turnId);
      } else {
        const head = before.items[0];
        if (head === undefined || before.retryRequired !== undefined) return { snapshot: before };
        if (mode === "command") {
          if (head.kind !== "slash-command" || head.queuedMessageId !== exactId)
            return { snapshot: before };
          selected = [head];
        } else {
          if (head.kind === "slash-command") {
            if (head.restored) return { snapshot: before };
            selected = [head];
          } else {
            let size = 1;
            while (before.items[size]?.kind === "ordinary") size += 1;
            selected = before.items.slice(0, size);
          }
        }
        claimId = ports.randomId();
        turnId = ports.randomId();
        queuePort("claimChatQueue").call(
          ports.chatStore,
          chatId,
          claimId,
          turnId,
          selected.map((item) => item.queuedMessageId),
        );
      }
      const run = newTurnRun();
      const turn: ClaimedTurn = {
        claimId,
        turnId,
        started: mode === "retry" ? "again" : "new",
        messages: selected,
        isOption: false,
      };
      try {
        const response = await answer(chatId, turn, run, (event) =>
          publishQueueRun(channel, event),
        );
        if (run.interrupted) {
          const requireRetry = queuePort("requireChatQueueRetry");
          return { snapshot: requireRetry.call(ports.chatStore, chatId, claimId), response };
        }
        await ports.chatAttachments?.completeQueuedTurn({
          chatId,
          messageIds: selected.map((item) => item.messageId),
        });
        const complete = queuePort("completeChatQueueClaim");
        return { snapshot: complete.call(ports.chatStore, chatId, claimId), response };
      } catch (error) {
        holds.fail(chatId, claimId, mode === "retry" ? null : holds.refusal(run));
        throw error;
      }
    });
    const run: QueueRun = { task, events, subscribers };
    queueRuns.set(chatId, run);
    const release = (): void => {
      if (queueRuns.get(chatId) === run) queueRuns.delete(chatId);
    };
    void task.then(release, release);
    if (mode === "retry" && exactId !== undefined && queueRetryRuns.get(chatId) === undefined) {
      const retryRun: QueueRetryRun = retryRunOverride ?? {
        claimId: exactId,
        task,
        events,
        subscribers,
      };
      queueRetryRuns.set(chatId, retryRun);
      const releaseRetry = (): void => {
        if (queueRetryRuns.get(chatId) === retryRun) queueRetryRuns.delete(chatId);
      };
      void task.then(releaseRetry, releaseRetry);
    }
    return task;
  };
  const operations = {
    enqueueChatMessage: async (request) => {
      const queued = queuePort("enqueueChatMessage").call(
        ports.chatStore,
        request.chatId,
        request.submissionId,
        request.text,
        ports.randomId(),
        ports.randomId(),
        request.attachmentIds,
      );
      const item = queued.items.find(
        (candidate) => candidate.submissionId === request.submissionId,
      );
      if (item === undefined || item.attachmentIds.length === 0)
        return holds.reconcile(request.chatId, queued);
      try {
        await ports.chatAttachments?.acceptQueuedMessage?.({
          chatId: request.chatId,
          messageId: item.messageId,
          attachmentIds: item.attachmentIds,
        });
      } catch (error) {
        queuePort("removeQueuedChatMessage").call(
          ports.chatStore,
          request.chatId,
          item.queuedMessageId,
        );
        throw error;
      }
      return holds.reconcile(request.chatId, queued);
    },
    getChatQueue: async (request) => snapshot(request.chatId),
    removeQueuedChatMessage: async (request) =>
      queuePort("removeQueuedChatMessage").call(
        ports.chatStore,
        request.chatId,
        request.queuedMessageId,
      ),
    resumeChatQueue: (request, onEvent) =>
      sender?.chatId === request.chatId
        ? runClaimed(sender, onEvent)
        : runQueue(
            request.chatId,
            "resume",
            undefined,
            onEvent,
            undefined,
            request.recheckHeldAi === true,
          ),
    runQueuedCommand: (request, onEvent) =>
      runQueue(request.chatId, "command", request.queuedMessageId, onEvent),
    retryQueuedTurn: (request, onEvent) =>
      runQueue(request.chatId, "retry", request.claimId, onEvent),
    discardQueuedTurn: (request) =>
      withQueueAuthority(request.chatId, async () =>
        holds.reconcile(
          request.chatId,
          queuePort("discardChatQueueClaim").call(ports.chatStore, request.chatId, request.claimId),
        ),
      ),
  } satisfies QueueOperations;
  return { operations, withQueueAuthority };
}
