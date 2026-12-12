import type { Tool, ToolSet } from "ai";
import type { EngineHostPorts, MemoryStorePort, ToolConfirmationPort } from "../host-ports.js";
import {
  EMPTY_PROVENANCE,
  UNKNOWN_PROVENANCE,
  unionProvenance,
  type SourceProvenance,
} from "../provenance.js";
import type { LanguageModelPort, Sport, SportRuntimePorts } from "../sport.js";
import { createCoachDecisionTool } from "./coach-decision-tool.js";
import { assembleCoachToolSets, type CoachToolSets } from "./coach-tool-sets.js";
import { createPendingWorkoutTool } from "./pending-workout-tool.js";
import { isUntrustedEnvelope, markUntrustedResult } from "./prompt-fence.js";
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

export interface CoachToolAssembly {
  readonly toolSets: CoachToolSets;
  readonly decisionTool: Tool | undefined;
  readonly confirmationGate: boolean;
  readonly workoutPreparation: WorkoutPreparationTurns | undefined;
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
  const workoutPreparation =
    ports.workoutPreparation !== undefined && sport.workoutPreparation?.version === "aggregate-v1"
      ? new WorkoutPreparationTurns(ports.workoutPreparation)
      : undefined;
  const preparationTool =
    workoutPreparation === undefined
      ? undefined
      : sport.workoutPreparation?.createTool((preparation, options) =>
          workoutPreparation.submit(preparation, options),
        );
  const replacedTools = new Set(sport.workoutPreparation?.replacesTools);
  const registrations = sport
    .tools(runtimePorts)
    .filter(
      (registration) => preparationTool === undefined || !replacedTools.has(registration.name),
    );
  if (preparationTool !== undefined) registrations.push(preparationTool);
  if (workoutPreparation !== undefined)
    registrations.push(createPendingWorkoutTool(workoutPreparation));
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
  const prepareTool = (registration: (typeof registrations)[number]): Tool => {
    const gated = gateMutatingTool(
      registration.name,
      registration.tool,
      confirmations,
      prepareConfirmedRun,
    );
    return (
      workoutPreparation?.wrap(gated, registration === preparationTool, registration.name) ?? gated
    );
  };
  const readTool = (name: string, inner: Tool): Tool =>
    observeToolProvenance(
      name,
      memoizeReadTool(
        name,
        capToolResult(markUntrustedResult(inner), { maxResultTokens }),
        (options: unknown) => getTurnContext(options)?.readToolCache,
      ),
    );
  const sportTools = Object.fromEntries(
    registrations.map((r) => [
      r.name,
      readTool(r.name, wrapWriteTool(memory, r.name, prepareTool(r))),
    ]),
  ) as ToolSet;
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
  const toolSets = assembleCoachToolSets({
    sportTools,
    decisionTool,
    planningRead: ports.planningRead,
    conversationSearch: ports.conversationSearch,
    readTool,
    planCreation: ports.planCreation,
  });
  return {
    toolSets,
    decisionTool,
    confirmationGate: confirmations !== undefined && confirmations.gatedToolNames.size > 0,
    workoutPreparation,
  };
}
