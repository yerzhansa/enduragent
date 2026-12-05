import { tool, zodSchema } from "ai";
import { z } from "zod";
import type { ConversationSearchPort } from "../host-ports.js";
import { isRealDateKey } from "../sport/date-keys.js";
import { DATE_KEY_RE } from "../sport/date-schema.js";
import { getTurnContext } from "./turn-context.js";

export const CONVERSATION_SEARCH_TOOL_NAME = "conversation_search";
export const CONVERSATION_SEARCH_MAX_SNIPPETS = 8;

const ConversationSearchInputSchema = z
  .object({
    query: z
      .string()
      .min(1)
      .max(200)
      .describe(
        "One to three distinctive words. Every word must appear; each matches word starts.",
      ),
    from: z
      .string()
      .regex(DATE_KEY_RE)
      .optional()
      .describe("First athlete-local day to search, YYYY-MM-DD"),
    to: z
      .string()
      .regex(DATE_KEY_RE)
      .optional()
      .describe("Last athlete-local day to search, YYYY-MM-DD"),
  })
  .strict();
type ConversationSearchInput = z.infer<typeof ConversationSearchInputSchema>;

export function createConversationSearchTool(input: {
  readonly conversation: ConversationSearchPort;
}) {
  return tool({
    description:
      "Search everything the athlete and you said earlier in this desktop conversation, including messages no longer in view. Returns up to 8 snippets, newest first, each with its athlete-local day and who said it, and more: true when older matches were left out. Narrow with from and to, or try fewer or different words, before saying something was never discussed. After status unavailable, rely on memory_query.",
    inputSchema: zodSchema(ConversationSearchInputSchema),
    execute: async (request: ConversationSearchInput, options: unknown) => {
      if (getTurnContext(options)?.chatId !== "desktop") return { status: "unavailable" as const };
      const days = [request.from, request.to].filter((day) => day !== undefined);
      if (!days.every(isRealDateKey) || (request.from ?? "") > (request.to ?? "9999-12-31")) {
        return { status: "invalid-range" as const };
      }
      const found = await input.conversation.search({
        ...request,
        limit: CONVERSATION_SEARCH_MAX_SNIPPETS,
      });
      return {
        status: "results" as const,
        snippets: found.snippets.slice(0, CONVERSATION_SEARCH_MAX_SNIPPETS).map((snippet) => ({
          day: snippet.localDay,
          speaker: snippet.speaker,
          text: snippet.text,
        })),
        more: found.more || found.snippets.length > CONVERSATION_SEARCH_MAX_SNIPPETS,
      };
    },
  });
}
