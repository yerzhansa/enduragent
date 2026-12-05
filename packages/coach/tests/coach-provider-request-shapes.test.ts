import { join } from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoachDecisionReadModel } from "@enduragent/coach-contract";
import type { ModelTransportRequest } from "@enduragent/engine";
import type { EngineConfig, EngineLlmProvider } from "../../engine/src/host-ports.js";
import { LLM } from "../../engine/src/llm.js";
import { llmTestPorts } from "../../engine/tests/helpers/base-agent-config.js";
import { testModelProfiles } from "../../engine/tests/helpers/model-profiles.js";
import {
  episodeText,
  FIRST_DAY_MS,
  messageText,
  openContinuousCoach,
  seedTurns,
  StubProvider,
  syntheticTurns,
  tempRoot,
  type Clock,
} from "./helpers/continuous-coach.js";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const ATTACHMENT_CONTEXT = "Attachment text is enclosed as untrusted athlete data.";

const WIRE_MODELS = {
  anthropic: "claude-sonnet-4-6",
  google: "gemini-2.5-pro",
  openai: "gpt-5.4",
  "openai-codex": "gpt-5.4",
} as const satisfies Partial<Record<EngineLlmProvider, string>>;

type WireProvider = keyof typeof WIRE_MODELS;
type WireBody = Record<string, unknown>;
type Part = Record<string, unknown> & { readonly type?: string };

const decision = {
  decisionId: "decision-1",
  chatId: "desktop",
  messageId: "message-1",
  question: "Choose tomorrow's priority.",
  options: [
    {
      id: "option-1",
      label: "Recover",
      description: "Protect the weekend session.",
      recommended: true,
      consequence: "Tomorrow stays easy.",
    },
    {
      id: "option-2",
      label: "Train",
      description: "Keep the planned session.",
      recommended: false,
      consequence: "Tomorrow keeps its workout.",
    },
  ],
  status: "unanswered",
} satisfies CoachDecisionReadModel;

function codexToken(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: "acct_test" } };
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(claims)}.sig`;
}

function wireConfig(provider: WireProvider): EngineConfig {
  const model = WIRE_MODELS[provider];
  return {
    dataSource: "platform",
    llm:
      provider === "openai-codex"
        ? { provider, model, apiKey: "", authProfile: "openai-codex" }
        : { provider, model, apiKey: "test-key" },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "",
    },
    models: testModelProfiles({ provider, chat: model, chatContextWindowTokens: 272_000 }),
    contextWindowTokens: 272_000,
    compactContextWindowTokens: 272_000,
  };
}

async function wireBody(provider: WireProvider, request: ModelTransportRequest) {
  let body: WireBody | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)) as WireBody;
      throw new Error("wire body captured");
    }),
  );
  const {
    signal: _signal,
    onTextDelta,
    onStreamActivity,
    onStepUsage,
    ...options
  } = request.options;
  void [onTextDelta, onStreamActivity, onStepUsage];
  const llm = new LLM(wireConfig(provider), {
    ...llmTestPorts(),
    getAccessToken: async () => codexToken(),
  });
  const failure = await llm.generate(options).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  vi.unstubAllGlobals();
  return { body, failure };
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
}

function parts(value: unknown): Part[] {
  return list(value) as Part[];
}

function firstTurnRole(provider: WireProvider, body: WireBody): unknown {
  if (provider === "anthropic") return list(body.messages)[0]?.role;
  if (provider === "google") return list(body.contents)[0]?.role;
  return list(body.input).find((item) => item.role !== "system" && item.role !== "developer")?.role;
}

function unansweredToolCalls(provider: WireProvider, body: WireBody): string[] {
  if (provider === "anthropic") {
    const messages = list(body.messages);
    return messages.flatMap((message, index) => {
      const answered = new Set(
        parts(messages[index + 1]?.content)
          .filter((part) => part.type === "tool_result")
          .map((part) => part.tool_use_id),
      );
      return parts(message.content)
        .filter((part) => part.type === "tool_use" && !answered.has(part.id))
        .map((part) => String(part.id));
    });
  }
  if (provider === "google") {
    const contents = list(body.contents);
    return contents.flatMap((content, index) => {
      const answered = new Set(
        parts(contents[index + 1]?.parts).flatMap((part) =>
          part.functionResponse === undefined
            ? []
            : [(part.functionResponse as { name: string }).name],
        ),
      );
      return parts(content.parts).flatMap((part) => {
        const name = (part.functionCall as { name: string } | undefined)?.name;
        return name === undefined || answered.has(name) ? [] : [name];
      });
    });
  }
  const input = list(body.input);
  const answered = new Set(
    input.filter((item) => item.type === "function_call_output").map((item) => item.call_id),
  );
  return input
    .filter((item) => item.type === "function_call" && !answered.has(item.call_id))
    .map((item) => String(item.call_id));
}

function systemContext(request: ModelTransportRequest): string[] {
  return ((request.options.messages ?? []) as ModelMessage[])
    .filter((message) => message.role === "system")
    .map((message) => messageText(message.content));
}

async function desktopRequests() {
  const provider = new StubProvider();
  const root = tempRoot(cleanups);
  const clock: Clock = { ms: FIRST_DAY_MS };
  const coach = await openContinuousCoach({
    root,
    storePath: join(root, "store.sqlite"),
    clock,
    provider,
    chatAttachments: {
      prepareQueuedTurn: async () => ({ activities: [], attachmentContext: ATTACHMENT_CONTEXT }),
      completeQueuedTurn: async () => undefined,
    },
  });
  cleanups.push(() => coach.close());
  await seedTurns(coach, clock, syntheticTurns(6, "early", 200), "early");
  const state = await coach.repository.readContextState();
  const seeded = await coach.repository.readModelEntries(0);
  await coach.timeline.conversation.context.commitEpisode({
    firstSeq: state!.originSeq,
    lastSeq: seeded[2]!.seq,
    firstDay: "1998-03-02",
    lastDay: "1998-03-02",
    kind: "summary",
    text: episodeText("EPISODE-1"),
    textTokens: 100,
    tokensBefore: 300,
    model: "stub-compact",
    promptVersion: 1,
    modelEntries: 3,
  });

  await coach.engine.chat({ chatId: "desktop", message: "How did the week go?" });
  await coach.engine.enqueueChatMessage!({
    chatId: "desktop",
    submissionId: "submission-1",
    text: "Review the attached plan.",
    attachmentIds: ["attachment-1"],
  });
  await coach.engine.resumeChatQueue!({ chatId: "desktop" });
  await coach.timeline.conversation.appendDecisionRequested({
    decision,
    turnId: "turn-decision",
    toolCallId: "call-1",
    athleteText: "Should I ride tomorrow?",
    requestedAt: new Date(clock.ms).toISOString(),
  });
  await coach.engine.answerCoachDecision({
    chatId: "desktop",
    decisionId: "decision-1",
    answer: { kind: "option", optionId: "option-1" },
  });

  const [plain, attachment, continuation] = provider.calls("chat");
  return { plain: plain!, attachment: attachment!, continuation: continuation! };
}

describe("desktop requests through each provider's real message converter", () => {
  it("every provider accepts the turn, attachment and decision requests and keeps their context", async () => {
    const requests = await desktopRequests();
    expect(systemContext(requests.plain)[0]).toMatch(/^\[Earlier in this conversation\]/u);
    expect(systemContext(requests.attachment)).toContain(ATTACHMENT_CONTEXT);
    expect(requests.continuation.options.system).toContain("# Decision Continuation");

    const problems: string[] = [];
    for (const [name, request] of Object.entries(requests)) {
      for (const provider of Object.keys(WIRE_MODELS) as WireProvider[]) {
        const label = `${name} request on ${provider}`;
        const { body, failure } = await wireBody(provider, request);
        if (body === undefined) {
          problems.push(`${label} never reached the wire: ${failure}`);
          continue;
        }
        const wire = JSON.stringify(body);
        for (const text of systemContext(request)) {
          if (!wire.includes(JSON.stringify(text).slice(1, -1))) {
            problems.push(`${label} drops "${text.split("\n")[0]}"`);
          }
        }
        const role = firstTurnRole(provider, body);
        if (role !== "user") problems.push(`${label} starts with ${String(role)}`);
        const unanswered = unansweredToolCalls(provider, body);
        if (unanswered.length > 0) problems.push(`${label} leaves ${unanswered.join(", ")} open`);
      }
    }
    expect(problems).toEqual([]);
  });
});
