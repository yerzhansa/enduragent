import type { EngineHostPorts, FailureReason } from "./host-ports.js";
import { LLM, usesKeylessTransport } from "./llm.js";

export type ConnectionCheckResult = "works" | FailureReason;
export type ConnectionCheck = (signal?: AbortSignal) => Promise<ConnectionCheckResult>;
export type ReplyCheck = (question: string, signal?: AbortSignal) => Promise<string>;

const CONNECTION_CHECK_PROMPT = "Reply with OK.";
const CONNECTION_CHECK_MAX_OUTPUT_TOKENS = 16;
const CONNECTION_CHECK_DEADLINE_MS = 20_000;
const SIGN_IN_ROUTE_DEADLINE_MS = 45_000;

export function createReplyCheck(ports: EngineHostPorts): ReplyCheck {
  const profile = ports.config.models.chat;
  const model = new LLM(ports.config, ports, profile);
  return async (question, signal) => {
    const result = await model.generate({
      prompt: question,
      caller: "connection-check",
      maxSteps: 1,
      maxOutputTokens: CONNECTION_CHECK_MAX_OUTPUT_TOKENS,
      deadlineMs: usesKeylessTransport(profile.provider)
        ? SIGN_IN_ROUTE_DEADLINE_MS
        : CONNECTION_CHECK_DEADLINE_MS,
      signal,
    });
    return result.text;
  };
}

export function createConnectionCheck(ports: EngineHostPorts): ConnectionCheck {
  const provider = ports.config.models.chat.provider;
  const reply = createReplyCheck(ports);
  return async (signal) => {
    try {
      await reply(CONNECTION_CHECK_PROMPT, signal);
      return "works";
    } catch (error) {
      if (signal?.aborted === true) throw error;
      return ports.classifyFailure(error, provider);
    }
  };
}
