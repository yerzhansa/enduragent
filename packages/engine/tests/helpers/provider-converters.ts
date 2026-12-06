import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { generateText, type ModelMessage } from "ai";

export async function assertProvidersAccept(
  system: string | undefined,
  messages: readonly ModelMessage[],
): Promise<void> {
  let sent = false;
  const fetch: typeof globalThis.fetch = async () => {
    sent = true;
    throw new Error("stopped at the network");
  };
  const providers = [
    createAnthropic({ apiKey: "test-key", fetch })("claude-sonnet-4-6"),
    createOpenAI({ apiKey: "test-key", fetch }).chat("gpt-5.4"),
  ];
  for (const model of providers) {
    sent = false;
    try {
      await generateText({ model, system, messages: [...messages], maxRetries: 0 });
    } catch (error) {
      if (!sent) throw error;
    }
  }
}
