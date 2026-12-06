import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  morningCheckCardId,
  type CoachDecisionReadModel,
  type MorningCheckCard,
} from "@enduragent/coach-contract";
import type { ModelTransportRequest } from "@enduragent/engine";
import type { GenerateResult } from "@enduragent/engine/sport";
import { assertProvidersAccept } from "../../engine/tests/helpers/provider-converters.js";
import {
  episodes,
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

const LOCAL_DAY = "1998-03-02";

const DECISION: CoachDecisionReadModel = {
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
};

const MORNING: MorningCheckCard = {
  cardType: "morning-check",
  localDay: LOCAL_DAY,
  workout: { planWorkoutId: `${"0".repeat(24)}11`, name: "Sweet spot 3 x 12", durationS: 5_400 },
  facts: {
    hrv: { ms: 44, changePercent: -20 },
    sleepS: 20_400,
    form: -8,
    restingHeartRateBpm: null,
  },
  body: null,
  actions: ["ride-as-planned", "make-it-easier"],
};

class ConverterCheckedProvider extends StubProvider {
  readonly refused: string[] = [];

  override async generate(request: ModelTransportRequest): Promise<GenerateResult> {
    try {
      await assertProvidersAccept(request.options.system, request.options.messages ?? []);
    } catch (error) {
      this.refused.push(`${request.options.caller}: ${(error as Error).message}`);
      throw error;
    }
    return super.generate(request);
  }
}

function shape(messages: readonly ModelMessage[] | undefined): string[] {
  return (messages ?? []).map((message) =>
    typeof message.content === "string"
      ? `${message.role}:${message.content.startsWith("[Card") ? "card" : "text"}`
      : `${message.role}:${message.content.map((part) => part.type).join("+")}`,
  );
}

async function openDecisionWithCards() {
  const root = tempRoot(cleanups);
  const clock: Clock = { ms: FIRST_DAY_MS };
  const provider = new ConverterCheckedProvider();
  const coach = await openContinuousCoach({
    root,
    storePath: join(root, "store.sqlite"),
    clock,
    provider,
    debounceMs: 0,
  });
  cleanups.push(() => coach.close());
  await seedTurns(coach, clock, syntheticTurns(2, "before", 100), "before");
  await coach.timeline.conversation.appendDecisionRequested({
    decision: DECISION,
    turnId: "turn-decision",
    toolCallId: "call-1",
    athleteText: "Should I ride tomorrow?",
    requestedAt: new Date(clock.ms).toISOString(),
  });
  clock.ms += 60_000;
  await coach.timeline.cards.post(morningCheckCardId(LOCAL_DAY), MORNING);
  clock.ms += 60_000;
  await coach.timeline.cards.answer({ answer: "ride-as-planned", localDay: LOCAL_DAY });
  clock.ms += 60_000;
  return { clock, provider, coach };
}

async function timelineKinds(coach: Awaited<ReturnType<typeof openDecisionWithCards>>["coach"]) {
  const entries = await coach.repository.readEntriesInRange(1, Number.MAX_SAFE_INTEGER);
  return entries.map((entry) => entry.kind).filter((kind) => kind !== "turn");
}

const DECIDED_WITH_CARDS = [
  "user:text",
  "assistant:tool-call",
  "tool:tool-result",
  "user:card",
  "user:card",
];

describe("cards posted while a Coach decision is open", () => {
  it("keep the answer's continuation and the next turn valid for every provider", async () => {
    const { provider, coach } = await openDecisionWithCards();

    const { decision } = await coach.engine.answerCoachDecision({
      chatId: "desktop",
      decisionId: DECISION.decisionId,
      answer: { kind: "option", optionId: "option-1" },
    });
    const reply = await coach.engine.chat({ chatId: "desktop", message: "And the day after?" });

    expect(provider.refused).toEqual([]);
    expect(decision).toMatchObject({ status: "answered", continuation: { status: "completed" } });
    expect(reply.text).toBe("A short synthetic coaching reply.");
    const [continuation, next] = provider.calls("chat");
    expect(shape(continuation?.options.messages).slice(-5)).toEqual(DECIDED_WITH_CARDS);
    expect(shape(next?.options.messages).slice(-7)).toEqual([
      ...DECIDED_WITH_CARDS,
      "assistant:text",
      "user:text",
    ]);
    expect(await timelineKinds(coach)).toEqual([
      "decision-requested",
      "card",
      "card-resolved",
      "decision-answered",
      "decision-continuation-completed",
    ]);
  });

  it("keep the next turn valid after the decision is skipped", async () => {
    const { provider, coach } = await openDecisionWithCards();

    await coach.engine.skipCoachDecision({ chatId: "desktop", decisionId: DECISION.decisionId });
    const reply = await coach.engine.chat({ chatId: "desktop", message: "And the day after?" });

    expect(provider.refused).toEqual([]);
    expect(reply.text).toBe("A short synthetic coaching reply.");
    expect(shape(provider.calls("chat")[0]?.options.messages).slice(-6)).toEqual([
      ...DECIDED_WITH_CARDS,
      "user:text",
    ]);
    expect(await timelineKinds(coach)).toEqual([
      "decision-requested",
      "card",
      "card-resolved",
      "decision-skipped",
    ]);
  });

  it("keep the memory flush valid when compaction covers the decision", async () => {
    const { clock, provider, coach } = await openDecisionWithCards();
    await coach.engine.answerCoachDecision({
      chatId: "desktop",
      decisionId: DECISION.decisionId,
      answer: { kind: "option", optionId: "option-1" },
    });
    await seedTurns(coach, clock, syntheticTurns(80, "after"), "after");

    coach.timeline.compaction.request();
    await vi.waitFor(async () => expect(await episodes(coach.repository)).toHaveLength(1));

    expect(provider.refused).toEqual([]);
    const flushed = shape(provider.calls("flush")[0]?.options.messages);
    const call = flushed.indexOf("assistant:tool-call");
    expect(flushed.slice(call, call + 5)).toEqual([
      "assistant:tool-call",
      "tool:tool-result",
      "user:card",
      "user:card",
      "assistant:text",
    ]);
  });
});
