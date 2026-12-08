import { describe, expect, it } from "vitest";
import {
  CHAT_RESPONSE_STOPPED_COPY,
  CHAT_WORKING_COPY,
  DESKTOP_CHAT_ID,
  EMPTY_CHAT_STATE,
  nextDrainGroup,
  reduceChatState,
  type ChatState,
} from "../src/turn-state";

function started(requestKey = 1): ChatState {
  return reduceChatState(EMPTY_CHAT_STATE, {
    type: "submit",
    requestKey,
    occurredAtMs: 0,
    userMessage: "How should I train?",
    userMessageId: "message-1",
    assistantMessageId: "message-2",
    includeUser: true,
  });
}

function queued(state: ChatState, ...texts: readonly string[]): ChatState {
  return texts.reduce(
    (next, text, index) =>
      reduceChatState(next, { type: "enqueue", id: `queued-${index + 1}`, text }),
    state,
  );
}

describe("desktop turn state", () => {
  it("keeps the queue ids a send carries on its active turn, and none for a send without them", () => {
    const send = (queuedMessageIds?: readonly string[]) =>
      reduceChatState(EMPTY_CHAT_STATE, {
        type: "submit",
        requestKey: 1,
        occurredAtMs: 0,
        userMessage: "How should I train?",
        userMessageId: "message-1",
        assistantMessageId: "message-2",
        includeUser: true,
        ...(queuedMessageIds === undefined ? {} : { queuedMessageIds }),
      });

    expect(send(["queued-1", "queued-2"]).activeTurn?.queuedMessageIds).toEqual([
      "queued-1",
      "queued-2",
    ]);
    expect(send([]).activeTurn).not.toHaveProperty("queuedMessageIds");
    expect(send().activeTurn).not.toHaveProperty("queuedMessageIds");
  });

  it("keeps an active durable claim hidden across newer queue snapshots", () => {
    const item = (id: string, position: number) => ({
      queuedMessageId: id,
      messageId: `message-${id}`,
      submissionId: `submission-${id}`,
      text: id,
      kind: "ordinary" as const,
      attachmentIds: [],
      position,
      restored: false,
    });
    let state = reduceChatState(EMPTY_CHAT_STATE, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 1, items: [item("head", 0)] },
    });
    state = reduceChatState(state, { type: "queue-claimed", ids: ["head"] });
    state = reduceChatState(state, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 2, items: [item("head", 0), item("later", 1)] },
    });
    expect(state.queued.map(({ id }) => id)).toEqual(["later"]);
    expect(state.activeQueueClaimIds).toEqual(["head"]);

    state = reduceChatState(state, {
      type: "queue-snapshot",
      snapshot: {
        schemaVersion: 1,
        revision: 3,
        items: [item("head", 0), item("later", 1)],
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["head"],
          turnId: "turn-1",
          status: "retry-required",
        },
      },
    });
    expect(state.queued.map(({ id }) => id)).toEqual(["head", "later"]);
    expect(state.activeQueueClaimIds).toEqual([]);
    expect(state.progress).toBe(CHAT_RESPONSE_STOPPED_COPY);
  });

  it("restores stopped copy when relaunch hydrates retryRequired without progress", () => {
    const state = reduceChatState(EMPTY_CHAT_STATE, {
      type: "queue-snapshot",
      snapshot: {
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
    });
    expect(state.retryRequired?.claimId).toBe("claim-1");
    expect(state.progress).toBe(CHAT_RESPONSE_STOPPED_COPY);
    expect(state.status).toBe("idle");
  });

  it("keeps live interrupt copy when retryRequired arrives later", () => {
    let state = started();
    state = reduceChatState(state, {
      type: "interrupt",
      requestKey: 1,
      copy: "Connection interrupted. Your partial response is preserved.",
    });
    state = reduceChatState(state, {
      type: "queue-snapshot",
      snapshot: {
        schemaVersion: 1,
        revision: 1,
        items: [
          {
            queuedMessageId: "queued-1",
            messageId: "message-1",
            submissionId: "submission-1",
            text: "How should I train?",
            kind: "ordinary",
            attachmentIds: [],
            position: 0,
            restored: false,
          },
        ],
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["queued-1"],
          turnId: "turn-1",
          status: "retry-required",
        },
      },
    });
    expect(state.progress).toBe("Connection interrupted. Your partial response is preserved.");
  });

  it("does not restore stopped copy onto a streaming turn", () => {
    let streaming = started();
    streaming = reduceChatState(streaming, {
      type: "event",
      requestKey: 1,
      event: { type: "text_delta", turnId: "turn-1", delta: "Partial" },
    });
    expect(streaming.status).toBe("streaming");
    expect(streaming.progress).toBeNull();
    const next = reduceChatState(streaming, {
      type: "queue-snapshot",
      snapshot: {
        schemaVersion: 1,
        revision: 1,
        items: [
          {
            queuedMessageId: "queued-1",
            messageId: "message-1",
            submissionId: "submission-1",
            text: "How should I train?",
            kind: "ordinary",
            attachmentIds: [],
            position: 0,
            restored: false,
          },
        ],
        retryRequired: {
          claimId: "claim-1",
          queuedMessageIds: ["queued-1"],
          turnId: "turn-1",
          status: "retry-required",
        },
      },
    });
    expect(next.status).toBe("streaming");
    expect(next.progress).toBeNull();
  });

  it("clears restored stopped copy when retryRequired leaves an idle chat", () => {
    let state = reduceChatState(EMPTY_CHAT_STATE, {
      type: "queue-snapshot",
      snapshot: {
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
    });
    expect(state.progress).toBe(CHAT_RESPONSE_STOPPED_COPY);
    state = reduceChatState(state, {
      type: "queue-snapshot",
      snapshot: {
        schemaVersion: 1,
        revision: 2,
        items: [
          {
            queuedMessageId: "queued-2",
            messageId: "message-2",
            submissionId: "submission-2",
            text: "Later",
            kind: "ordinary",
            attachmentIds: [],
            position: 0,
            restored: false,
          },
        ],
      },
    });
    expect(state.retryRequired).toBeNull();
    expect(state.progress).toBeNull();
  });

  it("accepts initial zero, equal, and idle restarted zero revisions while ignoring stale out-of-order snapshots", () => {
    const item = (id: string, position: number) => ({
      queuedMessageId: id,
      messageId: `message-${id}`,
      submissionId: `submission-${id}`,
      text: id,
      kind: "ordinary" as const,
      attachmentIds: [],
      position,
      restored: false,
    });
    const initialZero = reduceChatState(EMPTY_CHAT_STATE, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 0, items: [] },
    });
    expect(initialZero.queueRevision).toBe(0);

    let state = reduceChatState(initialZero, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 2, items: [item("first", 0)] },
    });
    state = reduceChatState(state, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 2, items: [] },
    });
    expect(state.queued).toEqual([]);
    expect(state.queueRevision).toBe(2);

    const streaming = reduceChatState(
      reduceChatState(started(), {
        type: "queue-snapshot",
        snapshot: { schemaVersion: 1, revision: 3, items: [item("keep", 0)] },
      }),
      {
        type: "queue-snapshot",
        snapshot: { schemaVersion: 1, revision: 2, items: [item("stale", 0)] },
      },
    );
    expect(streaming.queued.map(({ id }) => id)).toEqual(["keep"]);
    expect(streaming.queueRevision).toBe(3);

    const streamingZero = reduceChatState(streaming, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 0, items: [] },
    });
    expect(streamingZero).toBe(streaming);

    const idleHigh = reduceChatState(EMPTY_CHAT_STATE, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 4, items: [item("old", 0)] },
    });
    const idleStale = reduceChatState(idleHigh, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 3, items: [item("stale-idle", 0)] },
    });
    expect(idleStale).toBe(idleHigh);

    const idleRestarted = reduceChatState(idleHigh, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 0, items: [] },
    });
    expect(idleRestarted.queueRevision).toBe(0);
    expect(idleRestarted.queued).toEqual([]);
    const afterRestart = reduceChatState(idleRestarted, {
      type: "queue-snapshot",
      snapshot: { schemaVersion: 1, revision: 1, items: [item("fresh", 0)] },
    });
    expect(afterRestart.queued.map(({ id }) => id)).toEqual(["fresh"]);
  });
  it("owns the one desktop conversation identity", () => {
    expect(DESKTOP_CHAT_ID).toBe("desktop");
  });

  it("starts with one generic working state and clears it on the first substantive text", () => {
    let state = started();
    expect(state.progress).toBe(CHAT_WORKING_COPY);
    expect(state.messages).toMatchObject([
      { id: "message-1", role: "athlete", text: "How should I train?" },
      { id: "message-2", role: "coach", text: "", delivery: "streaming" },
    ]);

    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "text_delta", turnId: "turn-1", delta: " \n" },
    });
    expect(state.progress).toBe(CHAT_WORKING_COPY);
    expect(state.activeTurn?.draft).toBe(" \n");
    expect(state.messages.at(-1)?.text).toBe("");

    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "text_delta", turnId: "turn-1", delta: "Ride easy." },
    });
    expect(state.progress).toBeNull();
    expect(state.messages.at(-1)?.text).toBe(" \nRide easy.");
  });

  it("clears generic progress on final text but keeps replacement tool progress", () => {
    const finalOnly = reduceChatState(started(), {
      type: "event",
      requestKey: 1,
      event: { type: "final-text", turnId: "turn-1", text: "Ride easy." },
    });
    expect(finalOnly.progress).toBeNull();

    let state = started();
    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "tool-start", turnId: "turn-1", toolName: "training_data" },
    });
    expect(state.progress).toBe("Checking your training data…");

    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "final-text", turnId: "turn-1", text: "Ride easy." },
    });
    expect(state.progress).toBe("Checking your training data…");
  });

  it("binds a typed Plan reference to the active coach message", () => {
    const state = reduceChatState(started(), {
      type: "event",
      requestKey: 1,
      event: {
        type: "plan-reference",
        turnId: "turn-1",
        selection: { kind: "current_week", planId: "plan-1", weekNumber: 1 },
      },
    });
    expect(state.messages.at(-1)?.planReference).toEqual({
      kind: "current_week",
      planId: "plan-1",
      weekNumber: 1,
    });
  });

  it.each(["", " \n\t"])(
    "does not complete or expose a whitespace-only final text %j",
    (finalText) => {
      let state = reduceChatState(EMPTY_CHAT_STATE, {
        type: "submit",
        requestKey: 1,
        occurredAtMs: 0,
        userMessage: "How should I train?",
        userMessageId: "message-1",
        assistantMessageId: "message-2",
        includeUser: true,
      });
      state = reduceChatState(state, {
        type: "event",
        requestKey: 1,
        event: { type: "final-text", turnId: "turn-1", text: finalText },
      });

      expect(state.activeTurn?.finalText).toBe(finalText);
      expect(state.messages.at(-1)?.text).toBe("");
      expect(reduceChatState(state, { type: "complete", requestKey: 1 })).toBe(state);
    },
  );

  it("streams ordered deltas and replaces them with canonical final text", () => {
    let state = started();
    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "text_delta", turnId: "turn-1", delta: "Hel" },
    });
    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "text_delta", turnId: "turn-1", delta: "lo" },
    });
    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "final-text", turnId: "turn-1", text: "Hello." },
    });
    state = reduceChatState(state, { type: "complete", requestKey: 1 });
    expect(state.messages.at(-1)).toMatchObject({ text: "Hello.", delivery: "complete" });
  });

  it("accepts optional start and retains safe contract error fields", () => {
    let state = started();
    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "turn-start", turnId: "turn-1", chatId: "desktop" },
    });
    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: {
        type: "error",
        turnId: "turn-1",
        chatId: "desktop",
        error_class: "unknown",
        kind: "provider-down",
        athleteMessage: "Please try later.",
        overflowAttempts: 0,
        timeoutAttempts: 0,
        rateLimitAttempts: 0,
        duration_ms: 1,
        compactions: 0,
      },
    });
    expect(state.activeTurn?.error).toEqual({
      kind: "provider-down",
      athleteMessage: "Please try later.",
    });
  });

  it("binds both live row identities to the durable turn without changing row keys", () => {
    const state = started();

    const bound = reduceChatState(state, {
      type: "bind-turn",
      requestKey: 1,
      turnId: "turn-1",
    });

    expect(bound.messages).toMatchObject([
      { id: "message-1", turnId: "turn-1", role: "athlete" },
      { id: "message-2", turnId: "turn-1", role: "coach" },
    ]);
    expect(bound.activeTurn?.turnId).toBe("turn-1");
  });

  it("clears a contract error only for a matching interrupted retry", () => {
    let state = reduceChatState(started(), {
      type: "event",
      requestKey: 1,
      event: {
        type: "error",
        turnId: "turn-1",
        chatId: "desktop",
        error_class: "unknown",
        kind: "provider-down",
        athleteMessage: "Please try later.",
        overflowAttempts: 0,
        timeoutAttempts: 0,
        rateLimitAttempts: 0,
        duration_ms: 1,
        compactions: 0,
      },
    });
    expect(reduceChatState(state, { type: "retry-pending", requestKey: 1 })).toBe(state);

    state = reduceChatState(state, {
      type: "interrupt",
      requestKey: 1,
      copy: "Connection interrupted. Your partial response is preserved.",
    });
    expect(state.activeTurn?.error?.athleteMessage).toBe("Please try later.");
    expect(reduceChatState(state, { type: "retry-pending", requestKey: 2 })).toBe(state);

    const retrying = reduceChatState(state, { type: "retry-pending", requestKey: 1 });
    expect(retrying.progress).toBe(CHAT_WORKING_COPY);
    expect(retrying.activeTurn?.error).toBeNull();
  });

  it("ignores stale local request keys and preserves interrupted drafts", () => {
    let state = started(4);
    state = reduceChatState(state, {
      type: "event",
      requestKey: 4,
      event: { type: "text_delta", turnId: "turn-4", delta: "Partial" },
    });
    const stale = reduceChatState(state, {
      type: "event",
      requestKey: 3,
      event: { type: "text_delta", turnId: "turn-3", delta: " hidden" },
    });
    expect(stale).toBe(state);
    const interrupted = reduceChatState(state, {
      type: "interrupt",
      requestKey: 4,
      copy: "Connection interrupted. Your partial response is preserved.",
    });
    expect(interrupted.messages.at(-1)).toMatchObject({
      text: "Partial",
      delivery: "interrupted",
    });
  });

  it("marks a scoped Stop as interrupted with the canonical partial text", () => {
    const state = reduceChatState(started(), {
      type: "event",
      requestKey: 1,
      event: {
        type: "interrupted",
        turnId: "turn-1",
        chatId: DESKTOP_CHAT_ID,
        text: "Canonical partial",
      },
    });

    expect(state).toMatchObject({
      status: "interrupted",
      progress: CHAT_RESPONSE_STOPPED_COPY,
    });
    expect(state.messages.at(-1)).toMatchObject({
      text: "Canonical partial",
      delivery: "interrupted",
    });
  });

  it("keeps a stopped turn's text but leaves recovery when its retry is discarded", () => {
    const bound = reduceChatState(started(), {
      type: "bind-turn",
      requestKey: 1,
      turnId: "turn-1",
    });
    const stopped = reduceChatState(bound, {
      type: "event",
      requestKey: 1,
      event: { type: "interrupted", turnId: "turn-1", chatId: DESKTOP_CHAT_ID, text: "Partial" },
    });

    const discarded = reduceChatState(stopped, { type: "discard-recovery", turnId: "turn-1" });

    expect(discarded).toMatchObject({ status: "idle", progress: null, activeTurn: null });
    expect(discarded.messages).toEqual(stopped.messages);
  });

  describe("retrying a stopped reply", () => {
    const stoppedTurn = (): ChatState =>
      reduceChatState(
        reduceChatState(started(), { type: "bind-turn", requestKey: 1, turnId: "turn-1" }),
        {
          type: "event",
          requestKey: 1,
          event: {
            type: "interrupted",
            turnId: "turn-1",
            chatId: DESKTOP_CHAT_ID,
            text: "Partial",
          },
        },
      );
    const retrying = (state: ChatState, ...deltas: readonly string[]): ChatState =>
      deltas.reduce(
        (next, delta) =>
          reduceChatState(next, {
            type: "event",
            requestKey: 2,
            event: { type: "text_delta", turnId: "turn-1", delta },
          }),
        reduceChatState(
          reduceChatState(state, {
            type: "submit",
            requestKey: 2,
            occurredAtMs: 2,
            userMessage: "How should I train?",
            userMessageId: "retry-athlete",
            assistantMessageId: "retry-coach",
            includeUser: false,
          }),
          { type: "bind-turn", requestKey: 2, turnId: "turn-1" },
        ),
      );
    const visible = (state: ChatState) =>
      state.messages.map(({ role, text }) => `${role}: ${text}`);

    it("replaces the stopped partial once the retried reply completes", () => {
      const streaming = retrying(stoppedTurn(), "Full ");
      expect(visible(streaming)).toEqual([
        "athlete: How should I train?",
        "coach: Partial",
        "coach: Full ",
      ]);
      const completed = reduceChatState(
        reduceChatState(streaming, {
          type: "event",
          requestKey: 2,
          event: { type: "final-text", turnId: "turn-1", text: "Full reply" },
        }),
        { type: "complete", requestKey: 2 },
      );
      expect(visible(completed)).toEqual(["athlete: How should I train?", "coach: Full reply"]);
    });

    it("keeps only the newest partial when the retry is stopped with text", () => {
      const stoppedAgain = reduceChatState(retrying(stoppedTurn(), "Longer"), {
        type: "event",
        requestKey: 2,
        event: { type: "interrupted", turnId: "turn-1", chatId: DESKTOP_CHAT_ID, text: "Longer" },
      });
      expect(visible(stoppedAgain)).toEqual(["athlete: How should I train?", "coach: Longer"]);
    });

    it("keeps the first partial when the retry is stopped before any text", () => {
      const stoppedAgain = reduceChatState(retrying(stoppedTurn()), {
        type: "event",
        requestKey: 2,
        event: { type: "interrupted", turnId: "turn-1", chatId: DESKTOP_CHAT_ID, text: "" },
      });
      expect(visible(stoppedAgain)).toEqual([
        "athlete: How should I train?",
        "coach: Partial",
        "coach: ",
      ]);
    });

    it("keeps an earlier turn's stopped partial when a different turn completes", () => {
      const other = reduceChatState(
        reduceChatState(
          reduceChatState(
            reduceChatState(stoppedTurn(), {
              type: "submit",
              requestKey: 2,
              occurredAtMs: 2,
              userMessage: "Next question",
              userMessageId: "message-3",
              assistantMessageId: "message-4",
              includeUser: true,
            }),
            { type: "bind-turn", requestKey: 2, turnId: "turn-2" },
          ),
          {
            type: "event",
            requestKey: 2,
            event: { type: "final-text", turnId: "turn-2", text: "Next reply" },
          },
        ),
        { type: "complete", requestKey: 2 },
      );
      expect(visible(other)).toEqual([
        "athlete: How should I train?",
        "coach: Partial",
        "athlete: Next question",
        "coach: Next reply",
      ]);
    });
  });

  it("keeps only a stopped turn's saved lines when later retries of it fail and it is discarded", () => {
    const stopped = reduceChatState(
      reduceChatState(started(), { type: "bind-turn", requestKey: 1, turnId: "turn-1" }),
      {
        type: "event",
        requestKey: 1,
        event: { type: "interrupted", turnId: "turn-1", chatId: DESKTOP_CHAT_ID, text: "Partial" },
      },
    );
    const failRetry = (state: ChatState, requestKey: number, draft: string): ChatState => {
      const retrying = reduceChatState(
        reduceChatState(state, {
          type: "submit",
          requestKey,
          occurredAtMs: requestKey,
          userMessage: "How should I train?",
          userMessageId: `retry-athlete-${requestKey}`,
          assistantMessageId: `retry-coach-${requestKey}`,
          includeUser: false,
        }),
        { type: "bind-turn", requestKey, turnId: "turn-1" },
      );
      const drafted =
        draft === ""
          ? retrying
          : reduceChatState(retrying, {
              type: "event",
              requestKey,
              event: { type: "text_delta", turnId: "turn-1", delta: draft },
            });
      return reduceChatState(drafted, { type: "fail", requestKey, copy: "failed" });
    };

    const stopAgain = (state: ChatState, requestKey: number): ChatState =>
      reduceChatState(
        reduceChatState(
          reduceChatState(state, {
            type: "submit",
            requestKey,
            occurredAtMs: requestKey,
            userMessage: "How should I train?",
            userMessageId: `retry-athlete-${requestKey}`,
            assistantMessageId: `retry-coach-${requestKey}`,
            includeUser: false,
          }),
          { type: "bind-turn", requestKey, turnId: "turn-1" },
        ),
        {
          type: "event",
          requestKey,
          event: { type: "interrupted", turnId: "turn-1", chatId: DESKTOP_CHAT_ID, text: "" },
        },
      );

    const saved = [
      { id: "message-1", text: "How should I train?" },
      { id: "message-2", text: "Partial" },
    ];
    for (const [failed, expected] of [
      [failRetry(stopped, 2, ""), saved],
      [failRetry(failRetry(stopped, 2, "Failed draft"), 3, ""), saved],
      [
        stopAgain(failRetry(stopped, 2, "Failed draft"), 3),
        [...saved, { id: "retry-coach-3", text: "" }],
      ],
    ] as const) {
      const discarded = reduceChatState(failed, { type: "discard-recovery", turnId: "turn-1" });
      expect(discarded.messages.map(({ id, text }) => ({ id, text }))).toEqual(expected);
    }
  });

  it("binds a failure before turn-start to the retry claim so Discard drops every attempt", () => {
    const claim = {
      claimId: "claim-1",
      queuedMessageIds: ["queued-1"],
      turnId: "turn-1",
      status: "retry-required" as const,
    };
    const firstFailure = reduceChatState(
      { ...started(), retryRequired: claim },
      { type: "fail", requestKey: 1, copy: "failed" },
    );
    expect(firstFailure.messages.map(({ turnId }) => turnId)).toEqual(["turn-1", "turn-1"]);
    const retryFailure = reduceChatState(
      reduceChatState(firstFailure, {
        type: "submit",
        requestKey: 2,
        occurredAtMs: 2,
        userMessage: "How should I train?",
        userMessageId: "message-3",
        assistantMessageId: "message-4",
        includeUser: false,
      }),
      { type: "fail", requestKey: 2, copy: "failed" },
    );

    expect(
      reduceChatState(retryFailure, { type: "discard-recovery", turnId: "turn-1" }).messages,
    ).toEqual([]);
  });

  it("drops a failed attempt's draft when the turn is stopped on a later retry", () => {
    const failed = reduceChatState(
      reduceChatState(
        reduceChatState(started(), { type: "bind-turn", requestKey: 1, turnId: "turn-1" }),
        {
          type: "event",
          requestKey: 1,
          event: { type: "text_delta", turnId: "turn-1", delta: "D1" },
        },
      ),
      { type: "fail", requestKey: 1, copy: "failed" },
    );
    const stoppedRetry = reduceChatState(
      reduceChatState(
        reduceChatState(failed, {
          type: "submit",
          requestKey: 2,
          occurredAtMs: 2,
          userMessage: "How should I train?",
          userMessageId: "message-3",
          assistantMessageId: "message-4",
          includeUser: false,
        }),
        { type: "bind-turn", requestKey: 2, turnId: "turn-1" },
      ),
      {
        type: "event",
        requestKey: 2,
        event: { type: "interrupted", turnId: "turn-1", chatId: DESKTOP_CHAT_ID, text: "S2" },
      },
    );

    const discarded = reduceChatState(stoppedRetry, { type: "discard-recovery", turnId: "turn-1" });

    expect(discarded.messages.map(({ id, text }) => ({ id, text }))).toEqual([
      { id: "message-1", text: "How should I train?" },
      { id: "message-4", text: "S2" },
    ]);
  });

  it("drops a failed turn's lines when its retry is discarded, bound or not", () => {
    const failedUnbound = reduceChatState(started(), {
      type: "fail",
      requestKey: 1,
      copy: "The coach couldn't respond. Please try again.",
    });
    expect(
      reduceChatState(failedUnbound, { type: "discard-recovery", turnId: "turn-1" }),
    ).toMatchObject({ status: "idle", progress: null, activeTurn: null, messages: [] });

    const firstAttempt = reduceChatState(
      reduceChatState(started(), { type: "bind-turn", requestKey: 1, turnId: "turn-1" }),
      { type: "fail", requestKey: 1, copy: "failed" },
    );
    const retried = reduceChatState(
      reduceChatState(
        reduceChatState(firstAttempt, {
          type: "submit",
          requestKey: 2,
          occurredAtMs: 1,
          userMessage: "How should I train?",
          userMessageId: "message-3",
          assistantMessageId: "message-4",
          includeUser: false,
        }),
        { type: "bind-turn", requestKey: 2, turnId: "turn-1" },
      ),
      { type: "fail", requestKey: 2, copy: "failed" },
    );
    const earlier = {
      id: "older",
      role: "athlete" as const,
      text: "Hi",
      delivery: "complete" as const,
    };
    const discarded = reduceChatState(
      { ...retried, messages: [earlier, ...retried.messages] },
      { type: "discard-recovery", turnId: "turn-1" },
    );
    expect(discarded.messages).toEqual([earlier]);
  });

  it("clears an announcement only when the next submit is accepted", () => {
    const announced = {
      ...EMPTY_CHAT_STATE,
      session: {
        announcement: "Thanks — we received your note.",
      },
    };
    const submitted = reduceChatState(announced, {
      type: "submit",
      requestKey: 4,
      occurredAtMs: 0,
      userMessage: "What should I ride today?",
      userMessageId: "message-4",
      assistantMessageId: "message-5",
      includeUser: true,
    });

    expect(submitted.session).toEqual({
      announcement: null,
    });

    const rejected = reduceChatState(
      {
        ...submitted,
        session: { ...submitted.session, announcement: "Keep this announcement." },
      },
      {
        type: "submit",
        requestKey: 5,
        occurredAtMs: 0,
        userMessage: "Do not accept this yet.",
        userMessageId: "message-6",
        assistantMessageId: "message-7",
        includeUser: true,
      },
    );
    expect(rejected.session.announcement).toBe("Keep this announcement.");
  });

  it("sets a host announcement without starting a turn", () => {
    const announced = reduceChatState(EMPTY_CHAT_STATE, {
      type: "announce",
      announcement: "Thanks — we received your note.",
    });
    expect(announced.status).toBe("idle");
    expect(announced.messages).toEqual([]);
    expect(announced.session.announcement).toBe("Thanks — we received your note.");
    expect(
      reduceChatState(announced, {
        type: "announce",
        announcement: "Thanks — we received your note.",
      }),
    ).toBe(announced);
  });
});

describe("desktop message queue", () => {
  it("queues a message typed while the turn streams without touching the transcript", () => {
    const streaming = started();
    const state = queued(streaming, "And my long ride?");

    expect(state.status).toBe("streaming");
    expect(state.messages).toBe(streaming.messages);
    expect(state.activeTurn).toBe(streaming.activeTurn);
    expect(state.progress).toBe(streaming.progress);
    expect(state.queued).toEqual([{ id: "queued-1", text: "And my long ride?", command: false }]);
  });

  it("marks a known slash command and leaves unknown slashes as free text", () => {
    const state = queued(started(), "/plan", "  /WORKOUT tomorrow ", "/synthetic-unknown");

    expect(state.queued.map((message) => message.command)).toEqual([true, true, false]);
  });

  it("refuses a blank enqueue and a repeated identifier", () => {
    const state = queued(started(), "Keep this");

    expect(reduceChatState(state, { type: "enqueue", id: "queued-9", text: " \n" })).toBe(state);
    expect(reduceChatState(state, { type: "enqueue", id: "queued-1", text: "Other" })).toBe(state);
  });

  it("removes exactly one queued message by identifier", () => {
    const state = queued(started(), "first", "second", "third");

    const removed = reduceChatState(state, { type: "remove-queued", id: "queued-2" });
    expect(removed.queued.map((message) => message.text)).toEqual(["first", "third"]);
    expect(reduceChatState(removed, { type: "remove-queued", id: "queued-2" })).toBe(removed);
  });

  it("coalesces consecutive free text and gives each command its own drain group", () => {
    let state = queued(started(), "one", "two", "/plan", "three", "four", "/status");

    expect(nextDrainGroup(state)).toEqual({ size: 2, text: "one\n\ntwo", attachmentIds: [] });
    state = reduceChatState(state, { type: "dequeue-group" });
    expect(nextDrainGroup(state)).toEqual({ size: 1, text: "/plan", attachmentIds: [] });
    state = reduceChatState(state, { type: "dequeue-group" });
    expect(nextDrainGroup(state)).toEqual({ size: 2, text: "three\n\nfour", attachmentIds: [] });
    state = reduceChatState(state, { type: "dequeue-group" });
    expect(nextDrainGroup(state)).toEqual({ size: 1, text: "/status", attachmentIds: [] });
    state = reduceChatState(state, { type: "dequeue-group" });

    expect(state.queued).toEqual([]);
    expect(nextDrainGroup(state)).toBeNull();
    expect(reduceChatState(state, { type: "dequeue-group" })).toBe(state);
  });

  it("keeps the queue intact through a completed turn so the drain can pop it", () => {
    let state = queued(started(), "Next question");
    state = reduceChatState(state, {
      type: "event",
      requestKey: 1,
      event: { type: "final-text", turnId: "turn-1", text: "Ride easy." },
    });
    const completed = reduceChatState(state, { type: "complete", requestKey: 1 });

    expect(completed.status).toBe("idle");
    expect(completed.queued).toBe(state.queued);
    expect(nextDrainGroup(completed)).toEqual({
      size: 1,
      text: "Next question",
      attachmentIds: [],
    });
  });

  it.each([
    { action: "interrupt", status: "interrupted" },
    { action: "fail", status: "idle" },
  ] as const)("holds the queue when a turn ends as $action", ({ action, status }) => {
    const state = queued(started(), "Still waiting");

    const held = reduceChatState(state, { type: action, requestKey: 1, copy: "Something broke" });

    expect(held.status).toBe(status);
    expect(held.queued).toBe(state.queued);
  });
  it("forgets finished turns after Delete history but keeps a running or failed turn", () => {
    const streaming = started();
    const { queueRevision: _streamingQueueRevision, ...streamingKept } = streaming;
    expect(reduceChatState(streaming, { type: "history-erased" })).toEqual(streamingKept);

    const finished: ChatState = { ...streaming, status: "idle" };
    expect(reduceChatState(finished, { type: "history-erased" })).toMatchObject({
      status: "idle",
      activeTurn: null,
      messages: [],
    });

    const failed: ChatState = {
      ...finished,
      activeTurn: {
        ...finished.activeTurn!,
        error: { kind: "unknown", athleteMessage: "The coach couldn’t answer." },
      },
    };
    const { queueRevision: _failedQueueRevision, ...failedKept } = failed;
    expect(reduceChatState(failed, { type: "history-erased" })).toEqual(failedKept);
  });

  it("forgets the queue revision after Delete history so a restarted queue is accepted", () => {
    const idle: ChatState = { ...started(), status: "idle", queueRevision: 3 };
    const erased = reduceChatState(idle, { type: "history-erased" });
    expect(erased.queueRevision).toBeUndefined();

    const restarted = reduceChatState(erased, {
      type: "queue-snapshot",
      snapshot: {
        schemaVersion: 1,
        revision: 1,
        items: [
          {
            queuedMessageId: "queued-1",
            messageId: "queued-1",
            submissionId: "submission-1",
            text: "After the erase",
            kind: "ordinary",
            attachmentIds: [],
            position: 0,
            restored: false,
          },
        ],
      },
    });
    expect(restarted).toMatchObject({ queueRevision: 1, queued: [{ id: "queued-1" }] });
  });

  it("forgets the queue revision after Delete everything while the last turn shows as interrupted", () => {
    const interrupted: ChatState = { ...started(), status: "interrupted", queueRevision: 5 };
    const erased = reduceChatState(interrupted, { type: "history-erased" });
    expect(erased).toMatchObject({ status: "interrupted", activeTurn: interrupted.activeTurn });
    expect(erased.queueRevision).toBeUndefined();

    const restarted = reduceChatState(erased, {
      type: "queue-snapshot",
      snapshot: {
        schemaVersion: 1,
        revision: 1,
        items: [
          {
            queuedMessageId: "queued-1",
            messageId: "queued-1",
            submissionId: "submission-1",
            text: "After the erase",
            kind: "ordinary",
            attachmentIds: [],
            position: 0,
            restored: false,
          },
        ],
      },
    });
    expect(restarted).toMatchObject({ queueRevision: 1, queued: [{ id: "queued-1" }] });
  });
});
