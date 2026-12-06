import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { withToolResultsAdjacent } from "../src/agent/tool-result-order.js";
import { assertProvidersAccept } from "./helpers/provider-converters.js";

const ASKED: ModelMessage = { role: "user", content: "Should I ride tomorrow?" };
const CARD: ModelMessage = { role: "user", content: "[Card 2 Mar 07:01] A morning check." };
const RECEIPT: ModelMessage = {
  role: "user",
  content: "[Card answered 2 Mar 07:02] Ride as planned.",
};
const REPLY: ModelMessage = { role: "assistant", content: "Recover tomorrow, then train." };

function call(id: string): ModelMessage {
  return {
    role: "assistant",
    content: [{ type: "tool-call", toolCallId: id, toolName: "request_user_decision", input: {} }],
  };
}

function result(id: string): ModelMessage {
  return {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: id,
        toolName: "request_user_decision",
        output: { type: "json", value: { status: "skipped" } },
      },
    ],
  };
}

describe("withToolResultsAdjacent", () => {
  it("moves lines posted inside a tool call to just after its result", async () => {
    const stored = [ASKED, call("d1"), CARD, RECEIPT, result("d1"), REPLY];
    await expect(assertProvidersAccept("Coach.", stored)).rejects.toThrow(
      "Tool result is missing for tool call d1",
    );

    const sent = withToolResultsAdjacent(stored);

    expect(sent).toEqual([ASKED, call("d1"), result("d1"), CARD, RECEIPT, REPLY]);
    await assertProvidersAccept("Coach.", sent);
  });

  it("leaves every other sequence as it is", () => {
    const valid = [ASKED, call("d1"), result("d1"), CARD, REPLY];
    const noResult = [ASKED, call("d1"), CARD, REPLY, ASKED, call("d2"), result("d2")];

    expect(withToolResultsAdjacent(valid)).toEqual(valid);
    expect(withToolResultsAdjacent(noResult)).toEqual(noResult);
  });
});
