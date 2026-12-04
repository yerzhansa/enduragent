import { expect, test } from "@playwright/test";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
} from "../helpers/hidden-chat-app.js";

const TOKEN = "chat-reply-after-error-e2e-0123456789abcdef";
const CHAT_ID = "desktop";
const MESSAGE = "Move my long ride to Sunday";
const PROVIDER_DOWN = "The model provider is having trouble — try again in a few minutes.";
const SAVED_REPLY =
  "I made a change to your calendar, but then ran into a problem finishing my reply. Your change is saved — please open your calendar to confirm it looks right, and tell me if you'd like me to adjust it.";

interface QueueItem {
  readonly queuedMessageId: string;
  readonly messageId: string;
  readonly submissionId: string;
  readonly text: string;
  readonly kind: "ordinary";
  readonly attachmentIds: readonly string[];
  readonly restored: false;
}

function createCoach() {
  let revision = 0;
  let items: QueueItem[] = [];
  let turns = 0;
  const snapshot = () => ({
    schemaVersion: 1 as const,
    revision,
    items: items.map((item, position) => ({ ...item, position })),
  });

  return {
    onRequest(value: unknown): readonly string[] {
      const request = value as ChatRpcRequest;
      switch (request.method) {
        case "getChatQueue":
          return rpcReply(snapshot());
        case "enqueueChatMessage": {
          const params = request.params as { submissionId: string; text: string };
          if (!items.some((item) => item.submissionId === params.submissionId)) {
            revision += 1;
            items.push({
              queuedMessageId: `queued-${revision}`,
              messageId: `message-${revision}`,
              submissionId: params.submissionId,
              text: params.text,
              kind: "ordinary",
              attachmentIds: [],
              restored: false,
            });
          }
          return rpcReply(snapshot());
        }
        case "hasSession":
          return rpcReply({ hasSession: turns > 0 });
        default:
          return chatRpcDefault(request);
      }
    },
    async onStreamRequest(value: unknown, emitFrame: (frame: string) => void): Promise<string> {
      const request = value as ChatRpcRequest;
      if (request.method !== "resumeChatQueue") {
        throw new Error(`Coach did not expect ${request.method}`);
      }
      if (items.length === 0) return JSON.stringify({ snapshot: snapshot() });
      turns += 1;
      const turnId = `turn-${turns}`;
      emitFrame(JSON.stringify({ type: "turn-start", turnId, chatId: CHAT_ID }));
      emitFrame(
        JSON.stringify({
          type: "error",
          turnId,
          chatId: CHAT_ID,
          error_class: "unknown",
          kind: "provider-down",
          athleteMessage: PROVIDER_DOWN,
          message: { key: "coach.error.providerDown" },
          overflowAttempts: 0,
          timeoutAttempts: 0,
          rateLimitAttempts: 0,
          duration_ms: 1,
          compactions: 0,
        }),
      );
      emitFrame(JSON.stringify({ type: "final-text", turnId, text: SAVED_REPLY }));
      items = [];
      revision += 1;
      return JSON.stringify({ snapshot: snapshot(), response: { text: SAVED_REPLY } });
    },
  };
}

test("a reply that arrives after an error shows no red alert beside it", async ({
  playwright,
}, testInfo) => {
  const app = await openHiddenChatApp({
    playwright,
    testInfo,
    script: createCoach(),
    token: TOKEN,
  });
  try {
    const { page } = app;
    const transcript = page.getByRole("log", { name: "Coach conversation" });

    await page.getByRole("combobox", { name: "Message your coach" }).fill(MESSAGE);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(transcript.getByText(SAVED_REPLY, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop responding" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: testInfo.outputPath("reply.png") });

    await expect(
      page.getByRole("alert"),
      "A red error alert stays beside a coach reply that arrived fine",
    ).toHaveCount(0, { timeout: 3_000 });
    await expect(page.getByText(PROVIDER_DOWN)).toHaveCount(0);
    await expect(transcript.getByText(MESSAGE, { exact: true })).toBeVisible();
  } finally {
    await app.close();
  }
});
