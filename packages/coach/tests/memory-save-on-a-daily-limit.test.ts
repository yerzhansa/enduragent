import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FLUSH_ROUTES } from "../../engine/tests/helpers/flush-routes.js";
import {
  ChatOnADailyLimit,
  fiveNewFacts,
  notesOf,
  type NewFact,
  type SaveRoute,
} from "./helpers/chat-on-a-daily-limit.js";
import { DAY_MS, tempRoot } from "./helpers/continuous-coach.js";

vi.mock("../../engine/src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const FACTS = fiveNewFacts("my knee");

const cleanups: (() => void | Promise<void>)[] = [];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function startChat(
  input: {
    readonly callsLeft?: number;
    readonly facts?: readonly NewFact[];
    readonly route?: SaveRoute;
  } = {},
): Promise<ChatOnADailyLimit> {
  const chat = new ChatOnADailyLimit(tempRoot(cleanups), input.facts ?? FACTS, input.route);
  cleanups.push(() => chat.close());
  if (input.callsLeft !== undefined) chat.leaveCallsForToday(input.callsLeft);
  await chat.start();
  return chat;
}

async function chatThatStartsWithTheFacts(callsLeft: number, route?: SaveRoute) {
  const chat = await startChat({ callsLeft, route });
  await chat.aLongChatStartsWith(FACTS);
  return chat;
}

const watchJobs = (chat: ChatOnADailyLimit) =>
  vi.spyOn(chat.coach.timeline.repository, "readContextState");

describe("a memory save with no AI call left today", () => {
  it("waits, and the chat is shortened all the same", async () => {
    const chat = await chatThatStartsWithTheFacts(0);

    expect(await chat.isShortened()).toEqual(["digest"]);

    expect(chat.savesTried()).toBe(0);
    expect(await chat.savedUpTo()).toBe(0);
    expect(await chat.replacedUpTo()).toBeGreaterThanOrEqual(FACTS.length);
  });

  it.each([
    {
      when: "the app keeps running",
      newestPartWaits: false,
      untilTheNextDay: async (chat: ChatOnADailyLimit) => chat.nextDay(),
    },
    {
      when: "the app starts again on the same day",
      newestPartWaits: true,
      untilTheNextDay: async (chat: ChatOnADailyLimit) => {
        await chat.restart();
        expect(await chat.isShortened()).toEqual(["digest"]);
        expect(chat.savesTried()).toBe(0);
        expect(await chat.savedUpTo()).toBe(0);
        chat.nextDay();
      },
    },
    {
      when: "the app starts again on the next day",
      newestPartWaits: false,
      untilTheNextDay: async (chat: ChatOnADailyLimit) => {
        chat.nextDay();
        await chat.restart();
      },
    },
  ])(
    "saves every fact with the next shortening on a new day, when $when",
    async ({ untilTheNextDay, newestPartWaits }) => {
      const chat = await chatThatStartsWithTheFacts(0);
      await chat.isShortened();

      await untilTheNextDay(chat);
      const replaced = await chat.replacedUpTo();
      await chat.isShortened();

      expect(replaced).toBeGreaterThanOrEqual(FACTS.length);
      expect(chat.savesTried()).toBe(2);
      expect(chat.textsOfTheSaves()[0]).toContain(FACTS[0]?.said);
      expect(chat.notesKept()).toEqual(notesOf(FACTS));
      expect(await chat.savedUpTo()).toBe(newestPartWaits ? replaced : await chat.replacedUpTo());

      chat.nextDay();
      await chat.isShortened();

      expect(await chat.savedUpTo()).toBe(await chat.replacedUpTo());
      expect(chat.notesKept()).toEqual(notesOf(FACTS));
    },
  );
});

describe("a memory save with 1 to 4 AI calls left today", () => {
  it.each([1, 2, 3, 4])(
    "a save that cannot have all its steps today waits, and no fact is lost, with %i left",
    async (callsLeft) => {
      const chat = await chatThatStartsWithTheFacts(callsLeft);
      const summaries = await chat.isShortened();
      const today = { saves: chat.savesTried(), savedUpTo: await chat.savedUpTo() };

      chat.nextDay();
      await chat.isShortened();

      expect(chat.notesKept()).toEqual(notesOf(FACTS));
      expect(today).toEqual({ saves: 0, savedUpTo: 0 });
      expect(summaries).toEqual(["summary"]);
      expect(chat.savesTried()).toBe(2);
      expect(await chat.savedUpTo()).toBe(await chat.replacedUpTo());
    },
  );
});

describe("a memory save that waits for a new day", () => {
  it.each([
    {
      event: "the day changes and the app keeps running for three days",
      jobs: 0,
      happens: async (chat: ChatOnADailyLimit) => {
        const jobsThatRun = watchJobs(chat);
        for (let day = 0; day < 3; day += 1) {
          chat.nextDay();
          await vi.advanceTimersByTimeAsync(DAY_MS);
        }
        return jobsThatRun;
      },
    },
    {
      event: "the app starts again on the next day",
      jobs: 1,
      happens: async (chat: ChatOnADailyLimit) => {
        chat.nextDay();
        await chat.restart();
        return watchJobs(chat);
      },
    },
    {
      event: "the athlete writes one message on the next day",
      jobs: 1,
      happens: async (chat: ChatOnADailyLimit) => {
        chat.nextDay();
        await chat.coach.engine.chat({ chatId: "desktop", message: "Good morning." });
        return watchJobs(chat);
      },
    },
  ])("is not tried when $event, only with the next shortening", async ({ jobs, happens }) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const chat = await chatThatStartsWithTheFacts(0);
    await chat.isShortened();
    await vi.advanceTimersByTimeAsync(1);
    await chat.coach.timeline.compaction.settled();

    const jobsThatRun = await happens(chat);
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => expect(jobsThatRun).toHaveBeenCalledTimes(jobs));
    await chat.coach.timeline.compaction.settled();

    expect(chat.savesTried()).toBe(0);
    expect(chat.notesKept()).toEqual([]);

    await chat.isShortened();

    expect(chat.savesTried()).toBe(2);
    expect(chat.notesKept()).toEqual(notesOf(FACTS));
  });
});

describe("the 12 AI calls of a day", () => {
  it.each(FLUSH_ROUTES)(
    "are enough for two full saves with their summaries, and the third save waits, through $route",
    async (route) => {
      const first = fiveNewFacts("my knee", "medical-history");
      const second = fiveNewFacts("my back", "cycling-history");
      const third = fiveNewFacts("my stomach", "notes");
      const chat = await startChat({ facts: [...first, ...second, ...third], route });
      const summaries: string[] = [];

      await chat.aLongChatStartsWith(first);
      for (const facts of [second, third, []]) {
        await chat.athleteSays(facts);
        summaries.push(...(await chat.isShortened()));
      }

      expect(summaries).toEqual(["summary", "summary", "digest"]);
      expect(chat.savesTried()).toBe(2);
      expect(chat.notesKept()).toEqual(notesOf([...first, ...second]));

      chat.nextDay();
      await chat.isShortened();

      expect(chat.savesTried()).toBe(4);
      expect(chat.notesKept()).toEqual(notesOf([...first, ...second, ...third]));
    },
  );

  it("let a save start when all its steps are left, and the summary is then made without AI", async () => {
    const chat = await chatThatStartsWithTheFacts(5);

    expect(await chat.isShortened()).toEqual(["digest"]);

    expect(chat.notesKept()).toEqual(notesOf(FACTS));
  });
});
