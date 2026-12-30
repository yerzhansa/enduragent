import { readsGenericLlmApiKey, type Config } from "@enduragent/core";
import type {
  ConfigureRuntimeRpcParams,
  ConfigureRuntimeRpcRefusalReason,
} from "@enduragent/coach-contract";
import { mergedRuntimeConfig } from "./runtime-config-merge.js";
import { runtimeConfigUnchanged } from "./runtime-config-unchanged.js";

type Environment = Readonly<Record<string, string | undefined>>;

const LLM_CREDENTIAL_ENVIRONMENT_KEYS: Partial<Record<Config["llm"]["provider"], string>> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  qwen: "ALIBABA_API_KEY",
  minimax: "MINIMAX_API_KEY",
  kimi: "MOONSHOT_API_KEY",
  zai: "ZAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

function nonemptyEnvironmentValue(environment: Environment, key: string | undefined): boolean {
  return key !== undefined && environment[key] !== undefined && environment[key] !== "";
}

function llmCredentialManagedByEnvironment(
  environment: Environment,
  provider: Config["llm"]["provider"],
): boolean {
  return (
    nonemptyEnvironmentValue(environment, LLM_CREDENTIAL_ENVIRONMENT_KEYS[provider]) ||
    (readsGenericLlmApiKey(provider) && nonemptyEnvironmentValue(environment, "LLM_API_KEY"))
  );
}

export function runtimeConfigRefusal(
  request: ConfigureRuntimeRpcParams,
  current: Config,
  environment: Environment,
): ConfigureRuntimeRpcRefusalReason | undefined {
  if (request.llm?.clear_credential === true && request.llm.provider !== current.llm.provider) {
    return "credential-required";
  }
  if (
    (request.llm?.clear_credential === true &&
      llmCredentialManagedByEnvironment(environment, current.llm.provider)) ||
    (request.intervals?.clear_credential === true &&
      nonemptyEnvironmentValue(environment, "INTERVALS_API_KEY")) ||
    (request.intervals?.athlete_id !== undefined && environment.INTERVALS_ATHLETE_ID !== undefined)
  ) {
    return "managed-by-environment";
  }
  return undefined;
}

export function clearsChatGptProfile(request: ConfigureRuntimeRpcParams, current: Config): boolean {
  return request.llm?.clear_credential === true && current.llm.provider === "openai-codex";
}

export function changesRuntimeConfig(
  request: ConfigureRuntimeRpcParams,
  current: Config,
  currentFreeRoute: boolean,
  candidate: Config,
): boolean {
  return (
    request.llm?.catalog_snapshot !== undefined ||
    clearsChatGptProfile(request, current) ||
    (request.llm !== undefined && (request.llm.free_route === true) !== currentFreeRoute) ||
    !runtimeConfigUnchanged(current, candidate)
  );
}

export function refusalWhileReplying(
  request: ConfigureRuntimeRpcParams,
  current: Config,
  environment: Environment,
  currentFreeRoute: boolean,
): ConfigureRuntimeRpcRefusalReason | undefined {
  if (request.intervals === undefined) return undefined;
  const refusal = runtimeConfigRefusal(request, current, environment);
  if (refusal !== undefined) return refusal;
  if (request.intervals.clear_credential === true && current.intervals.apiKey.length === 0) {
    return "credential-required";
  }
  const candidate = mergedRuntimeConfig(current, request);
  return changesRuntimeConfig(request, current, currentFreeRoute, candidate)
    ? "busy-replying"
    : undefined;
}
