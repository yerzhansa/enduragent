import {
  resolveRuntimeConfig,
  type ClaudeCliRuntimeConfigPatch,
  type CodexAgentRuntimeConfigPatch,
  type Config,
  type RuntimeConfigPatch,
} from "@enduragent/core";
import type { ConfigureRuntimeRpcParams } from "@enduragent/coach-contract";

function claudeCliPatch(
  block: NonNullable<NonNullable<ConfigureRuntimeRpcParams["llm"]>["claude_cli"]>,
): ClaudeCliRuntimeConfigPatch {
  return {
    ...(block.enabled === undefined ? {} : { enabled: block.enabled }),
    ...(block.binary_path === undefined ? {} : { binaryPath: block.binary_path }),
    ...(block.config_dir === undefined ? {} : { configDir: block.config_dir }),
    ...(block.billing === undefined ? {} : { billing: block.billing }),
  };
}

function codexAgentPatch(
  block: NonNullable<NonNullable<ConfigureRuntimeRpcParams["llm"]>["codex_agent"]>,
): CodexAgentRuntimeConfigPatch {
  return {
    ...(block.enabled === undefined ? {} : { enabled: block.enabled }),
    ...(block.binary_path === undefined ? {} : { binaryPath: block.binary_path }),
    ...(block.reasoning_effort === undefined ? {} : { reasoningEffort: block.reasoning_effort }),
  };
}

function runtimePatch(request: ConfigureRuntimeRpcParams, config: Config): RuntimeConfigPatch {
  return {
    ...(request.llm === undefined
      ? {}
      : {
          llm: {
            provider: request.llm.provider,
            model: request.llm.model,
            apiKey:
              request.llm.clear_credential === true && config.llm.provider !== "openai-codex"
                ? ""
                : request.llm.api_key,
            baseUrl: request.llm.base_url,
            flushModel: request.llm.flush_model,
            compactModel: request.llm.compact_model,
            ...(request.llm.claude_cli === undefined
              ? {}
              : { claudeCli: claudeCliPatch(request.llm.claude_cli) }),
            ...(request.llm.codex_agent === undefined
              ? {}
              : { codexAgent: codexAgentPatch(request.llm.codex_agent) }),
          },
        }),
    ...(request.intervals === undefined
      ? {}
      : {
          intervals: {
            apiKey: request.intervals.clear_credential === true ? "" : request.intervals.api_key,
            athleteId: request.intervals.athlete_id,
          },
        }),
    ...(request.session === undefined ? {} : { session: { ...request.session } }),
  };
}

export function mergedRuntimeConfig(config: Config, request: ConfigureRuntimeRpcParams): Config {
  return { ...config, ...resolveRuntimeConfig(runtimePatch(request, config), config) };
}
