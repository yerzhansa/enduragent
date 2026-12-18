import { describe, expect, it } from "vitest";
import {
  ChatActParamsSchema,
  ChatActResultSchema,
  ChatStateSchema,
  ChatWatchEventSchema,
  ChatWatchParamsSchema,
  ChatWatchResultSchema,
  CoachRpcNotificationEnvelopeSchema,
  CoachRpcRequestEnvelopeSchema,
  COACH_RPC_METHOD_REGISTRY,
  type ChatAction,
  type ChatChange,
  type ChatState,
  type ReplyMessage,
  type WorkoutCardView,
} from "../src/index.js";

const REST = {
  kind: "step",
  label: null,
  seconds: 600,
  intent: "recovery",
  target: { kind: "steady", unit: "watts", low: 100, high: 100 },
  cadenceRpm: null,
} as const;

const WORKOUT: WorkoutCardView = {
  setId: "set-1",
  revision: 2,
  entrySeq: 12,
  workouts: [
    {
      id: "workout-1",
      change: "create",
      before: null,
      after: {
        name: "Four by ten",
        date: "1998-03-04",
        durationSeconds: 5_400,
        trainingLoad: 70,
        description: "Stop if your knee hurts",
        power: { unit: "watts", low: 90, high: 120 },
        steps: [
          {
            ...REST,
            label: "Warm-up",
            intent: "warmup",
            target: { kind: "ramp", unit: "watts", from: 90, to: 100 },
          },
          {
            kind: "repeat",
            times: 4,
            steps: [
              {
                ...REST,
                intent: "work",
                target: { kind: "steady", unit: "percent_ftp", low: 88, high: 94 },
                cadenceRpm: { low: 85, high: 95 },
              },
              { kind: "repeat", times: 2, steps: [REST, { ...REST, target: { kind: "max" } }] },
              { ...REST, target: { kind: "free" } },
            ],
          },
        ],
      },
      sport: "cycling",
      mismatch: { askedSeconds: 3_000, stepsSeconds: 5_400 },
      delivery: "not-tried",
    },
  ],
  state: { kind: "ready", note: "none" },
};

const RACE = { name: "Hill race", kind: "event", date: "1998-03-21", minutes: 120 } as const;

const PLAN: ChatState["plan"] = {
  calendarConnected: false,
  changesPaused: null,
  creation: null,
  active: null,
  pending: [],
  decided: [
    {
      changeId: "01J00000000000000000000000",
      status: "applied",
      title: "Hill race added",
      intent: {
        kind: "supporting-event",
        operation: "add",
        name: RACE.name,
        date: RACE.date,
        role: "Important",
      },
      resultRevisionNumber: 2,
      undo: { eligible: true },
      receipt: { kind: "life-happened-undone", date: "1998-03-03" },
      changedWorkouts: 3,
      shortDiff: [{ before: null, after: { ...RACE, supportingEventId: "event-1" } }],
      eventSource: {
        providerId: "provider-1",
        sourceRevision: "a".repeat(64),
        name: RACE.name,
        date: RACE.date,
        category: "RACE_B",
      },
    },
  ],
};

const MESSAGE: ReplyMessage = {
  messageId: "message-2",
  text: "Can I ride twice?",
  attachments: [
    { attachmentId: "attachment-1", displayName: "route.txt", kind: "document", extension: "txt" },
  ],
};

const COMPOSER: ChatState["composer"] = {
  schemaVersion: 1,
  capabilities: {
    schemaVersion: 1,
    active: { provider: "anthropic", model: "test-model", transport: "ai-sdk" },
    documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
    completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
    plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
    images: {
      enabled: false,
      mediaTypes: [],
      reason: "unknown_model",
      source: "unknown",
      checkedAt: "1998-03-03T00:00:00.000Z",
    },
  },
  draft: null,
};

const STATE: ChatState = {
  today: "1998-03-03",
  items: [
    {
      seq: 12,
      localDay: "1998-03-03",
      entry: {
        kind: "turn",
        turnId: "turn-1",
        completedAt: "1998-03-03T09:00:00.000Z",
        athleteText: "Hello",
        coachText: "Hi",
      },
    },
  ],
  reachedStart: true,
  migration: "ready",
  waiting: [
    {
      kind: "message",
      submissionId: "submission-1",
      text: "One more",
      attachments: MESSAGE.attachments,
      answersQuestionId: null,
    },
    { kind: "option", questionId: "question-1" },
  ],
  reply: {
    turnId: "turn-2",
    messages: [MESSAGE],
    text: "I am",
    activity: "reading-data",
    stopError: false,
  },
  stopped: {
    turnId: "turn-3",
    messages: [{ ...MESSAGE, messageId: "message-3" }],
    text: "",
    reason: "app-closed",
  },
  sending: { kind: "ready", capReachedUsd: null },
  question: {
    questionId: "question-1",
    entrySeq: 12,
    answer: "option-waiting",
    optionId: "option-1",
  },
  workout: WORKOUT,
  plan: PLAN,
  planPlaces: [
    { changeId: "01J00000000000000000000000", afterSeq: 0 },
    { changeId: null, afterSeq: null },
  ],
  composer: COMPOSER,
  waitingCards: [
    { seq: 12, card: "workout" },
    { seq: null, card: "plan-creation" },
  ],
  unread: [],
};

const CHANGES: Record<ChatChange["kind"], ChatChange> = {
  items: { kind: "items", upsert: STATE.items },
  erased: { kind: "erased", state: { ...STATE, items: [] } },
  queue: {
    kind: "queue",
    waiting: STATE.waiting,
    stopped: STATE.stopped,
    sending: { kind: "spend-cap", capUsd: 2, opensAt: "1998-03-04T00:00:00.000Z" },
    question: STATE.question,
  },
  reply: { kind: "reply", reply: null },
  "reply-text": { kind: "reply-text", turnId: "turn-2", from: 4, text: " here" },
  workout: { kind: "workout", workout: WORKOUT },
  plan: { kind: "plan", plan: PLAN, planPlaces: STATE.planPlaces },
  composer: { kind: "composer", composer: COMPOSER },
  "waiting-cards": { kind: "waiting-cards", waitingCards: STATE.waitingCards },
  day: { kind: "day", today: "1998-03-04" },
  unread: { kind: "unread", unread: ["plan", "composer"] },
  "free-coach": {
    kind: "free-coach",
    freeCoach: {
      state: "low",
      selected: true,
      credits: 4,
      stale: false,
      keyStored: true,
      usedBefore: true,
      catalog: null,
      signIn: null,
      erase: null,
      modelUpdate: null,
      lastFailure: null,
    },
  },
};

const ACTIONS: Record<ChatAction["kind"], ChatAction> = {
  send: {
    kind: "send",
    submissionId: "submission-1",
    text: "Hello",
    attachmentIds: ["attachment-1"],
    seenQuestionId: null,
  },
  remove: { kind: "remove", submissionId: "submission-1" },
  "recheck-ai": { kind: "recheck-ai" },
  "free-coach": { kind: "free-coach", event: { kind: "focus" } },
  stop: { kind: "stop", turnId: "turn-1" },
  retry: { kind: "retry", turnId: "turn-1" },
  discard: { kind: "discard", turnId: "turn-1" },
  "answer-option": { kind: "answer-option", questionId: "question-1", optionId: "option-1" },
  "skip-question": { kind: "skip-question", questionId: "question-1" },
  workout: { kind: "workout", setId: "set-1", revision: 2, press: "check-again" },
};

function objectsIn(value: unknown, path: readonly (string | number)[] = []): (string | number)[][] {
  if (value === null || typeof value !== "object") return [];
  const inner = Array.isArray(value)
    ? value.flatMap((item, index) => objectsIn(item, [...path, index]))
    : Object.entries(value).flatMap(([key, item]) => objectsIn(item, [...path, key]));
  return Array.isArray(value) ? inner : [[...path], ...inner];
}

function withUnknownField<T>(value: T, path: readonly (string | number)[]): T {
  const copy = structuredClone(value);
  const target = path.reduce<Record<string, unknown>>(
    (at, key) => at[key] as Record<string, unknown>,
    copy as Record<string, unknown>,
  );
  target.unknownField = true;
  return copy;
}

describe("desktop Chat contract", () => {
  const events = [
    { kind: "state", epoch: "epoch-1", seq: 0, state: STATE },
    ...Object.values(CHANGES).map((change, index) => ({
      kind: "change",
      epoch: "epoch-1",
      seq: index + 1,
      change,
    })),
    { kind: "tick", epoch: "epoch-1", seq: 11 },
    { kind: "failed" },
  ];

  it("each state and change parses, and an unknown field is refused", () => {
    for (const event of events) {
      expect(ChatWatchEventSchema.parse(event)).toEqual(event);
      for (const path of objectsIn(event)) {
        expect(
          ChatWatchEventSchema.safeParse(withUnknownField(event, path)).success,
          `${event.kind} ${path.join(".")}`,
        ).toBe(false);
      }
    }
  });

  it("each way that a waiting message, a stopped reply and a workout can be parses", () => {
    const cards: WorkoutCardView["state"][] = [
      { kind: "updating" },
      {
        kind: "ready",
        note: "day-changed",
        newOnDay: [{ date: "1998-03-04", name: "Recovery spin", durationSeconds: 1_800 }],
      },
      { kind: "sending", done: 1 },
      { kind: "partial", done: 1 },
      { kind: "unsure", cause: "answer-lost", checking: null },
      { kind: "unsure", cause: "answer-lost", checking: "dismiss" },
      { kind: "unsure", cause: "app-closed", checking: "check-again" },
      { kind: "expired", cause: "account-changed" },
    ];
    const states: Partial<ChatState>[] = [
      { sending: { kind: "ready", capReachedUsd: 2 } },
      { sending: { kind: "no-ai" } },
      { sending: { kind: "ai-refused", failure: "billing", provider: "openrouter" } },
      { stopped: { turnId: "turn-3", messages: [], text: "", reason: "stopped" } },
      { stopped: { turnId: "turn-3", messages: [], text: "", reason: "rate_limit" } },
      { stopped: { turnId: "turn-3", messages: [], text: "Ride easy.", reason: "not-saved" } },
      { plan: null, composer: null, unread: ["plan", "composer"] },
      { migration: "moving" },
      { migration: "failed" },
      ...cards.map((state) => ({ workout: { ...WORKOUT, entrySeq: null, state } })),
    ];
    for (const part of states) {
      expect(ChatStateSchema.safeParse({ ...STATE, ...part }).error).toBeUndefined();
    }
  });

  it("holds at most one page of messages", () => {
    const items = (count: number) =>
      Array.from({ length: count }, (_, n) => ({ ...STATE.items[0], seq: n + 1 }));
    expect(ChatStateSchema.safeParse({ ...STATE, items: items(50) }).success).toBe(true);
    expect(ChatStateSchema.safeParse({ ...STATE, items: items(51) }).success).toBe(false);
  });

  it("each action parses, and an unknown field or an empty message is refused", () => {
    for (const action of Object.values(ACTIONS)) {
      const params = { chatId: "desktop", actionId: "action-1", action };
      expect(ChatActParamsSchema.parse(params)).toEqual(params);
      expect(
        CoachRpcRequestEnvelopeSchema.parse({
          jsonrpc: "2.0",
          id: 1,
          method: "chat.act",
          params,
        }).params,
      ).toEqual(params);
      for (const path of objectsIn(params)) {
        expect(ChatActParamsSchema.safeParse(withUnknownField(params, path)).success).toBe(false);
      }
    }
    const byQueueId = { kind: "remove", queuedMessageId: "queued-1" };
    expect(
      ChatActParamsSchema.safeParse({ chatId: "desktop", actionId: "action-1", action: byQueueId })
        .success,
    ).toBe(false);
    const empty = { ...ACTIONS.send, text: " \n", attachmentIds: [] };
    const twice = { ...ACTIONS.send, attachmentIds: ["attachment-1", "attachment-1"] };
    for (const action of [empty, twice]) {
      expect(
        ChatActParamsSchema.safeParse({ chatId: "desktop", actionId: "action-1", action }).success,
      ).toBe(false);
    }
    for (const reason of ["gone", "changed", "no-ai", "stop-failed", "failed"]) {
      expect(ChatActResultSchema.safeParse({ status: "refused", reason }).success).toBe(true);
    }
    expect(ChatActResultSchema.safeParse({ status: "refused", reason: "other" }).success).toBe(
      false,
    );
  });

  it("is for the desktop conversation only", () => {
    expect(ChatWatchParamsSchema.safeParse({ chatId: "desktop" }).success).toBe(true);
    expect(ChatWatchParamsSchema.safeParse({ chatId: "telegram:1" }).success).toBe(false);
    expect(
      ChatActParamsSchema.safeParse({
        chatId: "cli:main",
        actionId: "action-1",
        action: ACTIONS.stop,
      }).success,
    ).toBe(false);
  });

  it("sends a watch event as a notification of its request", () => {
    const notification = {
      jsonrpc: "2.0",
      method: "coach.chatWatch",
      params: { requestId: 7, requestMethod: "chat.watch", event: events[0] },
    };
    expect(CoachRpcNotificationEnvelopeSchema.parse(notification)).toEqual(notification);
    expect(COACH_RPC_METHOD_REGISTRY["chat.watch"].eventSchema).toBe(ChatWatchEventSchema);
    for (const ended of ["closing", "replaced"]) {
      expect(ChatWatchResultSchema.safeParse({ ended }).success).toBe(true);
    }
  });
});
