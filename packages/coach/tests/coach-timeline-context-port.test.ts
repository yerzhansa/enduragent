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
});
