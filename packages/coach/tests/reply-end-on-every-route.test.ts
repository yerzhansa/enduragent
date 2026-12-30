import { afterEach, describe, expect, it } from "vitest";
import {
  ALL_ROUTES,
  CHAT_COMPLETION_ROUTES,
  errorPage,
  streamedReply,
  type Ending,
  type Route,
} from "./helpers/reply-streams.js";
import { chatOnRoute, repliesOf, type RouteChat } from "./helpers/route-chat.js";

const HALF = "Ride easy tomorrow, and do not";
const WHOLE = "Ride easy tomorrow, and rest on Sunday.";
const ASKED = "How should I ride tomorrow?";
const NOTE = { type: "daily", content: "- Thursdays are off" };
const CUT = { athlete: ASKED, coach: HALF, delivery: "interrupted" };
const onEach = (routes: readonly Route[], endings: readonly Ending[]) =>
  routes.flatMap((route) => endings.map((ending) => [route, ending] as const));

let chat: RouteChat;
afterEach(() => chat.close());

async function ask(route: Route, answer: (request: number) => Response) {
  chat = await chatOnRoute(route, answer);
  await chat.live.send(ASKED);
  await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBeGreaterThan(0);
  const state = await chat.live.quiet();
  const outcomes = chat.live.events.flatMap((event) =>
    event.name === "coach_reply_finished" ? [event.properties.outcome] : [],
  );
  return { state, reason: state.stopped?.reason ?? null, last: repliesOf(state).at(-1), outcomes };
}

describe("a reply that did not reach its end", () => {
  it.each(onEach(ALL_ROUTES, ["closed-early", "reply-limit", "withheld", "connection-dropped"]))(
    "on %s, %s: Chat keeps the text and says that it was cut",
    async (route, ending) => {
      const { reason, last, outcomes } = await ask(route, () =>
        streamedReply(route, { text: HALF, ending }),
      );
      expect({ reason, last, outcomes }).toEqual({
        reason: "reply-cut",
        last: CUT,
        outcomes: ["failed"],
      });
    },
  );

  it.each(ALL_ROUTES)("on %s a cut after a tool step is a cut too", async (route) => {
    const { reason, last } = await ask(route, (request) =>
      streamedReply(
        route,
        request === 1
          ? { tool: { name: "memory_read", input: {} }, ending: "finished" }
          : { text: HALF, ending: "closed-early" },
      ),
    );
    expect({ reason, last }).toEqual({ reason: "reply-cut", last: CUT });
  });

  it.each(ALL_ROUTES)(
    "on %s a cut in the second question of the coach, after a limit with no text, is a cut too",
    async (route) => {
      const { reason, last, outcomes } = await ask(route, (request) =>
        streamedReply(
          route,
          request === 1 ? { ending: "reply-limit" } : { text: HALF, ending: "closed-early" },
        ),
      );
      expect(chat.requests).toHaveLength(2);
      expect({ reason, last, outcomes }).toEqual({
        reason: "reply-cut",
        last: CUT,
        outcomes: ["failed"],
      });
    },
  );

  it.each(ALL_ROUTES)("on %s Retry gives one new reply in its place", async (route) => {
    const { state } = await ask(route, (request) =>
      streamedReply(
        route,
        request === 1
          ? { text: HALF, ending: "closed-early" }
          : { text: WHOLE, ending: "finished" },
      ),
    );
    await chat.live.act({ kind: "retry", turnId: state.stopped?.turnId ?? "" });
    await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBe(2);
    const after = await chat.live.quiet();
    expect(after.stopped).toBeNull();
    expect(repliesOf(after).slice(-2)).toEqual([
      { ...CUT, delivery: "retried" },
      { athlete: ASKED, coach: WHOLE, delivery: undefined },
    ]);
    expect(chat.requests[1]).not.toContain(HALF);
  });

  it.each(ALL_ROUTES)(
    "on %s a message behind a cut reply goes after Discard, and the coach then reads that its own reply was not finished",
    async (route) => {
      const { state } = await ask(route, (request) =>
        streamedReply(
          route,
          request === 1
            ? { text: HALF, ending: "closed-early" }
            : { text: WHOLE, ending: "finished" },
        ),
      );
      await chat.live.send("And on Sunday?");
      expect((await chat.live.state()).waiting).toMatchObject([{ text: "And on Sunday?" }]);
      expect(chat.requests).toHaveLength(1);
      await chat.live.act({ kind: "discard", turnId: state.stopped?.turnId ?? "" });
      await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBe(2);
      const after = await chat.live.quiet();
      expect(repliesOf(after).at(-2)).toEqual(CUT);
      expect(chat.requests[1]).toMatch(
        new RegExp(`${HALF}[^"]*cut off before it was finished`, "u"),
      );
    },
  );
});

describe("a reply that failed", () => {
  it.each(onEach(ALL_ROUTES, ["finished", "reply-limit", "withheld", "closed-early"]))(
    "on %s with no text, %s: the reply failed, and nobody ran out of steps",
    async (route, ending) => {
      const { reason, last, outcomes } = await ask(route, () => streamedReply(route, { ending }));
      expect({ reason, outcomes }).toEqual({ reason: "unknown", outcomes: ["failed"] });
      expect(last?.athlete).not.toBe(ASKED);
    },
  );

  it.each(ALL_ROUTES)("on %s an error page with status 200 is a failure", async (route) => {
    const { reason, last, outcomes } = await ask(route, errorPage);
    expect({ reason, outcomes }).toEqual({ reason: "unknown", outcomes: ["failed"] });
    expect(last?.athlete).not.toBe(ASKED);
  });

  it.each(ALL_ROUTES)("on %s an error in the stream keeps the text", async (route) => {
    const { reason, last, outcomes } = await ask(route, () =>
      streamedReply(route, { text: HALF, ending: "error-in-stream" }),
    );
    expect(reason).not.toBeNull();
    expect({ last, outcomes }).toEqual({ last: CUT, outcomes: ["failed"] });
  });

  const FAILURE_WORDS = [
    ["zai", "network_error"],
    ["zai", "sensitive"],
    ["zai", "model_context_window_exceeded"],
    ["deepseek", "insufficient_system_resource"],
  ] as const;
  it.each(FAILURE_WORDS)(
    "on %s the reason word %s is a cut with text and a failure without",
    async (route, reasonWord) => {
      const withText = await ask(route, () =>
        streamedReply(route, { text: HALF, ending: "finished", reasonWord }),
      );
      expect({ reason: withText.reason, last: withText.last }).toEqual({
        reason: "reply-cut",
        last: CUT,
      });
      await chat.close();
      const empty = await ask(route, () =>
        streamedReply(route, { ending: "finished", reasonWord }),
      );
      expect(empty.reason).toBe("unknown");
    },
  );
});

describe("a tool call that was cut", () => {
  const cutTool = (route: Route, half: boolean) =>
    ask(route, (request) =>
      streamedReply(
        route,
        request === 1
          ? {
              tool: {
                name: "memory_write",
                input: NOTE,
                ...(half ? { stopsMidArguments: true as const } : {}),
              },
              ending: "closed-early",
            }
          : { text: WHOLE, ending: "finished" },
      ),
    );

  it.each(ALL_ROUTES.filter((route) => route !== "google"))(
    "on %s never runs with half of its arguments",
    async (route) => {
      const { reason } = await cutTool(route, true);
      expect({ note: chat.notes().includes("Thursdays"), reason }).toEqual({
        note: false,
        reason: "unknown",
      });
    },
  );

  it.each(ALL_ROUTES)("on %s never runs when the step had no end", async (route) => {
    const { reason } = await cutTool(route, false);
    expect({ note: chat.notes().includes("Thursdays"), reason }).toEqual({
      note: false,
      reason: "unknown",
    });
  });
});

describe("a reply that reached its end", () => {
  const FINISHED = {
    reason: null,
    last: { athlete: ASKED, coach: WHOLE, delivery: undefined },
    outcomes: ["completed"],
  };
  const finishes = async (route: Route, ending: Ending) => {
    const { reason, last, outcomes } = await ask(route, () =>
      streamedReply(route, { text: WHOLE, ending }),
    );
    expect({ reason, last, outcomes }).toEqual(FINISHED);
  };

  it.each(ALL_ROUTES)("on %s is saved with no notice", (route) => finishes(route, "finished"));

  it.each(ALL_ROUTES)("on %s is saved with no notice after a tool step", async (route) => {
    const { reason, last, outcomes } = await ask(route, (request) =>
      streamedReply(
        route,
        request === 1
          ? { tool: { name: "memory_write", input: NOTE }, ending: "finished" }
          : { text: WHOLE, ending: "finished" },
      ),
    );
    expect({ reason, last, outcomes }).toEqual(FINISHED);
    expect(chat.notes()).toContain("Thursdays are off");
  });

  it.each(
    onEach(CHAT_COMPLETION_ROUTES, [
      "end-mark-without-a-reason",
      "reason-without-an-end-mark",
      "unknown-reason",
    ]),
  )("on %s is saved with no notice: %s", finishes);
});
