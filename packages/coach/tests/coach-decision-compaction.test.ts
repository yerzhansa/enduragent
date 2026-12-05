import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoachDecisionReadModel } from "@enduragent/coach-contract";
import {
  abortable,
  episodes,
  episodeText,
  estimateTokens,
  FIRST_DAY_MS,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  syntheticTurns,
  tempRoot,
  type Clock,
  type ContinuousCoach,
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

async function open(provider: StubProvider, debounceMs?: number) {
  const root = tempRoot(cleanups);
  const clock: Clock = { ms: FIRST_DAY_MS };
  const coach = await openContinuousCoach({
    root,
    storePath: join(root, "store.sqlite"),
    clock,
    provider,
    ...(debounceMs === undefined ? {} : { debounceMs }),
  });
  cleanups.push(() => coach.close());
  return { clock, coach };
}

async function askDecision(coach: ContinuousCoach, clock: Clock): Promise<void> {
  await coach.timeline.conversation.appendDecisionRequested({
    decision,
    turnId: "turn-decision",
    toolCallId: "call-1",
    athleteText: "Should I ride tomorrow?",
    requestedAt: new Date(clock.ms).toISOString(),
  });
  clock.ms += 60_000;
}

function answer(coach: ContinuousCoach) {
  return coach.engine.answerCoachDecision({
    chatId: "desktop",
    decisionId: "decision-1",
    answer: { kind: "option", optionId: "option-1" },
  });
}

describe("answering a Coach decision in the continuous desktop conversation", () => {
  it("aborts a running compaction job like a turn, then reschedules it after the reply", async () => {
    const provider = new StubProvider();
    let attempts = 0;
    let started!: () => void;
    const summarizing = new Promise<void>((resolve) => {
      started = resolve;
    });
    provider.answers.compact = (request) => {
      attempts += 1;
      if (attempts > 1) return episodeText("EPISODE-AFTER-ANSWER");
      started();
      return abortable<string>(request.options.signal);
    };
    const { clock, coach } = await open(provider, 0);
    await seedTurns(coach, clock, syntheticTurns(80, "early"), "early");
    await askDecision(coach, clock);
    coach.timeline.compaction.request();
    await summarizing;

    await answer(coach);

    const [aborted] = provider.calls("compact");
    expect(aborted?.options.signal?.aborted).toBe(true);
    expect(provider.maxInFlight).toBe(1);
    await vi.waitFor(async () => expect(await episodes(coach.repository)).toHaveLength(1));
    const continuation = provider.calls("chat")[0];
    const rerun = provider.calls("compact")[1];
    expect(provider.requests.indexOf(rerun!)).toBeGreaterThan(
      provider.requests.indexOf(continuation!),
    );
    const [episode] = await episodes(coach.repository);
    expect(episode?.text).toContain("EPISODE-AFTER-ANSWER");
  });

  it("sends a tail within the tail budget and keeps the decision's tool call", async () => {
    const provider = new StubProvider();
    const { clock, coach } = await open(provider);
    await seedTurns(coach, clock, syntheticTurns(250, "early"), "early");
    await askDecision(coach, clock);

    await answer(coach);

    const continuation = provider.calls("chat")[0];
    const sent = JSON.stringify(continuation?.options.messages);
    const contextWindow = 272_000;
    expect(estimateTokens(sent)).toBeLessThan(contextWindow * 0.3);
    expect(sent).not.toContain("early question 0:");
    expect(sent).toContain("early question 249:");
    expect(sent).toContain('"toolCallId":"decision-decision-1"');
    expect(sent).toContain('"type":"tool-result"');
  });
});
