import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getEffectiveSections } from "@enduragent/engine/sport";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMemoryFlush } from "../../engine/src/agent/memory-flush.js";
import { OneFtpMemory, oneFtpCyclingSport } from "../src/one-ftp-coach.js";

const HISTORY = "cycling-history";
const KNEE = "- Left knee hurts above 90 rpm";
const BACK = "- Lower back hurts on long climbs";
const FILLER = `- ${"x".repeat(20_000)}`;

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "save-day-"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Save = (memory: OneFtpMemory, tz: string) => Promise<unknown>;

const inChat: Save = (memory, tz) => {
  const tools = oneFtpCyclingSport.tools({ memory, tz, intervals: null } as never);
  const write = tools.find(({ name }) => name === "memory_write")?.tool;
  const input = { type: "memory", section: HISTORY, content: BACK };
  const isTooLong = (answer: unknown): boolean => JSON.stringify(answer).includes("currentContent");
  return write?.execute?.(input, {
    toolCallId: "call-1",
    messages: [],
    answerFits: (answer: unknown) => !isTooLong(answer),
  } as never) as Promise<unknown>;
};

const beforeASummary: Save = (memory, tz) =>
  runMemoryFlush({
    llm: {
      generate: async ({ tools }: { tools: Record<string, { execute: Function }> }) => {
        await tools.memory_write?.execute({ section: HISTORY, content: BACK }, {});
        return { text: "", finishReason: "stop", usage: {}, steps: 1 };
      },
    } as never,
    messages: [{ role: "user", content: "My back hurts." }],
    memory,
    memorySections: getEffectiveSections(oneFtpCyclingSport),
    tz,
  });

describe.each([
  { path: "Chat", save: inChat },
  { path: "the save before a summary", save: beforeASummary },
])("a note that $path adds", ({ save }) => {
  it.each([
    { tz: "Pacific/Auckland", now: "1998-06-08T13:00:00Z", day: "1998-06-09" },
    { tz: "America/Los_Angeles", now: "1998-06-09T03:00:00Z", day: "1998-06-08" },
  ])("gets the athlete's day near midnight in $tz", async ({ tz, now, day }) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    const memory = new OneFtpMemory(root, tz);
    memory.writeSection("notes", FILLER);
    memory.writeSection(HISTORY, KNEE);

    await save(memory, tz);

    expect(memory.readSection(HISTORY)?.trim().split("\n")).toEqual([
      `_updated: ${day}`,
      `### Added ${day}`,
      BACK,
      "### Earlier notes",
      KNEE,
    ]);
  });
});
