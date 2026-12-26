import { markTurnToolFailure } from "./agent/turn-context.js";
import { startModelCallSpan } from "./agent/turn-trace.js";
import { buildAiSdkModel, fallbackAnswer, openRouterFallbackModels } from "./ai-sdk-model.js";
import { generateText, streamText } from "ai";
import type { LanguageModel, LanguageModelUsage, ModelMessage } from "ai";
import {
  isKeylessProvider,
  isOpenRouterFreeModelId,
  type ResolvedModelProfile,
} from "@enduragent/coach-contract";
import { dirname } from "node:path";

import { splitSystemPromptAtBoundary } from "./agent/system-prompt.js";
import { sendsCacheBreakpoints } from "./cache-breakpoints.js";
import { ephemeral, markNewestMessage } from "./cache-markers.js";
import { priceResolvedModelUsage, resolvedModelCacheReadSavingsUsd } from "./usage-cost.js";
import {
  ASTRA_MODEL,
  callerMaxOutputTokens,
  callerProviderOptions,
  codexAgentEffort,
  keylessBridgeCaller,
} from "./caller-options.js";

import type {
  EngineConfig,
  EngineHostPorts,
  ModelTransport,
  ChatStreamTimeouts,
  UsageCost,
  UsageErrorClass,
  UsageLedgerLine,
} from "./host-ports.js";
import { codexGenerateText } from "./agent/codex-bridge.js";
import { claudeCliGenerateText } from "./agent/claude-cli/bridge.js";
import { claudeCliStateEnv } from "./agent/claude-cli/env.js";
import { codexAgentGenerateText } from "./agent/codex-agent/bridge.js";
import {
  assertClaudeCliEnabled,
  createClaudeCliSessionPool,
  type ClaudeCliSessionPool,
} from "./agent/claude-cli/session-pool.js";
import { ensureClaudeCliReady } from "./agent/claude-cli/probe.js";
import type { GenerateOpts, GenerateResult, UsageFieldsSource } from "./llm-types.js";
import { cacheTokenDetails, usageFieldsFromResult } from "./llm-types.js";
import type { FinishedStepUsage, ModelStreamActivity } from "./sport.js";
import { reportsProviderCost } from "./provider-cost.js";
import { createStepUsageTally, type StepUsageTally } from "./step-usage-tally.js";
import {
  createClaudeWorkingArea,
  type ClaudeWorkingAreaPort,
} from "./agent/claude-cli/working-area.js";

export type { GenerateOpts, GenerateResult } from "./llm-types.js";
export const LLM_CALL_DEADLINE_MS = 300_000;
export const CHAT_LLM_CALL_DEADLINE_MS = 600_000;

const DEFAULT_CHAT_STREAM_TIMEOUTS: ChatStreamTimeouts = {
  ttftMs: 30_000,
  interChunkMs: 30_000,
};

type LLMHostPorts = Pick<
  EngineHostPorts,
  | "usage"
  | "now"
  | "getAccessToken"
  | "classifyFailure"
  | "modelTransportDecorator"
  | "chatStreamTimeouts"
  | "claudeWorkingArea"
> &
  Partial<Pick<EngineHostPorts, "logger">>;

export function usesKeylessTransport(provider: string): boolean {
  return isKeylessProvider(provider);
}

export function cacheBreakpointKey(
  provider: string,
  model: string,
): "anthropic" | "openrouter" | undefined {
  if (!sendsCacheBreakpoints(provider, model)) return undefined;
  return provider === "anthropic" ? "anthropic" : "openrouter";
}

export class LLM {
  private config: EngineConfig;
  private profile: ResolvedModelProfile;
  private ports: LLMHostPorts;
  private transport: ModelTransport;
  private aiSdkModel: LanguageModel | null;
  private breakpointKey: "anthropic" | "openrouter" | undefined;
  private chatStreamTimeouts: ChatStreamTimeouts;
  private claudeCliPool: ClaudeCliSessionPool | null = null;
  private claudeWorkingArea: ClaudeWorkingAreaPort | null;
  private readonly fallbackModels: readonly string[] | undefined;

  constructor(
    config: EngineConfig,
    ports: LLMHostPorts,
    profile: ResolvedModelProfile = config.models.chat,
  ) {
    this.config = config;
    this.profile = profile;
    this.ports = ports;
    this.aiSdkModel = usesKeylessTransport(profile.provider)
      ? null
      : buildAiSdkModel(config, profile);
    this.breakpointKey = cacheBreakpointKey(profile.provider, profile.model);
    this.fallbackModels = openRouterFallbackModels(config, profile);
    this.chatStreamTimeouts = validateChatStreamTimeouts(
      ports.chatStreamTimeouts ?? DEFAULT_CHAT_STREAM_TIMEOUTS,
    );
    this.claudeWorkingArea = ports.claudeWorkingArea ?? null;
    const canonical: ModelTransport = {
      generate: (request) => this.dispatch(request.options),
    };
    this.transport = ports.modelTransportDecorator?.(canonical) ?? canonical;
  }

  async generate(opts: GenerateOpts): Promise<GenerateResult> {
    const start = this.ports.now();
    const deadlineMs = Math.min(
      deadlineMsForCaller(opts.caller),
      opts.deadlineMs ?? Number.POSITIVE_INFINITY,
    );
    const { signal: deadlineSignal, deadline } = withLLMDeadline(opts.signal, deadlineMs);
    const watchdog =
      opts.caller === "chat" && !usesKeylessTransport(this.profile.provider)
        ? createChatStreamWatchdog(this.chatStreamTimeouts)
        : undefined;
    const signal =
      watchdog === undefined ? deadlineSignal : AbortSignal.any([deadlineSignal, watchdog.signal]);
    const tally = createStepUsageTally();
    const span = startModelCallSpan(opts.turnId);
    const handleTextDelta = (delta: string): void => {
      watchdog?.textDelta(delta);
      notifyTextDelta(opts.onTextDelta, delta);
    };
    const handleStreamActivity = (activity: ModelStreamActivity): void => {
      watchdog?.activity(activity);
      notifyStreamActivity(opts.onStreamActivity, activity);
    };
    const handleStepUsage = (step: FinishedStepUsage): void => {
      tally.record(step);
      notifyStepUsage(opts.onStepUsage, step);
    };
    let result: GenerateResult;
    try {
      const generated = await this.transport.generate({
        provider: this.profile.provider,
        model: this.profile.model,
        options: {
          ...opts,
          signal,
          onTextDelta: handleTextDelta,
          onStreamActivity: handleStreamActivity,
          onStepUsage: handleStepUsage,
        },
      });
      result = pricedAsConfigured(this.profile, generated.answeredByFallback)
        ? applyResolvedModelMetadata(generated, this.profile)
        : generated;
    } catch (err) {
      const failure = relabelCallFailure(err, { watchdog, deadline, callerSignal: opts.signal });
      span.end(this.recordFailedGenerate(opts, tally, this.ports.now() - start, failure));
      throw failure.error;
    } finally {
      watchdog?.clear();
    }
    const durationMs = this.ports.now() - start;
    span.end(this.recordGenerate(opts, result, durationMs), this.profile.model);
    return result;
  }

  private async dispatch(opts: GenerateOpts): Promise<GenerateResult> {
    if (this.profile.provider === "openai-codex") {
      return codexGenerateText(
        {
          ...withSystemMessagesInInstructions(opts),
          modelId: this.profile.model,
          profileName: this.config.llm.authProfile ?? "openai-codex",
          stepLimit: opts.maxSteps,
          onTextDelta: opts.caller === "chat" ? opts.onTextDelta : undefined,
        },
        {
          getAccessToken: this.ports.getAccessToken,
          classifyFailure: this.ports.classifyFailure,
          logger: this.ports.logger,
        },
      );
    }

    if (this.profile.provider === "claude-cli") {
      const claudeCli = this.config.llm.claudeCli;
      if (claudeCli === undefined) {
        throw new Error("claude-cli provider requires llm.claudeCli configuration");
      }
      assertClaudeCliEnabled(claudeCli.enabled);
      this.claudeCliPool ??= createClaudeCliSessionPool({
        config: {
          enabled: claudeCli.enabled,
          cursorStorePath: claudeCli.cursorStorePath,
        },
      });
      const dataDir = dirname(claudeCli.cursorStorePath);
      this.claudeWorkingArea ??= createClaudeWorkingArea({
        forbiddenRoots: [dataDir],
        configDir: claudeCli.configDir,
      });
      const baseEnv = claudeCliStateEnv(process.env, dataDir);
      const readiness = await ensureClaudeCliReady({
        workingArea: this.claudeWorkingArea,
        billing: claudeCli.billing,
        model: this.profile.model,
        ...(claudeCli.binaryPath === undefined ? {} : { binaryPath: claudeCli.binaryPath }),
        ...(claudeCli.configDir === undefined ? {} : { configDir: claudeCli.configDir }),
        baseEnv,
      });
      return claudeCliGenerateText(
        {
          ...opts,
          caller: keylessBridgeCaller(opts.caller),
          modelId: this.profile.model,
          stepLimit: opts.maxSteps,
        },
        {
          runtime: {
            binaryPath: readiness.binaryPath,
            configDir: claudeCli.configDir,
            billing: claudeCli.billing,
          },
          baseEnv,
          workingArea: this.claudeWorkingArea,
          pool: this.claudeCliPool,
        },
      );
    }

    if (this.profile.provider === "codex-agent") {
      const codexAgent = this.config.llm.codexAgent;
      if (codexAgent === undefined) {
        throw new Error("codex-agent provider requires llm.codexAgent configuration");
      }
      return codexAgentGenerateText(
        { ...opts, caller: keylessBridgeCaller(opts.caller), modelId: this.profile.model },
        {
          runtime: {
            enabled: codexAgent.enabled,
            binaryPath: codexAgent.binaryPath,
            reasoningEffort: codexAgentEffort(opts.caller, codexAgent.reasoningEffort),
          },
        },
      );
    }

    if (!this.aiSdkModel) {
      throw new Error("AI SDK model not initialized");
    }

    const breakpointKey = this.breakpointKey;
    let system:
      | string
      | Array<{ role: "system"; content: string; providerOptions: ReturnType<typeof ephemeral> }>
      | undefined = opts.system;
    if (breakpointKey !== undefined && opts.system !== undefined) {
      const blocks = splitSystemPromptAtBoundary(opts.system);
      system = blocks
        ? [
            {
              role: "system" as const,
              content: blocks.prefix,
              providerOptions: ephemeral(breakpointKey),
            },
            {
              role: "system" as const,
              content: blocks.volatile,
              providerOptions: ephemeral(breakpointKey),
            },
          ]
        : [
            {
              role: "system" as const,
              content: opts.system,
              providerOptions: ephemeral(breakpointKey),
            },
          ];
    }

    const messages =
      breakpointKey === undefined
        ? (opts.messages ?? [])
        : markNewestMessage(opts.messages ?? [], breakpointKey);
    const prepareStep =
      breakpointKey === undefined || opts.prompt !== undefined
        ? undefined
        : ({ messages: stepMessages }: { messages: ModelMessage[] }) => ({
            messages: markNewestMessage(stepMessages, breakpointKey),
          });

    const { provider, model } = this.profile;
    const astra = provider === "openai" && model === ASTRA_MODEL;
    const providerOptions = callerProviderOptions(provider, model, opts.caller);
    const base = {
      model: this.aiSdkModel,
      ...(providerOptions === undefined ? {} : { providerOptions }),
      system,
      tools: opts.tools,
      stopWhen: opts.stopWhen,
      ...(prepareStep === undefined ? {} : { prepareStep }),
      maxOutputTokens: callerMaxOutputTokens(provider, model, opts.caller, opts.maxOutputTokens),
      maxRetries: 0,
      abortSignal: opts.signal,
      experimental_context: opts.context,
      onStepFinish: (step: FinishedAiSdkStep) =>
        notifyStepUsage(opts.onStepUsage, this.finishedStepUsage(step)),
    };
    if (opts.caller === "chat") {
      const result =
        opts.prompt !== undefined
          ? streamText({ ...base, prompt: opts.prompt })
          : streamText({ ...base, messages });
      for await (const part of result.fullStream) {
        switch (part.type) {
          case "text-delta":
            if (part.text === "") {
              notifyStreamActivity(opts.onStreamActivity, { type: "activity" });
            } else {
              notifyTextDelta(opts.onTextDelta, part.text);
            }
            break;
          case "tool-call":
            notifyStreamActivity(opts.onStreamActivity, {
              type: "tool_start",
              toolCallId: part.toolCallId,
            });
            break;
          case "tool-error":
          case "tool-output-denied":
            markTurnToolFailure(opts.context, part.toolName);
            notifyStreamActivity(opts.onStreamActivity, {
              type: "tool_end",
              toolCallId: part.toolCallId,
            });
            break;
          case "tool-result":
            notifyStreamActivity(opts.onStreamActivity, {
              type: "tool_end",
              toolCallId: part.toolCallId,
            });
            break;
          case "finish":
            if (astra && part.finishReason === "error") throw new Error("OpenAI response failed.");
            break;
          case "error":
            throw part.error;
          case "abort":
            throw new DOMException(part.reason ?? "Model stream aborted", "AbortError");
          default:
            notifyStreamActivity(opts.onStreamActivity, { type: "activity" });
        }
      }
      const [text, toolCalls, finishReason, usage, totalUsage, steps] = await Promise.all([
        result.text,
        result.toolCalls,
        result.finishReason,
        result.usage,
        result.totalUsage,
        result.steps,
      ]);
      return {
        text,
        toolCalls: toolCalls as GenerateResult["toolCalls"],
        finishReason,
        usage,
        totalUsage,
        steps: steps.length,
        answeredByFallback: this.answeredByFallback(steps),
        providerReportedCostUsd: reportsProviderCost(this.profile.provider)
          ? providerReportedCostFromSteps(steps)
          : undefined,
      };
    }

    const result =
      opts.prompt !== undefined
        ? await generateText({ ...base, prompt: opts.prompt })
        : await generateText({ ...base, messages });

    if (astra && result.finishReason === "error") throw new Error("OpenAI response failed.");
    return {
      text: result.text,
      toolCalls: result.toolCalls as GenerateResult["toolCalls"],
      finishReason: result.finishReason,
      usage: result.usage,
      totalUsage: result.totalUsage,
      steps: result.steps.length,
      answeredByFallback: this.answeredByFallback(result.steps),
      providerReportedCostUsd: reportsProviderCost(this.profile.provider)
        ? providerReportedCostFromSteps(result.steps)
        : undefined,
    };
  }

  private finishedStepUsage(step: FinishedAiSdkStep): FinishedStepUsage {
    const providerReportedCostUsd = reportsProviderCost(this.profile.provider)
      ? providerReportedCostFromSteps([step])
      : undefined;
    return {
      usage: step.usage,
      ...(providerReportedCostUsd === undefined ? {} : { providerReportedCostUsd }),
    };
  }

  private answeredByFallback(steps: Parameters<typeof fallbackAnswer>[0]): string | undefined {
    const fallbacks = this.fallbackModels;
    return fallbacks === undefined
      ? undefined
      : fallbackAnswer(steps, this.profile.model, fallbacks);
  }

  private recordGenerate(opts: GenerateOpts, result: GenerateResult, durationMs: number) {
    const line: UsageLedgerLine = {
      ...this.generateLineBase(opts, durationMs, result.answeredByFallback),
      steps: result.steps,
      ...usageFieldsFromResult(result),
      stopReason: result.finishReason,
      outcome: "ok",
    };
    this.ports.usage.append(line);
    return line;
  }

  private recordFailedGenerate(
    opts: GenerateOpts,
    tally: StepUsageTally,
    durationMs: number,
    failure: CallFailure,
  ): UsageLedgerLine | undefined {
    try {
      const line: UsageLedgerLine = {
        ...this.generateLineBase(opts, durationMs),
        steps: tally.finishedSteps(),
        ...usageFieldsFromResult(knownUsageOfFailedCall(tally, this.profile)),
        outcome: "error",
        errorClass: this.errorClassOf(failure),
      };
      this.ports.usage.append(line);
      return line;
    } catch {
      return undefined;
    }
  }

  private errorClassOf(failure: CallFailure): UsageErrorClass {
    if (failure.knownClass !== undefined) return failure.knownClass;
    try {
      return this.ports.classifyFailure(failure.error);
    } catch {
      return "unknown";
    }
  }

  private generateLineBase(
    opts: GenerateOpts,
    durationMs: number,
    model: string = this.profile.model,
  ): Pick<
    UsageLedgerLine,
    "ts" | "kind" | "caller" | "provider" | "model" | "durationMs" | "turnId" | "chatId"
  > {
    return {
      ts: this.ports.now(),
      kind: "generate",
      caller: opts.caller,
      provider: this.profile.provider,
      model,
      durationMs,
      ...(opts.turnId === undefined || opts.turnId === "" ? {} : { turnId: opts.turnId }),
      ...(opts.chatId === undefined ? {} : { chatId: opts.chatId }),
    };
  }
}

interface FinishedAiSdkStep {
  readonly usage: LanguageModelUsage;
  readonly providerMetadata?: unknown;
}

interface CallFailure {
  readonly error: unknown;
  readonly knownClass?: "timeout" | "aborted";
}

function withSystemMessagesInInstructions(opts: GenerateOpts): GenerateOpts {
  const messages = opts.messages ?? [];
  const context = messages.flatMap((message) =>
    message.role === "system" && message.content !== "" ? [message.content] : [],
  );
  if (context.length === 0) return opts;
  return {
    ...opts,
    system: [...(opts.system === undefined ? [] : [opts.system]), ...context].join("\n\n"),
    messages: messages.filter((message) => message.role !== "system"),
  };
}

function relabelCallFailure(
  err: unknown,
  input: {
    readonly watchdog: ChatStreamWatchdog | undefined;
    readonly deadline: AbortSignal;
    readonly callerSignal: AbortSignal | undefined;
  },
): CallFailure {
  if (input.watchdog?.error !== undefined && isAbortError(err, input.watchdog.signal)) {
    return { error: input.watchdog.error, knownClass: "timeout" };
  }
  if (input.deadline.aborted && isAbortError(err, input.deadline)) {
    return { error: toTimeoutError(err), knownClass: "timeout" };
  }
  if (input.callerSignal?.aborted === true && isAbortError(err, input.callerSignal)) {
    return { error: err, knownClass: "aborted" };
  }
  return { error: err };
}

function knownUsageOfFailedCall(
  tally: StepUsageTally,
  profile: ResolvedModelProfile,
): UsageFieldsSource {
  const totalUsage = tally.knownUsage();
  const providerReportedCostUsd = tally.knownProviderReportedCostUsd();
  return {
    ...resolvedModelCostFields(totalUsage, profile),
    totalUsage,
    ...(providerReportedCostUsd === undefined ? {} : { providerReportedCostUsd }),
  };
}

interface ResolvedModelCostFields {
  readonly catalogRevision: number;
  readonly cost?: UsageCost;
  readonly cacheReadSavingsUsd?: number;
}

function resolvedModelCostFields(
  totalUsage: GenerateResult["totalUsage"],
  profile: ResolvedModelProfile,
): ResolvedModelCostFields {
  if (totalUsage === undefined) return { catalogRevision: profile.catalogRevision };
  const details = cacheTokenDetails(totalUsage);
  const usage = {
    inputTokens: totalUsage.inputTokens ?? 0,
    outputTokens: totalUsage.outputTokens ?? 0,
    cacheReadTokens: details?.cacheReadTokens ?? 0,
    cacheWriteTokens: details?.cacheWriteTokens ?? 0,
  };
  const cost = priceResolvedModelUsage(profile.pricing, usage);
  const cacheReadSavingsUsd = resolvedModelCacheReadSavingsUsd(
    profile.pricing,
    usage.cacheReadTokens,
  );
  return {
    catalogRevision: profile.catalogRevision,
    ...(cost === undefined ? {} : { cost }),
    ...(cacheReadSavingsUsd === undefined ? {} : { cacheReadSavingsUsd }),
  };
}

function pricedAsConfigured(
  profile: ResolvedModelProfile,
  answeredByFallback: string | undefined,
): boolean {
  return (
    answeredByFallback === undefined ||
    (isOpenRouterFreeModelId(profile.model) && isOpenRouterFreeModelId(answeredByFallback))
  );
}

function applyResolvedModelMetadata(
  result: GenerateResult,
  profile: ResolvedModelProfile,
): GenerateResult {
  const catalog = resolvedModelCostFields(result.totalUsage, profile);
  const cost = result.costBasis === "actual" ? result.cost : catalog.cost;
  const { cost: _discardedCost, cacheReadSavingsUsd: _discardedSavings, ...base } = result;
  return {
    ...base,
    catalogRevision: catalog.catalogRevision,
    ...(cost === undefined ? {} : { cost }),
    ...(catalog.cacheReadSavingsUsd === undefined
      ? {}
      : { cacheReadSavingsUsd: catalog.cacheReadSavingsUsd }),
  };
}

class ChatStreamTimeoutError extends Error {
  readonly code: "CHAT_TTFT_TIMEOUT" | "CHAT_INTER_CHUNK_TIMEOUT";

  constructor(code: "CHAT_TTFT_TIMEOUT" | "CHAT_INTER_CHUNK_TIMEOUT") {
    super(code);
    this.name = "TimeoutError";
    this.code = code;
  }
}

interface ChatStreamWatchdog {
  readonly signal: AbortSignal;
  readonly error: ChatStreamTimeoutError | undefined;
  textDelta(delta: string): void;
  activity(activity: ModelStreamActivity): void;
  clear(): void;
}

function createChatStreamWatchdog(timeouts: ChatStreamTimeouts): ChatStreamWatchdog {
  const controller = new AbortController();
  const activeToolIds = new Set<string>();
  let observedText = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let error: ChatStreamTimeoutError | undefined;

  const disarm = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const arm = (): void => {
    disarm();
    if (activeToolIds.size > 0 || controller.signal.aborted) return;
    const delayMs = observedText ? timeouts.interChunkMs : timeouts.ttftMs;
    timer = setTimeout(() => {
      error = new ChatStreamTimeoutError(
        observedText ? "CHAT_INTER_CHUNK_TIMEOUT" : "CHAT_TTFT_TIMEOUT",
      );
      controller.abort(error);
    }, delayMs);
  };

  arm();
  return {
    signal: controller.signal,
    get error() {
      return error;
    },
    textDelta(delta) {
      if (delta === "") {
        arm();
        return;
      }
      observedText = true;
      arm();
    },
    activity(activity) {
      if (activity.type === "tool_start") {
        activeToolIds.add(activity.toolCallId);
        disarm();
        return;
      }
      if (activity.type === "tool_end" && activeToolIds.delete(activity.toolCallId)) {
        if (activeToolIds.size === 0) arm();
        return;
      }
      arm();
    },
    clear: disarm,
  };
}

function validateChatStreamTimeouts(timeouts: ChatStreamTimeouts): ChatStreamTimeouts {
  for (const field of ["ttftMs", "interChunkMs"] as const) {
    const value = timeouts[field];
    if (!Number.isFinite(value) || !Number.isInteger(value) || value <= 0) {
      throw new TypeError(`chatStreamTimeouts.${field} must be a finite positive integer`);
    }
  }
  return timeouts;
}

function notifyTextDelta(observer: GenerateOpts["onTextDelta"], delta: string): void {
  try {
    observer?.(delta);
  } catch {
    return;
  }
}

function notifyStreamActivity(
  observer: GenerateOpts["onStreamActivity"],
  activity: ModelStreamActivity,
): void {
  try {
    observer?.(activity);
  } catch {
    return;
  }
}

function notifyStepUsage(observer: GenerateOpts["onStepUsage"], step: FinishedStepUsage): void {
  try {
    observer?.(step);
  } catch {
    return;
  }
}

function providerReportedCostFromSteps(steps: readonly unknown[]): number | undefined {
  if (steps.length === 0) return undefined;
  let total = 0;
  for (const step of steps) {
    if (step === null || typeof step !== "object" || Array.isArray(step)) return undefined;
    const providerMetadata = (step as { readonly providerMetadata?: unknown }).providerMetadata;
    if (
      providerMetadata === null ||
      typeof providerMetadata !== "object" ||
      Array.isArray(providerMetadata)
    ) {
      return undefined;
    }
    const openrouter = (providerMetadata as Record<string, unknown>).openrouter;
    if (openrouter === null || typeof openrouter !== "object" || Array.isArray(openrouter)) {
      return undefined;
    }
    const usage = (openrouter as Record<string, unknown>).usage;
    if (usage === null || typeof usage !== "object" || Array.isArray(usage)) return undefined;
    const cost = (usage as Record<string, unknown>).cost;
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return undefined;
    total += cost;
    if (!Number.isFinite(total)) return undefined;
  }
  return total;
}

function deadlineMsForCaller(caller: GenerateOpts["caller"]): number {
  return caller === "chat" ? CHAT_LLM_CALL_DEADLINE_MS : LLM_CALL_DEADLINE_MS;
}

function withLLMDeadline(
  signal: AbortSignal | undefined,
  deadlineMs: number,
): { signal: AbortSignal; deadline: AbortSignal } {
  const deadline = AbortSignal.timeout(deadlineMs);
  return {
    deadline,
    signal: signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
  };
}

function isAbortError(err: unknown, deadline: AbortSignal): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current != null; depth++) {
    if (current === deadline.reason) return true;
    if (typeof current !== "object") return false;
    const name = (current as { name?: unknown }).name;
    if (name === "AbortError" || name === "TimeoutError") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function toTimeoutError(err: unknown): Error {
  if (err instanceof Error && err.name === "TimeoutError") return err;
  const message = err instanceof Error ? err.message : String(err);
  const out = new Error(`Request timeout: ${message}`) as Error & { cause?: unknown };
  out.name = "TimeoutError";
  if (err instanceof Error) out.cause = err;
  return out;
}
