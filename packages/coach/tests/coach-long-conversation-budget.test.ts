import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DAY_MS,
  episodes,
  episodeText,
  estimateTokens,
  FIRST_DAY_MS,
  messageText,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  syntheticTurns,
  tailTokens,
  tempRoot,
  type Clock,
} from "./helpers/continuous-coach.js";
import { baseAgentConfig } from "../../engine/tests/helpers/base-agent-config.js";

const cleanups: (() => void | Promise<void>)[] = [];
const TURNS = 500;
const TURNS_PER_DAY = 25;

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tailBudget(system: string): number {
  return Math.max(Math.floor(200_000 * 0.3) - estimateTokens(system) - 20_000 - 3_000, 8_000);
}

async function growConversation() {
  const root = tempRoot(cleanups);
  const clock: Clock = { ms: FIRST_DAY_MS };
  const provider = new StubProvider();
  let summaries = 0;
  provider.answers.compact = () => {
    summaries += 1;
    return episodeText(`EPISODE-${summaries}`, 3_150);
  };
  const coach = await openContinuousCoach({
    root,
    storePath: join(root, "store.sqlite"),
    clock,
    provider,
    debounceMs: 0,
  });
  cleanups.push(() => coach.close());
  await coach.engine.chat({ chatId: "desktop", message: "Hello coach." });
  const budget = tailBudget(provider.calls("chat")[0]?.options.system ?? "");
  const tails: number[] = [];
  for (let day = 0; day < TURNS / TURNS_PER_DAY; day += 1) {
    clock.ms = FIRST_DAY_MS + (day + 1) * DAY_MS;
    await seedTurns(coach, clock, syntheticTurns(TURNS_PER_DAY, `d${day}`), `d${day}`);
    coach.timeline.compaction.request();
    await vi.waitFor(
      async () => expect(await tailTokens(coach.repository)).toBeLessThanOrEqual(budget * 0.8),
      { timeout: 10_000 },
    );
    await coach.timeline.compaction.settled();
    tails.push(await tailTokens(coach.repository));
  }
  return { root, clock, provider, coach, budget, tails };
}

describe("a 500-turn desktop conversation", () => {
  it("stays under the tail budget after compaction and no summary input contains an episode", async () => {
    const { provider, coach, budget, tails } = await growConversation();

    expect(Math.max(...tails)).toBeLessThanOrEqual(budget);
    const committed = await episodes(coach.repository);
    expect(committed.length).toBeGreaterThan(5);
    expect(committed.every((episode) => episode.kind === "summary")).toBe(true);
    for (const [index, episode] of committed.entries()) {
      expect(episode.firstSeq).toBe(index === 0 ? 1 : committed[index - 1]!.lastSeq + 1);
    }
    const inputs = provider
      .calls("compact")
      .map((request) => JSON.stringify(request.options.messages));
    expect(inputs.length).toBe(committed.length);
    for (const input of inputs) {
      expect(input).not.toContain("[Earlier in this conversation]");
      expect(input).not.toMatch(/EPISODE-\d+/u);
      expect(input).not.toContain("## Athlete Profile");
    }
  }, 60_000);

  it("keeps the whole prompt at or under 50k tokens at a 200k window", async () => {
    const { root, clock, provider, coach } = await growConversation();
    const window = baseAgentConfig(root).config.models.chat.contextWindowTokens;
    expect(Math.min(window, 200_000)).toBe(200_000);
    clock.ms += 3_600_000;

    await coach.engine.chat({ chatId: "desktop", message: "What did we agree in March?" });

    const request = provider.calls("chat").at(-1);
    const messages = (request?.options.messages ?? []) as ModelMessage[];
    const prompt =
      estimateTokens(request?.options.system ?? "") +
      messages.reduce((sum, message) => sum + estimateTokens(messageText(message.content)), 0);
    const earlier = messageText(messages[0]?.content);
    expect(earlier).toMatch(/^\[Earlier in this conversation\]/u);
    expect(estimateTokens(earlier)).toBeGreaterThan(2_000);
    expect(estimateTokens(earlier)).toBeLessThanOrEqual(3_000);
    expect(prompt).toBeLessThanOrEqual(50_000);
  }, 60_000);
});
