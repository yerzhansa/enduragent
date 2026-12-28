import type { Tool } from "ai";
import type {
  EngineHostPorts,
  MemoryStorePort,
  PlanChangeInReplyPort,
  ToolConfirmationPort,
  WorkoutToolPolicyPort,
} from "../host-ports.js";
import {
  EMPTY_PROVENANCE,
  UNKNOWN_PROVENANCE,
  unionProvenance,
  type SourceProvenance,
} from "../provenance.js";
import type { LanguageModelPort, Sport, SportRuntimePorts, ToolRegistration } from "../sport.js";
import type { WorkoutPreparationPort } from "../workout-change-sets.js";
import { createCoachDecisionTool } from "./coach-decision-tool.js";
import { assembleCoachToolSets, type CoachToolModes, type ModeTools } from "./coach-tool-sets.js";
import { createPendingWorkoutTool } from "./pending-workout-tool.js";
import { isUntrustedEnvelope, markUntrustedResult } from "./prompt-fence.js";
import type { WorkoutRuleOptions } from "./system-prompt.js";
import { evictMemoryReadEntries, memoizeReadTool } from "./read-memoizer.js";
import { provenanceFromToolResult } from "./tool-provenance.js";
import { capToolResult, TOOL_RESULT_MAX_TOKENS } from "./tool-result-cap.js";
import { getTurnContext, type TurnContext } from "./turn-context.js";
import { committedWriteSummary } from "./turn-write-outcomes.js";
import { WorkoutPreparationTurns } from "./workout-preparation.js";

export const REPLAY_UNSAFE_TOOL_NAMES = new Set([
  "intervals_create_strength_workout",
  "intervals_create_workout",
  "intervals_delete_workout",
  "intervals_update_workout",
  "memory_write",
  "ledger_append",
  "plan_save",
]);

const MEMORY_MUTATING_TOOL_NAMES = new Set(["memory_write", "ledger_append", "plan_save"]);
for (const name of MEMORY_MUTATING_TOOL_NAMES) {
  if (!REPLAY_UNSAFE_TOOL_NAMES.has(name)) {
    throw new Error(`memory-mutating tool "${name}" must be in REPLAY_UNSAFE_TOOL_NAMES`);
  }
}

export function gateMutatingTool(
  name: string,
  tool: Tool,
  confirmations: ToolConfirmationPort | undefined,
  prepareRun?: (
    name: string,
    ctx: TurnContext | undefined,
    run: () => Promise<unknown>,
  ) => () => Promise<unknown>,
): Tool {
  if (confirmations === undefined || !confirmations.gatedToolNames.has(name)) return tool;
  const inner = tool.execute;
  if (typeof inner !== "function") return tool;
  return {
    ...tool,
    execute: async (input: unknown, options: unknown) => {
      const ctx = getTurnContext(options);
      const chatId = ctx?.chatId;
      if (chatId === undefined || chatId === "") return { error: "confirmation_unavailable" };
      const run = () => (inner as (i: unknown, o: unknown) => Promise<unknown>)(input, {} as never);
      if (!confirmations.requiresConfirmation({ chatId, toolName: name })) {
        return (prepareRun === undefined ? run : prepareRun(name, ctx, run))();
      }
      return confirmations.propose({
        chatId,
        toolName: name,
        toolInput: input,
        run: prepareRun === undefined ? run : prepareRun(name, ctx, run),
      });
    },
  } as Tool;
}

function runWithWriteProvenance<T>(
  memory: MemoryStorePort,
  provenance: SourceProvenance,
  fn: () => T,
): T {
  return memory.runWithWriteProvenance === undefined
    ? fn()
    : memory.runWithWriteProvenance(provenance, fn);
}

function observe(ctx: TurnContext | undefined, provenance: SourceProvenance): void {
  if (ctx !== undefined) ctx.provenance.value = unionProvenance(ctx.provenance.value, provenance);
}

function observeToolProvenance(name: string, tool: Tool): Tool {
  const inner = tool.execute;
  if (typeof inner !== "function") return tool;
  return {
    ...tool,
    execute: async (input: unknown, options: unknown) => {
      const result = await (inner as (i: unknown, o: unknown) => unknown)(input, options);
      const ctx = getTurnContext(options);
      observe(ctx, provenanceFromToolResult(name, result));
      if (
        name === "calculate_zones" &&
        (() => {
          const visible = isUntrustedEnvelope(result) ? result.data : result;
          return (
            visible !== null &&
            typeof visible === "object" &&
            (visible as { anchorOrigin?: unknown }).anchorOrigin === "auto-resolved"
          );
        })()
      ) {
        observe(ctx, ctx?.referenceProvenance ?? EMPTY_PROVENANCE);
      }
      return result;
    },
  } as Tool;
}

function wrapWriteTool(memory: MemoryStorePort, name: string, tool: Tool): Tool {
  if (!REPLAY_UNSAFE_TOOL_NAMES.has(name)) return tool;
  const inner = tool.execute;
  if (typeof inner !== "function") return tool;
  return {
    ...tool,
    execute: async (input: unknown, options: unknown) => {
      const ctx = getTurnContext(options);
      const result = await runWithWriteProvenance(
        memory,
        ctx?.provenance.value ?? UNKNOWN_PROVENANCE,
        () => (inner as (i: unknown, o: unknown) => unknown)(input, options),
      );
      const summary = committedWriteSummary(name, result);
      const record = ctx?.turnWrites;
      if (record !== undefined && summary !== undefined) {
        record.writesCommitted++;
        record.lastWriteSummary = summary;
      }
      if (MEMORY_MUTATING_TOOL_NAMES.has(name)) {
        const cache = ctx?.readToolCache;
        if (cache !== undefined) evictMemoryReadEntries(cache);
      }
      return result;
    },
  } as Tool;
}

interface WorkoutReviewTools {
  readonly turns: WorkoutPreparationTurns;
  readonly prepare: ToolRegistration;
  readonly readPending: ToolRegistration;
}

function createWorkoutReviewTools(
  sport: Sport,
  port: WorkoutPreparationPort | undefined,
  askedDuration: boolean,
): WorkoutReviewTools | undefined {
  if (port === undefined || sport.workoutPreparation?.version !== "aggregate-v1") return undefined;
  const turns = new WorkoutPreparationTurns(port);
  return {
    turns,
    prepare: sport.workoutPreparation.createTool(
      (preparation, options) => turns.submit(preparation, options),
      { askedDuration },
    ),
    readPending: createPendingWorkoutTool(turns),
  };
}

export interface CoachToolAssembly {
  readonly toolSets: CoachToolModes;
  readonly decisionTool: Tool | undefined;
}

export function assembleCoachTools(input: {
  readonly sport: Sport;
  readonly ports: EngineHostPorts;
  readonly llm: LanguageModelPort;
  readonly tz: string;
}): CoachToolAssembly {
  const { sport, ports, llm, tz } = input;
  const { memory } = ports;
  const runtimePorts: SportRuntimePorts = {
    llm,
    intervals: ports.platform.legacyClient,
    athleteData: ports.platform.athleteData,
    calendarMutations:
      ports.platform.legacyClient === null && ports.platform.athleteData === undefined
        ? undefined
        : ports.platform.calendarMutations,
    memory,
    secrets: ports.secrets,
    bindMemoryToolProvenance: true,
    tz,
    resolvedCs: (options: unknown) => getTurnContext(options)?.resolvedCs ?? null,
  };
  const confirmations = ports.toolConfirmations;
  const confirmationGate = confirmations !== undefined && confirmations.gatedToolNames.size > 0;
  const maxResultTokens = TOOL_RESULT_MAX_TOKENS;
  const prepareConfirmedRun = (
    name: string,
    ctx: TurnContext | undefined,
    run: () => Promise<unknown>,
  ): (() => Promise<unknown>) => {
    if (name !== "plan_save") return run;
    const provenance = ctx?.provenance.value ?? UNKNOWN_PROVENANCE;
    return () => runWithWriteProvenance(memory, provenance, run);
  };
  const gatedTool = (registration: ToolRegistration): Tool =>
    gateMutatingTool(registration.name, registration.tool, confirmations, prepareConfirmedRun);
  const readTool = (name: string, inner: Tool): Tool =>
    observeToolProvenance(
      name,
      memoizeReadTool(
        name,
        capToolResult(markUntrustedResult(inner), { maxResultTokens }),
        (options: unknown) => getTurnContext(options)?.readToolCache,
      ),
    );
  const coachDecisions = ports.coachDecisions;
  const decisionTool =
    ports.config.models.chat.provider === "openai-codex" &&
    ports.modelTransportDecorator === undefined &&
    coachDecisions !== undefined
      ? createCoachDecisionTool({
          store: coachDecisions,
          randomId: ports.randomId,
          now: ports.now,
        })
      : undefined;
  const modeTools = (
    registrations: readonly ToolRegistration[],
    rules: WorkoutRuleOptions,
    review?: WorkoutReviewTools,
    planChangeInReply?: PlanChangeInReplyPort,
  ): ModeTools => {
    const hostTool = (registration: ToolRegistration): Tool =>
      review === undefined
        ? gatedTool(registration)
        : review.turns.wrap(
            gatedTool(registration),
            registration === review.prepare,
            registration.name,
          );
    return {
      rules: ports.toolCallLimit === "none" ? { ...rules, toolCalls: "unlimited" } : rules,
      preparation: review?.turns,
      holdsText: review !== undefined && rules.workoutMode !== "review-card",
      ...assembleCoachToolSets({
        sportTools: Object.fromEntries(
          registrations.map((registration) => [
            registration.name,
            readTool(
              registration.name,
              wrapWriteTool(memory, registration.name, hostTool(registration)),
            ),
          ]),
        ),
        decisionTool,
        planningRead: ports.planningRead,
        planChangeInReply,
        conversationSearch: ports.conversationSearch,
        readTool,
        planCreation: ports.planCreation,
      }),
    };
  };
  const directTools = sport.tools(runtimePorts);
  const calendarWrites = new Set([
    ...[...REPLAY_UNSAFE_TOOL_NAMES].filter((name) => !MEMORY_MUTATING_TOOL_NAMES.has(name)),
    ...(sport.workoutPreparation?.replacesTools ?? []),
  ]);
  const toolsWithoutWrites = directTools.filter(({ name }) => !calendarWrites.has(name));
  const reviewMode = (
    rules: WorkoutRuleOptions,
    inReply?: PlanChangeInReplyPort,
  ): ModeTools | undefined => {
    const review = createWorkoutReviewTools(
      sport,
      ports.workoutPreparation,
      rules.workoutMode === "review-card",
    );
    return review === undefined
      ? undefined
      : modeTools(
          [...toolsWithoutWrites, review.prepare, review.readPending],
          rules,
          review,
          inReply,
        );
  };
  const hostPolicy = ports.workoutToolPolicy;
  if (hostPolicy === undefined) {
    const tools =
      reviewMode({ confirmationGate, workoutPreparation: true }) ??
      modeTools(directTools, { confirmationGate });
    return { decisionTool, toolSets: { kind: "same-for-all", ...tools } };
  }
  const asksFirst = (chatId: string): boolean =>
    [...calendarWrites].every(
      (toolName) =>
        confirmations?.gatedToolNames.has(toolName) === true &&
        confirmations.requiresConfirmation({ chatId, toolName }),
    );
  const policy: WorkoutToolPolicyPort = {
    modeFor: (chatId) => {
      const mode = hostPolicy.modeFor(chatId);
      if (mode === "direct-with-confirmation" && !asksFirst(chatId)) {
        throw new Error("This chat cannot ask for confirmation, so it gets no direct tools.");
      }
      return mode;
    },
  };
  const inReply = ports.planChangeInReply;
  const none = modeTools(toolsWithoutWrites, { workoutMode: "none" });
  return {
    decisionTool,
    toolSets: {
      kind: "by-policy",
      policy,
      modes: {
        none,
        "review-card":
          reviewMode({ workoutMode: "review-card" }, inReply) ??
          modeTools(toolsWithoutWrites, { workoutMode: "none" }, undefined, inReply),
        "direct-with-confirmation": modeTools(directTools, { confirmationGate }),
      },
    },
  };
}
