import { join } from "node:path";
import { usageLedgerPort } from "@enduragent/core";
import { afterEach, expect, it, vi } from "vitest";
import {
  DAY_MS,
  episodes,
  FIRST_DAY_MS,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  tempRoot,
  type Clock,
} from "./helpers/continuous-coach.js";

const START_OF_THE_MESSAGE = "My week was long and I slept badly after the ride. ".repeat(4);
const END_OF_THE_MESSAGE = "And I am allergic to ibuprofen.";
const COACH_PROMISE = "I promise to look at your knee on Friday.";
const LONG_ANSWER = "Keep it steady and easy. ".repeat(50);

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

it("a summary without AI keeps the start of the athlete's messages, Plan views and decisions by day, and drops the rest", async () => {
  const root = tempRoot(cleanups);
  const clock: Clock = { ms: FIRST_DAY_MS };
  usageLedgerPort(root).append({
    ts: clock.ms + 2 * DAY_MS,
    kind: "generate",
    provider: "stub",
    model: "stub-model",
    durationMs: 1,
    caller: "compact",
    chatId: "desktop",
    steps: 12,
  });
  const provider = new StubProvider();
  const storePath = join(root, "store.sqlite");
  const coach = await openContinuousCoach({ root, storePath, clock, provider });
  cleanups.push(() => coach.close());
  const { conversation, compaction } = coach.timeline;

  const longMessage = `${START_OF_THE_MESSAGE}${END_OF_THE_MESSAGE}`;
  await seedTurns(coach, clock, [{ athlete: longMessage, coach: COACH_PROMISE }], "first");
  await conversation.appendDecisionRequested({
    decision: {
      decisionId: "decision-1",
      chatId: "desktop",
      messageId: "message-1",
      question: "How should Saturday go?",
      options: ["Rest", "Ride"].map((label, index) => ({
        id: `option-${index}`,
        label,
        description: `${label} on Saturday.`,
        recommended: index === 0,
        consequence: `Saturday is for: ${label}.`,
      })),
      status: "unanswered",
    },
    turnId: "turn-decision",
    toolCallId: "call-1",
    athleteText: "What about Saturday?",
    requestedAt: new Date(clock.ms).toISOString(),
  });
  await coach.engine.answerCoachDecision({
    chatId: "desktop",
    decisionId: "decision-1",
    answer: { kind: "option", optionId: "option-0" },
  });

  clock.ms = FIRST_DAY_MS + DAY_MS;
  const planReference = { kind: "current_week", planId: "plan-1", weekNumber: 3 } as const;
  const asksForTheWeek = { athlete: "Show me the week.", coach: "Here it is.", planReference };
  await seedTurns(coach, clock, [asksForTheWeek], "plan");

  clock.ms = FIRST_DAY_MS + 2 * DAY_MS;
  const later = Array.from({ length: 80 }, (_, index) => ({
    athlete: `Ride ${index}: ${"steady legs all the way ".repeat(8)}`,
    coach: LONG_ANSWER,
  }));
  await seedTurns(coach, clock, later, "later");
  compaction.request();
  await vi.waitFor(async () => expect(await episodes(coach.repository)).not.toHaveLength(0));
  await compaction.settled();

  const [episode] = await episodes(coach.repository);
  const text = episode?.text ?? "";
  const lines = text.split("\n");
  expect(episode?.kind).toBe("digest");
  expect(lines.slice(0, 9)).toEqual([
    "Digest of this stretch (no summary was written):",
    "[1998-03-02]",
    `- Athlete: ${longMessage.slice(0, 160)}`,
    "- Athlete: What about Saturday?",
    '- Decision: How should Saturday go? (answered "Rest")',
    "[1998-03-03]",
    "- Athlete: Show me the week.",
    "- Plan: looked at Training Week 3",
    "[1998-03-04]",
  ]);
  expect(lines[9]).toMatch(/^- Athlete: Ride 0: /u);
  expect(text).not.toContain(END_OF_THE_MESSAGE);
  expect(text).not.toContain(COACH_PROMISE);
  expect(text).not.toContain("Keep it steady");
  expect(lines.at(-1)).toMatch(/^… \d+ more lines left out$/u);
});
