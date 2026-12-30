import { afterEach, describe, expect, it } from "vitest";
import {
  ALL_ROUTES,
  refusal,
  streamedReply,
  type Route,
  type StreamedReply,
} from "./helpers/reply-streams.js";
import { chatOnRoute, repliesOf, type RouteChat } from "./helpers/route-chat.js";

const ASKED = "Thursdays are off.";
const WHOLE = "Noted, Thursdays stay free.";
const LOOKS = "Let me look at your notes.";
const ONE_ROUTE_OF_EACH_KIND = ["deepseek", "anthropic", "openai-codex"] as const;

const note = (content: string) => ({ name: "memory_write", input: { type: "daily", content } });
const event = (text: string) => ({
  name: "ledger_append",
  input: { date: "1998-03-03", kind: "decision", text },
});
const NOTE = note("- Thursdays are off");
const OTHER_NOTE = note("- Slept badly");
const EVENT = event("Thursdays are off");
const CARD = {
  name: "prepare_workout_changes",
  input: {
    preparation: {
      kind: "complete",
      changes: [
        {
          kind: "add-cycling",
          date: "1998-03-05",
          workout: {
            name: "Easy ride",
            steps: [
              {
                type: "steady",
                duration: { value: 45, unit: "minutes" },
                power: { kind: "watts", value: 120 },
              },
            ],
          },
        },
      ],
    },
  },
};
const OPENS_A_PLAN = { name: "start_plan_creation", input: {} };
const CHANGES_THE_PLAN = { name: "request_plan_change", input: {} };
const READS = { name: "memory_query", input: { from: "1998-01-01", to: "1998-03-03" } };
const NOTE_WITH_NO_SECTION = { name: "memory_write", input: { type: "memory", content: "Off" } };

const PLAN_CARD = JSON.stringify({
  outcome: "understood",
  title: "Did I read this right?",
  body: "No ride is longer than half an hour.",
  value: { kind: "longest-workout", minutes: 30 },
});
const PLAN_QUESTION = JSON.stringify({
  outcome: "ask",
  title: "Which day?",
  body: "Which day do you mean?",
  value: null,
});

const ACTS = { "an event": EVENT, "a workout card": CARD, "an open Plan creation": OPENS_A_PLAN };
const keysOf = <T extends object>(given: T) => Object.keys(given) as (keyof T)[];

type Step = Omit<StreamedReply, "ending"> | "server error";
const NOTHING: Step = {};

let chat: RouteChat;
afterEach(() => chat.close());

const expected: Step[] = [];

async function next(steps: readonly Step[], start: () => Promise<void>) {
  expected.push(...steps);
  await start();
  await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBe(expected.length);
  return seen(await chat.live.quiet());
}

async function ask(route: Route, steps: readonly Step[], answersWithoutAStream?: string) {
  expected.length = 0;
  chat = await chatOnRoute(
    route,
    (request) => {
      const step = expected[request - 1] ?? { text: "Hello." };
      return step === "server error"
        ? refusal(503, "The service is down.")
        : streamedReply(route, { ...step, ending: "finished" });
    },
    answersWithoutAStream,
  );
  return next(steps, sendsTheMessage);
}

const sendsTheMessage = async () => void (await chat.live.send(ASKED));

async function retryAfterSaving(saved: StreamedReply["tool"], steps: readonly Step[]) {
  const { reason } = await ask("deepseek", [{ tool: saved }, "server error"]);
  expect(reason).toBe("provider-down");
  const turnId = (await chat.live.state()).stopped?.turnId ?? "";
  return next(steps, async () => void (await chat.live.act({ kind: "retry", turnId })));
}

function seen(state: Awaited<ReturnType<RouteChat["live"]["state"]>>) {
  const { stopped } = state;
  const last = repliesOf(state).at(-1);
  return { reason: stopped?.reason ?? null, part: stopped?.partWritten ?? false, last };
}

const COMPLETE = {
  reason: null,
  part: false,
  last: { athlete: ASKED, coach: WHOLE, delivery: undefined },
};
const cut = (coach: string) => ({
  reason: "unknown",
  part: true,
  last: { athlete: ASKED, coach, delivery: "interrupted" },
});
const outcomes = () =>
  chat.live.events.flatMap((event) =>
    event.name === "coach_reply_finished" ? [event.properties.outcome] : [],
  );
const onEach = <T>(routes: readonly Route[], whats: readonly T[]) =>
  routes.flatMap((route) => whats.map((what) => [route, what] as const));

describe("the AI says its answer beside a tool, and then ends its turn with no text", () => {
  it.each(ALL_ROUTES)(
    "on %s the answer beside a saved note is the reply, also after a restart",
    async (route) => {
      expect(await ask(route, [{ text: WHOLE, tool: NOTE }, NOTHING])).toEqual(COMPLETE);
      expect(outcomes()).toEqual(["completed"]);
      expect(chat.notes()).toContain("Thursdays are off");
      await chat.restart();
      expect(seen(await chat.live.state())).toEqual(COMPLETE);
    },
  );

  it.each(ONE_ROUTE_OF_EACH_KIND)(
    "on %s the next message goes at once, and the AI reads its own answer as finished",
    async (route) => {
      await ask(route, [{ text: WHOLE, tool: NOTE }, NOTHING]);
      await chat.live.send("And on Friday?");
      await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBe(3);
      await chat.live.quiet();
      expect(chat.requests[2]).toContain(WHOLE);
      expect(chat.requests[2]).not.toContain("cut off before it was finished");
    },
  );

  it.each(onEach(ONE_ROUTE_OF_EACH_KIND, keysOf(ACTS)))(
    "on %s the answer beside %s is the reply",
    async (route, what) => {
      expect(await ask(route, [{ text: WHOLE, tool: ACTS[what] }, NOTHING])).toEqual(COMPLETE);
    },
  );

  it("the answer beside the card of a Plan change is the reply", async () => {
    const steps = [{ text: WHOLE, tool: CHANGES_THE_PLAN }, NOTHING];
    expect(await ask("deepseek", steps, PLAN_CARD)).toEqual(COMPLETE);
    expect((await chat.live.state()).plan?.pending).toHaveLength(1);
  });

  it.each(ONE_ROUTE_OF_EACH_KIND)(
    "on %s a second note without a word does not make it less finished",
    async (route) => {
      const steps = [{ text: WHOLE, tool: NOTE }, { tool: OTHER_NOTE }, NOTHING];
      expect(await ask(route, steps)).toEqual(COMPLETE);
    },
  );

  it("an event that an earlier message saved counts as saved", async () => {
    await ask("deepseek", [{ tool: EVENT }, { text: "Noted." }]);
    const steps = [{ text: WHOLE, tool: EVENT }, NOTHING];
    expect(await next(steps, sendsTheMessage)).toEqual(COMPLETE);
    expect(chat.ledger().trim().split("\n")).toHaveLength(1);
  });

  it.each([
    ["a note", NOTE, note("- Thursdays are off")],
    ["a note with spaces at its ends", NOTE, note(" - Thursdays are off \n")],
    ["an event", EVENT, event("Thursdays are off")],
  ])(
    "%s that the try before Retry saved in the same words counts as saved",
    async (_what, saved, again) => {
      const steps = [{ text: WHOLE, tool: again }, NOTHING];
      expect(await retryAfterSaving(saved, steps)).toEqual(COMPLETE);
      expect(`${chat.notes()}${chat.ledger()}`.split("Thursdays are off")).toHaveLength(2);
    },
  );

  it("the answer goes through the check of workout claims", async () => {
    const claim = "Your ride is in your intervals.icu calendar.";
    const check = { text: "requires_preparation" };
    const { reason, last } = await ask("deepseek", [{ text: claim, tool: NOTE }, NOTHING, check]);
    expect(chat.requests[2]).toContain(claim);
    expect(reason).toBeNull();
    expect(last?.coach).toMatch(/^Your ride is in your intervals\.icu calendar\.\n\n\S/u);
  });
});

describe("the AI looked something up and said nothing about it", () => {
  it.each(ALL_ROUTES)("on %s the reply is cut off and keeps its text", async (route) => {
    expect(await ask(route, [{ text: LOOKS, tool: READS }, NOTHING])).toEqual(cut(LOOKS));
    expect(outcomes()).toEqual(["failed"]);
    await chat.restart();
    expect(seen(await chat.live.state())).toEqual({ ...cut(LOOKS), reason: "reply-cut" });
  });

  it.each(ONE_ROUTE_OF_EACH_KIND)("on %s also after a saved note", async (route) => {
    const steps = [{ text: WHOLE, tool: NOTE }, { tool: READS }, NOTHING];
    expect(await ask(route, steps)).toEqual(cut(WHOLE));
  });

  it.each([
    ["a different note", NOTE, note("- My knee hurts")],
    ["the same note in other words", NOTE, note("- No riding on Thursday")],
    ["a different event", EVENT, event("My knee hurts")],
  ])(
    "after Retry the answer beside %s, which the app did not write, is cut off",
    async (_what, saved, again) => {
      const steps = [{ text: WHOLE, tool: again }, NOTHING];
      expect(await retryAfterSaving(saved, steps)).toEqual(cut(WHOLE));
      expect((await chat.live.state()).stopped).toMatchObject({ savedNote: true });
      expect(`${chat.notes()}${chat.ledger()}`).not.toMatch(/knee|No riding/u);
    },
  );

  it.each([
    ["a note that was not saved", NOTE_WITH_NO_SECTION, "OK"],
    ["a Plan change that is not clear", CHANGES_THE_PLAN, PLAN_QUESTION],
    ["a Plan change that failed", CHANGES_THE_PLAN, "OK"],
  ])("the answer beside %s is cut off too", async (_what, tool, translated) => {
    const steps = [{ text: WHOLE, tool }, NOTHING];
    expect(await ask("deepseek", steps, translated)).toEqual(cut(WHOLE));
  });

  it.each([
    ["in the next try of the engine", ["server error"] as const],
    ["in the next step", [] as const],
  ])(
    "a tool that reads with the call id of one that acted, %s, still reads",
    async (_when, between) => {
      const id = "call_again";
      const steps = [
        { text: WHOLE, tool: { ...OPENS_A_PLAN, id } },
        ...between,
        { text: LOOKS, tool: { ...READS, id } },
        NOTHING,
      ];
      const { reason, part, last } = await ask("kimi", steps);
      expect({ reason, part }).toEqual({ reason: "unknown", part: true });
      expect(last).toMatchObject({ delivery: "interrupted" });
      expect(last?.coach).toContain(LOOKS);
    },
  );
});

describe("the AI said nothing at all", () => {
  it.each(ALL_ROUTES)("on %s a note alone is not an answer", async (route) => {
    const { reason, part, last } = await ask(route, [{ tool: NOTE }, NOTHING]);
    expect({ reason, part }).toEqual({ reason: "unknown", part: false });
    expect(last).toEqual({ athlete: ASKED, coach: "", delivery: "interrupted" });
    expect((await chat.live.state()).stopped).toMatchObject({ savedNote: true });
  });
});
