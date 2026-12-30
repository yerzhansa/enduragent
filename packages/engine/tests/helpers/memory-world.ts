import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cyclingSport } from "@enduragent/sport-cycling";
import { stepCountIs, streamText, type ModelMessage, type ToolSet } from "ai";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";
import { vi } from "vitest";
import { Memory } from "../../../core/src/memory/store.js";
import { codexGenerateText } from "../../src/agent/codex-bridge.js";
import { codexResponses } from "../../src/agent/codex/responses.js";
import { assembleCoachTools } from "../../src/agent/coach-tool-assembly.js";
import { createTurnContext, type TurnContext } from "../../src/agent/turn-context.js";
import { baseAgentConfig } from "./base-agent-config.js";
import {
  replyThroughClaudeCli,
  replyThroughCodexApp,
  type ScriptedCall,
  type ScriptedModel,
  type ScriptedReply,
} from "./scripted-cli-programs.js";

export const HIDDEN_SECTIONS = ["cycling-history", "cycling-equipment", "notes"] as const;
export type HiddenSection = (typeof HIDDEN_SECTIONS)[number];
export type SaveKind = "blind" | "keeps-what-it-sees" | "drops-one-it-sees";

export type CallPlan =
  | { readonly kind: "read" }
  | { readonly kind: "person" }
  | { readonly kind: "daily" }
  | { readonly kind: "save"; readonly section: HiddenSection; readonly how: SaveKind };

export type Step =
  | { readonly kind: "message"; readonly calls: readonly CallPlan[] }
  | { readonly kind: "changed-elsewhere"; readonly section: HiddenSection }
  | { readonly kind: "session-is-shortened" }
  | { readonly kind: "call-fails-and-starts-again" };

export type Path = (reply: ScriptedReply) => Promise<unknown>;

const STEP_LIMIT = 60;

const throughAiSdk: Path = async ({ model, tools, messages, context }) => {
  const pending = new Map<string, ScriptedCall>();
  const scripted = new MockLanguageModelV3({
    doStream: async ({ prompt }) => {
      const calls = model.write(JSON.stringify(prompt)).map((call) => {
        const toolCallId = `call-${pending.size + 1}`;
        pending.set(toolCallId, call);
        return {
          type: "tool-call" as const,
          toolCallId,
          toolName: call.name,
          input: JSON.stringify(call.input),
        };
      });
      const unified = calls.length > 0 ? ("tool-calls" as const) : ("stop" as const);
      return {
        stream: simulateReadableStream({
          initialDelayInMs: null,
          chunkDelayInMs: null,
          chunks: [
            { type: "stream-start" as const, warnings: [] },
            ...calls,
            {
              type: "finish" as const,
              finishReason: { unified, raw: undefined },
              usage: {
                inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
            },
          ],
        }),
      };
    },
  });
  const { fullStream } = streamText({
    model: scripted,
    tools,
    messages,
    experimental_context: context,
    maxRetries: 0,
    stopWhen: stepCountIs(STEP_LIMIT),
    onError: () => undefined,
  });
  for await (const part of fullStream) {
    if (part.type === "error" || part.type === "tool-error") throw part.error;
    if (part.type !== "tool-result") continue;
    const call = pending.get(part.toolCallId);
    if (call !== undefined) model.read(call, JSON.stringify(part.output));
  }
};

const throughCodexApi: Path = async ({ model, tools, messages, context }) => {
  const pending = new Map<string, ScriptedCall>();
  vi.mocked(codexResponses).mockImplementation(async (request) => {
    const last = request.messages.at(-1);
    for (const part of last?.role === "tool" ? last.content : []) {
      if (part.type !== "tool-result" || part.output.type !== "text") continue;
      const call = pending.get(part.toolCallId);
      if (call !== undefined) model.read(call, part.output.value);
    }
    const toolCalls = model.write(JSON.stringify(request.messages)).map((call) => {
      const id = `call-${pending.size + 1}`;
      pending.set(id, call);
      return { id, name: call.name, arguments: call.input };
    });
    const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 };
    const stopReason = toolCalls.length > 0 ? "toolUse" : "stop";
    return { text: "Done.", toolCalls, usage, stopReason } as Awaited<
      ReturnType<typeof codexResponses>
    >;
  });
  await codexGenerateText(
    { messages, tools, context, modelId: "gpt-5.4", profileName: "p", stepLimit: STEP_LIMIT },
    { getAccessToken: async () => "token", classifyFailure: () => "unknown" },
  );
};

export const PATHS = {
  "AI SDK": throughAiSdk,
  "Codex API": throughCodexApi,
  "Claude CLI": (reply) => replyThroughClaudeCli(reply),
  "Codex app": (reply) => replyThroughCodexApp(reply),
  "Claude CLI without hooks": (reply) => replyThroughClaudeCli(reply, "are-off"),
  "Codex app 0.130": (reply) => replyThroughCodexApp(reply, "0.130.0"),
} as const satisfies Record<string, Path>;

const factsIn = (text: string): string[] => [...new Set(text.match(/fact-\d+/gu) ?? [])];
const asLines = (facts: readonly string[]): string => facts.map((fact) => `- ${fact}`).join("\n");

export class MemoryWorld {
  readonly lostUnseen: string[] = [];
  readonly saveAnswers: string[] = [];
  private readonly root = mkdtempSync(join(tmpdir(), "unseen-memory-"));
  private readonly memory = new Memory(this.root);
  private readonly tools: ToolSet;
  private readonly sectionOf = new Map<string, HiddenSection>();
  private context = "";

  constructor(private readonly path: Path) {
    const write = this.memory.writeSection.bind(this.memory);
    this.memory.writeSection = (section, content, source, provenance) => {
      const before = factsIn(this.memory.readSection(section) ?? "");
      write(section, content, source, provenance);
      if (source !== "chat-tool") return;
      const stays = factsIn(this.memory.readSection(section) ?? "");
      const seen = factsIn(this.context);
      const lost = before.filter((fact) => !stays.includes(fact) && !seen.includes(fact));
      this.lostUnseen.push(...lost);
    };
    const { toolSets } = assembleCoachTools({
      sport: cyclingSport,
      ports: { ...baseAgentConfig(this.root), memory: this.memory },
      llm: { generate: async () => Promise.reject(new Error("no model in this test")) },
      tz: "UTC",
    });
    if (toolSets.kind !== "same-for-all") throw new Error("one tool set is enough for this test");
    this.tools = toolSets.chat;
    for (const section of HIDDEN_SECTIONS) this.addFact(section);
  }

  close(): void {
    rmSync(this.root, { recursive: true, force: true });
  }

  stored(section: HiddenSection): string[] {
    return factsIn(this.memory.readSection(section) ?? "");
  }

  async reply(steps: readonly Step[]): Promise<void> {
    const turn = createTurnContext({
      language: { language: "en", source: "default", locale: "en-GB" } as never,
      resolvedCs: null,
    });
    const left = [...steps];
    const messages: ModelMessage[] = [{ role: "user", content: "synthetic question" }];
    for (;;) {
      const attempt = { failed: false };
      const model = this.modelOf(left, turn, attempt);
      try {
        await this.path({ model, tools: this.tools, messages, context: turn });
        return;
      } catch (error) {
        if (!attempt.failed) throw error;
      }
    }
  }

  private modelOf(left: Step[], turn: TurnContext, attempt: { failed: boolean }): ScriptedModel {
    const changeElsewhere = (): void => {
      while (left[0]?.kind === "changed-elsewhere") {
        this.addFact(left[0].section);
        left.shift();
      }
    };
    return {
      sessionIsShortened: () => {
        changeElsewhere();
        if (left[0]?.kind !== "session-is-shortened") return false;
        left.shift();
        return true;
      },
      write: (context) => {
        this.context = context;
        for (;;) {
          changeElsewhere();
          const step = left.shift();
          if (step === undefined) return [];
          if (step.kind === "message") return step.calls.map((plan) => this.callOf(plan));
          if (step.kind !== "call-fails-and-starts-again") continue;
          if (turn.turnWrites.writesCommitted > 0) return [];
          attempt.failed = true;
          throw new Error("synthetic failure");
        }
      },
      read: ({ name, input }, answer) => {
        if (name === "memory_write" && input.section !== "person" && input.type === "memory") {
          this.saveAnswers.push(answer);
        }
      },
    };
  }

  private callOf(plan: CallPlan): ScriptedCall {
    if (plan.kind === "read") return { name: "memory_read", input: {} };
    if (plan.kind === "daily") {
      return { name: "memory_write", input: { type: "daily", content: "slept well" } };
    }
    if (plan.kind === "person") {
      const input = { type: "memory", section: "person", content: "- 75 kg" };
      return { name: "memory_write", input };
    }
    const seen = factsIn(this.context).filter((fact) => this.sectionOf.get(fact) === plan.section);
    const kept = { blind: [], "keeps-what-it-sees": seen, "drops-one-it-sees": seen.slice(1) };
    const content = asLines([...kept[plan.how], this.newFact(plan.section)]);
    return { name: "memory_write", input: { type: "memory", section: plan.section, content } };
  }

  private newFact(section: HiddenSection): string {
    const fact = `fact-${this.sectionOf.size + 1}`;
    this.sectionOf.set(fact, section);
    return fact;
  }

  private addFact(section: HiddenSection): void {
    const facts = [...this.stored(section), this.newFact(section)];
    this.memory.writeSection(section, asLines(facts), "flush");
  }
}
