import type { ModelMessage, ToolResultPart } from "ai";
import { describe, expect, it } from "vitest";
import { markNewestMessage } from "../src/cache-markers.js";

const MARK = { cacheControl: { type: "ephemeral" } };

function result(id: string, providerOptions?: ToolResultPart["providerOptions"]): ToolResultPart {
  return {
    type: "tool-result",
    toolCallId: id,
    toolName: "read_day",
    output: { type: "text", value: id },
    ...(providerOptions === undefined ? {} : { providerOptions }),
  };
}

describe("markNewestMessage", () => {
  it("returns an empty list unchanged", () => {
    expect(markNewestMessage([], "anthropic")).toEqual([]);
  });

  it.each(["anthropic", "openrouter"] as const)(
    "strips older markers, keeps other options and marks only the last tool result (%s)",
    (key) => {
      const messages: ModelMessage[] = [
        { role: "user", content: "How did my week go?", providerOptions: { [key]: MARK } },
        {
          role: "tool",
          content: [result("a", { [key]: { ...MARK, keep: true } })],
        },
        {
          role: "tool",
          content: [result("b"), result("c")],
          providerOptions: { other: { flag: 1 } },
        },
      ];

      expect(markNewestMessage(messages, key)).toEqual([
        { role: "user", content: "How did my week go?" },
        { role: "tool", content: [result("a", { [key]: { keep: true } })] },
        {
          role: "tool",
          content: [result("b"), result("c", { [key]: MARK })],
          providerOptions: { other: { flag: 1 } },
        },
      ]);
    },
  );

  it("falls back to a message marker on a tool message with no results", () => {
    const messages: ModelMessage[] = [
      {
        role: "tool",
        content: [{ type: "tool-approval-response", approvalId: "x", approved: true }],
      },
    ];

    expect(markNewestMessage(messages, "anthropic")[0]?.providerOptions).toEqual({
      anthropic: MARK,
    });
  });
});
