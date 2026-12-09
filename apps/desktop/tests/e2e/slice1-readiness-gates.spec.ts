import { expect, test } from "@playwright/test";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
} from "../helpers/hidden-chat-app.js";

const TOKEN = "slice1-readiness-gates-e2e-0123456789abcdef";
const CHAT_ID = "desktop";
const RECOVERY_TEXT = "Check Tuesday intervals before race week.";
const REMOVABLE_TEXT = "Actually skip this follow-up question.";
const NO_AI_RUNTIME_CONFIG = {
  schemaVersion: 3,
  llm: { provider: "deepseek", model: "deepseek-v4-flash", credential_configured: false },
  intervals: {
    athlete_id: "0",
    credential_configured: true,
    managedByEnvironment: { athleteId: false },
  },
  session: {
    historyTokenBudgetRatio: 0.3,
    idleMinutes: 0,
    dailyResetHour: 4,
    resetArchiveRetentionDays: 0,
    timezone: "UTC",
    managedByEnvironment: {
      historyTokenBudgetRatio: false,
      idleMinutes: false,
      dailyResetHour: false,
      resetArchiveRetentionDays: false,
      timezone: false,
    },
  },
} as const;

function createNoAiRecoveryScript() {
  let revision = 3;
  let removed = false;
  const retryAttempts: string[] = [];
  const snapshot = () => ({
    schemaVersion: 1 as const,
    revision,
    items: [
      {
        queuedMessageId: "queued-retry-1",
        messageId: "msg-retry-1",
        submissionId: "sub-retry-1",
        text: RECOVERY_TEXT,
        kind: "ordinary" as const,
        attachmentIds: [],
        position: 0,
        restored: true,
      },
      ...(removed
        ? []
        : [
            {
              queuedMessageId: "queued-remove-2",
              messageId: "msg-remove-2",
              submissionId: "sub-remove-2",
              text: REMOVABLE_TEXT,
              kind: "ordinary" as const,
              attachmentIds: [],
              position: 1,
              restored: true,
            },
          ]),
    ],
    retryRequired: {
      claimId: "claim-recovery-1",
      queuedMessageIds: ["queued-retry-1"],
      turnId: "turn-interrupted-1",
      status: "retry-required" as const,
    },
  });

  return {
    retryAttempts,
    script: {
      onRequest(value: unknown): readonly string[] {
        const request = value as ChatRpcRequest;
        switch (request.method) {
          case "getRuntimeConfig":
            return rpcReply(NO_AI_RUNTIME_CONFIG);
          case "getChatQueue":
            return rpcReply(snapshot());
          case "removeQueuedChatMessage":
            removed = true;
            revision += 1;
            return rpcReply(snapshot());
          default:
            return chatRpcDefault(request);
        }
      },
      async onStreamRequest(value: unknown): Promise<string> {
        const request = value as ChatRpcRequest;
        retryAttempts.push(request.method);
        return JSON.stringify({ snapshot: snapshot() });
      },
    },
  };
}

function createNoAiDecisionScript() {
  const answerAttempts: string[] = [];
  let decision: Record<string, unknown> = {
    decisionId: "decision-no-ai-1",
    chatId: CHAT_ID,
    messageId: "msg-decision-1",
    question: "Choose tomorrow’s priority.",
    status: "unanswered",
    options: [
      {
        id: "recovery",
        label: "Prioritize recovery",
        description: "Choose an easy day.",
        recommended: true,
        consequence: "Tomorrow becomes a recovery day.",
      },
      {
        id: "tempo",
        label: "Keep tempo",
        description: "Keep the planned workout.",
        recommended: false,
        consequence: "Tomorrow keeps tempo.",
      },
    ],
  };

  return {
    answerAttempts,
    script: {
      onRequest(value: unknown): readonly string[] {
        const request = value as ChatRpcRequest;
        switch (request.method) {
          case "getRuntimeConfig":
            return rpcReply(NO_AI_RUNTIME_CONFIG);
          case "getCoachDecision":
            return rpcReply({ decision });
          case "skipCoachDecision":
            decision = { ...decision, status: "skipped" };
            return rpcReply({ decision });
          default:
            return chatRpcDefault(request);
        }
      },
      async onStreamRequest(value: unknown): Promise<string> {
        const request = value as ChatRpcRequest;
        answerAttempts.push(request.method);
        throw new Error(`No AI connected for ${request.method}`);
      },
    },
  };
}

test.describe("Slice 1 readiness gates without AI", () => {
  test("disables Retry message while Remove still clears a queued message with no AI connected", async ({
    playwright,
  }, testInfo) => {
    const backend = createNoAiRecoveryScript();
    const app = await openHiddenChatApp({
      playwright,
      testInfo,
      script: backend.script,
      token: TOKEN,
    });
    try {
      const { page } = app;
      const tray = page.getByRole("region", { name: /^Queued messages, /u });
      await expect(tray, "queued message is visible in tray").toContainText(REMOVABLE_TEXT);
      const noticeRetry = page.locator(".chat-retry");
      const noticeDiscard = page.locator(".chat-discard");
      await page.screenshot({ path: testInfo.outputPath("before-remove.png") });

      await expect(
        noticeRetry,
        "Notice Retry message button must be disabled when no AI is connected",
      ).toBeDisabled({ timeout: 2_000 });
      await expect(
        noticeDiscard,
        "Discard button must stay enabled when no AI is connected",
      ).toBeEnabled({ timeout: 2_000 });

      const remove = tray.getByRole("button", { name: "Remove queued message 1" });
      await expect(remove, "Remove must stay enabled when no AI is connected").toBeEnabled({
        timeout: 2_000,
      });
      await remove.click();
      await expect(tray, "removing the queued message clears the tray").toHaveCount(0);
      expect(backend.retryAttempts, "no retry RPC fires without AI").toEqual([]);
      await page.screenshot({ path: testInfo.outputPath("after-remove.png") });
    } finally {
      await app.close();
    }
  });

  test("disables Coach decision answer options while Skip still works with no AI connected", async ({
    playwright,
  }, testInfo) => {
    const backend = createNoAiDecisionScript();
    const app = await openHiddenChatApp({
      playwright,
      testInfo,
      script: backend.script,
      token: TOKEN,
    });
    try {
      const { page } = app;
      const option = page.getByRole("button", { name: /Prioritize recovery/u });
      await expect(option, "Coach decision card is visible").toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("decision-no-ai.png") });

      await expect(
        option,
        "Decision answer options must be disabled when no AI is connected",
      ).toBeDisabled({ timeout: 2_000 });
      await expect(
        page.getByRole("button", { name: /Something else/u }),
        "Custom decision trigger must be disabled when no AI is connected",
      ).toBeDisabled({ timeout: 2_000 });

      const skip = page.getByRole("button", { name: "Skip question" });
      await expect(skip, "Skip question stays enabled without AI").toBeEnabled();
      await skip.click();
      await expect(option, "skipping closes the unanswered decision card").toHaveCount(0);
      expect(backend.answerAttempts, "no answer continuation RPC fires without AI").toEqual([]);
      await page.screenshot({ path: testInfo.outputPath("decision-skipped.png") });
    } finally {
      await app.close();
    }
  });
});
