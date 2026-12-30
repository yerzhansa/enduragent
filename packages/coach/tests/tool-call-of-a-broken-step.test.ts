import { afterEach, describe, expect, it } from "vitest";
import {
  ALL_ROUTES,
  streamedReply,
  type Ending,
  type Route,
  type StreamedReply,
} from "./helpers/reply-streams.js";
import { chatOnRoute, type RouteChat } from "./helpers/route-chat.js";

const START = "I will take care of that. ";
const WHOLE = "Done, Thursdays stay free.";

const ride = (name: string) => ({
  preparation: {
    kind: "complete",
    changes: [
      {
        kind: "add-cycling",
        date: "1998-03-05",
        workout: {
          name,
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
});

const DOES = {
  note: {
    tool: "memory_write",
    first: { type: "daily", content: "- Thursdays are off" },
    again: { type: "daily", content: "- No riding on Thursday" },
    gives: ["- Thursdays are off", "- No riding on Thursday"],
  },
  event: {
    tool: "ledger_append",
    first: { date: "1998-03-03", kind: "decision", text: "Thursdays are off" },
    again: { date: "1998-03-03", kind: "decision", text: "No riding on Thursday" },
    gives: ["Thursdays are off", "No riding on Thursday"],
  },
  "workout card": {
    tool: "prepare_workout_changes",
    first: ride("Easy ride"),
    again: ride("Easy spin"),
    gives: ["Easy ride", "Easy spin"],
  },
  "Plan creation": {
    tool: "start_plan_creation",
    first: {},
    again: null,
    gives: ["Plan creation"],
  },
} as const;
type Does = keyof typeof DOES;

const BREAKS = ["connection-dropped", "error-in-stream", "closed-early"] as const;
const SAVES = ["note", "event"] as const;
const SHOWS = ["workout card", "Plan creation"] as const;
const ONE_ROUTE_OF_EACH_KIND = ["openrouter", "kimi", "anthropic", "openai-codex"] as const;

const afterAllWork = () => new Promise((resolve) => setTimeout(resolve, 50));

let chat: RouteChat;
afterEach(() => chat.close());

async function happened(what: Does): Promise<readonly string[]> {
  await afterAllWork();
  const { workout, plan } = await chat.live.state();
  const lines = (text: string) => text.split("\n").filter((line) => /Thursday/u.test(line));
  return {
    note: () => lines(chat.notes()),
    event: () => lines(chat.ledger()).map((line) => (JSON.parse(line) as { text: string }).text),
    "workout card": () => workout?.workouts.map(({ after }) => after?.name ?? "") ?? [],
    "Plan creation": () => (plan?.creation == null ? [] : ["Plan creation"]),
  }[what]();
}

const callsTool = (what: Does, input: unknown, ending: Ending): StreamedReply => ({
  text: START,
  tool: { name: DOES[what].tool, input },
  ending,
});

async function talk(route: Route, steps: readonly StreamedReply[]) {
  chat = await chatOnRoute(route, (request) =>
    streamedReply(route, steps[request - 1] ?? { text: WHOLE, ending: "finished" }),
  );
  await chat.live.send("Thursdays are off.");
  await expect.poll(() => chat.requests.length, { timeout: 4_000 }).toBeGreaterThan(0);
  return chat.live.quiet();
}

async function breaks(route: Route, what: Does, ending: Ending): Promise<void> {
  const { first, again, gives } = DOES[what];
  const { stopped } = await talk(route, [
    callsTool(what, first, ending),
    ...(again === null ? [] : [callsTool(what, again, "finished")]),
  ]);
  expect(await happened(what)).toEqual(stopped === null ? gives.slice(1) : []);
  expect(stopped ?? {}).not.toHaveProperty("savedNote");
}

async function isStopped(route: Route, what: Does): Promise<void> {
  let reached = (): void => undefined;
  const hangs = new Promise<void>((resolve) => (reached = resolve));
  chat = await chatOnRoute(route, (_request, signal) =>
    streamedReply(route, callsTool(what, DOES[what].first, "closed-early"), { signal, reached }),
  );
  await chat.live.send("Thursdays are off.");
  await hangs;
  expect(await happened(what)).toEqual([]);
  const { reply } = await chat.live.state();
  await chat.live.act({ kind: "stop", turnId: reply?.turnId ?? "" });
  const { stopped } = await chat.live.quiet();
  expect(stopped).toMatchObject({ reason: "stopped" });
  expect(stopped).not.toHaveProperty("savedNote");
  expect(await happened(what)).toEqual([]);
  expect(chat.requests).toHaveLength(1);
}

const onEach = (routes: readonly Route[], what: readonly Does[]) =>
  routes.flatMap((route) => what.map((does) => [route, does] as const));

describe("a tool call whose step did not reach its end", () => {
  describe.each(BREAKS)("%s", (ending) => {
    it.each([...onEach(ALL_ROUTES, SAVES), ...onEach(ONE_ROUTE_OF_EACH_KIND, SHOWS)])(
      "on %s the %s of the broken step never comes, and that of the next try comes once",
      (route, what) => breaks(route, what, ending),
    );
  });

  it.each(onEach(["openrouter"], [...SAVES, ...SHOWS]))(
    "on %s the %s comes when the step did reach its end",
    async (route, what) => {
      const { first, gives } = DOES[what];
      const { stopped } = await talk(route, [callsTool(what, first, "finished")]);
      expect(stopped).toBeNull();
      expect(await happened(what)).toEqual(gives.slice(0, 1));
    },
  );

  it.each([...onEach(ALL_ROUTES, SAVES), ...onEach(ONE_ROUTE_OF_EACH_KIND, SHOWS)])(
    "on %s Stop leaves no %s behind",
    isStopped,
  );
});
