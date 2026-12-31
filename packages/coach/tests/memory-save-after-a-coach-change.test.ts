import { join } from "node:path";
import type { ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";
import type { Config } from "@enduragent/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatOnADailyLimit, notesOf, type NewFact } from "./helpers/chat-on-a-daily-limit.js";
import {
  episodeText,
  seedTurns,
  syntheticTurns,
  tempRoot,
  type SeededCoach,
} from "./helpers/continuous-coach.js";
import { homeAt, openCoach, required, writeFirstFiles } from "./helpers/record-old-desktop-home.js";

type Json = Record<string, unknown>;

const FIRST_AI = { provider: "anthropic", model: "claude-sonnet-5" } as const;
const OTHER_MODEL = { provider: "anthropic", model: "claude-opus-5-6" } as const;
const OTHER_PROVIDER = { provider: "openrouter", model: "qwen/qwen4-max" } as const;
const FIRST_KEY = "first-key";
const NEW_KEY = "new-key";

const NOTE = "- Allergic to ibuprofen (athlete, 1998-03-02)";
const FACTS: readonly NewFact[] = [
  {
    said: "My knee hurt on the climb.",
    note: "Knee pain on the climb",
    call: {
      name: "ledger_append",
      input: { date: "1998-03-02", kind: "illness", text: "Knee pain on the climb" },
    },
  },
  {
    said: "I am allergic to ibuprofen.",
    note: NOTE,
    call: { name: "memory_write", input: { section: "medical-history", content: NOTE } },
  },
];

interface AiRequest {
  readonly caller: "save" | "summary";
  readonly provider: string;
  readonly model: string;
  readonly key: string;
}

const PROVIDER_AT: Readonly<Record<string, string>> = {
  "api.anthropic.com": "anthropic",
  "openrouter.ai": "openrouter",
};

const hasTheSaveTool = ({ tools }: Json): boolean =>
  JSON.stringify(tools ?? []).includes("ledger_append");

function messagesAnswer(call: NewFact["call"] | undefined, text: string): Json {
  return {
    id: "answer",
    type: "message",
    role: "assistant",
    model: FIRST_AI.model,
    content:
      call === undefined ? [{ type: "text", text }] : [{ type: "tool_use", id: "c", ...call }],
    stop_reason: call === undefined ? "end_turn" : "tool_use",
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  };
}

function completionsAnswer(call: NewFact["call"] | undefined, text: string): Json {
  const toolCall = call && {
    id: "c",
    type: "function",
    function: { name: call.name, arguments: JSON.stringify(call.input) },
  };
  const message = { role: "assistant", content: text, ...(toolCall && { tool_calls: [toolCall] }) };
  return {
    id: "answer",
    object: "chat.completion",
    created: 1,
    model: OTHER_PROVIDER.model,
    choices: [{ index: 0, message, finish_reason: toolCall ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  };
}

function aiOnTheWeb() {
  const requests: AiRequest[] = [];
  const answer = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const { hostname, pathname } = new URL(String(input instanceof Request ? input.url : input));
    const provider = PROVIDER_AT[hostname];
    if (provider === undefined || !/\/(?:messages|chat\/completions)$/u.test(pathname)) {
      return new Response("{}", { status: 404 });
    }
    const headers = new Headers(init?.headers);
    const key =
      headers.get("x-api-key") ?? headers.get("authorization")?.replace(/^Bearer\s*/u, "") ?? "";
    const sent = String(init?.body);
    const body = JSON.parse(sent) as Json;
    const caller = hasTheSaveTool(body) ? "save" : "summary";
    requests.push({ caller, provider, model: String(body.model), key });
    if (key === "") {
      const error = { type: "authentication_error", message: "No key." };
      return Response.json({ type: "error", error }, { status: 401 });
    }
    const next = FACTS.find(({ said, note }) => sent.includes(said) && !sent.includes(note));
    const call = caller === "save" ? next?.call : undefined;
    const text = caller === "save" ? "Saved." : episodeText("A long stretch of rides.");
    return Response.json(
      provider === "anthropic" ? messagesAnswer(call, text) : completionsAnswer(call, text),
    );
  };
  return { requests, answer };
}

const cleanups: (() => void | Promise<void>)[] = [];

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function appWithAWaitingSave() {
  const home = homeAt(tempRoot(cleanups));
  writeFirstFiles(home);
  const chat = new ChatOnADailyLimit(home.root, FACTS, undefined, join(home.storeDir, "store.db"));
  chat.leaveCallsForToday(0);
  await chat.start();
  await chat.aLongChatStartsWith(FACTS);
  expect(await chat.isShortened()).toEqual(["digest"]);
  expect(await chat.savedUpTo()).toBe(0);
  await chat.close();

  const ai = aiOnTheWeb();
  vi.stubGlobal("fetch", ai.answer);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const llm: Config["llm"] = { ...FIRST_AI, apiKey: FIRST_KEY };
  const coach = await openCoach(home, async () => "Ride easy.", {
    now: () => chat.clock.ms,
    llm,
    sendsRealRequests: true,
  });
  cleanups.push(() => coach.shut());
  const { chatStore, transcriptWriter } = coach.ports();
  const context = required(chatStore.conversationContext);
  const seeded: SeededCoach = {
    timeline: {
      conversation: {
        appendTurn: (athlete, reply, lineage, turnId) =>
          void chatStore.appendTurn("desktop", athlete, reply, lineage, turnId),
        appendTurnRecord: async (_kind, input) => transcriptWriter.appendCompletedTurn(input),
      },
    },
  };
  const state = async () => required(await context.read());

  return {
    chat,
    requests: ai.requests,
    state,
    async configure(change: NonNullable<ConfigureRuntimeRpcParams["llm"]>) {
      const result = await coach.operations.configureRuntime({ llm: change });
      expect(result).toMatchObject({ status: "applied" });
    },
    async isShortened(): Promise<string> {
      const { episodes } = await state();
      const label = `rides-${chat.clock.ms}`;
      await seedTurns(seeded, chat.clock, syntheticTurns(30, label), label);
      context.compaction.turnStarted();
      context.compaction.turnEnded();
      await vi.waitFor(
        async () => {
          await vi.advanceTimersByTimeAsync(60_000);
          expect((await state()).episodes.length).toBeGreaterThan(episodes.length);
        },
        { timeout: 20_000 },
      );
      return (await state()).episodes.at(-1)?.text ?? "";
    },
  };
}

type App = Awaited<ReturnType<typeof appWithAWaitingSave>>;

const WITHOUT_AI = /^Digest of this stretch/u;

async function expectTheSaveToWaitToday(app: App): Promise<void> {
  expect(await app.isShortened()).toMatch(WITHOUT_AI);
  expect(app.requests).toEqual([]);
  expect((await app.state()).flushedThroughSeq).toBe(0);
  expect(app.chat.notesLineByLine()).toEqual([]);
}

async function expectEveryFactSavedOnceBy(app: App, ai: object, steps: number): Promise<void> {
  const before = app.requests.length;
  await app.isShortened();
  const saves = app.requests.slice(before).filter(({ caller }) => caller === "save");
  expect(saves).toEqual(Array.from({ length: steps }, () => ({ caller: "save", ...ai })));
  expect(app.chat.notesLineByLine()).toEqual(notesOf(FACTS));
}

const STEPS_FOR_THE_FACTS = FACTS.length + 1;
const STEPS_FOR_THREE_PARTS = STEPS_FOR_THE_FACTS + 2;

const LIMIT = { timeout: 30_000 };

describe("a save that waits when the athlete changes the coach in the running app", LIMIT, () => {
  it.each([
    { change: "another provider", ai: OTHER_PROVIDER, key: NEW_KEY },
    { change: "another model", ai: OTHER_MODEL, key: FIRST_KEY },
    { change: "another key", ai: FIRST_AI, key: NEW_KEY },
  ])(
    "still waits today, and is done by the new coach tomorrow, after $change",
    async ({ ai, key }) => {
      const app = await appWithAWaitingSave();

      await app.configure({ ...ai, api_key: key });
      await expectTheSaveToWaitToday(app);
      app.chat.nextDay();

      await expectEveryFactSavedOnceBy(app, { ...ai, key }, STEPS_FOR_THREE_PARTS);
    },
  );
});

describe("a save that waits when the athlete removes the AI key", LIMIT, () => {
  it.each([
    {
      change: "a new key on the same day",
      ai: FIRST_AI,
      days: 0,
      steps: STEPS_FOR_THE_FACTS,
    },
    {
      change: "another provider on the next day",
      ai: OTHER_PROVIDER,
      days: 1,
      steps: STEPS_FOR_THREE_PARTS,
    },
  ])(
    "still waits after a shortening without any AI, and is done after $change",
    async ({ ai, days, steps }) => {
      const app = await appWithAWaitingSave();
      app.chat.nextDay();

      await app.configure({ provider: FIRST_AI.provider, clear_credential: true });
      expect(await app.isShortened()).toMatch(WITHOUT_AI);
      const oneTry = [
        { caller: "save", key: "" },
        { caller: "summary", key: "" },
      ];
      expect(app.requests.map(({ caller, key }) => ({ caller, key }))).toEqual([
        ...oneTry,
        ...oneTry,
        ...oneTry,
      ]);
      expect((await app.state()).flushedThroughSeq).toBe(0);
      expect(app.chat.notesLineByLine()).toEqual([]);

      await app.configure({ ...ai, api_key: NEW_KEY });
      app.chat.daysLater(days);

      await expectEveryFactSavedOnceBy(app, { ...ai, key: NEW_KEY }, steps);
    },
  );
});
