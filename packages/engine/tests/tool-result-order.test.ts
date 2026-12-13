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

function result(id: string, status = "skipped"): ModelMessage {
  return {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: id,
        toolName: "request_user_decision",
        output: { type: "json", value: { status } },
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

  it("leaves a valid sequence as it is", () => {
    const valid = [ASKED, call("d1"), result("d1"), CARD, REPLY];
    expect(withToolResultsAdjacent(valid)).toEqual(valid);
  });

  it("gives a question that is still open a result, so the messages after it can go", async () => {
    const stored = [ASKED, call("d1"), ASKED, REPLY, ASKED];
    await expect(assertProvidersAccept("Coach.", stored)).rejects.toThrow();
    const sent = withToolResultsAdjacent(stored);
    expect(sent).toEqual([ASKED, call("d1"), result("d1", "presented"), ASKED, REPLY, ASKED]);
    await assertProvidersAccept("Coach.", sent);
  });

  it("puts an answer that came after other replies next to its question, and the last one counts", async () => {
    const answers = [result("d1", "answered"), result("d1", "skipped")];
    const sent = withToolResultsAdjacent([call("d1"), ASKED, REPLY, ...answers, ASKED]);
    expect(sent).toEqual([call("d1"), result("d1", "skipped"), ASKED, REPLY, ASKED]);
    await assertProvidersAccept("Coach.", [ASKED, ...sent]);
  });

  it("drops an answer whose question is no longer in the messages", () => {
    expect(withToolResultsAdjacent([result("d1"), ASKED])).toEqual([ASKED]);
  });
});
