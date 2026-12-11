import { act } from "@testing-library/react";
import { renderLocalized as render } from "./language-harness";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { TimelinePageItem, TranscriptPageEntry } from "@enduragent/coach-contract";
import {
  CHAT_DRAFT_PLACEHOLDER_COPY,
  CHAT_MESSAGE_PLACEHOLDER_COPY,
  CHAT_SEND_CONNECTING_COPY,
  type ChatView,
  type ChatViewControls,
} from "../src/chat/controller-helpers";
import { mergeHydratedMessages } from "../src/chat/hydration";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import { EMPTY_CHAT_SURFACE, type ChatSurfaceState } from "../src/state/chat-slice";
import {
  chatStreamBuffer,
  createChatScrollAnchor,
  createChatStreamBuffer,
  resetChatStream,
} from "../src/state/chat-stream";
import { StreamingMessage } from "../src/ui/chat/StreamingMessage";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import {
  CHAT_RESPONSE_STOPPED_COPY,
  CHAT_WORKING_COPY,
  EMPTY_CHAT_STATE,
  reduceChatState,
  type ChatState,
} from "../src/turn-state";
import { ChatView as ChatSurface } from "../src/ui/chat/ChatView";
import { planCreationCard } from "./plan-creation-fixtures";

const TURN_ID = "turn-1";

function timelineItems(entries: readonly TranscriptPageEntry[]): readonly TimelinePageItem[] {
  return entries.map((entry, index) => ({
    seq: index + 1,
    localDay: (entry.kind === "turn" ? entry.completedAt : entry.recordedAt).slice(0, 10),
    entry,
  }));
}

function controls(patch: Partial<ChatViewControls> = {}): ChatViewControls {
  return {
    workBlocked: false,
    hydration: {
      status: "ready",
      hasEarlier: false,
      hasLater: false,
      revision: 1,
      change: "none",
      items: [],
    },
    ...patch,
  };
}

function submitted(message = "How is my form?"): ChatState {
  return reduceChatState(EMPTY_CHAT_STATE, {
    type: "submit",
    requestKey: 1,
    occurredAtMs: 0,
    userMessage: message,
    userMessageId: "m1",
    assistantMessageId: "m2",
    includeUser: true,
  });
}

function delta(state: ChatState, text: string): { state: ChatState; controls: ChatViewControls } {
  const previousTextLength = state.activeTurn?.draft.length ?? 0;
  return {
    state: reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "text_delta", turnId: TURN_ID, delta: text },
    }),
    controls: controls({
      appendDelta: {
        messageId: "m2",
        previousTextLength,
        nextTextLength: previousTextLength + text.length,
        delta: text,
      },
    }),
  };
}

describe("chat view adapter", () => {
  afterEach(() => {
    resetChatStream();
  });

  it("satisfies the chat view port and projects controller state into a surface", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const view: ChatView = adapter.view;

    view.render(
      submitted(),
      controls({
        workBlocked: true,
        hydration: {
          status: "loading",
          hasEarlier: true,
          hasLater: true,
          revision: 3,
          change: "prepend",
          items: [],
        },
      }),
    );

    expect(published).toHaveLength(1);
    expect(published[0]).toEqual({
      messages: [
        {
          id: "m1",
          occurredAtMs: 0,
          role: "athlete",
          delivery: "complete",
          historical: false,
          text: "How is my form?",
        },
      ],
      queued: [],
      queueHold: null,
      retryRequired: null,
      decision: null,
      decisionPhase: "idle",
      decisionAnswerLabel: null,
      decisionError: null,
      decisionLoadError: null,
      queueMutationError: null,
      attachments: null,
      attachmentAdmissions: [],
      attachmentBusy: false,
      draftError: null,
      attachmentError: null,
      sentHandoffMessageIds: null,
      planCreation: null,
      planCreationLoaded: false,
      planCreationLoadError: null,
      planCreationLoading: false,
      planCreationBusy: false,
      planCreationError: null,
      planCreationEditing: null,
      planCreationLimits: null,
      planCreationDraftChanged: false,
      planCreationDiscardConfirmationOpen: false,
      planCreationActivateConfirmationOpen: false,
      planCreationActivePlanKnowledge: { kind: "unknown" },
      planCreationFocusRequest: null,
      timeline: [
        {
          kind: "message",
          message: {
            id: "m1",
            occurredAtMs: 0,
            role: "athlete",
            delivery: "complete",
            historical: false,
            text: "How is my form?",
          },
        },
      ],
      status: "streaming",
      migration: "ok",
      notice: null,
      noticeMessage: undefined,
      noticeTone: "neutral",
      noticeRetry: false,
      noticeAddCredits: false,
      coachProgress: CHAT_WORKING_COPY,
      interrupted: false,
      workBlocked: true,
      sendDisabled: true,
      inputDisabled: true,
      composerPlaceholder: "Message your coach",
      composerStatus: null,
      announcement: null,
      hydrationStatus: "loading",
      hydrationHasEarlier: true,
      hydrationHasLater: true,
      hydrationRevision: 3,
      hydrationChange: "prepend",
    });
  });

  it("blocks normal Chat work and projects a completed decision consequence", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const decision = {
      decisionId: "decision-1",
      chatId: "desktop",
      messageId: "message-1",
      question: "Choose tomorrow’s priority.",
      status: "unanswered" as const,
      options: [
        {
          id: "recovery",
          label: "Prioritize recovery",
          description: "Choose an easy day.",
          recommended: true,
          consequence: "Tomorrow becomes a recovery day.",
        },
        {
          id: "tempo",
          label: "Keep tempo",
          description: "Keep the planned workout.",
          recommended: false,
          consequence: "Tomorrow keeps tempo.",
        },
      ],
    };

    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({
        decision: { value: decision, phase: "idle", answerLabel: null, error: null },
      }),
    );
    expect(published.at(-1)).toMatchObject({
      sendDisabled: true,
      inputDisabled: false,
      composerStatus: null,
    });

    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({
        decision: {
          value: {
            ...decision,
            status: "answered",
            answer: { kind: "option", optionId: "recovery" },
            consequence: "Tomorrow becomes a recovery day.",
            continuation: {
              continuationId: "continuation-1",
              status: "completed",
              turnId: "turn-1",
              coachText: "We’ll keep tomorrow easy.",
            },
          },
          phase: "idle",
          answerLabel: "Prioritize recovery",
          error: null,
        },
      }),
    );
    expect(published.at(-1)?.timeline).toContainEqual({
      kind: "choice",
      choice: {
        id: "decision-1",
        label: "Prioritize recovery",
        consequence: "Tomorrow becomes a recovery day.",
        skipped: false,
        historical: false,
      },
    });
  });

  it("blocks Send while the persisted decision state is loading", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });

    adapter.view.render(EMPTY_CHAT_STATE, controls({ decisionLoading: true }));

    expect(published.at(-1)).toMatchObject({
      sendDisabled: true,
      inputDisabled: false,
      composerStatus: CHAT_SEND_CONNECTING_COPY,
    });
  });

  it("does not explain Send as connecting when the saved Coach question failed to load", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });

    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({
        decisionLoading: true,
        decisionLoadError: "We couldn’t check for a saved Coach question. Reconnect and try again.",
      }),
    );

    expect(published.at(-1)).toMatchObject({
      sendDisabled: true,
      inputDisabled: false,
      composerStatus: null,
    });
  });

  it("keeps v2 decision consequences between the athlete request and Coach continuation", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const decision = {
      decisionId: "decision-1",
      chatId: "desktop",
      messageId: "message-1",
      question: "Choose tomorrow’s priority.",
      status: "unanswered" as const,
      options: [
        {
          id: "recovery",
          label: "Prioritize recovery",
          description: "Choose an easy day.",
          recommended: true,
          consequence: "Tomorrow becomes a recovery day.",
        },
        {
          id: "tempo",
          label: "Keep tempo",
          description: "Keep the planned workout.",
          recommended: false,
          consequence: "Tomorrow keeps tempo.",
        },
      ],
    };
    const entries = [
      {
        kind: "decision-requested" as const,
        recordedAt: "2001-01-01T00:00:00.000Z",
        athleteText: "What should I do tomorrow?",
        decision,
      },
      {
        kind: "decision-answered" as const,
        recordedAt: "2001-01-01T00:01:00.000Z",
        decisionId: "decision-1",
        answer: { kind: "option" as const, optionId: "recovery" },
        consequence: "Tomorrow becomes a recovery day.",
        continuationId: "continuation-1",
      },
      {
        kind: "decision-continuation-completed" as const,
        recordedAt: "2001-01-01T00:02:00.000Z",
        completedAt: "2001-01-01T00:02:00.000Z",
        decisionId: "decision-1",
        continuationId: "continuation-1",
        turnId: "turn-1",
        coachText: "We’ll keep tomorrow easy.",
      },
    ];

    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 1,
          change: "initial",
          items: timelineItems(entries),
        },
      }),
    );

    expect(published.at(-1)?.timeline.map((item) => item.kind)).toEqual([
      "message",
      "choice",
      "message",
    ]);
  });

  it("preserves an attachment-only athlete row once and shows only the newest retry attempt", () => {
    const attachments = [
      {
        attachmentId: "attachment-retry",
        displayName: "recovery-ride.fit",
        kind: "activity" as const,
        extension: "fit" as const,
      },
    ];
    const entries = [
      {
        kind: "turn" as const,
        turnId: "turn-retry",
        completedAt: "1998-08-24T08:05:00.000Z",
        athleteText: "",
        coachText: "Interrupted response.",
        delivery: "interrupted" as const,
        attachments,
      },
      {
        kind: "turn" as const,
        turnId: "turn-retry",
        completedAt: "1998-08-24T08:06:00.000Z",
        athleteText: "",
        coachText: "Recovered response.",
      },
    ];
    expect(mergeHydratedMessages([], entries)).toEqual([
      {
        id: "history:athlete:turn-retry",
        turnId: "turn-retry",
        role: "athlete",
        text: "",
        delivery: "complete",
        historical: true,
        attachments,
      },
      {
        id: "history:coach:turn-retry:attempt:2",
        turnId: "turn-retry",
        role: "coach",
        text: "Recovered response.",
        delivery: "complete",
        historical: true,
      },
    ]);

    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 1,
          change: "initial",
          items: timelineItems(entries),
        },
      }),
    );

    expect(published.at(-1)?.timeline).toEqual([
      {
        kind: "message",
        message: {
          id: "history:athlete:turn-retry",
          occurredAtMs: Date.parse("1998-08-24T08:05:00.000Z"),
          localDay: "1998-08-24",
          seq: 1,
          turnId: "turn-retry",
          role: "athlete",
          text: "",
          delivery: "complete",
          historical: true,
          attachments,
        },
      },
      {
        kind: "message",
        message: {
          id: "history:coach:turn-retry:attempt:2",
          occurredAtMs: Date.parse("1998-08-24T08:06:00.000Z"),
          localDay: "1998-08-24",
          seq: 2,
          turnId: "turn-retry",
          role: "coach",
          text: "Recovered response.",
          delivery: "complete",
          historical: true,
        },
      },
    ]);
  });

  it("keeps a stopped decision continuation visibly pending during failed hydration", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const decision = {
      decisionId: "decision-stopped",
      chatId: "desktop",
      messageId: "message-stopped",
      question: "Choose tomorrow’s priority.",
      status: "unanswered" as const,
      options: [
        {
          id: "recovery",
          label: "Prioritize recovery",
          description: "Choose an easy day.",
          recommended: true,
          consequence: "Tomorrow becomes a recovery day.",
        },
        {
          id: "tempo",
          label: "Keep tempo",
          description: "Keep the planned workout.",
          recommended: false,
          consequence: "Tomorrow keeps tempo.",
        },
      ],
    };

    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 1,
          change: "initial",
          items: timelineItems([
            {
              kind: "decision-requested",
              recordedAt: "1998-08-24T08:00:00.000Z",
              athleteText: "What should I do tomorrow?",
              decision,
            },
            {
              kind: "decision-answered",
              recordedAt: "1998-08-24T08:01:00.000Z",
              decisionId: decision.decisionId,
              answer: { kind: "option", optionId: "recovery" },
              consequence: "Tomorrow becomes a recovery day.",
              continuationId: "continuation-stopped",
            },
            {
              kind: "turn",
              turnId: "turn-stopped",
              completedAt: "1998-08-24T08:02:00.000Z",
              athleteText: "",
              coachText: "Keep tomorrow easy while",
              delivery: "interrupted",
            },
          ]),
        },
        decisionLoadError: "Reconnect to restore the saved choice.",
      }),
    );

    expect(published.at(-1)?.timeline).toEqual([
      {
        kind: "message",
        message: {
          id: "history:decision-athlete:decision-stopped",
          occurredAtMs: Date.parse("1998-08-24T08:00:00.000Z"),
          localDay: "1998-08-24",
          seq: 1,
          role: "athlete",
          delivery: "complete",
          historical: true,
          text: "What should I do tomorrow?",
        },
      },
      {
        kind: "message",
        message: {
          id: "history:coach:turn-stopped",
          occurredAtMs: Date.parse("1998-08-24T08:02:00.000Z"),
          localDay: "1998-08-24",
          seq: 3,
          turnId: "turn-stopped",
          role: "coach",
          delivery: "interrupted",
          historical: true,
          text: "Keep tomorrow easy while",
        },
      },
    ]);
    expect(published.at(-1)).toMatchObject({ sendDisabled: true, inputDisabled: false });
  });

  it("places a saved choice immediately before its completed continuation", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const decision = {
      decisionId: "decision-stopped",
      chatId: "desktop",
      messageId: "message-stopped",
      question: "Choose tomorrow’s priority.",
      status: "unanswered" as const,
      options: [
        {
          id: "recovery",
          label: "Prioritize recovery",
          description: "Choose an easy day.",
          recommended: true,
          consequence: "Tomorrow becomes a recovery day.",
        },
      ],
    };

    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 1,
          change: "initial",
          items: timelineItems([
            {
              kind: "decision-requested",
              recordedAt: "1998-08-24T08:00:00.000Z",
              athleteText: "What should I do tomorrow?",
              decision,
            },
            {
              kind: "decision-answered",
              recordedAt: "1998-08-24T08:01:00.000Z",
              decisionId: decision.decisionId,
              answer: { kind: "option", optionId: "recovery" },
              consequence: "Tomorrow becomes a recovery day.",
              continuationId: "continuation-stopped",
            },
            {
              kind: "turn",
              turnId: "turn-stopped",
              completedAt: "1998-08-24T08:02:00.000Z",
              athleteText: "",
              coachText: "Keep tomorrow easy while",
              delivery: "interrupted",
            },
            {
              kind: "decision-continuation-completed",
              recordedAt: "1998-08-24T08:03:00.000Z",
              completedAt: "1998-08-24T08:03:00.000Z",
              decisionId: decision.decisionId,
              continuationId: "continuation-stopped",
              turnId: "turn-resumed",
              coachText: "Keep tomorrow easy, then reassess.",
            },
          ]),
        },
      }),
    );

    expect(
      published.at(-1)?.timeline.map((item) => {
        if (item.kind === "choice") return "choice";
        if (item.kind === "plan-creation") return "plan-creation";
        if (item.kind === "plan-creation-discard") return "plan-creation-discard";
        if (item.kind === "coach-card") return "coach-card";
        return item.message.role === "athlete" ? "athlete" : item.message.delivery;
      }),
    ).toEqual(["athlete", "interrupted", "choice", "complete"]);
  });

  it("suppresses generic interrupted recovery while a decision continuation is pending", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    let stopped = reduceChatState(EMPTY_CHAT_STATE, {
      type: "submit",
      requestKey: 1,
      occurredAtMs: 0,
      userMessage: "",
      userMessageId: "unused-athlete",
      assistantMessageId: "decision-continuation",
      includeUser: false,
    });
    stopped = reduceChatState(stopped, {
      type: "event",
      requestKey: 1,
      event: {
        type: "interrupted",
        turnId: "turn-stopped",
        chatId: "desktop",
        text: "Keep tomorrow easy while",
      },
    });

    adapter.view.render(
      stopped,
      controls({
        decision: {
          value: {
            decisionId: "decision-stopped",
            chatId: "desktop",
            messageId: "message-stopped",
            question: "Choose tomorrow’s priority.",
            status: "answered",
            options: [],
            answer: { kind: "custom", text: "Protect recovery" },
            consequence: "Protect recovery.",
            continuation: {
              continuationId: "continuation-stopped",
              status: "pending",
            },
          },
          phase: "recovering",
          answerLabel: "Protect recovery",
          error: "Response stopped. Your partial response is preserved.",
        },
      }),
    );

    expect(published.at(-1)).toMatchObject({
      status: "interrupted",
      interrupted: false,
      notice: null,
      sendDisabled: true,
    });
  });

  it("deduplicates a live decision when its persisted entries hydrate later", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const decision = {
      decisionId: "decision-1",
      chatId: "desktop",
      messageId: "message-1",
      question: "Choose tomorrow’s priority.",
      status: "unanswered" as const,
      options: [
        {
          id: "recovery",
          label: "Prioritize recovery",
          description: "Choose an easy day.",
          recommended: true,
          consequence: "Tomorrow becomes a recovery day.",
        },
        {
          id: "tempo",
          label: "Keep tempo",
          description: "Keep the planned workout.",
          recommended: false,
          consequence: "Tomorrow keeps tempo.",
        },
      ],
    };
    const completedDecision = {
      ...decision,
      status: "answered" as const,
      answer: { kind: "option" as const, optionId: "recovery" },
      consequence: "Tomorrow becomes a recovery day.",
      continuation: {
        continuationId: "continuation-1",
        status: "completed" as const,
        turnId: "turn-2",
        coachText: "We’ll keep tomorrow easy.",
      },
    };
    let live = submitted("What should I do tomorrow?");
    live = reduceChatState(live, {
      type: "bind-decision",
      requestKey: 1,
      decisionId: "decision-1",
    });
    live = reduceChatState(live, { type: "bind-turn", requestKey: 1, turnId: "turn-2" });
    live = reduceChatState(live, {
      type: "event",
      requestKey: 1,
      event: { type: "final-text", turnId: "turn-2", text: "We’ll keep tomorrow easy." },
    });
    live = reduceChatState(live, { type: "complete", requestKey: 1 });

    adapter.view.render(
      live,
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 2,
          change: "initial",
          items: timelineItems([
            {
              kind: "decision-requested",
              recordedAt: "2001-01-01T00:00:00.000Z",
              athleteText: "What should I do tomorrow?",
              decision,
            },
            {
              kind: "decision-answered",
              recordedAt: "2001-01-01T00:01:00.000Z",
              decisionId: "decision-1",
              answer: { kind: "option", optionId: "recovery" },
              consequence: "Tomorrow becomes a recovery day.",
              continuationId: "continuation-1",
            },
            {
              kind: "decision-continuation-completed",
              recordedAt: "2001-01-01T00:02:00.000Z",
              completedAt: "2001-01-01T00:02:00.000Z",
              decisionId: "decision-1",
              continuationId: "continuation-1",
              turnId: "turn-2",
              coachText: "We’ll keep tomorrow easy.",
            },
          ]),
        },
        decision: {
          value: completedDecision,
          phase: "idle",
          answerLabel: "Prioritize recovery",
          error: null,
        },
      }),
    );

    expect(published.at(-1)?.timeline.map((item) => item.kind)).toEqual([
      "message",
      "choice",
      "message",
    ]);
  });

  it("filters live turns out of reloaded hydrated entries without dropping older historical turns", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    let live = submitted("Current live question");
    live = reduceChatState(live, { type: "bind-turn", requestKey: 1, turnId: "turn-live" });
    live = reduceChatState(live, {
      type: "event",
      requestKey: 1,
      event: { type: "final-text", turnId: "turn-live", text: "Current live reply" },
    });
    live = reduceChatState(live, { type: "complete", requestKey: 1 });
    const entries = [
      {
        kind: "turn" as const,
        turnId: "turn-old",
        completedAt: "1998-03-04T08:00:00.000Z",
        athleteText: "Earlier question",
        coachText: "Earlier reply",
      },
      {
        kind: "turn" as const,
        turnId: "turn-live",
        completedAt: "1998-03-04T08:05:00.000Z",
        athleteText: "Current live question",
        coachText: "Current live reply",
      },
      {
        kind: "decision-continuation-completed" as const,
        recordedAt: "1998-03-04T08:06:00.000Z",
        completedAt: "1998-03-04T08:06:00.000Z",
        decisionId: "decision-other",
        continuationId: "continuation-live",
        turnId: "turn-live",
        coachText: "Current live reply",
      },
    ];
    const mergedState: ChatState = {
      ...live,
      messages: mergeHydratedMessages(live.messages, entries),
    };

    adapter.view.render(
      mergedState,
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 2,
          change: "initial",
          items: timelineItems(entries),
        },
      }),
    );

    const timelineMessages =
      published
        .at(-1)
        ?.timeline.flatMap((item) => (item.kind === "message" ? [item.message] : [])) ?? [];
    expect(
      timelineMessages.map(({ turnId, role, text, historical }) => ({
        turnId,
        role,
        text,
        historical,
      })),
    ).toEqual([
      { turnId: "turn-old", role: "athlete", text: "Earlier question", historical: true },
      { turnId: "turn-old", role: "coach", text: "Earlier reply", historical: true },
      { turnId: "turn-live", role: "athlete", text: "Current live question", historical: false },
      { turnId: "turn-live", role: "coach", text: "Current live reply", historical: false },
    ]);
  });

  const stoppedAttempt = {
    kind: "turn" as const,
    turnId: "turn-retried",
    completedAt: "1998-03-04T08:00:00.000Z",
    athleteText: "Recheck the recovery ride.",
    coachText: "The recovery ride stayed controlled until",
    delivery: "interrupted" as const,
  };
  const retriedAttempt = {
    kind: "turn" as const,
    turnId: "turn-retried",
    completedAt: "1998-03-04T08:05:00.000Z",
    athleteText: "Recheck the recovery ride.",
    coachText: "The recovery ride stayed controlled throughout.",
  };

  it.each([
    ["before the page reloads", [stoppedAttempt]],
    ["after the page reloads with the retried reply", [stoppedAttempt, retriedAttempt]],
  ])(
    "keeps a restored turn's athlete message and replaces its stopped reply with the live retry %s",
    (_label, entries) => {
      const published: ChatSurfaceState[] = [];
      const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
      let live = reduceChatState(EMPTY_CHAT_STATE, {
        type: "submit",
        requestKey: 1,
        occurredAtMs: 0,
        userMessage: "Recheck the recovery ride.",
        userMessageId: "m1",
        assistantMessageId: "m2",
        includeUser: false,
      });
      live = reduceChatState(live, { type: "bind-turn", requestKey: 1, turnId: "turn-retried" });
      live = reduceChatState(live, {
        type: "event",
        requestKey: 1,
        event: {
          type: "final-text",
          turnId: "turn-retried",
          text: "The recovery ride stayed controlled throughout.",
        },
      });
      live = reduceChatState(live, { type: "complete", requestKey: 1 });

      adapter.view.render(
        { ...live, messages: mergeHydratedMessages(live.messages, entries) },
        controls({
          hydration: {
            status: "ready",
            hasEarlier: false,
            hasLater: false,
            revision: 2,
            change: "initial",
            items: timelineItems(entries),
          },
        }),
      );

      const timelineMessages =
        published
          .at(-1)
          ?.timeline.flatMap((item) => (item.kind === "message" ? [item.message] : [])) ?? [];
      expect(
        timelineMessages.map(({ turnId, role, text, historical }) => ({
          turnId,
          role,
          text,
          historical,
        })),
      ).toEqual([
        {
          turnId: "turn-retried",
          role: "athlete",
          text: "Recheck the recovery ride.",
          historical: true,
        },
        {
          turnId: "turn-retried",
          role: "coach",
          text: "The recovery ride stayed controlled throughout.",
          historical: false,
        },
      ]);
    },
  );

  it.each([
    ["is stopped again with text", "Stopped again with more", ["Stopped again with more"]],
    ["fails after some text", null, ["The recovery ride stayed controlled until", "Failed draft"]],
  ])(
    "after a restart, a retry that %s replaces the saved partial only once it is saved",
    (_label, stoppedText, coachTexts) => {
      const published: ChatSurfaceState[] = [];
      const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
      let live = reduceChatState(EMPTY_CHAT_STATE, {
        type: "submit",
        requestKey: 1,
        occurredAtMs: 0,
        userMessage: "Recheck the recovery ride.",
        userMessageId: "m1",
        assistantMessageId: "m2",
        includeUser: false,
      });
      live = reduceChatState(live, { type: "bind-turn", requestKey: 1, turnId: "turn-retried" });
      live =
        stoppedText === null
          ? reduceChatState(
              reduceChatState(live, {
                type: "event",
                requestKey: 1,
                event: { type: "text_delta", turnId: "turn-retried", delta: "Failed draft" },
              }),
              { type: "fail", requestKey: 1, copy: "failed" },
            )
          : reduceChatState(live, {
              type: "event",
              requestKey: 1,
              event: {
                type: "interrupted",
                turnId: "turn-retried",
                chatId: "desktop",
                text: stoppedText,
              },
            });
      const entries = [stoppedAttempt];

      adapter.view.render(
        { ...live, messages: mergeHydratedMessages(live.messages, entries) },
        controls({
          hydration: {
            status: "ready",
            hasEarlier: false,
            hasLater: false,
            revision: 2,
            change: "initial",
            items: timelineItems(entries),
          },
        }),
      );

      const timelineMessages =
        published
          .at(-1)
          ?.timeline.flatMap((item) => (item.kind === "message" ? [item.message] : [])) ?? [];
      expect(
        timelineMessages.filter(({ role }) => role === "athlete").map(({ text }) => text),
      ).toEqual(["Recheck the recovery ride."]);
      expect(
        timelineMessages.filter(({ role }) => role === "coach").map(({ text }) => text),
      ).toEqual(coachTexts);
    },
  );

  function renderTimeline(state: ChatState, entries: readonly TranscriptPageEntry[]) {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    adapter.view.render(
      { ...state, messages: mergeHydratedMessages(state.messages, entries) },
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 2,
          change: "initial",
          items: timelineItems(entries),
        },
      }),
    );
    return (
      published.at(-1)?.timeline.flatMap((item) =>
        item.kind === "message"
          ? [
              {
                role: item.message.role,
                text: item.message.text,
                historical: item.message.historical,
              },
            ]
          : [],
      ) ?? []
    );
  }

  it.each([
    ["bound to the stopped turn", "turn-1"],
    ["stopped before the coach named the turn", undefined],
  ])(
    "shows a same-session retry under a new turn id once after the page reloads, %s",
    (_label, firstTurnId) => {
      const firstTurn = firstTurnId === undefined ? {} : { turnId: firstTurnId };
      const live: ChatState = {
        ...EMPTY_CHAT_STATE,
        messages: [
          {
            id: "m1",
            ...firstTurn,
            role: "athlete",
            text: "Recheck the ride.",
            delivery: "complete",
          },
          { id: "m2", ...firstTurn, role: "coach", text: "Stopped", delivery: "interrupted" },
          { id: "m3", turnId: "turn-2", role: "coach", text: "Finished.", delivery: "complete" },
        ],
      };
      const stoppedEntries: TranscriptPageEntry[] =
        firstTurnId === undefined
          ? []
          : [
              {
                kind: "turn",
                turnId: firstTurnId,
                completedAt: "1998-03-04T08:00:00.000Z",
                athleteText: "Recheck the ride.",
                coachText: "Stopped",
                delivery: "interrupted",
              },
            ];
      const entries: TranscriptPageEntry[] = [
        ...stoppedEntries,
        {
          kind: "turn",
          turnId: "turn-2",
          completedAt: "1998-03-04T08:05:00.000Z",
          athleteText: "Recheck the ride.",
          coachText: "Finished.",
        },
      ];

      expect(renderTimeline(live, entries)).toEqual([
        { role: "athlete", text: "Recheck the ride.", historical: false },
        { role: "coach", text: "Stopped", historical: false },
        { role: "coach", text: "Finished.", historical: false },
      ]);
    },
  );

  it("keeps a restored message when the athlete later sends the same words", () => {
    const live: ChatState = {
      ...EMPTY_CHAT_STATE,
      messages: [
        { id: "m2", turnId: "turn-1", role: "coach", text: "Finished.", delivery: "complete" },
        { id: "m3", turnId: "turn-3", role: "athlete", text: "Yes", delivery: "complete" },
        { id: "m4", turnId: "turn-3", role: "coach", text: "Noted.", delivery: "complete" },
      ],
    };
    const stopped: TranscriptPageEntry = {
      kind: "turn",
      turnId: "turn-1",
      completedAt: "1998-03-04T08:00:00.000Z",
      athleteText: "Yes",
      coachText: "Stopped",
      delivery: "interrupted",
    };

    expect(renderTimeline(live, [stopped])).toEqual([
      { role: "athlete", text: "Yes", historical: true },
      { role: "coach", text: "Finished.", historical: false },
      { role: "athlete", text: "Yes", historical: false },
      { role: "coach", text: "Noted.", historical: false },
    ]);
  });

  it("shows a retried reply that repeats the stopped words once", () => {
    const live: ChatState = {
      ...EMPTY_CHAT_STATE,
      messages: [
        { id: "m2", turnId: "turn-1", role: "coach", text: "Same words.", delivery: "complete" },
      ],
    };
    const stopped: TranscriptPageEntry = {
      kind: "turn",
      turnId: "turn-1",
      completedAt: "1998-03-04T08:00:00.000Z",
      athleteText: "Recheck the ride.",
      coachText: "Same words.",
      delivery: "interrupted",
    };

    expect(renderTimeline(live, [stopped])).toEqual([
      { role: "athlete", text: "Recheck the ride.", historical: true },
      { role: "coach", text: "Same words.", historical: false },
    ]);
  });

  it("derives the controls the port leaves optional", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });

    adapter.view.render(submitted());

    expect(published[0]).toMatchObject({
      workBlocked: false,
      sendDisabled: false,
      inputDisabled: false,
      hydrationStatus: "idle",
      hydrationHasEarlier: false,
      hydrationHasLater: false,
      hydrationRevision: 0,
      hydrationChange: "none",
    });
  });

  it("blocks Send only while an attachment admission is still in flight", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const attachments = (
      admissions: NonNullable<ChatViewControls["attachments"]>["admissions"],
    ): Partial<ChatViewControls> => ({
      attachments: { value: null, admissions, busy: false, draftError: null, error: null },
    });

    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls(
        attachments([
          {
            selectionId: "over-limit",
            displayName: "extra-6.txt",
            status: "rejected",
            reason: "message_limit",
          },
          {
            selectionId: "broken",
            displayName: "notes.bin",
            status: "storage_failed",
            failureCode: "storage_failed",
            retryable: true,
          },
        ]),
      ),
    );
    expect(published.at(-1)?.sendDisabled, "a finished rejection leaves Send on").toBe(false);

    for (const status of ["selected", "admitting"] as const) {
      adapter.view.render(
        EMPTY_CHAT_STATE,
        controls(attachments([{ selectionId: status, displayName: "ride.fit", status }])),
      );
      expect(published.at(-1)?.sendDisabled, `a ${status} file blocks Send`).toBe(true);
    }
  });

  it("prefers the turn error copy over generic progress", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const state = reduceChatState(submitted(), {
      type: "event",
      requestKey: 1,
      event: {
        type: "error",
        turnId: TURN_ID,
        chatId: "desktop",
        error_class: "unknown",
        kind: "provider-down",
        athleteMessage: "The coach is unreachable right now.",
        overflowAttempts: 0,
        timeoutAttempts: 0,
        rateLimitAttempts: 0,
        duration_ms: 12,
        compactions: 0,
      },
    });

    adapter.view.render(state, controls());

    const surface = published.at(-1);
    expect(surface?.status).toBe("streaming");
    expect(surface?.notice).toBe("The coach is unreachable right now.");
    expect(surface?.noticeTone).toBe("danger");
    expect(surface?.noticeRetry).toBe(false);
    expect(surface?.messages.find((message) => message.id === "m1")?.retry).toBeUndefined();
  });

  it("retries a failed send from the athlete message after the turn ends", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const failed = reduceChatState(
      reduceChatState(submitted(), {
        type: "event",
        requestKey: 1,
        event: {
          type: "error",
          turnId: TURN_ID,
          chatId: "desktop",
          error_class: "unknown",
          kind: "rate_limit",
          athleteMessage: "Rate limited — please try again shortly.",
          overflowAttempts: 0,
          timeoutAttempts: 0,
          rateLimitAttempts: 0,
          duration_ms: 12,
          compactions: 0,
        },
      }),
      { type: "fail", requestKey: 1, copy: "Rate limited — please try again shortly." },
    );

    adapter.view.render(
      {
        ...failed,
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["q1"],
          turnId: TURN_ID,
          status: "retry-required",
        },
        queued: [
          { id: "q1", text: "How is my form?", command: false, restored: true },
          { id: "q2", text: "/status", command: true, restored: true },
        ],
      },
      controls(),
    );

    const surface = published.at(-1);
    expect(surface?.notice).toBeNull();
    expect(surface?.noticeRetry).toBe(false);
    expect(surface?.queued.map((message) => message.id)).toEqual(["q2"]);
    expect(surface?.messages.find((message) => message.id === "m1")).toMatchObject({
      retry: true,
      error: "Rate limited — please try again shortly.",
    });
  });

  it("retries an interrupted send with no coach text from the athlete message", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    adapter.view.render({ ...submitted(), status: "interrupted" }, controls());
    const surface = published.at(-1);
    expect(surface?.noticeRetry).toBe(false);
    expect(surface?.messages.find((message) => message.id === "m1")).toMatchObject({ retry: true });
  });

  it("pins a partial coach reply on the notice and omits claimed queue rows", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const { state: partial } = delta(submitted(), "Keep Tuesday easy.");
    adapter.view.render(
      {
        ...partial,
        status: "interrupted",
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["q1"],
          turnId: TURN_ID,
          status: "retry-required",
        },
        queued: [
          { id: "q1", text: "How is my form?", command: false, restored: true },
          { id: "q2", text: "/status", command: true, restored: true },
        ],
      },
      controls(),
    );
    const surface = published.at(-1);
    expect(surface?.noticeRetry).toBe(true);
    expect(surface?.notice).toBe(CHAT_RESPONSE_STOPPED_COPY);
    expect(surface?.messages.some((message) => message.retry === true)).toBe(false);
    expect(surface?.queued.map((message) => message.id)).toEqual(["q2"]);
  });

  it("shows a failed Discard on the notice when no other message waits", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const failure = "We couldn’t remove that saved message. Try again.";
    const recovering: ChatState = {
      ...submitted(),
      status: "idle",
      retryRequired: {
        claimId: "claim-1",
        queuedMessageIds: ["q1"],
        turnId: TURN_ID,
        status: "retry-required",
      },
      queued: [{ id: "q1", text: "How is my form?", command: false, restored: true }],
    };

    adapter.view.render(recovering, controls({ queueMutationError: failure }));
    expect(published.at(-1)).toMatchObject({ notice: failure, noticeTone: "danger" });

    adapter.view.render(
      {
        ...recovering,
        queued: [
          ...recovering.queued,
          { id: "q2", text: "And my long ride?", command: false, restored: true },
        ],
      },
      controls({ queueMutationError: failure }),
    );
    expect(published.at(-1)?.notice).not.toBe(failure);
    expect(published.at(-1)?.queueMutationError).toBe(failure);
  });

  it("retries a restored failed send from the hydrated athlete message", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    adapter.view.render(
      {
        ...EMPTY_CHAT_STATE,
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["q1"],
          turnId: TURN_ID,
          status: "retry-required",
        },
        queued: [
          { id: "q1", text: "Try this again", command: false, restored: true },
          { id: "q2", text: "/status", command: true, restored: true },
        ],
      },
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 1,
          change: "initial",
          items: timelineItems([
            {
              kind: "turn",
              turnId: TURN_ID,
              completedAt: "2001-01-01T00:00:00.000Z",
              athleteText: "Try this again",
              coachText: "",
              delivery: "interrupted",
            },
          ]),
        },
      }),
    );
    const surface = published.at(-1);
    const athlete = surface?.timeline.find(
      (item) => item.kind === "message" && item.message.id === `history:athlete:${TURN_ID}`,
    );
    expect(athlete).toMatchObject({
      kind: "message",
      message: { id: `history:athlete:${TURN_ID}`, retry: true, text: "Try this again" },
    });
    expect(surface?.noticeRetry).toBe(false);
    expect(surface?.queued.map((message) => message.id)).toEqual(["q2"]);
  });

  it("keeps restored partial-reply recovery on the notice after relaunch", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    adapter.view.render(
      {
        ...EMPTY_CHAT_STATE,
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["q1"],
          turnId: TURN_ID,
          status: "retry-required",
        },
        queued: [
          { id: "q1", text: "Try this again", command: false, restored: true },
          { id: "q2", text: "/status", command: true, restored: true },
        ],
      },
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 1,
          change: "initial",
          items: timelineItems([
            {
              kind: "turn",
              turnId: TURN_ID,
              completedAt: "2001-01-01T00:00:00.000Z",
              athleteText: "Try this again",
              coachText: "Keep Tuesday easy.",
              delivery: "interrupted",
            },
          ]),
        },
      }),
    );
    const surface = published.at(-1);
    expect(surface?.noticeRetry).toBe(true);
    expect(surface?.notice).toBe(CHAT_RESPONSE_STOPPED_COPY);
    expect(
      surface?.timeline.some((item) => item.kind === "message" && item.message.retry === true),
    ).toBe(false);
    expect(surface?.queued.map((message) => message.id)).toEqual(["q2"]);
  });

  it("keeps restored stopped copy from a retry-required queue snapshot on the notice", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const state = reduceChatState(EMPTY_CHAT_STATE, {
      type: "queue-snapshot",
      snapshot: {
        schemaVersion: 1,
        revision: 1,
        items: [
          {
            queuedMessageId: "q1",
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
          queuedMessageIds: ["q1"],
          turnId: TURN_ID,
          status: "retry-required",
        },
      },
    });
    expect(state.progress).toBe(CHAT_RESPONSE_STOPPED_COPY);
    adapter.view.render(
      state,
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 1,
          change: "initial",
          items: timelineItems([
            {
              kind: "turn",
              turnId: TURN_ID,
              completedAt: "2001-01-01T00:00:00.000Z",
              athleteText: "Try this again",
              coachText: "Keep Tuesday easy.",
              delivery: "interrupted",
            },
          ]),
        },
      }),
    );
    const surface = published.at(-1);
    expect(surface?.noticeRetry).toBe(true);
    expect(surface?.notice).toBe(CHAT_RESPONSE_STOPPED_COPY);
  });

  it("carries hydrated history through the port and flags it for the reset copy", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const live = submitted();

    adapter.view.render(
      {
        ...live,
        messages: mergeHydratedMessages(live.messages, [
          {
            kind: "turn",
            turnId: "persisted-1",
            completedAt: "2001-01-01T00:00:00.000Z",
            athleteText: "Persisted athlete",
            coachText: "Persisted coach",
          },
        ]),
      },
      controls(),
    );

    const surface = published.at(-1);
    expect(surface?.messages.map((message) => [message.id, message.historical])).toEqual([
      ["history:athlete:persisted-1", true],
      ["history:coach:persisted-1", true],
      ["m1", false],
    ]);
  });

  it("projects persisted attachment references on a relaunched historical message", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const attachments = [
      {
        attachmentId: "attachment-1",
        displayName: "training-notes.txt",
        kind: "document" as const,
        extension: "txt" as const,
      },
    ];

    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 1,
          change: "initial",
          items: timelineItems([
            {
              kind: "turn",
              turnId: "persisted-attachment",
              completedAt: "2001-01-01T00:00:00.000Z",
              athleteText: "Review this file",
              coachText: "Reviewed",
              attachments,
            },
          ]),
        },
      }),
    );

    expect(published.at(-1)?.timeline[0]).toMatchObject({
      kind: "message",
      message: { role: "athlete", historical: true, attachments },
    });
  });

  it("projects one historical athlete row and only the newest Coach retry attempt", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const interrupted = {
      kind: "turn" as const,
      turnId: "persisted-retry",
      completedAt: "2001-01-01T00:00:00.000Z",
      athleteText: "First",
      coachText: "Partial",
      delivery: "interrupted" as const,
    };

    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 1,
          change: "initial",
          items: timelineItems([
            interrupted,
            {
              kind: "turn",
              turnId: "persisted-retry",
              completedAt: "2001-01-01T00:01:00.000Z",
              athleteText: "First",
              coachText: "Recovered",
            },
          ]),
        },
      }),
    );

    expect(
      published.at(-1)?.timeline.map((item) =>
        item.kind === "message"
          ? {
              id: item.message.id,
              role: item.message.role,
              text: item.message.text,
              delivery: item.message.delivery,
            }
          : { kind: item.kind },
      ),
    ).toEqual([
      {
        id: "history:athlete:persisted-retry",
        role: "athlete",
        text: "First",
        delivery: "complete",
      },
      {
        id: "history:coach:persisted-retry:attempt:2",
        role: "coach",
        text: "Recovered",
        delivery: "complete",
      },
    ]);
  });

  it("keeps sending available while a turn streams and exposes the queue for the strip", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    let state = submitted("Plan my week");
    state = reduceChatState(state, { type: "enqueue", id: "queued-1", text: "And my long ride?" });
    state = reduceChatState(state, { type: "enqueue", id: "queued-2", text: "/status" });

    adapter.view.render(state, controls());

    expect(published.at(-1)).toMatchObject({
      status: "streaming",
      sendDisabled: false,
      inputDisabled: false,
      queued: [
        { id: "queued-1", text: "And my long ride?", command: false },
        { id: "queued-2", text: "/status", command: true },
      ],
    });
  });

  it("republishes only when the queue itself changes", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const streaming = submitted("Plan my week");
    const withQueue = reduceChatState(streaming, {
      type: "enqueue",
      id: "queued-1",
      text: "And my long ride?",
    });

    adapter.view.render(withQueue, controls());
    adapter.view.render(
      { ...withQueue, queued: [{ id: "queued-1", text: "And my long ride?", command: false }] },
      controls(),
    );
    expect(published).toHaveLength(1);

    adapter.view.render(reduceChatState(withQueue, { type: "dequeue-group" }), controls());
    expect(published).toHaveLength(2);
    expect(published.at(-1)?.queued).toEqual([]);
  });

  it("rejects a transcript that repeats a message id", () => {
    const adapter = createChatViewAdapter({ publish: () => {} });
    const message = {
      id: "m1",
      role: "athlete",
      text: "one",
      delivery: "complete",
    } as const;

    expect(() =>
      adapter.view.render({ ...EMPTY_CHAT_STATE, messages: [message, message] }),
    ).toThrow(TypeError);
  });
});

describe("chat scroll anchor", () => {
  function host(scrollHeight: number, clientHeight: number, scrollTop: number): HTMLElement {
    const element = document.createElement("div");
    let height = scrollHeight;
    let viewportHeight = clientHeight;
    Object.defineProperty(element, "scrollHeight", { get: () => height, configurable: true });
    Object.defineProperty(element, "clientHeight", {
      get: () => viewportHeight,
      configurable: true,
    });
    element.scrollTop = scrollTop;
    Object.defineProperty(element, "grow", {
      value: (next: number) => {
        height = next;
      },
    });
    Object.defineProperty(element, "resize", {
      value: (next: number) => {
        viewportHeight = next;
      },
    });
    return element;
  }

  function grow(element: HTMLElement, next: number): void {
    (element as HTMLElement & { grow: (value: number) => void }).grow(next);
  }

  function resize(element: HTMLElement, next: number): void {
    (element as HTMLElement & { resize: (value: number) => void }).resize(next);
  }

  it("follows the newest message when the athlete is already at the bottom", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1000, 400, 600);
    anchor.attach(element);

    anchor.capture();
    grow(element, 1200);
    anchor.apply({ hydrationChanged: false, hydrationChange: "none" });

    expect(element.scrollTop).toBe(1200);
  });

  it("leaves the viewport alone when the athlete has scrolled up", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1000, 400, 100);
    anchor.attach(element);

    anchor.capture();
    grow(element, 1200);
    anchor.apply({ hydrationChanged: false, hydrationChange: "none" });

    expect(element.scrollTop).toBe(100);
  });

  it("preserves the reading position while a connected host is hidden", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1200, 400, 500);
    document.body.append(element);
    anchor.attach(element);
    anchor.reanchor();
    element.scrollTop = 500;
    element.dispatchEvent(new Event("scroll"));

    grow(element, 0);
    resize(element, 0);
    anchor.capture();
    anchor.apply({ hydrationChanged: false, hydrationChange: "none" });

    expect(element.scrollTop).toBe(500);

    grow(element, 1400);
    resize(element, 400);
    anchor.reanchor();

    expect(element.scrollTop).toBe(500);
    element.remove();
  });

  it("keeps following the newest message when the Coach view is hidden and shown again", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1000, 400, 600);
    document.body.append(element);
    anchor.attach(element);
    anchor.reanchor();

    grow(element, 0);
    resize(element, 0);
    anchor.capture();
    anchor.apply({ hydrationChanged: true, hydrationChange: "newer" });

    grow(element, 1240);
    resize(element, 400);
    anchor.reanchor();

    expect(element.scrollTop).toBe(1240);
    element.remove();
  });

  it("follows a newer Coach entry when the athlete is at the bottom", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1000, 400, 600);
    anchor.attach(element);

    anchor.capture();
    grow(element, 1240);
    anchor.apply({ hydrationChanged: true, hydrationChange: "newer" });

    expect(element.scrollTop).toBe(1240);
  });

  it("shows the athlete's sent message even when they had scrolled up", () => {
    const anchor = createChatScrollAnchor();
    const element = host(2000, 400, 100);
    anchor.attach(element);

    anchor.capture();
    grow(element, 2070);
    anchor.apply({ hydrationChanged: false, hydrationChange: "none", athleteSent: true });

    expect(element.scrollTop).toBe(2070);
  });

  it("keeps the newest message in view when the composer grows", () => {
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    try {
      const following = host(1000, 400, 600);
      const reading = host(1000, 400, 100);
      const anchor = createChatScrollAnchor();
      const other = createChatScrollAnchor();
      anchor.attach(following);
      other.attach(reading);

      resize(following, 300);
      resize(reading, 300);
      for (const notify of observers) notify();

      expect(following.scrollTop).toBe(1000);
      expect(reading.scrollTop).toBe(100);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the newest message in view when a row grows on its own", () => {
    const observed: Element[] = [];
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe(target: Element): void {
          observed.push(target);
        }
        disconnect(): void {}
      },
    );
    try {
      const element = host(1000, 400, 600);
      const thread = document.createElement("div");
      element.append(thread);
      const anchor = createChatScrollAnchor();
      anchor.attach(element);

      grow(element, 1012);
      for (const notify of observers) notify();

      expect(observed).toEqual([element, thread]);
      expect(element.scrollTop).toBe(1012);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stays on a search result when the composer grows after the jump", () => {
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    try {
      const element = host(1000, 400, 600);
      const anchor = createChatScrollAnchor();
      anchor.attach(element);

      anchor.capture();
      grow(element, 3000);
      anchor.apply({ hydrationChanged: true, hydrationChange: "window" });
      resize(element, 300);
      for (const notify of observers) notify();

      expect(element.scrollTop).toBe(600);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("jumps to the newest message on the initial hydration", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1000, 400, 0);
    anchor.attach(element);

    anchor.capture();
    grow(element, 2000);
    anchor.apply({ hydrationChanged: true, hydrationChange: "initial" });

    expect(element.scrollTop).toBe(2000);
  });

  it("reanchors a hidden initial hydration after the host becomes visible", () => {
    const anchor = createChatScrollAnchor();
    const element = host(400, 400, 0);
    document.body.append(element);
    anchor.attach(element);
    anchor.reanchor();

    grow(element, 0);
    resize(element, 0);
    element.scrollTop = 0;

    anchor.capture();
    anchor.apply({ hydrationChanged: true, hydrationChange: "initial" });
    grow(element, 2000);
    resize(element, 400);
    anchor.reanchor();

    expect(element.scrollTop).toBe(2000);

    element.scrollTop = 600;
    anchor.reanchor();

    expect(element.scrollTop).toBe(600);
    element.remove();
  });

  it("does not reanchor a visible initial hydration", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1000, 400, 0);
    anchor.attach(element);

    anchor.capture();
    anchor.apply({ hydrationChanged: true, hydrationChange: "initial" });
    element.scrollTop = 300;
    grow(element, 2000);
    anchor.reanchor();

    expect(element.scrollTop).toBe(300);
  });

  it("holds the anchor row in place when the layout above it shifts", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1000, 400, 100);
    document.body.append(element);
    const row = document.createElement("article");
    row.dataset.messageId = "m1";
    element.append(row);
    let rowTop = 300;
    row.getBoundingClientRect = () =>
      ({ top: rowTop, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0 }) as DOMRect;
    anchor.attach(element);

    anchor.capture();
    rowTop = 520;
    grow(element, 1400);
    anchor.apply({ hydrationChanged: true, hydrationChange: "prepend" });

    expect(element.scrollTop).toBe(320);
    element.remove();
  });

  it("leaves the reading position alone when a search window or a later page loads", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1000, 400, 600);
    anchor.attach(element);

    for (const hydrationChange of ["window", "append"] as const) {
      anchor.capture();
      grow(element, element.scrollHeight + 500);
      anchor.apply({ hydrationChanged: true, hydrationChange });
      expect(element.scrollTop).toBe(600);
    }
  });

  it("preserves the reading position when earlier messages are prepended", () => {
    const anchor = createChatScrollAnchor();
    const element = host(1000, 400, 120);
    anchor.attach(element);

    anchor.capture();
    grow(element, 1700);
    anchor.apply({ hydrationChanged: true, hydrationChange: "prepend" });

    expect(element.scrollTop).toBe(820);
  });
});

const renders = { transcript: 0 };

function Probe(): null {
  useEnduragentStore((state) => state.chat.messages);
  renders.transcript += 1;
  return null;
}

function Harness(): ReactElement {
  return (
    <>
      <ChatSurface />
      <Probe />
    </>
  );
}

function coachText(): string {
  return document.querySelector(".chat-message--coach .chat-message__text")?.textContent ?? "";
}

describe("streaming fast path", () => {
  beforeEach(() => {
    renders.transcript = 0;
    useEnduragentStore.setState({
      activeView: "chat",
      chat: EMPTY_CHAT_SURFACE,
      firstSync: { status: "idle" },
      chatActions: null,
      onboarding: READY_ONBOARDING,
    });
  });

  afterEach(() => {
    useEnduragentStore.setState({ chat: EMPTY_CHAT_SURFACE });
    resetChatStream();
  });

  it("appends deltas into the transcript without re-rendering the message list", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const adapter = createChatViewAdapter({
      publish: (next) => useEnduragentStore.getState().setChatSurface(next),
    });
    const send = (state: ChatState, next?: ChatViewControls): void => {
      act(() => {
        adapter.view.render(state, next);
      });
    };

    render(<Harness />);
    const mounted = renders.transcript;

    let state = submitted("Plan my week");
    send(state, controls());
    expect(renders.transcript).toBe(mounted + 1);
    expect(document.querySelectorAll(".chat-message")).toHaveLength(1);

    const first = delta(state, "Ride ");
    state = first.state;
    send(state, first.controls);
    const afterFirstDelta = renders.transcript;
    expect(afterFirstDelta).toBe(mounted + 2);
    expect(document.querySelectorAll(".chat-message")).toHaveLength(2);
    const textNode = document.querySelector(".chat-message--coach .chat-message__text");

    for (const chunk of ["steady ", "on ", "Tuesday."]) {
      const step = delta(state, chunk);
      state = step.state;
      send(state, step.controls);
    }

    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(renders.transcript).toBe(afterFirstDelta);
    expect(coachText()).toBe("Ride steady on Tuesday.");
    expect(document.querySelector(".chat-message--coach .chat-message__text")).toBe(textNode);
    expect(document.querySelectorAll(".chat-message")).toHaveLength(2);

    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "final-text", turnId: TURN_ID, text: "Ride **steady** on Tuesday." },
    });
    send(state, controls());
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(renders.transcript).toBe(afterFirstDelta);
    expect(coachText()).toBe("Ride steady on Tuesday.");
    expect(document.querySelector(".chat-message--coach strong")?.textContent).toBe("steady");

    state = reduceChatState(state, { type: "complete", requestKey: 1 });
    send(state, controls());
    expect(renders.transcript).toBe(afterFirstDelta + 1);
    expect(document.querySelector(".chat-message--coach strong")?.textContent).toBe("steady");
    expect(document.querySelector(".chat-message--coach")?.hasAttribute("aria-busy")).toBe(false);
  });

  it("keeps the coach row and its streaming target across the whole turn", () => {
    const adapter = createChatViewAdapter({
      publish: (next) => useEnduragentStore.getState().setChatSurface(next),
    });
    const send = (state: ChatState, next?: ChatViewControls): void => {
      act(() => {
        adapter.view.render(state, next);
      });
    };

    render(<Harness />);
    let state = submitted("Plan my week");
    send(state, controls());
    const first = delta(state, "Easy spin.");
    state = first.state;
    send(state, first.controls);

    const row = document.querySelector(".chat-message--coach");
    expect(row?.getAttribute("aria-busy")).toBe("true");

    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "final-text", turnId: TURN_ID, text: "Easy spin." },
    });
    send(state, controls());
    state = reduceChatState(state, { type: "complete", requestKey: 1 });
    send(state, controls());

    expect(document.querySelector(".chat-message--coach")).toBe(row);
    expect(coachText()).toBe("Easy spin.");
  });

  it("preserves buffered streaming text across host detach and remount until retained out", () => {
    const buffer = createChatStreamBuffer();
    const firstHost = document.createElement("div");
    const secondHost = document.createElement("div");

    buffer.set("m2", "Partial ");
    buffer.attach("m2", firstHost);
    expect(firstHost.textContent).toBe("Partial ");

    buffer.attach("m2", null);
    expect(buffer.read("m2")).toBe("Partial ");

    buffer.append("m2", "reply.");
    expect(buffer.read("m2")).toBe("Partial reply.");

    buffer.attach("m2", secondHost);
    expect(secondHost.textContent).toBe("Partial reply.");

    buffer.retain(new Set());
    expect(buffer.read("m2")).toBe("");
  });

  it("re-paints buffered streaming text immediately when StreamingMessage remounts", () => {
    chatStreamBuffer.set("m2", "Already streamed");
    const firstMount = render(<StreamingMessage messageId="m2" />);
    expect(firstMount.container.textContent).toBe("Already streamed");

    firstMount.unmount();
    expect(chatStreamBuffer.read("m2")).toBe("Already streamed");

    const secondMount = render(<StreamingMessage messageId="m2" />);
    expect(secondMount.container.textContent).toBe("Already streamed");
  });
});

describe("follow-latest anchoring", () => {
  const ROW_HEIGHT = 400;
  const VIEWPORT = 200;

  function conversation(): HTMLElement {
    const element = document.querySelector('main[aria-label="Coaching conversation"]');
    if (!(element instanceof HTMLElement)) throw new TypeError("conversation missing");
    let scrollTop = 0;
    Object.defineProperty(element, "clientHeight", { configurable: true, get: () => VIEWPORT });
    Object.defineProperty(element, "scrollHeight", {
      configurable: true,
      get: () => VIEWPORT + element.querySelectorAll(".chat-message").length * ROW_HEIGHT,
    });
    Object.defineProperty(element, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (next: number) => {
        scrollTop = next;
      },
    });
    return element;
  }

  function changedKeys(left: ChatSurfaceState, right: ChatSurfaceState): string[] {
    return Object.keys(right).filter(
      (key) => left[key as keyof ChatSurfaceState] !== right[key as keyof ChatSurfaceState],
    );
  }

  beforeEach(() => {
    useEnduragentStore.setState({
      activeView: "chat",
      chat: EMPTY_CHAT_SURFACE,
      firstSync: { status: "idle" },
      chatActions: null,
    });
  });

  afterEach(() => {
    useEnduragentStore.setState({ chat: EMPTY_CHAT_SURFACE });
    resetChatStream();
  });

  it("scrolls to the newest row on a publish that only changes the transcript", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({
      publish: (next) => {
        published.push(next);
        useEnduragentStore.getState().setChatSurface(next);
      },
    });
    const send = (state: ChatState, next?: ChatViewControls): void => {
      act(() => {
        adapter.view.render(state, next);
      });
    };

    render(<ChatSurface />);
    const host = conversation();

    let state = submitted("Plan my week");
    send(state, controls());
    expect(document.querySelectorAll(".chat-message")).toHaveLength(1);
    expect(host.scrollTop).toBe(VIEWPORT + ROW_HEIGHT);

    const first = delta(state, "Ride ");
    state = first.state;
    send(state, first.controls);

    expect(published).toHaveLength(2);
    expect(changedKeys(published[0], published[1])).toEqual([
      "messages",
      "timeline",
      "coachProgress",
    ]);
    expect(published[1].status).toBe("streaming");
    expect(document.querySelectorAll(".chat-message")).toHaveLength(2);
    expect(host.scrollTop).toBe(VIEWPORT + 2 * ROW_HEIGHT);
  });

  it("jumps to the newest message when history hydrates under a scrolled-up transcript", () => {
    const adapter = createChatViewAdapter({
      publish: (next) => useEnduragentStore.getState().setChatSurface(next),
    });
    const send = (state: ChatState, next?: ChatViewControls): void => {
      act(() => {
        adapter.view.render(state, next);
      });
    };

    render(<ChatSurface />);
    const host = conversation();
    const live = submitted("Plan my week");
    send(live, controls());

    host.scrollTop = 0;
    send(
      {
        ...live,
        messages: mergeHydratedMessages(live.messages, [
          {
            kind: "turn",
            turnId: "persisted-1",
            completedAt: "2001-01-01T00:00:00.000Z",
            athleteText: "Persisted athlete",
            coachText: "Persisted coach",
          },
        ]),
      },
      controls({
        hydration: {
          status: "ready",
          hasEarlier: false,
          hasLater: false,
          revision: 2,
          change: "initial",
          items: [],
        },
      }),
    );

    expect(document.querySelectorAll(".chat-message")).toHaveLength(3);
    expect(host.scrollTop).toBe(VIEWPORT + 3 * ROW_HEIGHT);
  });
});

describe("composer during Plan creation", () => {
  function creation(
    value: NonNullable<ChatViewControls["planCreation"]>["value"],
    editing: NonNullable<ChatViewControls["planCreation"]>["editing"] = null,
  ): NonNullable<ChatViewControls["planCreation"]> {
    return {
      value,
      loaded: true,
      busy: false,
      error: null,
      notice: null,
      editing,
      limits: null,
      draftChanged: false,
      discardConfirmationOpen: false,
      activateConfirmationOpen: false,
      activePlanKnowledge: { kind: "unknown" },
      discardEvents: [],
      focusRequest: null,
    };
  }

  it("never locks the composer and asks for Draft changes while the Draft shows", () => {
    const published: ChatSurfaceState[] = [];
    const adapter = createChatViewAdapter({ publish: (next) => published.push(next) });
    const open = { inputDisabled: false, sendDisabled: false };
    for (const step of ["goal", "week", "limits"] as const) {
      adapter.view.render(
        EMPTY_CHAT_STATE,
        controls({ planCreation: creation(planCreationCard(step)) }),
      );
      expect(published.at(-1)).toMatchObject({
        ...open,
        composerPlaceholder: CHAT_MESSAGE_PLACEHOLDER_COPY,
      });
    }
    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({ planCreation: creation(planCreationCard("draft")) }),
    );
    expect(published.at(-1)).toMatchObject({
      ...open,
      composerPlaceholder: CHAT_DRAFT_PLACEHOLDER_COPY,
    });
    adapter.view.render(
      EMPTY_CHAT_STATE,
      controls({ planCreation: creation(planCreationCard("draft"), "week") }),
    );
    expect(published.at(-1)).toMatchObject({
      ...open,
      composerPlaceholder: CHAT_MESSAGE_PLACEHOLDER_COPY,
    });
  });
});
