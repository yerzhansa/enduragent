import {
  CODEX_AGENT_DISABLED_MESSAGE,
  CODEX_AGENT_WINDOWS_MESSAGE,
  KEYLESS_LLM_PROVIDERS,
  isKeylessProvider,
  type CatalogModelEntry,
  type KeylessLlmProvider,
} from "@enduragent/coach-contract";
import { GENERATED_MODEL_CATALOG_SEED } from "./model-catalog-seed.generated.js";
import { resolveFallbackModels } from "./fallback-models.js";

export { KEYLESS_LLM_PROVIDERS, isKeylessProvider };
export type { KeylessLlmProvider };

export const LLM_PROVIDERS = [
  "anthropic",
  "openai",
  "google",
  "openai-codex",
  "claude-cli",
  "codex-agent",
  "deepseek",
  "qwen",
  "minimax",
  "kimi",
  "zai",
  "openrouter",
  "enduragent-free",
] as const;

export type LlmProvider = (typeof LLM_PROVIDERS)[number];

export const ASTRA_MODEL_ID = "gpt-6-astra";

export function isModelEnabledForProvider(provider: LlmProvider, model: string): boolean {
  return model !== ASTRA_MODEL_ID || (provider !== "openai-codex" && provider !== "codex-agent");
}

export const RETIRED_MODEL_REPLACEMENTS = {
  google: { "gemini-3.7-flash": "gemini-3.8-flash" },
  deepseek: { "deepseek-v4-flash": "deepseek-flash" },
  minimax: { "MiniMax-M2.7": "MiniMax-M3", "MiniMax-M2.7-highspeed": "MiniMax-M3.1-Flash" },
  openrouter: { "qwen/qwen3.8-max": "qwen/qwen4-max" },
} as const satisfies Partial<Record<LlmProvider, Readonly<Record<string, string>>>>;

export const DROPPED_MODELS = {
  anthropic: { "claude-opus-5": "claude-opus-5-5", "claude-fable-5-1": "claude-fable-5-2" },
  openai: { "gpt-5.6-terra": "gpt-6.1-terra", "gpt-5.6-luna": "gpt-6-luna" },
  google: { "gemini-3.1-pro-preview": "gemini-4-neon" },
  kimi: { "kimi-k2.6": "kimi-k3.1-pro", "kimi-k2.7-code": "kimi-k3.1-pro" },
  qwen: { "qwen3.7-max": "qwen4-max", "qwen3.8-max": "qwen4-max" },
  zai: { "glm-5.2": "glm-5.3", "glm-4.7-flashx": "glm-5.3-flash" },
  openrouter: {
    "z-ai/glm-5.2": "z-ai/glm-5.3",
    "moonshotai/kimi-k2.7-code": "moonshotai/kimi-k3.1-pro",
    "anthropic/claude-fable-5.1": null,
    "openai/gpt-6-astra": null,
    "deepseek/deepseek-v4.1-flash": "deepseek/deepseek-v4.1-flash-1017",
  },
} as const satisfies Partial<Record<LlmProvider, Readonly<Record<string, string | null>>>>;

export function droppedModel(
  provider: string,
  model: string,
): { readonly replacedBy: string | null } | null {
  if (!Object.hasOwn(DROPPED_MODELS, provider)) return null;
  const dropped: Readonly<Record<string, string | null>> =
    DROPPED_MODELS[provider as keyof typeof DROPPED_MODELS];
  return Object.hasOwn(dropped, model) ? { replacedBy: dropped[model] ?? null } : null;
}

export function currentModelId(
  provider: string,
  model: string,
  baseUrl: string | undefined,
): string {
  if (!Object.hasOwn(RETIRED_MODEL_REPLACEMENTS, provider)) return model;
  const replacements: Readonly<Record<string, string>> =
    RETIRED_MODEL_REPLACEMENTS[provider as keyof typeof RETIRED_MODEL_REPLACEMENTS];
  const providerEndpoint =
    baseUrl === undefined ||
    baseUrl === PROVIDER_BASE_URLS[provider as keyof typeof PROVIDER_BASE_URLS];
  const replacement = Object.hasOwn(replacements, model) ? replacements[model] : undefined;
  return providerEndpoint && replacement !== undefined ? replacement : model;
}

export const DEFAULT_MODELS = {
  anthropic: "claude-sonnet-5-5",
  openai: "gpt-6.2-sol",
  google: "gemini-4-hydrogen",
  "openai-codex": "gpt-5.6-sol",
  "claude-cli": "sonnet",
  "codex-agent": "gpt-5.6-sol",
  deepseek: "deepseek-flash",
  qwen: "qwen4-max",
  minimax: "MiniMax-M3",
  kimi: "kimi-k3.1-pro",
  zai: "glm-5.3",
  openrouter: "deepseek/deepseek-v4.1-flash-1017",
  "enduragent-free": "deepseek/deepseek-v4.1-flash-1017",
} as const satisfies Record<LlmProvider, string>;

export const PROVIDER_BASE_URLS = {
  deepseek: "https://api.deepseek.com/v1",
  qwen: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  minimax: "https://api.minimax.io/v1",
  kimi: "https://api.moonshot.ai/v1",
  zai: "https://api.z.ai/api/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  "enduragent-free": "https://openrouter.ai/api/v1",
} as const satisfies Partial<Record<LlmProvider, string>>;

export interface LlmModelOption {
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
}

export interface LlmModelCatalogueEntry {
  readonly provider: LlmProvider;
  readonly label: string;
  readonly hint?: string;
  readonly defaultModel: string;
  readonly defaultBaseUrl?: string;
}

export const LLM_MODEL_CATALOGUE: readonly LlmModelCatalogueEntry[] = [
  {
    provider: "anthropic",
    label: "Anthropic (Claude)",
    defaultModel: DEFAULT_MODELS.anthropic,
  },
  {
    provider: "openai",
    label: "OpenAI (GPT)",
    defaultModel: DEFAULT_MODELS.openai,
  },
  {
    provider: "google",
    label: "Google (Gemini)",
    defaultModel: DEFAULT_MODELS.google,
  },
  {
    provider: "openai-codex",
    label: "OpenAI Codex (ChatGPT subscription)",
    hint: "experimental",
    defaultModel: DEFAULT_MODELS["openai-codex"],
  },
  {
    provider: "claude-cli",
    label: "Claude subscription (Claude Code CLI)",
    hint: "experimental",
    defaultModel: DEFAULT_MODELS["claude-cli"],
  },
  {
    provider: "deepseek",
    label: "DeepSeek",
    defaultModel: DEFAULT_MODELS.deepseek,
    defaultBaseUrl: PROVIDER_BASE_URLS.deepseek,
  },
  {
    provider: "qwen",
    label: "Qwen (Alibaba Model Studio)",
    defaultModel: DEFAULT_MODELS.qwen,
    defaultBaseUrl: PROVIDER_BASE_URLS.qwen,
  },
  {
    provider: "minimax",
    label: "MiniMax",
    defaultModel: DEFAULT_MODELS.minimax,
    defaultBaseUrl: PROVIDER_BASE_URLS.minimax,
  },
  {
    provider: "kimi",
    label: "Kimi (Moonshot AI)",
    defaultModel: DEFAULT_MODELS.kimi,
    defaultBaseUrl: PROVIDER_BASE_URLS.kimi,
  },
  {
    provider: "zai",
    label: "Z.AI (GLM)",
    defaultModel: DEFAULT_MODELS.zai,
    defaultBaseUrl: PROVIDER_BASE_URLS.zai,
  },
  {
    provider: "openrouter",
    label: "OpenRouter",
    hint: "one key, many models",
    defaultModel: DEFAULT_MODELS.openrouter,
    defaultBaseUrl: PROVIDER_BASE_URLS.openrouter,
  },
] as const;

export const COMPACT_MODEL_DEFAULTS = {
  anthropic: "claude-haiku-5-5",
  "claude-cli": "haiku",
  openrouter: "deepseek/deepseek-v4.1-flash-1017",
} as const satisfies Partial<Record<LlmProvider, string>>;

export const CLAUDE_CLI_BILLING_MODES = ["subscription", "api-key"] as const;

export type ClaudeCliBilling = (typeof CLAUDE_CLI_BILLING_MODES)[number];

export interface ClaudeCliRuntimeSettings {
  enabled: boolean;
  binaryPath?: string;
  configDir?: string;
  billing: ClaudeCliBilling;
}

export const CLAUDE_CLI_DISABLED_MESSAGE =
  "The Claude CLI provider is disabled on this instance (ENDURAGENT_CLAUDE_CLI_DISABLED or llm.claude_cli.enabled: false). Choose another provider or re-enable it.";

export const CODEX_AGENT_REASONING_EFFORTS = ["low", "medium", "high", "ultra"] as const;

export type CodexAgentReasoningEffort = (typeof CODEX_AGENT_REASONING_EFFORTS)[number];

export interface CodexAgentRuntimeSettings {
  enabled: boolean;
  binaryPath?: string;
  reasoningEffort?: CodexAgentReasoningEffort;
}

export { CODEX_AGENT_DISABLED_MESSAGE, CODEX_AGENT_WINDOWS_MESSAGE };

export type BackgroundModelChoice =
  | { readonly kind: "provider-default" }
  | { readonly kind: "follow-chat" }
  | { readonly kind: "astra-fallback"; readonly model: string }
  | { readonly kind: "explicit"; readonly model: string };

export interface LlmBackgroundModelChoices {
  readonly compact: BackgroundModelChoice;
  readonly flush: BackgroundModelChoice;
  readonly beforeAstra?: string;
}

export interface EffectiveRuntimeConfig {
  llm: {
    provider: LlmProvider;
    model: string;
    apiKey: string;
    authProfile?: string;
    flushModel?: string;
    compactModel?: string;
    baseUrl?: string;
    fallbackModels?: readonly string[];
    claudeCli?: ClaudeCliRuntimeSettings;
    codexAgent?: CodexAgentRuntimeSettings;
  };
  llmBackgroundModels?: LlmBackgroundModelChoices;
  intervals: {
    apiKey: string;
    athleteId: string;
  };
  session: {
    historyTokenBudgetRatio: number;
    idleMinutes: number;
    dailyResetHour: number;
    resetArchiveRetentionDays: number;
    timezone: string;
  };
  contextWindowTokens: number;
  contextWindowTokensOverride?: number;
}

export interface ClaudeCliRuntimeConfigPatch {
  readonly enabled?: boolean;
  readonly binaryPath?: string | null;
  readonly configDir?: string | null;
  readonly billing?: ClaudeCliBilling;
}

export interface CodexAgentRuntimeConfigPatch {
  readonly enabled?: boolean;
  readonly binaryPath?: string | null;
  readonly reasoningEffort?: CodexAgentReasoningEffort | null;
}

export interface RuntimeConfigPatch {
  readonly llm?: {
    readonly provider?: LlmProvider;
    readonly model?: string;
    readonly apiKey?: string;
    readonly flushModel?: string | null;
    readonly compactModel?: string | null;
    readonly baseUrl?: string | null;
    readonly fallbackModels?: readonly string[] | null;
    readonly claudeCli?: ClaudeCliRuntimeConfigPatch;
    readonly codexAgent?: CodexAgentRuntimeConfigPatch;
  };
  readonly intervals?: {
    readonly apiKey?: string;
    readonly athleteId?: string;
  };
  readonly session?: Partial<EffectiveRuntimeConfig["session"]>;
}

export interface RuntimeConfigResolverOptions {
  readonly contextWindowTokens?: number;
  readonly authProfile?: string;
  readonly beforeAstraModel?: string;
}

const ROOT_FIELDS = new Set(["llm", "intervals", "session"]);
const LLM_FIELDS = new Set([
  "provider",
  "model",
  "apiKey",
  "flushModel",
  "compactModel",
  "baseUrl",
  "fallbackModels",
  "claudeCli",
  "codexAgent",
]);
const CLAUDE_CLI_FIELDS = new Set(["enabled", "binaryPath", "configDir", "billing"]);
const CODEX_AGENT_FIELDS = new Set(["enabled", "binaryPath", "reasoningEffort"]);
const INTERVALS_FIELDS = new Set(["apiKey", "athleteId"]);
const SESSION_FIELDS = new Set([
  "historyTokenBudgetRatio",
  "idleMinutes",
  "dailyResetHour",
  "resetArchiveRetentionDays",
  "timezone",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertKnownFields(value: unknown, fields: ReadonlySet<string>, name: string): void {
  if (!isRecord(value)) throw new TypeError(`${name} must be a map.`);
  for (const field of Object.keys(value)) {
    if (!fields.has(field)) throw new TypeError(`Unknown ${name} field: ${field}.`);
  }
}

function isSpecified(value: object, field: string): boolean {
  return Object.hasOwn(value, field) && (value as Record<string, unknown>)[field] !== undefined;
}

function requireString(value: unknown, name: string, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && value.length === 0)) {
    throw new TypeError(`${name} must be ${allowEmpty ? "a string" : "a non-empty string"}.`);
  }
  return value;
}

function requireFiniteNumber(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number.`);
  }
  return value;
}

function requireInteger(value: unknown, name: string): number {
  const parsed = requireFiniteNumber(value, name);
  if (!Number.isInteger(parsed)) throw new TypeError(`${name} must be an integer.`);
  return parsed;
}

function requireHistoryTokenBudgetRatio(value: unknown): number {
  const parsed = requireFiniteNumber(value, "session.historyTokenBudgetRatio");
  if (parsed <= 0 || parsed > 1) {
    throw new TypeError("session.historyTokenBudgetRatio must be greater than 0 and at most 1.");
  }
  return parsed;
}

function requireNonnegativeSafeInteger(value: unknown, name: string): number {
  const parsed = requireInteger(value, name);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new TypeError(`${name} must be a non-negative safe integer.`);
  }
  return parsed;
}

function requireDailyResetHour(value: unknown): number {
  const parsed = requireInteger(value, "session.dailyResetHour");
  if (parsed < 0 || parsed > 23) {
    throw new TypeError("session.dailyResetHour must be between 0 and 23.");
  }
  return parsed;
}

function requireTimezone(value: unknown): string {
  const parsed = requireString(value, "session.timezone", true).trim();
  if (parsed.length === 0) return "";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: parsed }).format();
  } catch {
    throw new TypeError("session.timezone must be a valid IANA timezone.");
  }
  return parsed;
}

export function resolveLlmProvider(value: unknown): LlmProvider {
  if (typeof value === "string" && (LLM_PROVIDERS as readonly string[]).includes(value)) {
    return value as LlmProvider;
  }
  throw new TypeError("Unsupported LLM provider.");
}

const FALLBACK_CONTEXT_WINDOW = 200_000;

export function knownContextWindowForModel(
  model: string,
  provider?: LlmProvider,
): number | undefined {
  for (const candidate of GENERATED_MODEL_CATALOG_SEED.providers) {
    if (provider !== undefined && candidate.providerId !== provider) continue;
    const entry = (candidate.models as readonly CatalogModelEntry[]).find(
      (modelEntry) => modelEntry.modelId === model,
    );
    if (entry !== undefined) {
      return entry.contextWindow.kind === "known" ? entry.contextWindow.tokens : undefined;
    }
  }
  return undefined;
}

export function contextWindowForModel(model: string, provider?: LlmProvider): number {
  return knownContextWindowForModel(model, provider) ?? FALLBACK_CONTEXT_WINDOW;
}

function providerBaseUrl(provider: LlmProvider): string | undefined {
  return PROVIDER_BASE_URLS[provider as keyof typeof PROVIDER_BASE_URLS];
}

function compactModelDefault(provider: LlmProvider): string | undefined {
  return COMPACT_MODEL_DEFAULTS[provider as keyof typeof COMPACT_MODEL_DEFAULTS];
}

function optionalBeforeAstraModel(
  value: unknown,
  provider: LlmProvider,
  baseUrl: string | undefined,
): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value === ASTRA_MODEL_ID) return undefined;
  const normalized = currentModelId(provider, value, baseUrl);
  return normalized === ASTRA_MODEL_ID ? undefined : normalized;
}

export function inferBackgroundModelChoices(
  llm: Pick<EffectiveRuntimeConfig["llm"], "provider" | "model" | "compactModel" | "flushModel">,
): LlmBackgroundModelChoices {
  const providerDefault = compactModelDefault(llm.provider);
  const compact: BackgroundModelChoice =
    llm.provider === "openai-codex"
      ? { kind: "follow-chat" }
      : llm.compactModel === undefined
        ? providerDefault !== undefined
          ? { kind: "provider-default" }
          : { kind: "follow-chat" }
        : providerDefault !== undefined && llm.compactModel === providerDefault
          ? { kind: "provider-default" }
          : providerDefault === undefined && llm.compactModel === llm.model
            ? { kind: "follow-chat" }
            : { kind: "explicit", model: llm.compactModel };
  const flush: BackgroundModelChoice =
    llm.flushModel === undefined
      ? { kind: "follow-chat" }
      : { kind: "explicit", model: llm.flushModel };
  return { compact, flush };
}

function optionalModel(
  patch: NonNullable<RuntimeConfigPatch["llm"]>,
  field: "flushModel" | "compactModel",
  provider: LlmProvider,
  baseUrl: string | undefined,
): string | null | undefined {
  if (!isSpecified(patch, field)) return undefined;
  const value = patch[field];
  return value === null
    ? null
    : currentModelId(provider, requireString(value, `llm.${field}`), baseUrl);
}

function requireBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(`${name} must be a boolean.`);
  return value;
}

function requireClaudeCliBilling(value: unknown): ClaudeCliBilling {
  if (
    typeof value === "string" &&
    (CLAUDE_CLI_BILLING_MODES as readonly string[]).includes(value)
  ) {
    return value as ClaudeCliBilling;
  }
  throw new TypeError('llm.claudeCli.billing must be "subscription" or "api-key".');
}

function optionalClaudeCliPath(
  patch: ClaudeCliRuntimeConfigPatch,
  field: "binaryPath" | "configDir",
  current: string | undefined,
): string | undefined {
  if (!isSpecified(patch, field)) return current;
  const value = patch[field];
  return value === null ? undefined : requireString(value, `llm.claudeCli.${field}`);
}

function resolveClaudeCli(
  patch: ClaudeCliRuntimeConfigPatch,
  current: ClaudeCliRuntimeSettings | undefined,
): ClaudeCliRuntimeSettings {
  assertKnownFields(patch, CLAUDE_CLI_FIELDS, "llm.claudeCli");
  const binaryPath = optionalClaudeCliPath(patch, "binaryPath", current?.binaryPath);
  const configDir = optionalClaudeCliPath(patch, "configDir", current?.configDir);
  return {
    enabled: isSpecified(patch, "enabled")
      ? requireBoolean(patch.enabled, "llm.claudeCli.enabled")
      : (current?.enabled ?? true),
    ...(binaryPath === undefined ? {} : { binaryPath }),
    ...(configDir === undefined ? {} : { configDir }),
    billing: isSpecified(patch, "billing")
      ? requireClaudeCliBilling(patch.billing)
      : (current?.billing ?? "subscription"),
  };
}

function requireCodexAgentReasoningEffort(value: unknown): CodexAgentReasoningEffort {
  if (
    typeof value === "string" &&
    (CODEX_AGENT_REASONING_EFFORTS as readonly string[]).includes(value)
  ) {
    return value as CodexAgentReasoningEffort;
  }
  throw new TypeError(
    'llm.codexAgent.reasoningEffort must be "low", "medium", "high", or "ultra".',
  );
}

function resolveCodexAgent(
  patch: CodexAgentRuntimeConfigPatch,
  current: CodexAgentRuntimeSettings | undefined,
): CodexAgentRuntimeSettings {
  assertKnownFields(patch, CODEX_AGENT_FIELDS, "llm.codexAgent");
  const binaryPath = !isSpecified(patch, "binaryPath")
    ? current?.binaryPath
    : patch.binaryPath === null
      ? undefined
      : requireString(patch.binaryPath, "llm.codexAgent.binaryPath");
  const reasoningEffort = !isSpecified(patch, "reasoningEffort")
    ? current?.reasoningEffort
    : patch.reasoningEffort === null
      ? undefined
      : requireCodexAgentReasoningEffort(patch.reasoningEffort);
  return {
    enabled: isSpecified(patch, "enabled")
      ? requireBoolean(patch.enabled, "llm.codexAgent.enabled")
      : (current?.enabled ?? false),
    ...(binaryPath === undefined ? {} : { binaryPath }),
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
  };
}

export function resolveRuntimeConfig(
  patch: RuntimeConfigPatch = {},
  current?: EffectiveRuntimeConfig,
  options: RuntimeConfigResolverOptions = {},
): EffectiveRuntimeConfig {
  assertKnownFields(patch, ROOT_FIELDS, "runtime config");
  const llmPatch = patch.llm ?? {};
  const intervalsPatch = patch.intervals ?? {};
  const sessionPatch = patch.session ?? {};
  assertKnownFields(llmPatch, LLM_FIELDS, "llm");
  assertKnownFields(intervalsPatch, INTERVALS_FIELDS, "intervals");
  assertKnownFields(sessionPatch, SESSION_FIELDS, "session");

  const provider = isSpecified(llmPatch, "provider")
    ? resolveLlmProvider(llmPatch.provider)
    : (current?.llm.provider ?? "anthropic");
  const providerChanged = current !== undefined && provider !== current.llm.provider;
  let baseUrl: string | undefined;
  const endpointOwner = { "claude-cli": "the Claude Code CLI", "codex-agent": "the Codex CLI" };
  if (
    (provider === "claude-cli" || provider === "codex-agent") &&
    isSpecified(llmPatch, "baseUrl") &&
    llmPatch.baseUrl !== null &&
    llmPatch.baseUrl !== ""
  ) {
    const owner = endpointOwner[provider];
    throw new TypeError(`llm.baseUrl must be absent for ${provider} — ${owner} owns its endpoint.`);
  }
  if (isSpecified(llmPatch, "baseUrl")) {
    baseUrl =
      llmPatch.baseUrl === null
        ? providerBaseUrl(provider)
        : requireString(llmPatch.baseUrl, "llm.baseUrl", true) || undefined;
  } else {
    baseUrl =
      current !== undefined && !providerChanged ? current.llm.baseUrl : providerBaseUrl(provider);
  }

  const model = isSpecified(llmPatch, "model")
    ? currentModelId(provider, requireString(llmPatch.model, "llm.model"), baseUrl)
    : current !== undefined && !providerChanged
      ? current.llm.model
      : DEFAULT_MODELS[provider];
  if (!isModelEnabledForProvider(provider, model)) {
    throw new TypeError(
      "GPT-6 Astra is not enabled for this connection; use the public OpenAI API.",
    );
  }
  const selectionChanged = current === undefined || providerChanged || model !== current.llm.model;
  const keyless = isKeylessProvider(provider);
  const apiKey = keyless
    ? ""
    : isSpecified(llmPatch, "apiKey")
      ? requireString(llmPatch.apiKey, "llm.apiKey", true)
      : current !== undefined && !providerChanged
        ? current.llm.apiKey
        : "";
  if (keyless && isSpecified(llmPatch, "apiKey")) {
    throw new TypeError(`llm.apiKey must be absent for ${provider}.`);
  }
  if (provider !== "claude-cli" && isSpecified(llmPatch, "claudeCli")) {
    throw new TypeError("llm.claudeCli must be absent unless the provider is claude-cli.");
  }
  const claudeCli =
    provider === "claude-cli"
      ? resolveClaudeCli(
          isSpecified(llmPatch, "claudeCli") ? (llmPatch.claudeCli ?? {}) : {},
          providerChanged ? undefined : current?.llm.claudeCli,
        )
      : undefined;
  if (provider !== "codex-agent" && isSpecified(llmPatch, "codexAgent")) {
    throw new TypeError("llm.codexAgent must be absent unless the provider is codex-agent.");
  }
  const codexAgent =
    provider === "codex-agent"
      ? resolveCodexAgent(
          isSpecified(llmPatch, "codexAgent") ? (llmPatch.codexAgent ?? {}) : {},
          providerChanged ? undefined : current?.llm.codexAgent,
        )
      : undefined;

  const fallbackModels = resolveFallbackModels(
    llmPatch,
    provider,
    providerChanged ? undefined : current?.llm.fallbackModels,
    (fallback) => currentModelId(provider, fallback, baseUrl),
  );

  const astra = provider === "openai" && model === ASTRA_MODEL_ID;
  const previousBackground =
    current !== undefined && !providerChanged
      ? (current.llmBackgroundModels ?? inferBackgroundModelChoices(current.llm))
      : undefined;
  const beforeAstra = !astra
    ? undefined
    : current === undefined
      ? optionalBeforeAstraModel(options.beforeAstraModel, provider, baseUrl)
      : providerChanged
        ? undefined
        : current.llm.model === ASTRA_MODEL_ID
          ? previousBackground?.beforeAstra
          : current.llm.model;
  const astraFallback = beforeAstra ?? DEFAULT_MODELS.openai;

  const requestedFlushModel = optionalModel(llmPatch, "flushModel", provider, baseUrl);
  const explicitFlushModel =
    requestedFlushModel === null
      ? undefined
      : (requestedFlushModel ??
        (previousBackground?.flush.kind === "explicit"
          ? previousBackground.flush.model
          : undefined));
  const flushChoice: BackgroundModelChoice =
    explicitFlushModel !== undefined
      ? { kind: "explicit", model: explicitFlushModel }
      : astra
        ? { kind: "astra-fallback", model: astraFallback }
        : { kind: "follow-chat" };
  const flushModel =
    flushChoice.kind === "explicit" || flushChoice.kind === "astra-fallback"
      ? flushChoice.model
      : undefined;

  const requestedCompactModel = optionalModel(llmPatch, "compactModel", provider, baseUrl);
  const explicitCompactModel =
    provider === "openai-codex"
      ? undefined
      : requestedCompactModel === null
        ? undefined
        : (requestedCompactModel ??
          (previousBackground?.compact.kind === "explicit"
            ? previousBackground.compact.model
            : undefined));
  const providerCompactDefault = compactModelDefault(provider);
  const compactChoice: BackgroundModelChoice =
    provider === "openai-codex"
      ? { kind: "follow-chat" }
      : explicitCompactModel !== undefined
        ? { kind: "explicit", model: explicitCompactModel }
        : astra
          ? { kind: "astra-fallback", model: astraFallback }
          : providerCompactDefault !== undefined
            ? { kind: "provider-default" }
            : { kind: "follow-chat" };
  const compactModel =
    compactChoice.kind === "explicit" || compactChoice.kind === "astra-fallback"
      ? compactChoice.model
      : compactChoice.kind === "provider-default"
        ? (providerCompactDefault ?? model)
        : model;
  const llmBackgroundModels: LlmBackgroundModelChoices = {
    compact: compactChoice,
    flush: flushChoice,
    ...(beforeAstra === undefined ? {} : { beforeAstra }),
  };

  const intervalsApiKeySpecified = isSpecified(intervalsPatch, "apiKey");
  const intervalsApiKey = intervalsApiKeySpecified
    ? requireString(intervalsPatch.apiKey, "intervals.apiKey", true)
    : (current?.intervals.apiKey ?? "");
  const intervals = {
    apiKey: intervalsApiKey,
    athleteId: isSpecified(intervalsPatch, "athleteId")
      ? requireString(intervalsPatch.athleteId, "intervals.athleteId", current === undefined)
      : current?.intervals.athleteId === "" &&
          intervalsApiKeySpecified &&
          intervalsApiKey.length > 0
        ? "0"
        : (current?.intervals.athleteId ?? "0"),
  };

  const session = {
    historyTokenBudgetRatio: isSpecified(sessionPatch, "historyTokenBudgetRatio")
      ? requireHistoryTokenBudgetRatio(sessionPatch.historyTokenBudgetRatio)
      : (current?.session.historyTokenBudgetRatio ?? 0.3),
    idleMinutes: isSpecified(sessionPatch, "idleMinutes")
      ? requireNonnegativeSafeInteger(sessionPatch.idleMinutes, "session.idleMinutes")
      : (current?.session.idleMinutes ?? 0),
    dailyResetHour: isSpecified(sessionPatch, "dailyResetHour")
      ? requireDailyResetHour(sessionPatch.dailyResetHour)
      : (current?.session.dailyResetHour ?? 4),
    resetArchiveRetentionDays: isSpecified(sessionPatch, "resetArchiveRetentionDays")
      ? requireNonnegativeSafeInteger(
          sessionPatch.resetArchiveRetentionDays,
          "session.resetArchiveRetentionDays",
        )
      : (current?.session.resetArchiveRetentionDays ?? 0),
    timezone: isSpecified(sessionPatch, "timezone")
      ? requireTimezone(sessionPatch.timezone)
      : (current?.session.timezone ?? ""),
  };

  const contextWindowTokensOverride =
    options.contextWindowTokens !== undefined
      ? requireInteger(options.contextWindowTokens, "contextWindowTokens")
      : current?.contextWindowTokensOverride;
  const contextWindowTokens =
    contextWindowTokensOverride ??
    (current !== undefined && !selectionChanged
      ? current.contextWindowTokens
      : contextWindowForModel(model, provider));
  if (contextWindowTokens <= 0) throw new TypeError("contextWindowTokens must be positive.");

  const authProfile =
    provider === "openai-codex"
      ? isSpecified(llmPatch, "provider")
        ? options.authProfile === undefined
          ? "openai-codex"
          : requireString(options.authProfile, "authProfile")
        : current !== undefined
          ? (current.llm.authProfile ?? "openai-codex")
          : options.authProfile === undefined
            ? "openai-codex"
            : requireString(options.authProfile, "authProfile")
      : undefined;

  return {
    llm: {
      provider,
      model,
      apiKey,
      authProfile,
      flushModel,
      compactModel,
      baseUrl,
      ...(fallbackModels === undefined ? {} : { fallbackModels }),
      ...(claudeCli === undefined ? {} : { claudeCli }),
      ...(codexAgent === undefined ? {} : { codexAgent }),
    },
    llmBackgroundModels,
    intervals,
    session,
    contextWindowTokens,
    ...(contextWindowTokensOverride === undefined ? {} : { contextWindowTokensOverride }),
  };
}
