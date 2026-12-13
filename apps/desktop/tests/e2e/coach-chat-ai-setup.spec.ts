import { expect } from "@playwright/test";
import { coachSetupCard, type ApiKeyEntry } from "../helpers/coach-setup.js";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";

const DEEPSEEK = {
  provider: "DeepSeek",
  slot: "deepseek",
  key: `sk-${"0".repeat(32)}`,
} as const satisfies ApiKeyEntry;
const ASK = "How should I train this week?";
const ANSWER = "Two easy rides and one long one.";

const test = realCoachAppTest({ timezone: "UTC", newChat: true, reply: () => ANSWER });

test("messages wait with no AI and go when one is connected on the setup card", async ({
  app,
}, testInfo) => {
  const { page } = app;
  const chat = newChatPage(page);
  await expect(coachSetupCard(page)).toBeVisible({ timeout: 45_000 });
  await chat.say(ASK);
  await expect(page.getByRole("region", { name: "Choose an AI to get a reply" })).toContainText(
    "Choose an AI to get my reply.",
  );
  await expect(chat.log).toContainText("Not sent yet");
  expect(app.provider.requests).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("waiting-for-ai.png") });

  const reply = page.locator('[data-coach-card="ai-needed"]');
  await reply.getByRole("button", { name: "More options", exact: true }).click();
  await reply.getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = reply.locator('[data-setup-panel="api-key"]');
  await panel.locator("#onboarding-llm-provider-reply").click();
  await page.getByRole("option", { name: DEEPSEEK.provider, exact: true }).click();
  await panel.locator(`#credential-${DEEPSEEK.slot}-reply`).fill(DEEPSEEK.key);
  await panel.locator("button", { hasText: /^Save$/u }).click();
  await expect(chat.coachMessages).toContainText(ANSWER, { timeout: 30_000 });
  await expect(chat.athleteMessages).toContainText(ASK);
  expect(app.provider.requests.filter(({ body }) => body.includes(ASK)).length).toBe(1);
  await expect(page.getByRole("region", { name: "Choose an AI to get a reply" })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("answered.png") });
});

test("the key is fixed and the waiting message goes by itself", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed({
    sending: { kind: "ai-refused", failure: "auth", provider: "deepseek" },
    waiting: [
      { kind: "message", submissionId: "m1", text: ASK, attachments: [], answersQuestionId: null },
    ],
  });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    await expect(chat.log).toContainText(ASK);
    await expect(chat.notice).toBeVisible();
    feed.show({ sending: { kind: "ready", capReachedUsd: null } });
    feed.startReply([{ messageId: "m1", text: ASK, attachments: [] }]);
    feed.finishReply(ANSWER);
    await expect(chat.coachMessages).toContainText(ANSWER);
    expect(feed.actions.map(({ kind }) => kind)).not.toContain("retry");
    await expect(chat.notice).toHaveCount(0);
  } finally {
    await app.close();
  }
});
