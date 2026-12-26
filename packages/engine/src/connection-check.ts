import type { EngineHostPorts, FailureReason } from "./host-ports.js";
import { LLM, usesKeylessTransport } from "./llm.js";

export type ConnectionCheckResult = "works" | FailureReason;
export type ConnectionCheck = (signal?: AbortSignal) => Promise<ConnectionCheckResult>;

const CONNECTION_CHECK_PROMPT = "Reply with OK.";
const CONNECTION_CHECK_MAX_OUTPUT_TOKENS = 16;
const CONNECTION_CHECK_DEADLINE_MS = 20_000;
const SIGN_IN_ROUTE_DEADLINE_MS = 45_000;

export function createConnectionCheck(ports: EngineHostPorts): ConnectionCheck {
  const profile = ports.config.models.chat;
  const model = new LLM(ports.config, ports, profile);
  return async (signal) => {
    try {
      await model.generate({
        prompt: CONNECTION_CHECK_PROMPT,
        caller: "connection-check",
        maxSteps: 1,
        maxOutputTokens: CONNECTION_CHECK_MAX_OUTPUT_TOKENS,
        deadlineMs: usesKeylessTransport(profile.provider)
          ? SIGN_IN_ROUTE_DEADLINE_MS
          : CONNECTION_CHECK_DEADLINE_MS,
        signal,
      });
      return "works";
    } catch (error) {
      if (signal?.aborted === true) throw error;
      return ports.classifyFailure(error, profile.provider);
    }
  };
}
