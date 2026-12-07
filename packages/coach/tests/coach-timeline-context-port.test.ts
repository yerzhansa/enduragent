import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CoachDecisionReadModel } from "@enduragent/coach-contract";
import {
  FIRST_DAY_MS,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  syntheticTurns,
  tempRoot,
  type Clock,
} from "./helpers/continuous-coach.js";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const decision = {
  decisionId: "decision-1",
  chatId: "desktop",
  messageId: "message-1",
  question: "Choose tomorrow's priority.",
  options: [
    {
      id: "option-1",
      label: "Recover",
      description: "Protect the weekend session.",
      recommended: true,
      consequence: "Tomorrow stays easy.",
    },
    {
      id: "option-2",
      label: "Train",
      description: "Keep the planned session.",
      recommended: false,
      consequence: "Tomorrow keeps its workout.",
    },
  ],
  status: "unanswered",
} satisfies CoachDecisionReadModel;

async function open() {
  const root = tempRoot(cleanups);
  const clock: Clock = { ms: FIRST_DAY_MS };
  const coach = await openContinuousCoach({
    root,
    storePath: join(root, "store.sqlite"),
    clock,
    provider: new StubProvider(),
  });
  cleanups.push(() => coach.close());
  return { clock, coach };
}

function migratedTurn(turnId: string, athleteText: string, occurredAtMs: number) {
  return {
    id: `turn:${turnId}:1`,
    kind: "turn" as const,
    occurredAtMs,
    localDay: "1998-02-01",
    displayJson: JSON.stringify({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId,
      completedAt: new Date(occurredAtMs).toISOString(),
      athleteText,
      coachText: `Reply to ${athleteText}`,
    }),
    modelJson: null,
    modelTokens: 0,
    source: "migrated" as const,
  };
}

function migratedBoundary(resetId: string, occurredAtMs: number) {
  return {
    id: `boundary:${resetId}`,
    kind: "legacy-boundary" as const,
    occurredAtMs,
    localDay: "1998-02-01",
    displayJson: JSON.stringify({
      version: 1,
      kind: "conversation-boundary",
      chatId: "desktop",
      resetId,
      boundaryAt: new Date(occurredAtMs).toISOString(),
      reason: "explicit-reset",
    }),
    modelJson: null,
    modelTokens: 0,
    source: "migrated" as const,
  };
}

const LEGACY_DAY_MS = FIRST_DAY_MS - 30 * 86_400_000;

describe("desktop conversation context port", () => {
  it("marks a decision pair as one unit that is settled only once it ends", async () => {
    const { clock, coach } = await open();
    const conversation = coach.timeline.conversation;
    await seedTurns(coach, clock, syntheticTurns(2, "before", 100), "before");
    await conversation.appendDecisionRequested({
      decision,
      turnId: "turn-decision",
      toolCallId: "call-1",
      athleteText: "Should I ride tomorrow?",
      requestedAt: new Date(clock.ms).toISOString(),
    });

    const pending = (await conversation.context.read())?.tail.at(-1);
    expect(pending).toMatchObject({
      kind: "decision-requested",
      decision: { id: "decision-1", settled: false },
      facts: {
        athleteText: "Should I ride tomorrow?",
        decision: "Choose tomorrow's priority. (still open)",
      },
    });

    await conversation.skipDecision({
      chatId: "desktop",
      decisionId: "decision-1",
      skippedAt: new Date(clock.ms + 60_000).toISOString(),
    });
    const tail = (await conversation.context.read())?.tail ?? [];
    expect(tail.slice(-2)).toMatchObject([
      { kind: "decision-requested", decision: { id: "decision-1", settled: true } },
      { kind: "decision-settled", decision: { id: "decision-1", settled: true } },
    ]);
    expect(tail.at(-2)?.facts.decision).toBe("Choose tomorrow's priority. (skipped)");
  });

  it("reads turns, Plan references and local days for the job", async () => {
    const { clock, coach } = await open();
    const conversation = coach.timeline.conversation;
    await seedTurns(coach, clock, syntheticTurns(3, "seed", 100), "seed");
    const snapshot = await conversation.context.read();
    expect(snapshot).toMatchObject({ originSeq: 1, flushedThroughSeq: 0, episodes: [] });
    expect(snapshot?.tail.map((entry) => [entry.seq, entry.kind, entry.localDay])).toEqual([
      [1, "turn", "1998-03-02"],
      [2, "turn", "1998-03-02"],
      [3, "turn", "1998-03-02"],
    ]);
    expect(snapshot?.tail[0]?.tokens).toBeGreaterThan(0);
    const window = await conversation.context.readFlushWindow(1, 3);
    expect(window.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
  });
  it("never flushes migrated history again that the legacy chat already flushed", async () => {
    const { clock, coach } = await open();
    await seedTurns(coach, clock, syntheticTurns(1, "live", 100), "live");
    await coach.repository.insertEntries([
      migratedTurn("old-1", "Flushed before the reset.", LEGACY_DAY_MS),
      migratedBoundary("reset-1", LEGACY_DAY_MS + 1_000),
      migratedTurn("old-2", "Said after the last reset.", LEGACY_DAY_MS + 2_000),
    ]);
    await seedTurns(coach, clock, syntheticTurns(1, "later", 100), "later");

    const window = await coach.timeline.conversation.context.readFlushWindow(0, 5);
    const text = JSON.stringify(window);

    expect(text).toContain("live question 0");
    expect(text).toContain("Said after the last reset.");
    expect(text).toContain("later question 0");
    expect(text).not.toContain("Flushed before the reset.");
  });

  it("flushes a Try again's history once after Delete history moves the origin past it", async () => {
    const { clock, coach } = await open();
    const conversation = coach.timeline.conversation;
    await conversation.appendTurnRecord("turn-interrupted", {
      chatId: "desktop",
      turnId: "stopped-0",
      completedAt: new Date(clock.ms).toISOString(),
      athleteText: "Stopped before any reply.",
      coachText: "",
    });
    clock.ms += 60_000;
    await coach.repository.insertEntries([
      migratedTurn("old-1", "Flushed before the reset.", LEGACY_DAY_MS),
      migratedBoundary("reset-1", LEGACY_DAY_MS + 1_000),
      migratedTurn("old-2", "Said after the last reset.", LEGACY_DAY_MS + 2_000),
    ]);
    await seedTurns(coach, clock, syntheticTurns(1, "later", 100), "later");

    await expect(
      coach.timeline.operations.deleteConversationHistory({ scope: "older-than-1-year" }),
    ).resolves.toEqual({ schemaVersion: 1, status: "deleted", deletedEntries: 0 });
    const state = await coach.repository.readContextState();
    expect(state).toMatchObject({ originSeq: 5 });
    const text = JSON.stringify(
      await conversation.context.readFlushWindow(state?.flushedThroughSeq ?? 5, 5),
    );

    expect(text).toContain("Stopped before any reply.");
    expect(text).toContain("Said after the last reset.");
    expect(text).toContain("later question 0");
    expect(text).not.toContain("Flushed before the reset.");
  });

  it("still flushes the import's unflushed span before the origin", async () => {
    const { clock, coach } = await open();
    await coach.repository.insertEntries([
      migratedTurn("old-1", "Flushed before the first reset.", LEGACY_DAY_MS),
      migratedBoundary("reset-1", LEGACY_DAY_MS + 1_000),
      migratedTurn("old-2", "Waiting for a pending flush.", LEGACY_DAY_MS + 2_000),
      migratedBoundary("reset-2", LEGACY_DAY_MS + 3_000),
    ]);
    await coach.repository.writeContextState({
      originSeq: 5,
      flushedThroughSeq: 2,
      updatedAtMs: 1,
    });
    await seedTurns(coach, clock, syntheticTurns(1, "live", 100), "live");

    const text = JSON.stringify(await coach.timeline.conversation.context.readFlushWindow(2, 5));

    expect(text).toContain("Waiting for a pending flush.");
    expect(text).toContain("live question 0");
    expect(text).not.toContain("Flushed before the first reset.");
  });
});
