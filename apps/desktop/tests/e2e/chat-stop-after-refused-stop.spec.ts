import { expect, test } from "@playwright/test";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
} from "../helpers/hidden-chat-app.js";

const TOKEN = "chat-stop-after-refused-stop-e2e-0123456789";
const CHAT_ID = "desktop";
const MESSAGE = "Explain why this week has two rest days";
const PARTIAL_REPLY = "Two rest days give your legs time to absorb last week's long ride";
const STOPPED_COPY = "Response stopped. Your partial response is preserved.";

interface QueueItem {
  readonly queuedMessageId: string;
  readonly messageId: string;
  readonly submissionId: string;
  readonly text: string;
  readonly kind: "ordinary";
  readonly attachmentIds: readonly string[];
  readonly restored: false;
}

interface QueueClaim {
  readonly claimId: string;
  readonly queuedMessageIds: readonly string[];
  readonly turnId: string;
  status: "claimed" | "retry-required";
}

function createCoach(stopAnswers: readonly boolean[]) {
  let revision = 0;
  let items: QueueItem[] = [];
  let claim: QueueClaim | undefined;
  let turns = 0;
  let stop!: () => void;
  const stopped = new Promise<void>((resolve) => {
    stop = resolve;
  });
  const stopRequests: unknown[] = [];
  const snapshot = () => ({
    schemaVersion: 1 as const,
    revision,
    items: items.map((item, position) => ({ ...item, position })),
    ...(claim?.status === "retry-required"
      ? {
          retryRequired: {
            claimId: claim.claimId,
            queuedMessageIds: claim.queuedMessageIds,
            turnId: claim.turnId,
            status: "retry-required" as const,
          },
        }
      : {}),
  });

  return {
    stopRequests,
    release: () => stop(),
    script: {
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
          case "stopChat": {
            stopRequests.push(request.params);
            const accepted = stopAnswers[stopRequests.length - 1] ?? false;
            if (accepted) stop();
            return rpcReply({ stopped: accepted });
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
        if (claim !== undefined || items.length === 0) {
          return JSON.stringify({ snapshot: snapshot() });
        }
        turns += 1;
        const turnId = `turn-${turns}`;
        revision += 1;
        claim = {
          claimId: `claim-${turns}`,
          queuedMessageIds: items.map((item) => item.queuedMessageId),
          turnId,
          status: "claimed",
        };
        emitFrame(JSON.stringify({ type: "turn-start", turnId, chatId: CHAT_ID }));
        emitFrame(JSON.stringify({ type: "text_delta", turnId, delta: PARTIAL_REPLY }));
        await stopped;
        emitFrame(
          JSON.stringify({ type: "interrupted", turnId, chatId: CHAT_ID, text: PARTIAL_REPLY }),
        );
        claim.status = "retry-required";
        revision += 1;
        return JSON.stringify({ snapshot: snapshot(), response: { text: PARTIAL_REPLY } });
      },
    },
  };
}

test("a second Stop press stops the reply after the coach refused the first", async ({
  playwright,
}, testInfo) => {
  const coach = createCoach([false, true]);
  const app = await openHiddenChatApp({ playwright, testInfo, script: coach.script, token: TOKEN });
  try {
    const { page } = app;
    const stop = page.getByRole("button", { name: "Stop responding" });
    const notice = page.locator(".chat-notice");

    await page.getByRole("combobox", { name: "Message your coach" }).fill(MESSAGE);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText(PARTIAL_REPLY, { exact: true })).toBeVisible();

    await stop.click();
    await expect.poll(() => coach.stopRequests.length).toBe(1);
    await page.waitForTimeout(500);
    await expect(stop, "Stop leaves the screen after the coach refused it").toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath("refused.png") });

    await stop.click();
    await expect(
      notice.getByText(STOPPED_COPY),
      "The athlete presses Stop a second time and the reply keeps going",
    ).toBeVisible({ timeout: 5_000 });
    expect(coach.stopRequests).toHaveLength(2);
    await expect(stop).toHaveCount(0);
    await expect(page.getByText(PARTIAL_REPLY, { exact: true })).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: testInfo.outputPath("stopped.png") });
  } finally {
    coach.release();
    await app.close();
  }
});

test("Stop stops the reply when the coach accepts the first press", async ({
  playwright,
}, testInfo) => {
  const coach = createCoach([true]);
  const app = await openHiddenChatApp({ playwright, testInfo, script: coach.script, token: TOKEN });
  try {
    const { page } = app;

    await page.getByRole("combobox", { name: "Message your coach" }).fill(MESSAGE);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByText(PARTIAL_REPLY, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Stop responding" }).click();

    await expect(page.locator(".chat-notice").getByText(STOPPED_COPY)).toBeVisible();
    expect(coach.stopRequests).toHaveLength(1);
    await page.waitForTimeout(600);
    await page.screenshot({ path: testInfo.outputPath("stopped.png") });
  } finally {
    coach.release();
    await app.close();
  }
});
