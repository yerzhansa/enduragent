import type {
  LanguageModelV3,
  LanguageModelV3FinishReason,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider";
import { wrapLanguageModel, type LanguageModel } from "ai";
import { streamBroke } from "./reply-end.js";
import { providerStreamWatch, type ProviderStreamWatch } from "./stream-liveness.js";

const NO_REASON: LanguageModelV3FinishReason = { unified: "other", raw: undefined };
const NAMES_NO_REASON_WHEN_DONE = "openai";

function saysThatNoReasonCame(error: unknown): boolean {
  return error instanceof Error && error.message.includes("ended without a finish reason");
}

function onlyWholeSteps(
  provider: string,
  watch: Readonly<ProviderStreamWatch> | undefined,
  stop: AbortSignal | undefined,
): TransformStream<LanguageModelV3StreamPart, LanguageModelV3StreamPart> {
  const heldCalls: LanguageModelV3StreamPart[] = [];
  let noReasonCame = false;
  const givenReason = (given: LanguageModelV3FinishReason): LanguageModelV3FinishReason => {
    const isGuess =
      provider !== NAMES_NO_REASON_WHEN_DONE &&
      given.unified === "tool-calls" &&
      given.raw === undefined;
    return noReasonCame || isGuess ? NO_REASON : given;
  };
  return new TransformStream({
    transform(part, controller) {
      if (part.type === "tool-call" && part.providerExecuted !== true) {
        heldCalls.push(part);
        return;
      }
      if (part.type === "error" && saysThatNoReasonCame(part.error)) {
        noReasonCame = true;
        return;
      }
      if (part.type !== "finish") {
        controller.enqueue(part);
        return;
      }
      const finishReason = givenReason(part.finishReason);
      const { unified: reason, raw: rawReason } = finishReason;
      const reachedItsEnd =
        reason !== "error" && !streamBroke({ reason, rawReason, endMark: watch?.endMark });
      if (reachedItsEnd && stop?.aborted !== true)
        for (const call of heldCalls) controller.enqueue(call);
      controller.enqueue({ ...part, finishReason });
    },
  });
}

export function runsOnlyWholeSteps(model: LanguageModel, provider: string): LanguageModel {
  return wrapLanguageModel({
    model: model as LanguageModelV3,
    middleware: {
      specificationVersion: "v3",
      async wrapStream({ doStream, params }) {
        const watch = providerStreamWatch();
        const { stream, ...rest } = await doStream();
        const wholeSteps = onlyWholeSteps(provider, watch, params.abortSignal);
        return { ...rest, stream: stream.pipeThrough(wholeSteps) };
      },
    },
  });
}
