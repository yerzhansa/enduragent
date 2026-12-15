import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import type { CoachDecisionReadModel } from "@enduragent/coach-contract";
import { cyclingSport } from "@enduragent/sport-cycling";
import { IntervalsClient } from "intervals-icu-api";
import { CoachAgent } from "../../src/agent/coach-agent.js";
import type { ChatLineage, EngineHostPorts, WorkoutToolMode } from "../../src/host-ports.js";
import type { GenerateOptions, GenerateResult, Sport } from "../../src/sport.js";
import type { PendingWorkoutSet, WorkoutPreparationPort } from "../../src/workout-change-sets.js";
import { baseAgentConfig } from "./base-agent-config.js";

export const DIRECT_WRITE_TOOLS = cyclingSport.workoutPreparation?.replacesTools ?? [];

export const desktopPolicy = (chatId: string): WorkoutToolMode =>
  chatId === "desktop"
    ? "review-card"
    : chatId.startsWith("telegram:")
      ? "direct-with-confirmation"
      : "none";

const roots: string[] = [];

export function removeModeChats(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

function reply(text: string): GenerateResult {
  return {
    text,
    toolCalls: [],
    finishReason: "stop",
    steps: 1,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      inputTokenDetails: { noCacheTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      outputTokenDetails: { textTokens: 0, reasoningTokens: 0 },
    },
  };
}

export interface ModeChatInput {
  readonly sport?: Sport;
  readonly policy?: (chatId: string) => WorkoutToolMode;
  readonly preparation?: boolean;
  readonly connected?: boolean;
  readonly confirmations?: boolean;
  readonly pending?: PendingWorkoutSet;
  readonly ports?: Partial<EngineHostPorts>;
  readonly onCoachCall?: (options: GenerateOptions) => Promise<void>;
  readonly coachTexts?: readonly string[];
  readonly check?: (options: GenerateOptions) => string | Promise<string>;
}

export function modeChat(input: ModeChatInput = {}) {
  const root = mkdtempSync(join(tmpdir(), "mode-chat-"));
  roots.push(root);
  mkdirSync(join(root, "memory"));
  const base = baseAgentConfig(root);
  const coachCalls: GenerateOptions[] = [];
  const checks: GenerateOptions[] = [];
  const lineages = new Map<string, ChatLineage>();
  const createEvent = vi.fn(async () => ({ id: 1 }));
  const propose = vi.fn(async () => ({ pendingConfirmation: true }));
  const modeFor = vi.fn(input.policy ?? (() => "none" as const));
  const prepare = vi.fn<WorkoutPreparationPort["prepare"]>(async () => ({
    kind: "prepared",
    changeCount: 1,
  }));
  const settleTurn = vi.fn<WorkoutPreparationPort["settleTurn"]>(async () => undefined);
  let assembled: readonly string[] = [];
  const appendTurn = base.chatStore.appendTurn.bind(base.chatStore);
  base.chatStore.appendTurn = (chatId, athlete, coach, lineage, turnId) => {
    lineages.set(chatId, lineage);
    return appendTurn(chatId, athlete, coach, lineage, turnId);
  };
  const ports: EngineHostPorts = {
    ...base,
    platform: {
      legacyClient:
        input.connected === false
          ? null
          : new IntervalsClient({
              apiKey: "test-placeholder",
              athleteId: "0",
              fetch: async () => {
                throw new Error("no network in this test");
              },
            }),
      athleteData: undefined,
      calendarMutations: { ...base.platform.calendarMutations, createEvent },
    },
    planningRead: {
      getPlanningReadModel: async () =>
        ({ schemaVersion: 1, status: "ready", plan: { lifecycle: "active" } }) as never,
    },
    planCreation: {
      open: async () => ({ status: "unavailable" }),
      change: async () => ({ status: "unavailable" }),
    },
    ...(input.preparation === false
      ? {}
      : {
          workoutPreparation: {
            prepare,
            settleTurn,
            readPending: async () => input.pending ?? { kind: "none" },
          },
        }),
    ...(input.policy === undefined ? {} : { workoutToolPolicy: { modeFor } }),
    ...(input.confirmations === false
      ? {}
      : {
          toolConfirmations: {
            gatedToolNames: new Set([...DIRECT_WRITE_TOOLS, "plan_save"]),
            requiresConfirmation: ({ chatId }) => chatId !== "desktop",
            propose,
          },
        }),
    onToolsAssembled: (names) => {
      assembled = names;
    },
    modelTransportDecorator: () => ({
      generate: async ({ options }) => {
        if (options.tools === undefined) {
          checks.push(options);
          return reply((await input.check?.(options)) ?? "no_preparation_required");
        }
        coachCalls.push(options);
        await input.onCoachCall?.(options);
        const text = input.coachTexts?.[coachCalls.length - 1] ?? "Done.";
        options.onTextDelta?.(text);
        options.signal?.throwIfAborted();
        return reply(text);
      },
    }),
    ...input.ports,
  };
  const agent = new CoachAgent(input.sport ?? cyclingSport, ports);
  const answerQuestion = async (chatId: string): Promise<CoachDecisionReadModel> => {
    if (ports.coachDecisions === undefined) throw new Error("no question store");
    await ports.coachDecisions.appendDecisionRequested({
      turnId: `turn-${chatId}`,
      toolCallId: `call-${chatId}`,
      athleteText: "Easy or hard tomorrow?",
      requestedAt: "1998-08-24T00:00:00.000Z",
      decision: {
        status: "unanswered",
        decisionId: "decision-1",
        chatId,
        messageId: "message-1",
        question: "Choose tomorrow's priority.",
        options: [
          {
            id: "easy",
            label: "Easy",
            description: "Ride easy.",
            recommended: true,
            consequence: "Tomorrow is easy.",
          },
          {
            id: "hard",
            label: "Hard",
            description: "Ride hard.",
            recommended: false,
            consequence: "Tomorrow is hard.",
          },
        ],
      },
    });
    const answered = await agent.decisions.answerCoachDecision({
      chatId,
      decisionId: "decision-1",
      answer: { kind: "option", optionId: "easy" },
    });
    return answered.decision;
  };
  return {
    agent,
    answerQuestion,
    coachCalls,
    checks,
    lineages,
    createEvent,
    propose,
    modeFor,
    prepare,
    settleTurn,
    assembled: () => assembled,
  };
}

export function toolNames(options: GenerateOptions | undefined): string[] {
  return Object.keys(options?.tools ?? {}).sort();
}

export async function callTool(
  options: GenerateOptions,
  name: string,
  args: unknown,
): Promise<unknown> {
  const execute = options.tools?.[name]?.execute;
  if (execute === undefined) throw new Error(`Missing tool ${name}`);
  return execute(args, {
    toolCallId: "test-call",
    messages: [],
    experimental_context: options.context,
  });
}

export const easyRide = {
  name: "Easy hour",
  steps: [
    {
      type: "steady",
      duration: { value: 60, unit: "minutes" },
      power: { kind: "percent_ftp", value: 60 },
    },
  ],
};
