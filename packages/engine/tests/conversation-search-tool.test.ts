import { describe, expect, it, vi } from "vitest";
import type { Tool } from "ai";
import { assembleCoachToolSets, toolSetForChat } from "../src/agent/coach-tool-sets.js";
import {
  CONVERSATION_SEARCH_TOOL_NAME,
  createConversationSearchTool,
} from "../src/agent/conversation-search-tool.js";
import { staticRuleBlocks } from "../src/agent/system-prompt.js";
import { createTurnContext } from "../src/agent/turn-context.js";
import type { ConversationSearchPort, ConversationSearchSnippet } from "../src/host-ports.js";

const snippet = (index: number): ConversationSearchSnippet => ({
  localDay: `1998-03-${String(index + 1).padStart(2, "0")}`,
  speaker: index % 2 === 0 ? "athlete" : "coach",
  text: `knee note ${index}`,
});

function searchPort(snippets: ConversationSearchSnippet[], more = false) {
  const search = vi.fn<ConversationSearchPort["search"]>(async () => ({ snippets, more }));
  return { search };
}

async function run(port: ConversationSearchPort, input: unknown, chatId = "desktop") {
  const tool = createConversationSearchTool({ conversation: port });
  const context = createTurnContext({
    language: { language: "en", source: "default", locale: "en-GB" },
    resolvedCs: null,
    chatId,
    turnId: "turn-1",
  });
  return (tool.execute as (input: unknown, options: unknown) => Promise<unknown>)(input, {
    experimental_context: context,
  });
}

describe("conversation_search tool", () => {
  it("returns at most eight snippets with their day and speaker, and says when more exist", async () => {
    const port = searchPort(
      Array.from({ length: 8 }, (_, index) => snippet(index)),
      true,
    );
    const result = await run(port, { query: "knee", from: "1998-03-01", to: "1998-03-31" });
    expect(port.search).toHaveBeenCalledWith({
      query: "knee",
      from: "1998-03-01",
      to: "1998-03-31",
      limit: 8,
    });
    expect(result).toEqual({
      status: "results",
      snippets: Array.from({ length: 8 }, (_, index) => ({
        day: snippet(index).localDay,
        speaker: snippet(index).speaker,
        text: snippet(index).text,
      })),
      more: true,
    });
  });

  it("answers only the desktop conversation", async () => {
    const port = searchPort([snippet(0)]);
    for (const chatId of ["telegram:1", "cli", "plan:1"]) {
      expect(await run(port, { query: "knee" }, chatId)).toEqual({ status: "unavailable" });
    }
    expect(port.search).not.toHaveBeenCalled();
  });

  it("refuses impossible days and reversed ranges without searching", async () => {
    const port = searchPort([snippet(0)]);
    expect(await run(port, { query: "knee", from: "1998-02-30" })).toEqual({
      status: "invalid-range",
    });
    expect(await run(port, { query: "knee", from: "1998-03-10", to: "1998-03-01" })).toEqual({
      status: "invalid-range",
    });
    expect(port.search).not.toHaveBeenCalled();
  });

  it("joins the chat tools only when the host can search, and never the Plan creation tools", () => {
    const readTool = vi.fn((_name: string, tool: Tool) => tool);
    const without = assembleCoachToolSets({
      sportTools: {},
      decisionTool: undefined,
      planReferenceTool: undefined,
      readTool,
    });
    expect(CONVERSATION_SEARCH_TOOL_NAME in without.chat).toBe(false);
    const sets = assembleCoachToolSets({
      sportTools: {},
      decisionTool: undefined,
      planReferenceTool: undefined,
      conversationSearch: searchPort([]),
      readTool,
    });
    expect(CONVERSATION_SEARCH_TOOL_NAME in toolSetForChat(sets, "desktop")).toBe(true);
    expect(CONVERSATION_SEARCH_TOOL_NAME in toolSetForChat(sets, "plan:1")).toBe(false);
    expect(readTool).toHaveBeenCalledWith(CONVERSATION_SEARCH_TOOL_NAME, expect.anything());
  });

  it("tells the coach to search the conversation before saying something was never said", () => {
    const recall = staticRuleBlocks().find((block) =>
      block.startsWith("# Recall Before Answering"),
    );
    expect(recall).toContain("call conversation_search with a few distinctive words FIRST");
    expect(recall).toContain("until conversation_search has come back empty");
  });
});
