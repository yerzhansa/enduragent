import { afterEach, describe, expect, it } from "vitest";
import {
  ALL_ROUTES,
  refusal,
  streamedReply,
  type Route,
  type StreamedReply,
} from "./helpers/reply-streams.js";
import { chatOnRoute, repliesOf, type RouteChat } from "./helpers/route-chat.js";

const ROUTE = "deepseek";
const ASKED = "Thursdays are off.";
const HALF = "Noted. On Thursday you";
const WHOLE = "Noted, Thursdays stay free.";
const NOTE = { type: "daily", content: "- Thursdays are off" };
const NOTE_WITH_A_FULL_STOP = { type: "daily", content: "- Thursdays are off." };
const SAME_NOTE = { type: "daily", content: "- No riding on Thursday" };
const OTHER_NOTE = { type: "daily", content: "- Slept badly on Monday" };
const EVENT = { date: "1998-03-03", kind: "decision", text: "Thursdays are off." };
const EVENT_WITHOUT_A_FULL_STOP = { ...EVENT, text: "Thursdays are off" };
const SAME_EVENT = { date: "1998-03-03", kind: "decision", text: "No riding on Thursday." };
const NEW_FACT = { type: "daily", content: "- My knee hurts" };
const SAYS_NEW_FACT = "Noted, your knee hurts.";

const saves = (name: string, input: unknown): Response =>
  streamedReply(ROUTE, { tool: { name, input }, ending: "finished" });
const says = (text: string, ending: StreamedReply["ending"] = "finished"): Response =>
  streamedReply(ROUTE, { text, ending });
const breaks = (): Response => refusal(503, "The service is down.");

const NOTES_IN_REQUEST = /already saved these notes:(.*?)=== END ATHLETE DATA/u;
const notesNamedIn = (request = ""): string => NOTES_IN_REQUEST.exec(request)?.[1] ?? "";

function savesInOneStep(...notes: readonly object[]): Response {
  const tool_calls = notes.map((note, index) => ({
    index,
    id: `call_of_note_${index}`,
    type: "function",
    function: { name: "memory_write", arguments: JSON.stringify(note) },
  }));
  const chunk = (delta: object, finish_reason: string | null) =>
    `data: ${JSON.stringify({
      id: "answer-with-two-calls",
      object: "chat.completion.chunk",
      created: 1,
      model: "deepseek-flash",
      choices: [{ index: 0, delta, finish_reason }],
    })}\n\n`;
  const calls = chunk({ role: "assistant", content: null, tool_calls }, null);
  return new Response(`${calls}${chunk({}, "tool_calls")}data: [DONE]\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });
}

let chat: RouteChat;
afterEach(() => chat.close());

async function ask(
  answers: readonly (() => Response)[],
  afterwards?: () => Response,
  route: Route = ROUTE,
) {
  chat = await chatOnRoute(route, (request) => {
    const answer = answers[request - 1] ?? afterwards;
    if (answer === undefined) throw new Error(`Nobody expected request ${request}.`);
    return answer();
  });
  await chat.live.send(ASKED);
  await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBeGreaterThan(0);
  return chat.live.quiet();
}

async function retry(turnId: string | undefined) {
  await chat.live.act({ kind: "retry", turnId: turnId ?? "" });
  await chat.live.until(({ stopped }) => stopped, null);
  return chat.live.quiet();
}

const timesSaved = (text: string) => `${chat.notes()}\n${chat.ledger()}`.split(text).length - 1;

describe("the AI fails after the coach saved something", () => {
  it.each([
    ["a note", "memory_write", NOTE],
    ["an event", "ledger_append", EVENT],
  ])("the athlete reads that %s was saved and can retry", async (_what, tool, input) => {
    const { stopped, items } = await ask([() => saves(tool, input), breaks]);
    expect(stopped).toMatchObject({ reason: "provider-down", savedNote: true });
    expect(stopped).not.toHaveProperty("partWritten");
    expect(JSON.stringify(items)).not.toContain("calendar");
    expect(repliesOf({ items }).at(-1)).toEqual({
      athlete: ASKED,
      coach: "",
      delivery: "interrupted",
    });
    expect(chat.live.events.map((event) => event.properties)).toContainEqual(
      expect.objectContaining({ outcome: "failed", error_kind: "network" }),
    );
  });

  it("the notice names the note after a restart too", async () => {
    await ask([() => saves("memory_write", NOTE), breaks]);
    await chat.restart();
    const { stopped } = await chat.live.state();
    expect(stopped).toMatchObject({ reason: "unknown", savedNote: true });
    expect(stopped).not.toHaveProperty("partWritten");
  });

  it("a refused key keeps the message for Retry, so that the athlete reads about the note", async () => {
    const { stopped, waiting } = await ask([
      () => saves("memory_write", NOTE),
      () => refusal(401, "The key is wrong."),
    ]);
    expect(stopped).toMatchObject({ reason: "provider-auth", savedNote: true });
    expect(waiting).toEqual([]);
  });

  it("a reply that was cut after a saved note keeps its text", async () => {
    const { stopped, items } = await ask([
      () => saves("memory_write", NOTE),
      () => says(HALF, "closed-early"),
    ]);
    expect(stopped).toMatchObject({ reason: "reply-cut", savedNote: true, partWritten: true });
    expect(repliesOf({ items }).at(-1)?.coach).toBe(HALF);
  });

  it("the message counts as sent once, also when a note comes before the first word", async () => {
    const sent = () => chat.live.events.filter(({ name }) => name === "message_sent");
    const { stopped } = await ask([
      () => saves("memory_write", NOTE),
      breaks,
      () => saves("memory_write", OTHER_NOTE),
      () => says(WHOLE),
    ]);
    expect(sent()).toHaveLength(1);
    await retry(stopped?.turnId);
    expect(sent()).toHaveLength(1);
  });

  it("with nothing saved the failure reads as before", async () => {
    const { stopped } = await ask([breaks, breaks, breaks]);
    expect(stopped).toMatchObject({ reason: "provider-down", text: "" });
    expect(stopped).not.toHaveProperty("savedNote");
  });
});

describe("Retry after something was saved", () => {
  it.each([
    ["note", "memory_write", NOTE, NOTE_WITH_A_FULL_STOP, ["- Thursdays are off"]],
    [
      "event",
      "ledger_append",
      EVENT,
      EVENT_WITHOUT_A_FULL_STOP,
      ["1998-03-03", "decision", "Thursdays are off."],
    ],
  ])(
    "the AI reads which %s is saved, and it is not saved twice",
    async (_what, tool, note, again, named) => {
      const { stopped } = await ask([
        () => saves(tool, note),
        breaks,
        () => saves(tool, again),
        () => says(WHOLE),
      ]);
      const after = await retry(stopped?.turnId);
      expect(repliesOf(after).at(-1)).toMatchObject({ coach: WHOLE, delivery: undefined });
      for (const part of named) expect.soft(notesNamedIn(chat.requests[2])).toContain(part);
      expect(timesSaved("Thursdays are off")).toBe(1);
      expect(chat.requests.at(-1)).toContain("so nothing was written now");
    },
  );

  it.each([
    ["note", "memory_write", NOTE, SAME_NOTE],
    ["event", "ledger_append", EVENT, SAME_EVENT],
  ])(
    "the same %s that the AI saves in other words can stand twice",
    async (_what, tool, first, again) => {
      const { stopped } = await ask([
        () => saves(tool, first),
        breaks,
        () => saves(tool, again),
        () => says(WHOLE),
      ]);
      const after = await retry(stopped?.turnId);
      expect(repliesOf(after).at(-1)).toMatchObject({ coach: WHOLE, delivery: undefined });
      expect(timesSaved("Thursdays are off")).toBe(1);
      expect(timesSaved("No riding on Thursday")).toBe(1);
    },
  );

  it.each(ALL_ROUTES)(
    "on %s only the request of Retry names the saved note, and the chat does not",
    async (route) => {
      const answers = (reply: Omit<StreamedReply, "ending">) => () =>
        streamedReply(route, { ...reply, ending: "finished" });
      const savesNote = answers({ tool: { name: "memory_write", input: NOTE } });
      const { stopped } = await ask([savesNote, breaks], answers({ text: WHOLE }), route);
      await retry(stopped?.turnId);
      await chat.live.send("And on Friday?");
      await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBe(4);
      const { items } = await chat.live.quiet();
      expect(chat.requests.map((request) => notesNamedIn(request) !== "")).toEqual([
        false,
        false,
        true,
        false,
      ]);
      expect(notesNamedIn(chat.requests[2])).toContain(NOTE.content);
      expect(chat.requests[3]).toContain(WHOLE);
      expect(JSON.stringify(items)).not.toContain("already saved");
    },
  );

  it("a saved section is not named, because the next save of it replaces its whole text", async () => {
    const person = { type: "memory", section: "person", content: "- 75 kg" };
    const { stopped } = await ask([() => saves("memory_write", person), breaks, () => says(WHOLE)]);
    expect(stopped).toMatchObject({ savedNote: true });
    await retry(stopped?.turnId);
    expect(chat.requests[2]).toContain(ASKED);
    expect(chat.requests[2]).not.toContain("already saved these notes");
  });

  it.each([
    ["a daily note", "memory_write", { type: "daily", content: "- Left knee hurts" }],
    ["an event", "ledger_append", { ...EVENT, kind: "illness", text: "- Left knee hurts" }],
  ])("a fact that is saved as %s can still get its own section", async (_what, tool, input) => {
    const content = "- Left knee hurts";
    const { stopped } = await ask([
      () => saves(tool, input),
      breaks,
      () => saves("memory_write", { type: "memory", section: "person", content }),
      () => says(WHOLE),
    ]);
    const after = await retry(stopped?.turnId);
    expect(repliesOf(after).at(-1)).toMatchObject({ coach: WHOLE, delivery: undefined });
    expect(chat.sections()).toContain(content);
    expect(chat.requests[2]).toContain(
      "A fact that is here only as a daily note or an event can still need its own memory section. A fact that is here only as a daily note can still need its own event.",
    );
  });

  it("a second Retry names the notes of both tries", async () => {
    const { stopped } = await ask(
      [() => saves("memory_write", NOTE), breaks, () => saves("memory_write", OTHER_NOTE), breaks],
      () => says(WHOLE),
    );
    const again = await retry(stopped?.turnId);
    expect(again.stopped).toMatchObject({ reason: "provider-down", savedNote: true });
    await retry(again.stopped?.turnId);
    expect(chat.requests).toHaveLength(5);
    for (const { content } of [NOTE, OTHER_NOTE])
      expect.soft(notesNamedIn(chat.requests[4])).toContain(content);
    expect(notesNamedIn(chat.requests[2])).not.toContain(OTHER_NOTE.content);
  });

  it("it is not saved twice after a restart too", async () => {
    await ask([
      () => saves("memory_write", NOTE),
      breaks,
      () => saves("memory_write", NOTE_WITH_A_FULL_STOP),
      () => says(WHOLE),
    ]);
    await chat.restart();
    const { stopped } = await chat.live.state();
    expect(stopped).toMatchObject({ savedNote: true });
    await retry(stopped?.turnId);
    expect(chat.requests).toHaveLength(4);
    expect(notesNamedIn(chat.requests[2])).toContain(NOTE.content);
    expect(timesSaved("Thursdays are off")).toBe(1);
  });

  it("a different note is not lost when the coach saves it first", async () => {
    const { stopped } = await ask([
      () => saves("memory_write", NOTE),
      breaks,
      () => saves("memory_write", OTHER_NOTE),
      () =>
        /"saved\\*":\s*true/u.test(chat.requests.at(-1) ?? "")
          ? says(WHOLE)
          : saves("memory_write", OTHER_NOTE),
      () => says(WHOLE),
    ]);
    await retry(stopped?.turnId);
    expect(timesSaved("Thursdays are off")).toBe(1);
    expect(timesSaved("Slept badly on Monday")).toBe(1);
  });

  it("a second failure still knows the first note, on each automatic try too", async () => {
    const triesAgain = [() => saves("memory_write", NOTE), breaks];
    const { stopped } = await ask([
      () => saves("memory_write", NOTE),
      breaks,
      ...triesAgain,
      ...triesAgain,
      ...triesAgain,
      () => saves("memory_write", NOTE),
      () => says(WHOLE),
    ]);
    await chat.live.act({ kind: "retry", turnId: stopped?.turnId ?? "" });
    await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBe(8);
    const again = await chat.live.quiet();
    expect(again.stopped).toMatchObject({ reason: "provider-down", savedNote: true });
    await retry(again.stopped?.turnId);
    for (const request of [2, 4, 6, 8])
      expect.soft(notesNamedIn(chat.requests[request])).toContain(NOTE.content);
    expect(timesSaved("Thursdays are off")).toBe(1);
  });

  it("the next message can save the same words as a note of its own", async () => {
    const { stopped } = await ask([
      () => saves("memory_write", NOTE),
      breaks,
      () => says(WHOLE),
      () => saves("memory_write", SAME_NOTE),
      () => says(WHOLE),
    ]);
    await retry(stopped?.turnId);
    await chat.live.send("No riding on Thursday, please.");
    await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBe(5);
    await chat.live.quiet();
    expect(chat.notes()).toContain("No riding on Thursday");
  });
});

describe("Retry, and then the coach saves something new", () => {
  const savesNewFact = () => saves("memory_write", NEW_FACT);
  const saysNewFact = () => says(SAYS_NEW_FACT);
  const events = () =>
    chat
      .ledger()
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as typeof EVENT)
      .map(({ date, kind, text }) => ({ date, kind, text }));

  it.each([
    ["says at once that it is noted", [saysNewFact]],
    [
      "saves the old note again beside its answer",
      [
        () =>
          streamedReply(ROUTE, {
            text: SAYS_NEW_FACT,
            tool: { name: "memory_write", input: NOTE },
            ending: "finished",
          }),
        () => streamedReply(ROUTE, { ending: "finished" }),
      ],
    ],
  ])("the new fact is in the notes when the coach %s", async (_what, goesOn) => {
    const { stopped } = await ask(
      [() => saves("memory_write", NOTE), breaks, savesNewFact, ...goesOn, savesNewFact],
      saysNewFact,
    );
    const after = await retry(stopped?.turnId);
    expect.soft(timesSaved("My knee hurts")).toBe(1);
    expect.soft(timesSaved("Thursdays are off")).toBe(1);
    expect(repliesOf(after).at(-1)).toMatchObject({ coach: SAYS_NEW_FACT, delivery: undefined });
  });

  it.each([
    ["for another day", { ...EVENT, date: "1998-03-10" }],
    ["of another type", { ...EVENT, kind: "illness" }],
  ])("an event in the same words %s is recorded too", async (_what, other) => {
    const { stopped } = await ask(
      [() => saves("ledger_append", EVENT), breaks, () => saves("ledger_append", other)],
      () => says(WHOLE),
    );
    const after = await retry(stopped?.turnId);
    expect.soft(events()).toEqual([EVENT, other]);
    expect(repliesOf(after).at(-1)).toMatchObject({ coach: WHOLE, delivery: undefined });
  });
});

describe("Retry, and then the coach saves a new fact and the old note in one step", () => {
  it.each([
    ["the new fact first", [NEW_FACT, SAME_NOTE]],
    ["the old note first", [SAME_NOTE, NEW_FACT]],
  ])("%s: both facts are in the notes", async (_what, both) => {
    const { stopped } = await ask(
      [() => saves("memory_write", NOTE), breaks, () => savesInOneStep(...both)],
      () => says(SAYS_NEW_FACT),
    );
    const after = await retry(stopped?.turnId);
    expect.soft(timesSaved("My knee hurts")).toBe(1);
    expect.soft(timesSaved("Thursdays are off")).toBe(1);
    expect.soft(timesSaved("No riding on Thursday")).toBe(1);
    expect.soft(notesNamedIn(chat.requests[2])).toContain(NOTE.content);
    expect(repliesOf(after).at(-1)).toMatchObject({ coach: SAYS_NEW_FACT, delivery: undefined });
  });
});

describe("what the window knows of a reply that did not finish", () => {
  it("a part of the answer is there, also after a restart", async () => {
    const { stopped } = await ask([() => says(HALF, "closed-early")]);
    expect(stopped).toMatchObject({ reason: "reply-cut", partWritten: true });
    await chat.restart();
    expect((await chat.live.state()).stopped).toMatchObject({
      reason: "reply-cut",
      partWritten: true,
    });
  });

  it("a Retry that gave no text is not called cut, although the first part shows again", async () => {
    const { stopped } = await ask([() => says(HALF, "closed-early"), breaks, breaks, breaks]);
    const again = await retry(stopped?.turnId);
    expect(again.stopped).toMatchObject({ reason: "provider-down" });
    expect(again.stopped).not.toHaveProperty("partWritten");
    expect(repliesOf(again).at(-1)).toMatchObject({ coach: HALF, delivery: "interrupted" });
    await chat.restart();
    const after = await chat.live.state();
    expect(after.stopped).toMatchObject({ reason: "unknown" });
    expect(after.stopped).not.toHaveProperty("partWritten");
  });

  it.each([
    ["a refused key", 401, "provider-auth"],
    ["an account without credits", 402, "provider-credits"],
  ])("%s after some text keeps the text and offers Retry", async (_what, status, reason) => {
    const { stopped, waiting, items } = await ask([
      () =>
        streamedReply(ROUTE, {
          text: HALF,
          tool: { name: "memory_read", input: {} },
          ending: "finished",
        }),
      () => refusal(status, "Refused."),
    ]);
    expect(stopped).toMatchObject({ reason, partWritten: true });
    expect(waiting).toEqual([]);
    expect(repliesOf({ items }).at(-1)).toMatchObject({ coach: HALF, delivery: "interrupted" });
  });

  it("nothing of the answer is there", async () => {
    const { stopped } = await ask([breaks, breaks, breaks]);
    expect(stopped).toMatchObject({ reason: "provider-down" });
    expect(stopped).not.toHaveProperty("partWritten");
    await chat.restart();
    const after = await chat.live.state();
    expect(after.stopped).toMatchObject({ reason: "unknown" });
    expect(after.stopped).not.toHaveProperty("partWritten");
  });
});
