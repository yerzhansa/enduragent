import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  API_KEY,
  CLAUDE_CLI,
  CODEX_API,
  CODEX_APP,
} from "../../engine/tests/helpers/coach-routes.js";
import { FLUSH_ROUTES } from "../../engine/tests/helpers/flush-routes.js";
import {
  ChatOnADailyLimit,
  notesOf,
  type NewFact,
  type SaveRoute,
} from "./helpers/chat-on-a-daily-limit.js";
import { episodeText, messageText, tempRoot } from "./helpers/continuous-coach.js";

vi.mock("../../engine/src/agent/codex/responses.js", () => ({ codexResponses: vi.fn() }));

const cleanups: (() => void | Promise<void>)[] = [];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const eventOn = (date: string, said: string, note: string): NewFact => ({
  said,
  note,
  call: { name: "ledger_append", input: { date, kind: "illness", text: note } },
});

const KNEE = eventOn("1998-03-02", "My knee hurt on the climb.", "Knee pain on the climb");
const COLD = eventOn("1998-03-02", "I caught a cold in the rain.", "Cold after the rain");
const ALLERGY_NOTE = "- Allergic to ibuprofen (athlete, 1998-03-02)";
const ALLERGY: NewFact = {
  said: "I am allergic to ibuprofen.",
  note: ALLERGY_NOTE,
  call: { name: "memory_write", input: { section: "medical-history", content: ALLERGY_NOTE } },
};

const search = (query: string) => ({ name: "conversation_search", input: { query } });

async function startChat(
  facts: readonly NewFact[],
  callsLeft: number,
  route?: SaveRoute,
): Promise<ChatOnADailyLimit> {
  const chat = new ChatOnADailyLimit(tempRoot(cleanups), facts, route);
  cleanups.push(() => chat.close());
  chat.leaveCallsForToday(callsLeft);
  await chat.start();
  return chat;
}

describe("the facts of a save that waits", () => {
  const EARLY = ALLERGY.said;
  const LATE = "My left knee swells after long climbs.";
  const FROM_THE_COACH = "I promise to look at your saddle height on Friday.";
  const FIRST_PART_OF_THE_MESSAGE = `${EARLY} My week was long.`.padEnd(400, " I slept badly.");
  const SEARCHES = ["ibuprofen", "swells", "saddle"].map(search);
  const QUESTION = "What can I take for a headache?";
  const LOOK_IN_THE_CHAT =
    "When the athlete refers to something older that those summaries and messages do not cover, call conversation_search before answering.";
  const factsIn = (text: string) =>
    [EARLY, LATE, FROM_THE_COACH].filter((fact) => text.includes(fact));

  async function longChatWithThreeFacts(callsLeft: number, route?: SaveRoute) {
    const chat = await startChat([ALLERGY], callsLeft, route);
    await chat.say([{ athlete: `${FIRST_PART_OF_THE_MESSAGE} ${LATE}`, coach: FROM_THE_COACH }]);
    await chat.goesOn();
    return chat;
  }

  it.each([
    { save: FLUSH_ROUTES[0], coach: API_KEY },
    { save: FLUSH_ROUTES[1], coach: CODEX_API },
    { save: FLUSH_ROUTES[2], coach: CLAUDE_CLI },
    { save: FLUSH_ROUTES[3], coach: CODEX_APP },
  ])(
    "after a summary without AI, the coach sees only the start of the message and finds the rest with a search, through $coach.route",
    async ({ save, coach }) => {
      const chat = await longChatWithThreeFacts(0, save);
      expect(await chat.isShortened()).toEqual(["digest"]);

      const { shown, answers } = await chat.athleteAsks(QUESTION, coach, SEARCHES);

      expect(chat.savesTried()).toBe(0);
      expect(chat.notesLineByLine()).toEqual([]);
      expect(factsIn(shown)).toEqual([EARLY]);
      expect(answers.map(factsIn)).toEqual([[EARLY], [LATE], [FROM_THE_COACH]]);
      expect(shown).toContain(LOOK_IN_THE_CHAT);
    },
  );

  it("are all given to the AI that writes the summary, and the coach sees what that AI keeps", async () => {
    const chat = await longChatWithThreeFacts(4);
    chat.provider.answers.compact = () => episodeText(LATE);

    expect(await chat.isShortened()).toEqual(["summary"]);
    const { shown } = await chat.athleteAsks(QUESTION, API_KEY);

    const [summary] = chat.provider.calls("compact");
    const given = (summary?.options.messages ?? []).map(({ content }) => messageText(content));
    expect(chat.savesTried()).toBe(0);
    expect(factsIn(given.join("\n"))).toEqual([EARLY, LATE, FROM_THE_COACH]);
    expect(factsIn(shown)).toEqual([LATE]);
  });

  it("are out of the coach's sight after two more full summaries, and a search still finds them", async () => {
    const chat = await longChatWithThreeFacts(0);
    const kinds = [
      ...(await chat.isShortened()),
      ...(await chat.isShortened()),
      ...(await chat.isShortened()),
    ];

    const { shown, answers } = await chat.athleteAsks(QUESTION, API_KEY, SEARCHES);

    expect(kinds).toEqual(["digest", "digest", "digest"]);
    expect(factsIn(shown)).toEqual([]);
    expect(answers.map(factsIn)).toEqual([[EARLY], [LATE], [FROM_THE_COACH]]);
  });
});

describe("a save that waits through several shortenings", { timeout: 30_000 }, () => {
  const FACTS = [KNEE, COLD, ALLERGY];

  async function threeShorteningsWithoutASave() {
    const chat = await startChat(FACTS, 0);
    await chat.aLongChatStartsWith([KNEE]);
    const kinds = await chat.isShortened();
    await chat.athleteSays([COLD]);
    kinds.push(...(await chat.isShortened()));
    await chat.athleteSays([ALLERGY]);
    kinds.push(...(await chat.isShortened()));
    expect(kinds).toEqual(["digest", "digest", "digest"]);
    expect(chat.savesTried()).toBe(0);
    return chat;
  }

  async function expectEachFactOnce(chat: ChatOnADailyLimit, { newestPartWaits = false } = {}) {
    const replaced = await chat.replacedUpTo();
    await chat.isShortened();
    expect(chat.savesTried()).toBe(4);
    expect(chat.notesLineByLine()).toEqual(notesOf(FACTS));
    expect(await chat.savedUpTo()).toBe(newestPartWaits ? replaced : await chat.replacedUpTo());

    chat.nextDay();
    await chat.isShortened();

    const saves = chat.textsOfTheSaves();
    expect(saves).toHaveLength(newestPartWaits ? 6 : 5);
    const savesThatRead = ({ said }: NewFact) =>
      saves.flatMap((text, save) =>
        Array.from({ length: text.split(said).length - 1 }, () => save),
      );
    expect(FACTS.map(savesThatRead)).toEqual([[0], [2], [3]]);
    expect(chat.notesLineByLine()).toEqual(notesOf(FACTS));
    expect(await chat.savedUpTo()).toBe(await chat.replacedUpTo());
  }

  it("saves the fact of each part once, with the first shortening of the next day", async () => {
    const chat = await threeShorteningsWithoutASave();

    chat.nextDay();

    await expectEachFactOnce(chat);
  });

  it.each([1, 2, 3, 4])(
    "waits again with %i of the 12 AI calls left on the second day, and saves each fact once on the third",
    async (callsLeft) => {
      const chat = await threeShorteningsWithoutASave();

      chat.nextDay();
      chat.leaveCallsForToday(callsLeft);
      await chat.isShortened();
      expect(chat.savesTried()).toBe(0);
      expect(await chat.savedUpTo()).toBe(0);
      expect(chat.notesLineByLine()).toEqual([]);
      chat.nextDay();

      await expectEachFactOnce(chat, { newestPartWaits: true });
    },
  );

  it("does not store a fact again that the coach saved in Chat with the same words and day", async () => {
    const chat = await threeShorteningsWithoutASave();
    await chat.athleteAsks("How was my week?", API_KEY, [KNEE.call]);
    expect(chat.notesLineByLine()).toEqual([KNEE.note]);

    chat.nextDay();

    await expectEachFactOnce(chat);
  });
});

describe("the app starts again with another AI while a save waits", () => {
  const FACTS = [KNEE, COLD, ALLERGY];

  it.each([
    { from: FLUSH_ROUTES[0], to: FLUSH_ROUTES[1] },
    { from: FLUSH_ROUTES[1], to: FLUSH_ROUTES[2] },
    { from: FLUSH_ROUTES[2], to: FLUSH_ROUTES[3] },
    { from: FLUSH_ROUTES[3], to: FLUSH_ROUTES[0] },
  ])(
    "still waits today, and the new AI saves every fact tomorrow, from $from.route to $to.route",
    async ({ from, to }) => {
      const chat = await startChat(FACTS, 0, from);
      await chat.aLongChatStartsWith(FACTS);
      await chat.isShortened();

      await chat.restart(to);
      expect(await chat.isShortened()).toEqual(["digest"]);
      expect(chat.savesTried()).toBe(0);
      expect(await chat.savedUpTo()).toBe(0);

      chat.nextDay();
      await chat.isShortened();

      expect(chat.savesTried()).toBe(3);
      expect(await chat.savedUpTo()).toBe(await chat.replacedUpTo());
      expect(chat.notesLineByLine()).toEqual(notesOf(FACTS));
    },
  );
});

describe("the athlete deletes the conversation history while a save waits", () => {
  const RECENT = eventOn("1998-06-10", "I crashed on the gravel.", "Crash on the gravel");

  async function waitingFactsOnBothSidesOf90Days() {
    const chat = await startChat([KNEE, RECENT], 0);
    await chat.aLongChatStartsWith([KNEE]);
    chat.daysLater(100);
    chat.leaveCallsForToday(0);
    await chat.aLongChatStartsWith([RECENT]);
    await chat.isShortened();
    expect(await chat.savedUpTo()).toBe(0);
    return chat;
  }

  it("everything: the waiting facts go with the chat, and the next save reads only what is new", async () => {
    const chat = await waitingFactsOnBothSidesOf90Days();

    const deleted = await chat.coach.timeline.operations.deleteConversationHistory({
      scope: "everything",
    });
    chat.nextDay();
    await chat.goesOn();
    await chat.isShortened();
    const { shown, answers } = await chat.athleteAsks("What happened to me?", API_KEY, [
      search("knee"),
      search("gravel"),
    ]);

    expect(deleted).toMatchObject({ status: "deleted" });
    expect(chat.savesTried()).toBe(1);
    for (const text of [chat.textOfTheLastSave(), shown, ...answers]) {
      expect(text).not.toContain(KNEE.said);
      expect(text).not.toContain(RECENT.said);
    }
    expect(chat.notesLineByLine()).toEqual([]);
  });

  it("older than 90 days: only the older facts go, and the newer ones are still saved", async () => {
    const chat = await waitingFactsOnBothSidesOf90Days();

    const deleted = await chat.coach.timeline.operations.deleteConversationHistory({
      scope: "older-than-90-days",
    });
    chat.nextDay();
    await chat.isShortened();

    expect(deleted).toMatchObject({ status: "deleted" });
    expect(chat.textOfTheLastSave()).not.toContain(KNEE.said);
    expect(chat.notesLineByLine()).toEqual([RECENT.note]);
  });
});
