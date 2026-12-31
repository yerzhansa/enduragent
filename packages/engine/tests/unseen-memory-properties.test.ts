import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import {
  HIDDEN_SECTIONS,
  MemoryWorld,
  PATHS,
  type CallPlan,
  type HiddenSection,
  type SaveKind,
  type Step,
} from "./helpers/memory-world.js";

vi.mock("../src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const SEEDS = [585, 4242];
const RUNS = 12;
const TIMEOUT_MS = 60_000;
const HISTORY = "cycling-history";
const REPORTING = ["AI SDK", "Codex API", "Claude CLI", "Codex app"] as const;
const SILENT = ["Claude CLI without hooks", "Codex app 0.130"] as const;

const section = fc.constantFrom<HiddenSection>(...HIDDEN_SECTIONS);
const how = fc.constantFrom<SaveKind>("blind", "keeps-what-it-sees", "drops-one-it-sees");
const call = fc.oneof(
  { weight: 2, arbitrary: fc.constant<CallPlan>({ kind: "read" }) },
  { weight: 1, arbitrary: fc.constantFrom<CallPlan>({ kind: "person" }, { kind: "daily" }) },
  { weight: 5, arbitrary: fc.record({ kind: fc.constant("save" as const), section, how }) },
);
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant("message" as const),
      calls: fc.array(call, { minLength: 1, maxLength: 3 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("changed-elsewhere" as const), section }),
  },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: "session-is-shortened" }) },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: "call-fails-and-starts-again" }) },
);
const replies = fc.array(fc.array(step, { minLength: 1, maxLength: 7 }), {
  minLength: 1,
  maxLength: 3,
});

const message = (...calls: CallPlan[]): Step => ({ kind: "message", calls });
const save = (kind: SaveKind): CallPlan => ({ kind: "save", section: HISTORY, how: kind });
const isSaved = (answer: string | undefined): boolean => answer?.includes('"saved":true') ?? false;

async function answersOf(world: MemoryWorld, ...steps: Step[]): Promise<string[]> {
  const before = world.saveAnswers.length;
  await world.reply(steps);
  return world.saveAnswers.slice(before);
}

const A_FAILED_CALL_THEN_THE_SAME_IDS: Step[][] = [
  [
    message(save("blind")),
    { kind: "call-fails-and-starts-again" },
    message({ kind: "save", section: "notes", how: "blind" }),
    message(save("blind")),
  ],
];
const A_FAILED_CALL_THEN_TWO_SAVES_TO_THE_SAME_SECTION: Step[][] = [
  [
    message(save("blind")),
    { kind: "call-fails-and-starts-again" },
    message(save("blind")),
    message(save("blind")),
  ],
];

async function afterAnyReplies(
  path: keyof typeof PATHS,
  then: (world: MemoryWorld) => Promise<void>,
): Promise<void> {
  const property = fc.asyncProperty(replies, async (program) => {
    const world = new MemoryWorld(PATHS[path]);
    try {
      for (const steps of program) await world.reply(steps);
      await then(world);
      expect(world.lostUnseen).toEqual([]);
    } finally {
      world.close();
    }
  });
  for (const seed of SEEDS) {
    await fc.assert(property, {
      seed,
      numRuns: RUNS,
      examples: [
        [A_FAILED_CALL_THEN_THE_SAME_IDS],
        [A_FAILED_CALL_THEN_TWO_SAVES_TO_THE_SAME_SECTION],
      ],
    });
  }
}

async function addsAFactAfterARefusal(world: MemoryWorld): Promise<void> {
  const before = world.stored(HISTORY);
  const [blind, second] = await answersOf(
    world,
    message(save("blind")),
    message(save("keeps-what-it-sees")),
  );
  expect(isSaved(blind)).toBe(false);
  expect(isSaved(second)).toBe(true);
  expect(world.stored(HISTORY)).toEqual(expect.arrayContaining(before));
}

describe("no reply loses a stored fact that the model has not seen (tests packages/engine/dist: build it first)", () => {
  it.each(REPORTING)(
    "through %s, and a seen fact can be taken out",
    { timeout: TIMEOUT_MS },
    async (path) => {
      await afterAnyReplies(path, async (world) => {
        await addsAFactAfterARefusal(world);
        const [healed] = world.stored(HISTORY);
        const [answer] = await answersOf(
          world,
          message({ kind: "read" }),
          message(save("drops-one-it-sees")),
        );
        expect(isSaved(answer)).toBe(true);
        expect(world.stored(HISTORY)).not.toContain(healed);
      });
    },
  );

  it.each(SILENT)(
    "through %s, which does not report the end of a message",
    { timeout: TIMEOUT_MS },
    async (path) => {
      await afterAnyReplies(path, addsAFactAfterARefusal);
    },
  );
});
