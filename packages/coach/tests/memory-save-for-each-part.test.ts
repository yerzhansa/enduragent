import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_KEY } from "../../engine/tests/helpers/coach-routes.js";
import { FLUSH_ROUTES } from "../../engine/tests/helpers/flush-routes.js";
import {
  ChatOnADailyLimit,
  fiveNewFacts,
  notesOf,
  type NewFact,
  type SaveRoute,
} from "./helpers/chat-on-a-daily-limit.js";
import { episodes, episodeText, tempRoot } from "./helpers/continuous-coach.js";

vi.mock("../../engine/src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const FIRST = fiveNewFacts("my knee", "medical-history");
const SECOND = fiveNewFacts("my back", "cycling-history");
const THIRD = fiveNewFacts("my stomach", "notes");

const cleanups: (() => void | Promise<void>)[] = [];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

type Part = readonly NewFact[];

async function chatWithWaitingParts(
  parts: readonly Part[],
  { callsLeft = 0, route }: { readonly callsLeft?: number; readonly route?: SaveRoute } = {},
): Promise<ChatOnADailyLimit> {
  const chat = new ChatOnADailyLimit(tempRoot(cleanups), parts.flat(), route);
  cleanups.push(() => chat.close());
  chat.leaveCallsForToday(callsLeft);
  await chat.start();
  const [first = [], ...later] = parts;
  await chat.aLongChatStartsWith(first);
  for (const part of later) {
    await chat.athleteSays(part);
    await chat.isShortened();
  }
  expect(chat.savesTried()).toBe(0);
  chat.nextDay();
  return chat;
}

const partsInEachSave = (chat: ChatOnADailyLimit, parts: readonly Part[]): number[][] =>
  chat
    .textsOfTheSaves()
    .map((text) =>
      parts.flatMap((part, index) =>
        part.some(({ said }) => text.includes(said)) ? [index + 1] : [],
      ),
    );

const inAnyOrder = (lines: readonly string[]): string[] => [...lines].sort();

describe("two parts of the chat that wait for their save", { timeout: 30_000 }, () => {
  const TWO_PARTS = [FIRST, SECOND];

  it.each(FLUSH_ROUTES.flatMap((route) => [1, 2, 3, 4].map((callsLeft) => ({ route, callsLeft }))))(
    "each get a save of their own on the next day, and no fact is lost, with $callsLeft calls left on the first day, through $route.route",
    async ({ route, callsLeft }) => {
      const chat = await chatWithWaitingParts(TWO_PARTS, { callsLeft, route });

      const summaries = await chat.isShortened();

      expect(chat.notesKept()).toEqual(notesOf(TWO_PARTS.flat()));
      expect(partsInEachSave(chat, TWO_PARTS)).toEqual([[1], [2]]);
      expect(await chat.savedUpTo()).toBe(await chat.replacedUpTo());
      expect(summaries).toEqual(["summary"]);
    },
  );

  it("do not store a fact twice that the athlete said in both", async () => {
    const saidTwice = FIRST.slice(3);
    const chat = await chatWithWaitingParts([saidTwice, saidTwice]);

    await chat.isShortened();

    const saves = chat.textsOfTheSaves();
    const [, allergy] = notesOf(saidTwice);
    expect(partsInEachSave(chat, [saidTwice])).toEqual([[1], [1]]);
    expect(saves.map((text) => text.includes(String(allergy)))).toEqual([false, true]);
    expect(chat.notesLineByLine()).toEqual(notesOf(saidTwice));
  });

  it("are both done when the first has nothing to save", async () => {
    const parts = [[], SECOND];
    const chat = await chatWithWaitingParts(parts);

    await chat.isShortened();

    expect(partsInEachSave(chat, parts)).toEqual([[], [2]]);
    expect(chat.notesKept()).toEqual(notesOf(SECOND));
    expect(await chat.savedUpTo()).toBe(await chat.replacedUpTo());
  });

  it("the second is still saved when the athlete deletes the first", async () => {
    const chat = new ChatOnADailyLimit(tempRoot(cleanups), TWO_PARTS.flat());
    cleanups.push(() => chat.close());
    chat.leaveCallsForToday(0);
    await chat.start();
    await chat.aLongChatStartsWith(FIRST);
    await chat.isShortened();
    chat.daysLater(100);
    chat.leaveCallsForToday(0);
    await chat.aLongChatStartsWith(SECOND);
    await chat.isShortened();
    expect(await episodes(chat.coach.repository)).toHaveLength(2);
    expect(await chat.savedUpTo()).toBe(0);

    await chat.coach.timeline.operations.deleteConversationHistory({
      scope: "older-than-90-days",
    });
    chat.nextDay();
    await chat.isShortened();

    expect(partsInEachSave(chat, TWO_PARTS)).toEqual([[2]]);
    expect(chat.notesKept()).toEqual(notesOf(SECOND));
  });
});

describe("three full parts that wait, with calls for two of them", { timeout: 30_000 }, () => {
  it("the oldest two are saved, the third waits for a later day, and no fact is lost", async () => {
    const parts = [FIRST, SECOND, THIRD];
    const chat = await chatWithWaitingParts(parts);
    const secondPart = await chat.replacedUpTo();

    const summaries = await chat.isShortened();

    expect(partsInEachSave(chat, parts)).toEqual([[1], [2]]);
    expect(chat.notesKept()).toEqual(notesOf([...FIRST, ...SECOND]));
    expect(await chat.savedUpTo()).toBe(secondPart);
    expect(summaries).toEqual(["summary"]);

    chat.nextDay();
    await chat.isShortened();

    expect(partsInEachSave(chat, parts)).toEqual([[1], [2], [3], []]);
    expect(chat.notesKept()).toEqual(notesOf(parts.flat()));
  });
});

describe("the summary of a day that catches up", { timeout: 30_000 }, () => {
  it.each([
    { waiting: "two full parts", callsLeft: 10, parts: [FIRST, SECOND], savedToday: [[1]] },
    { waiting: "two full parts", callsLeft: 11, parts: [FIRST, SECOND], savedToday: [[1]] },
    { waiting: "two full parts", callsLeft: 12, parts: [FIRST, SECOND], savedToday: [[1], [2]] },
    {
      waiting: "two short parts and a full one",
      callsLeft: 12,
      parts: [FIRST.slice(3), SECOND.slice(3), THIRD],
      savedToday: [[1], [2]],
    },
  ])(
    "is written by the AI, also when its form is wrong once, with $waiting and $callsLeft calls left",
    async ({ callsLeft, parts, savedToday }) => {
      const chat = await chatWithWaitingParts(parts);
      chat.leaveCallsForToday(callsLeft);
      const summaries = ["A summary without its headings."];
      chat.provider.answers.compact = () => summaries.shift() ?? episodeText("My rides.");

      const kinds = await chat.isShortened();

      expect(kinds).toEqual(["summary"]);
      expect(chat.provider.calls("compact")).toHaveLength(2);
      expect(partsInEachSave(chat, parts)).toEqual(savedToday);

      chat.nextDay();
      await chat.isShortened();

      expect(chat.notesKept()).toEqual(notesOf(parts.flat()));
    },
  );
});

describe("the summary of a day that catches up in two jobs", { timeout: 30_000 }, () => {
  const nothing = async () => undefined;
  const theAthleteWrites = async (chat: ChatOnADailyLimit) => {
    await chat.athleteAsks("Good morning.", API_KEY);
  };

  it.each([
    {
      stop: "the AI answers the first summary with an error",
      parts: [FIRST, [], SECOND],
      callsLeft: 12,
      firstJob: { summary: "fails" },
      meanwhile: nothing,
    },
    {
      stop: "the athlete writes during the first summary",
      parts: [FIRST, [], SECOND],
      callsLeft: 12,
      firstJob: { summary: "hangs" },
      meanwhile: theAthleteWrites,
    },
    {
      stop: "another AI follows after an error in the first summary",
      parts: [FIRST, [], SECOND],
      callsLeft: 12,
      firstJob: { summary: "fails" },
      meanwhile: async (chat: ChatOnADailyLimit) => chat.coach.replaceEngine(),
    },
    {
      stop: "the AI fails for the second save and the first summary",
      parts: [FIRST, SECOND],
      callsLeft: 12,
      firstJob: { secondSave: "fails", summary: "fails" },
      meanwhile: nothing,
    },
    {
      stop: "the athlete writes during the second save",
      parts: [FIRST, SECOND],
      callsLeft: 12,
      firstJob: { secondSave: "hangs" },
      meanwhile: theAthleteWrites,
    },
    {
      stop: "the athlete writes just when the first save ends, with 10 calls left",
      parts: [FIRST, SECOND],
      callsLeft: 10,
      firstJob: { firstSave: "ends when the athlete writes" },
      meanwhile: theAthleteWrites,
    },
  ] as const)(
    "is written by the AI, also when its form is wrong once, when $stop",
    async ({ parts, callsLeft, firstJob, meanwhile }) => {
      const chat = await chatWithWaitingParts(parts);
      chat.leaveCallsForToday(callsLeft);

      const kinds = await chat.isShortenedInASecondJob(
        firstJob,
        ["A summary without its headings.", episodeText("My rides.")],
        () => meanwhile(chat),
      );

      expect(kinds).toEqual(["summary"]);
      expect(chat.notesKept()).toEqual(notesOf(FIRST));

      chat.nextDay();
      await chat.isShortened();

      expect(inAnyOrder(chat.notesLineByLine())).toEqual(
        inAnyOrder(notesOf([...FIRST, ...SECOND])),
      );
      expect(await chat.savedUpTo()).toBe(await chat.replacedUpTo());
    },
  );
});

describe("a chat where no part waits, shortened in two jobs", { timeout: 30_000 }, () => {
  it.each([
    { stop: "the AI answers the first summary with an error", summary: "fails" },
    { stop: "the athlete writes during the first summary", summary: "hangs" },
  ] as const)("saves what is new in the second job on the same day, when $stop", async (first) => {
    const chat = new ChatOnADailyLimit(tempRoot(cleanups), [...FIRST, ...SECOND]);
    cleanups.push(() => chat.close());
    await chat.start();
    await chat.athleteSays(FIRST);
    await chat.goesOn(24);

    const kinds = await chat.isShortenedInASecondJob(
      { summary: first.summary },
      [episodeText("My rides.")],
      async () => {
        expect(chat.notesKept()).toEqual(notesOf(FIRST));
        await chat.athleteAsks("Good morning.", API_KEY);
        await chat.athleteSays(SECOND);
        await chat.goesOn(35);
      },
    );

    expect(kinds).toEqual(["summary"]);
    expect(partsInEachSave(chat, [FIRST, SECOND])).toEqual([[1], [2]]);
    expect(chat.notesKept()).toEqual(notesOf([...FIRST, ...SECOND]));
  });
});

describe("a new chat after the athlete has deleted the old one", { timeout: 30_000 }, () => {
  it("is saved on the same day, although the old one had begun to catch up", async () => {
    const chat = await chatWithWaitingParts([FIRST, SECOND]);
    await chat.isShortenedUntilASaveHangs({ save: 2, savedBefore: [] });
    await chat.coach.timeline.operations.deleteConversationHistory({ scope: "everything" });
    expect(await episodes(chat.coach.repository)).toEqual([]);

    await chat.aLongChatStartsWith(THIRD);
    await chat.isShortened();

    expect(partsInEachSave(chat, [FIRST, SECOND, THIRD])).toEqual([[1], [2], [3]]);
    expect(await chat.savedUpTo()).toBe(await chat.replacedUpTo());
  });
});

describe("a stop while two waiting parts are saved", { timeout: 30_000 }, () => {
  const STOPS = [
    {
      stop: "the program stops",
      savedToday: [...FIRST, ...SECOND],
      happens: (chat: ChatOnADailyLimit) => chat.isKilledAndStartsAgain(),
    },
    {
      stop: "the athlete writes",
      savedToday: FIRST,
      happens: async (chat: ChatOnADailyLimit) => {
        await chat.athleteAsks("Good morning.", API_KEY);
      },
    },
  ];

  it.each(STOPS)(
    "before the second one has written: every fact is saved once, when $stop",
    async ({ happens, savedToday }) => {
      const chat = await chatWithWaitingParts([FIRST, SECOND]);
      await chat.isShortenedUntilASaveHangs({ save: 2, savedBefore: [] });

      await happens(chat);
      await chat.isShortened();

      expect(inAnyOrder(chat.notesLineByLine())).toEqual(inAnyOrder(notesOf(savedToday)));

      chat.nextDay();
      await chat.isShortened();

      expect(inAnyOrder(chat.notesLineByLine())).toEqual(
        inAnyOrder(notesOf([...FIRST, ...SECOND])),
      );
    },
  );

  it.each(STOPS)(
    "after the second one has written once: only the rest of that part is missing, when $stop",
    async ({ happens }) => {
      const chat = await chatWithWaitingParts([FIRST, SECOND]);
      const savedBefore = SECOND.slice(0, 1);
      await chat.isShortenedUntilASaveHangs({ save: 2, savedBefore });

      await happens(chat);
      await chat.isShortened();

      expect(inAnyOrder(chat.notesLineByLine())).toEqual(
        inAnyOrder(notesOf([...FIRST, ...savedBefore])),
      );
    },
  );

  it.each(FLUSH_ROUTES)(
    "after one full save: the program starts again and has 7 calls left, for another full save and two tries of the summary, through $route",
    async (route) => {
      const chat = await chatWithWaitingParts([FIRST, SECOND], { route });
      await chat.isShortenedUntilASaveHangs({ save: 2, savedBefore: [] });
      expect(chat.notesKept()).toEqual(notesOf(FIRST));
      const summaries = ["A summary without its headings."];
      chat.provider.answers.compact = () => summaries.shift() ?? episodeText("My rides.");

      await chat.isKilledAndStartsAgain();
      const kinds = await chat.isShortened();

      expect(kinds).toEqual(["summary"]);
      expect(chat.provider.calls("compact")).toHaveLength(2);
      expect(chat.notesKept()).toEqual(notesOf([...FIRST, ...SECOND]));
    },
  );
});
