import { createHash } from "node:crypto";
import { writeSync } from "node:fs";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ChatStore } from "../src/agent/chat-store.js";
import { ConversationStore } from "../src/agent/conversation-store.js";
import { TranscriptStore } from "../src/agent/transcript-store.js";

const roots: string[] = [];
const RESET_ID = "a".repeat(64);

function makeDataDir(): string {
  const path = mkdtempSync(join(tmpdir(), "decision-transcript-"));
  roots.push(path);
  return path;
}

function transcriptKinds(dataDir: string, chatId: string): string[] {
  const digest = createHash("sha256").update(chatId, "utf8").digest("hex");
  return readFileSync(join(dataDir, "transcripts", `${digest}.jsonl`), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => (JSON.parse(line) as { kind: string }).kind);
}

function unanswered(decisionId = "decision-1") {
  return {
    status: "unanswered" as const,
    decisionId,
    chatId: "desktop",
    messageId: "message-1",
    question: "Choose tomorrow's priority.",
    options: [
      {
        id: "recovery",
        label: "Prioritize recovery",
        description: "Protect the weekend session.",
        recommended: true,
        consequence: "Tomorrow becomes an easy day.",
      },
      {
        id: "tempo",
        label: "Keep tempo",
        description: "Keep the planned session.",
        recommended: false,
        consequence: "Tomorrow keeps the tempo session.",
      },
    ],
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("TranscriptStore coach decisions", () => {
  it("persists lifecycle entries in order and makes terminal writes idempotent", () => {
    const dataDir = makeDataDir();
    const store = new TranscriptStore(dataDir);
    const requested = {
      decision: unanswered(),
      turnId: "turn-decision",
      toolCallId: "tool-1",
      athleteText: "Should I keep tomorrow's tempo session?",
      requestedAt: "2026-08-24T00:00:00.000Z",
    };
    expect(store.appendDecisionRequested(requested)).toEqual(requested.decision);
    expect(store.appendDecisionRequested(requested)).toEqual(requested.decision);
    expect(
      store.appendDecisionRequested({
        ...requested,
        decision: {
          ...requested.decision,
          decisionId: "decision-retried",
          messageId: "message-retried",
          options: requested.decision.options.map((option, index) => ({
            ...option,
            id: `retried-${index}`,
          })),
        },
      }),
    ).toEqual(requested.decision);
    expect(store.getDecisionAthleteText("desktop", "decision-1")).toBe(
      "Should I keep tomorrow's tempo session?",
    );
    expect(() =>
      store.appendDecisionRequested({
        ...requested,
        decision: { ...requested.decision, question: "A different question?" },
      }),
    ).toThrow(/Tool call identifier/);

    const answered = store.answerDecision({
      chatId: "desktop",
      decisionId: "decision-1",
      answer: { kind: "option", optionId: "recovery" },
      consequence: "Tomorrow becomes an easy day.",
      continuationId: "continuation-1",
      answeredAt: "2026-08-24T00:01:00.000Z",
    });
    expect(answered).toMatchObject({ status: "answered", continuation: { status: "pending" } });
    expect(() =>
      store.appendDecisionRequested({
        turnId: "turn-decision",
        decision: unanswered("decision-2"),
        toolCallId: "tool-2",
        athleteText: "One more question.",
        requestedAt: "2026-08-24T00:01:30.000Z",
      }),
    ).toThrow(/already active/);
    expect(
      store.answerDecision({
        chatId: "desktop",
        decisionId: "decision-1",
        answer: { kind: "option", optionId: "recovery" },
        consequence: "Tomorrow becomes an easy day.",
        continuationId: "continuation-1",
        answeredAt: "2026-08-24T00:02:00.000Z",
      }),
    ).toEqual(answered);
    expect(() =>
      store.skipDecision({
        chatId: "desktop",
        decisionId: "decision-1",
        skippedAt: "2026-08-24T00:03:00.000Z",
      }),
    ).toThrow(/terminal/);

    const completed = store.completeDecisionContinuation({
      chatId: "desktop",
      decisionId: "decision-1",
      continuationId: "continuation-1",
      turnId: "turn-2",
      coachText: "I kept tomorrow easy and protected the weekend.",
      lineage: {
        templateHash: "template-hash",
        assembledHash: "assembled-hash",
        provider: "openai",
        model: "gpt-test",
        lineageVersion: "1",
      },
      completedAt: "2026-08-24T00:04:00.000Z",
    });
    expect(completed).toMatchObject({
      status: "answered",
      continuation: {
        status: "completed",
        turnId: "turn-2",
        coachText: "I kept tomorrow easy and protected the weekend.",
      },
    });
    expect(
      store.completeDecisionContinuation({
        chatId: "desktop",
        decisionId: "decision-1",
        continuationId: "continuation-1",
        turnId: "turn-2",
        coachText: "I kept tomorrow easy and protected the weekend.",
        lineage: {
          templateHash: "template-hash",
          assembledHash: "assembled-hash",
          provider: "openai",
          model: "gpt-test",
          lineageVersion: "1",
        },
        completedAt: "2026-08-24T00:05:00.000Z",
      }),
    ).toEqual(completed);
    expect(() =>
      store.completeDecisionContinuation({
        chatId: "desktop",
        decisionId: "decision-1",
        continuationId: "continuation-1",
        turnId: "turn-other",
        coachText: "Conflicting duplicate payload.",
        lineage: {
          templateHash: "template-hash",
          assembledHash: "assembled-hash",
          provider: "openai",
          model: "gpt-test",
          lineageVersion: "1",
        },
        completedAt: "2026-08-24T00:06:00.000Z",
      }),
    ).toThrow(/immutable/);

    expect(transcriptKinds(dataDir, "desktop")).toEqual([
      "decision-requested",
      "decision-answered",
      "decision-continuation-completed",
    ]);
    expect(new TranscriptStore(dataDir).getDecision("desktop", "decision-1")).toEqual(completed);
  });

  it("abandons an unanswered decision before the reset boundary", () => {
    const dataDir = makeDataDir();
    const store = new ConversationStore(
      new ChatStore(dataDir),
      new TranscriptStore(dataDir),
      () => RESET_ID,
    );
    store.appendDecisionRequested({
      turnId: "turn-decision",
      decision: unanswered(),
      toolCallId: "tool-1",
      athleteText: "Should I keep tomorrow's tempo session?",
      requestedAt: "2026-08-24T00:00:00.000Z",
    });
    store.resetConversation({
      chatId: "desktop",
      boundaryAt: "2026-08-24T01:00:00.000Z",
      reason: "explicit-reset",
    });

    expect(transcriptKinds(dataDir, "desktop")).toEqual([
      "decision-requested",
      "decision-abandoned",
      "conversation-boundary",
    ]);
    expect(store.getDecision("desktop")).toBeNull();
  });

  it("retains the reset intent when boundary append fails after abandonment", () => {
    const dataDir = makeDataDir();
    const transcript = new TranscriptStore(dataDir, {
      write(descriptor, buffer, offset, length, position) {
        const bytes = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength).subarray(
          offset,
          offset + length,
        );
        if (bytes.includes(Buffer.from('"kind":"conversation-boundary"'))) {
          throw new Error("synthetic boundary failure");
        }
        return writeSync(descriptor, buffer, offset, length, position);
      },
    });
    const store = new ConversationStore(new ChatStore(dataDir), transcript, () => RESET_ID);
    store.appendDecisionRequested({
      turnId: "turn-decision",
      decision: unanswered(),
      toolCallId: "tool-1",
      athleteText: "Should I keep tomorrow's tempo session?",
      requestedAt: "2026-08-24T00:00:00.000Z",
    });

    expect(() =>
      store.resetConversation({
        chatId: "desktop",
        boundaryAt: "2026-08-24T01:00:00.000Z",
        reason: "explicit-reset",
      }),
    ).toThrow("synthetic boundary failure");
    expect(transcript.readResetIntent("desktop")).not.toBeNull();
    expect(transcript.getDecision("desktop")).toMatchObject({ status: "abandoned" });

    const recovered = new ConversationStore(new ChatStore(dataDir), new TranscriptStore(dataDir));
    expect(recovered.getDecision("desktop")).toBeNull();
    expect(transcriptKinds(dataDir, "desktop")).toEqual([
      "decision-requested",
      "decision-abandoned",
      "conversation-boundary",
    ]);
  });
});
