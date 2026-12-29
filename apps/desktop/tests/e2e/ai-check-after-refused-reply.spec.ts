import { expect, type Page } from "@playwright/test";
import {
  ChatGptStandIn,
  refusesEveryTool,
  writeChatGptSignIn,
} from "../helpers/chatgpt-stand-in.js";
import { killCoach, waitForNewCoach } from "../helpers/coach-process.js";
import { openView, settingsSetup } from "../helpers/coach-setup.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest, type RealCoachApp } from "../helpers/real-coach-app.js";

const REFUSED_QUESTION = "How should I ride tomorrow?";
const SECOND_QUESTION = "And how should I ride on Sunday?";
const ANSWER = "Ride easy for an hour.";
const WARNING = "ChatGPT didn’t answer a test message, so replies may fail.";

const chatGpt = new ChatGptStandIn(ANSWER);

const test = realCoachAppTest({
  timezone: "UTC",
  reply: () => ANSWER,
  prepareHome: async (athleteHome) => {
    await chatGpt.start();
    await writeChatGptSignIn(athleteHome);
  },
  launch: () => ({ environment: chatGpt.environment(), nodeArguments: [] }),
});

test.afterEach(() => chatGpt.stop());

async function startCoachAgain({ application, page }: RealCoachApp): Promise<void> {
  await waitForNewCoach(application, await killCoach(application));
  await page.reload();
  await expect(newChatPage(page).box).toBeEditable({ timeout: 45_000 });
}

async function expectChecksSent(count: number): Promise<void> {
  await expect
    .poll(() => chatGpt.connectionChecks().map(({ refused }) => refused), {
      message: "the server gets the small test message and does not refuse it",
      timeout: 30_000,
    })
    .toEqual(Array.from({ length: count }, () => false));
}

async function expectWarning(page: Page): Promise<void> {
  const { notice } = newChatPage(page);
  await expect(notice, "Chat warns that replies may fail").toHaveAttribute(
    "data-chat-notice",
    "ai-check",
    { timeout: 15_000 },
  );
  await expect(notice).toContainText(WARNING);
  await expect(notice.getByRole("button")).toHaveText(["Choose another AI", "Check again"]);
}

test("a passed test message does not hide a refused reply, and a completed reply clears the warning", async ({
  app,
}) => {
  test.setTimeout(180_000);
  const { page } = app;
  const chat = newChatPage(page);
  chatGpt.refuseWith(refusesEveryTool);
  await expect(chat.box).toBeEditable({ timeout: 45_000 });

  await chat.say(REFUSED_QUESTION);
  await expect(chat.notice).toContainText("ChatGPT refused this request.", { timeout: 30_000 });
  expect(chatGpt.requestsWith(REFUSED_QUESTION).map(({ refused }) => refused)).toEqual([true]);
  await chat.discard.click();
  await expect(chat.notice).toHaveCount(0);
  expect(chatGpt.connectionChecks()).toHaveLength(0);

  await startCoachAgain(app);
  await expectChecksSent(1);
  await expectWarning(page);
  await openView(page, "Settings");
  await expect(settingsSetup(page).locator('[data-setup-row="ai"]')).toContainText(WARNING);
  await openView(page, "Coach");

  const answerCheck = chatGpt.holdAnswers();
  await chat.notice.getByRole("button", { name: "Check again" }).click();
  await expectChecksSent(2);
  await expect(chat.notice, "the old warning goes away while the check runs").toHaveCount(0);
  answerCheck();
  await expectWarning(page);
  await expect(chat.notice.getByRole("button", { name: "Check again" })).toBeEnabled();

  chatGpt.refuseWith(null);
  await expect(chat.box, "the athlete can still send a message").toBeEditable();
  await chat.say(SECOND_QUESTION);
  await expect(chat.coachMessages).toContainText([ANSWER], { timeout: 30_000 });
  await expect(chat.notice, "a completed reply clears the warning").toHaveCount(0);

  await startCoachAgain(app);
  await expect(chat.coachMessages).toContainText([ANSWER], { timeout: 30_000 });
  await expect(chat.notice, "the warning does not come back").toHaveCount(0);
  expect(chatGpt.connectionChecks()).toHaveLength(2);
});
