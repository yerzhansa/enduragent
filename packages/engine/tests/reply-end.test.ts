import { afterEach, describe, expect, it, vi } from "vitest";
import { reachedStepLimit, replyEnd, textOfReply } from "../src/reply-end.js";
import {
  livenessFetch,
  withProviderStreamWatch,
  type ProviderStreamWatch,
} from "../src/stream-liveness.js";

const HALF = "Ride easy, and do not";
type Given = Partial<Parameters<typeof replyEnd>[0]>;
const endOf = (given: Given) =>
  replyEnd({
    reason: "stop",
    rawReason: undefined,
    endMark: false,
    text: HALF,
    textBefore: "",
    ...given,
  });

describe("how a reply ended", () => {
  it.each<[string, Given, ReturnType<typeof replyEnd>]>([
    ["the AI says that it is done", {}, "finished"],
    ["a word that nobody knows", { reason: "other", rawReason: "eos" }, "finished"],
    ["no word, but the end mark", { reason: "other", endMark: true }, "finished"],
    ["no word, and the route reports no mark", { reason: "other", endMark: undefined }, "finished"],
    ["no word and no end mark", { reason: "other" }, "cut"],
    ["the limit of the reply", { reason: "length" }, "cut"],
    ["held back", { reason: "content-filter" }, "cut"],
    ["Z.AI lost the stream", { reason: "other", rawReason: "network_error" }, "cut"],
    [
      "DeepSeek ran out of machines",
      { reason: "error", rawReason: "insufficient_system_resource" },
      "cut",
    ],
    ["an error", { reason: "error" }, "failed"],
    ["text and a tool call", { reason: "tool-calls" }, "tool-step"],
    ["done, with no text", { text: " \n" }, "empty"],
    ["the limit, with no text", { reason: "length", text: "" }, "empty"],
    ["cut before any text", { reason: "other", text: "" }, "failed"],
    [
      "cut after the text of an earlier step",
      { reason: "other", text: "", textBefore: HALF },
      "cut",
    ],
  ])("%s", (_what, given, is) => {
    expect(endOf(given)).toBe(is);
  });

  it("the coach runs out of steps only at a limit that it has", () => {
    const asksForTools = { finishReason: "tool-calls", steps: 10 } as const;
    expect(reachedStepLimit(asksForTools, 10)).toBe(true);
    expect(reachedStepLimit({ ...asksForTools, steps: 9 }, 10)).toBe(false);
    expect(reachedStepLimit(asksForTools, Number.POSITIVE_INFINITY)).toBe(false);
    expect(reachedStepLimit({ finishReason: "stop", steps: 10 }, 10)).toBe(false);
  });
});

describe("the text of a reply whose last step is empty", () => {
  const SAID = "Noted, Thursdays stay free.";
  const step = (text: string, ...toolCallIds: readonly string[]) => ({ text, toolCallIds });
  type Reply = Parameters<typeof textOfReply>[0];
  const textOf = (replySteps: Reply["replySteps"], given: Partial<Reply> = {}) =>
    textOfReply(
      { text: "", finishReason: "stop", replySteps, ...given },
      new Set(["saves", "saves too"]),
    );

  it.each<[string, Reply["replySteps"], string]>([
    ["a tool that saved", [step(SAID, "saves"), step("")], SAID],
    ["two tools that saved", [step(SAID, "saves", "saves too"), step(" \n")], SAID],
    [
      "a tool that saved, and another one later",
      [step(SAID, "saves"), step("", "saves too"), step("")],
      SAID,
    ],
    [
      "a tool that saved, after a step that read",
      [step("Let me look.", "reads"), step(SAID, "saves"), step("")],
      SAID,
    ],
    ["a tool that read", [step(SAID, "reads"), step("")], ""],
    ["one tool that saved and one that read", [step(SAID, "saves", "reads"), step("")], ""],
    [
      "a tool that saved, and one that read later",
      [step(SAID, "saves"), step("", "reads"), step("")],
      "",
    ],
    [
      "a tool that read with the call id of an earlier one that saved",
      [step("Noted.", "saves"), step(SAID, "saves"), step("")],
      "",
    ],
    ["no text at all", [step("", "saves"), step("")], ""],
    ["no steps that the route reports", undefined, ""],
  ])("beside %s", (_what, steps, is) => {
    expect(textOf(steps)).toBe(is);
  });

  it("is the text of the last step when it has one", () => {
    expect(textOf([step(SAID, "saves"), step(HALF)], { text: HALF })).toBe(HALF);
  });

  it.each<[string, Partial<Reply>, string]>([
    ["with a word that nobody knows", { finishReason: "other", rawFinishReason: "eos" }, SAID],
    ["with only the end mark", { finishReason: "other", endMark: true }, SAID],
    ["in the middle", { finishReason: "other", endMark: false }, ""],
    ["at the limit of the reply", { finishReason: "length" }, ""],
    ["with an error", { finishReason: "error" }, ""],
    ["with another tool step", { finishReason: "tool-calls" }, ""],
  ])("counts only when the AI ended its turn: %s", (_how, end, is) => {
    expect(textOf([step(SAID, "saves"), step("")], end)).toBe(is);
  });
});

describe("the end mark of a stream", () => {
  afterEach(() => void vi.unstubAllGlobals());

  const read = async (chunks: readonly string[], watch: ProviderStreamWatch) => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", async () => new Response(body));
    await withProviderStreamWatch(watch, async () =>
      (await livenessFetch("https://ai.invalid/v1")).text(),
    );
    return watch.endMark;
  };
  const watch = (): ProviderStreamWatch => ({ alive: () => undefined, endMark: false });

  it.each([
    ["in one piece", ['data: {"text":"a"}\n\ndata: [DONE]\n\n'], true],
    ["in two pieces", ['data: {"text":"a"}\n\nda', "ta: [DO", "NE]\n\n"], true],
    ["with no line end after it", ["data: {}\r\n\r\ndata:[DONE]"], true],
    ["not there", ['data: {"text":"a"}\n\n'], false],
    ["only a word of the coach", ['data: {"text":"\\ndata: [DONE]\\n"}\n\n'], false],
    ["after a long line in two pieces", [`data: ${"a".repeat(90)}`, "data: [DONE]\n\n"], false],
  ])("is read %s", async (_how, chunks, is) => {
    expect(await read(chunks, watch())).toBe(is);
  });

  it("the mark of one step does not count for the next step", async () => {
    const both = watch();
    expect(await read(["data: [DONE]\n\n"], both)).toBe(true);
    expect(await read(["data: {}\n\n"], both)).toBe(false);
  });
});
