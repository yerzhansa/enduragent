import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  bundledAcceptedCatalog,
  modelCatalogSelectorConfiguration,
  type Config,
} from "@enduragent/core";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openOldDesktopHome } from "./helpers/old-desktop-homes.js";

type Json = Record<string, unknown>;
type Llm = Config["llm"];

interface SentTool {
  readonly name: string;
  readonly form: Json | undefined;
}

const QUESTION = "How should I ride tomorrow?";
const ANSWER = "Ride easy for an hour.";
const RUNS_A_PROGRAM: readonly string[] = ["claude-cli", "codex-agent"];
const TAKE_NO_INPUT = [
  "get_pending_workout_changes",
  "intervals_fetch_athlete",
  "start_plan_creation",
];
const ROUTES = [
  ...modelCatalogSelectorConfiguration(bundledAcceptedCatalog())
    .providers.filter(({ provider }) => !RUNS_A_PROGRAM.includes(provider))
    .map(({ provider, models }) => ({ provider: String(provider), model: models[0]?.value ?? "" })),
  { provider: "enduragent-free", model: "vendor/free-coach-model" },
].filter(
  ({ provider }, index, all) => all.findIndex((route) => route.provider === provider) === index,
);

function llmOf({ provider, model }: { readonly provider: string; readonly model: string }): Llm {
  return {
    provider: provider as Llm["provider"],
    model,
    apiKey: provider === "openai-codex" ? "" : "synthetic",
    ...(provider === "openai-codex" ? { authProfile: "openai-codex" } : {}),
    ...(provider === "enduragent-free" ? { baseUrl: "https://free.invalid/v1" } : {}),
  };
}

function signIn(home: AthleteHome): void {
  const part = (value: Json) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const accountId = "synthetic-account";
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: accountId } };
  writeFileSync(
    join(home.configDir, "auth-profiles.json"),
    JSON.stringify({
      "openai-codex": {
        type: "oauth",
        access: [part({ alg: "none" }), part(claims), "synthetic"].join("."),
        refresh: "synthetic-refresh",
        expires: Date.now() + 86_400_000,
        accountId,
      },
    }),
    { mode: 0o600 },
  );
}

function toolsOf(body: Json): SentTool[] {
  const groups = (Array.isArray(body.tools) ? body.tools : [body.tools ?? []].flat()) as Json[];
  return groups
    .flatMap((group) => (group.functionDeclarations ?? [group.function ?? group]) as Json[])
    .map(({ name, input_schema: anthropic, parameters }) => ({
      name: String(name),
      form: (anthropic ?? parameters) as Json | undefined,
    }));
}

function withoutObject(tools: readonly SentTool[]): string[] {
  return tools
    .filter(
      ({ form }) =>
        form?.type !== "object" || ["oneOf", "anyOf", "allOf"].some((choice) => choice in form),
    )
    .map(({ name }) => name);
}

function refused(): Response {
  const error = { message: "Refused.", type: "invalid_request_error", code: "synthetic" };
  return Response.json({ error }, { status: 400 });
}

function streamed(output: readonly Json[]): Response {
  const events = [
    ...output.flatMap((item) => [
      {
        type: "response.output_item.added",
        item: { ...item, ...(item.type === "function_call" ? { arguments: "" } : { content: [] }) },
      },
      { type: "response.output_item.done", item },
    ]),
    { type: "response.completed", response: { id: "synthetic", status: "completed" } },
  ];
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

const said = (text: string): Json => ({
  type: "message",
  id: "message-1",
  role: "assistant",
  content: [{ type: "output_text", text }],
});
const called = (name: string, input: Json): Json => ({
  type: "function_call",
  id: "function-1",
  call_id: "call-1",
  name,
  arguments: JSON.stringify(input),
});

describe("the tools in a desktop message", () => {
  let home: Awaited<ReturnType<typeof openOldDesktopHome>> | undefined;
  afterEach(async () => {
    await home?.close();
    home = undefined;
    vi.unstubAllGlobals();
  });

  const ask = async (
    llm: Llm,
    answer: (body: Json, nth: number) => Response,
    intervalsKey = "",
  ) => {
    const sent: Json[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Json;
      if (toolsOf(body).length === 0) return refused();
      sent.push(body);
      return answer(body, sent.length);
    });
    home = await openOldDesktopHome("reply-running", {
      llm,
      intervalsKey,
      sendsRealRequests: true,
      prepare: signIn,
    });
    const reply = await home.coach.engine
      .chat({ chatId: "desktop", message: QUESTION })
      .catch((error: unknown) => ({ text: null, error }));
    return { sent, reply };
  };

  it("covers every route the desktop offers", () => {
    expect(ROUTES.map(({ provider }) => provider)).toEqual(
      expect.arrayContaining(["openai-codex", "openai", "anthropic", "google", "openrouter"]),
    );
  });

  it.each([
    { type: "function", name: "formless" },
    { type: "function", function: { name: "formless" } },
    { functionDeclarations: [{ name: "formless" }] },
  ])("are reported when they are sent with no form: %j", (tool) => {
    expect(withoutObject(toolsOf({ tools: [tool] }))).toEqual(["formless"]);
  });

  it.each(ROUTES.flatMap((route) => ["", "made-up-key"].map((key) => ({ ...route, key }))))(
    "have one object as their form, with no choice at its top: $provider, key $key",
    async ({ key, ...route }) => {
      const { sent } = await ask(llmOf(route), refused, key);
      expect(sent.length).toBeGreaterThan(0);
      const tools = sent.flatMap(toolsOf);
      expect(tools.map(({ name }) => name)).toContain("read_plan_reference");
      const googleSendsNoForm = route.provider === "google" ? TAKE_NO_INPUT : [];
      expect(withoutObject(tools).sort()).toEqual(googleSendsNoForm);
    },
  );

  it("take no input when Google gets no form for them", async () => {
    const { sent } = await ask(
      llmOf({ provider: "anthropic", model: "claude-sonnet-5" }),
      refused,
      "made-up-key",
    );
    const takeNoInput = sent
      .flatMap(toolsOf)
      .filter(({ form }) => Object.keys((form?.properties ?? {}) as Json).length === 0);
    expect(takeNoInput.map(({ name }) => name).sort()).toEqual(TAKE_NO_INPUT);
  });

  it.each([
    {
      asked: { kind: "workout_detail" },
      details: "kind workout_detail needs workoutId",
    },
    {
      asked: { kind: "current_week", workoutId: "workout-1" },
      details: "kind current_week takes no workoutId",
    },
  ])(
    "tell the coach what to correct after a wrong Plan read, and the reply goes on: $asked",
    async ({ asked, details }) => {
      const { sent, reply } = await ask(
        llmOf({ provider: "openai-codex", model: "gpt-6-luna" }),
        (_body, nth) => streamed([nth === 1 ? called("read_plan_reference", asked) : said(ANSWER)]),
      );
      expect(reply.text).toBe(ANSWER);
      expect(sent).toHaveLength(2);
      const results = ((sent[1]?.input ?? []) as Json[]).filter(
        ({ type }) => type === "function_call_output",
      );
      expect(results).toHaveLength(1);
      expect(results[0]?.output).toContain("invalid_combination");
      expect(results[0]?.output).toContain(details);
    },
  );
});
