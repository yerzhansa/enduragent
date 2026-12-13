import type { StoppedReply } from "@enduragent/coach-contract";
import { expect, type Page } from "@playwright/test";
import { killCoach, waitForNewCoach } from "../helpers/coach-process.js";
import { createNewChatFeed, turnItem } from "../helpers/new-chat-feed.js";
import { newChatPage, watchAdded, type NewChatPage } from "../helpers/new-chat-page.js";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { realCoachAppTest, type StubReply } from "../helpers/real-coach-app.js";

const ASKED = "Explain why this week has two rest days";
const LATER = "And what about next week";
const WRITTEN = "Two rest days give your legs time";
const FULL = "Your legs get stronger while you rest.";
const STOPPED = "Response stopped, and the part already written is kept.";
const KEPT_AT_STOP = "Only the part saved when you pressed Stop is kept.";
const RETRY_TEXT = "Rest lets you";
const NOTHING_SAVED = "The reply was cut off before any of it was saved.";
const WAITS = "Sends after you retry or discard the earlier message.";

let answer: (body: string) => StubReply;

const test = realCoachAppTest({ timezone: "UTC", newChat: true, reply: (body) => answer(body) });

test.beforeEach(() => {
  answer = () => ({ stallAfter: WRITTEN });
});

async function askAndWaitForText(chat: NewChatPage): Promise<void> {
  await chat.say(ASKED);
  await expect(chat.coachMessages).toContainText(WRITTEN);
}

test("Stop keeps the written part with Retry and Discard", async ({ app }, testInfo) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  await askAndWaitForText(chat);
  await chat.stop.click();

  await expect(chat.notice).toContainText(STOPPED);
  await expect(chat.retry).toBeEnabled();
  await expect(chat.discard).toBeEnabled();
  await expect(chat.coachMessages).toContainText(WRITTEN);
  await expect(chat.athleteMessages).toHaveCount(1);
  await expect(chat.stop).toHaveCount(0);
  await app.page.screenshot({ path: testInfo.outputPath("stopped.png") });
});

test("Retry replaces the stopped reply and the message shows once", async ({ app }) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  await askAndWaitForText(chat);
  await chat.stop.click();
  answer = () => FULL;
  await chat.retry.click();

  await expect(chat.coachMessages).toContainText([FULL]);
  await expect(chat.log).not.toContainText(WRITTEN);
  await expect(chat.athleteMessages).toHaveCount(1);
  await expect(chat.notice).toHaveCount(0);
});

test("Retry keeps the message in place and does not add it or the stopped part again (WCAG 4.1.3)", async ({
  app,
}) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  await askAndWaitForText(chat);
  await chat.stop.click();
  await expect(chat.retry).toBeEnabled();
  const message = await watchAdded(app.page, ASKED);
  const stoppedPart = await watchAdded(app.page, WRITTEN);
  answer = () => FULL;
  await chat.retry.click();

  await expect(chat.coachMessages).toContainText([FULL]);
  await expect(chat.log.locator("[data-chat-reply]")).toHaveCount(0);
  await expect(chat.athleteMessages).toHaveCount(1);
  expect({ message: await message(), stoppedPart: await stoppedPart() }).toEqual({
    message: 0,
    stoppedPart: 0,
  });
});

test("Discard lets later messages go", async ({ app }) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  await askAndWaitForText(chat);
  await chat.stop.click();
  await chat.say(LATER);
  await expect(chat.waiting).toContainText(WAITS);
  answer = () => FULL;
  await chat.discard.click();

  await expect(chat.coachMessages.last()).toContainText(FULL);
  await expect(chat.athleteMessages.last()).toContainText(LATER);
  await expect(chat.waiting).toHaveCount(0);
  await expect(chat.notice).toHaveCount(0);
});

test("after a quit the reply is stopped and the later message waits", async ({ app }, testInfo) => {
  await app.onboard();
  await askAndWaitForText(newChatPage(app.page));
  await newChatPage(app.page).say(LATER);
  await expect(newChatPage(app.page).waitingItems).toContainText([LATER]);

  const chat = newChatPage(await app.relaunch());
  await expect(chat.notice).toContainText(NOTHING_SAVED);
  await expect(chat.athleteMessages).toContainText([ASKED]);
  await expect(chat.log).not.toContainText(WRITTEN);
  await app.page.screenshot({ path: testInfo.outputPath("quit-nothing-saved.png") });
  await expect(chat.retry).toBeEnabled();
  await expect(chat.waitingItems).toContainText([LATER]);
  await expect(chat.waiting).toContainText(WAITS);
});

async function stopThenRetry(app: { page: Page }): Promise<void> {
  await askAndWaitForText(newChatPage(app.page));
  await newChatPage(app.page).stop.click();
  await expect(newChatPage(app.page).notice).toContainText(STOPPED);
  answer = () => ({ stallAfter: RETRY_TEXT });
  await newChatPage(app.page).retry.click();
  await expect(newChatPage(app.page).coachMessages).toContainText(RETRY_TEXT);
}

async function expectOnlyStopPart(chat: NewChatPage): Promise<void> {
  await expect(chat.notice).toContainText(KEPT_AT_STOP, { timeout: 30_000 });
  await expect(chat.coachMessages).toContainText(WRITTEN);
  await expect(chat.log).not.toContainText(RETRY_TEXT);
}

test("after a quit during Retry, only the part kept by Stop shows and the notice says so", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await stopThenRetry(app);

  const chat = newChatPage(await app.relaunch());
  await expectOnlyStopPart(chat);
  await app.page.screenshot({ path: testInfo.outputPath("quit-part-kept.png") });
});

test("after a coach crash during Retry, only the part kept by Stop shows and the notice says so", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await stopThenRetry(app);

  const killed = await killCoach(app.application);
  await waitForNewCoach(app.application, killed);
  await expectOnlyStopPart(newChatPage(app.page));
  await app.page.screenshot({ path: testInfo.outputPath("crash-part-kept.png") });
});

test("Retry replaces the stopped reply after a restart", async ({ app }) => {
  await app.onboard();
  await askAndWaitForText(newChatPage(app.page));
  await newChatPage(app.page).stop.click();
  await expect(newChatPage(app.page).notice).toContainText(STOPPED);

  const chat = newChatPage(await app.relaunch());
  await expect(chat.notice).toContainText(KEPT_AT_STOP);
  await expect(chat.retry).toBeEnabled();
  answer = () => FULL;
  await chat.retry.click();
  await expect(chat.coachMessages).toContainText([FULL]);
  await expect(chat.log).not.toContainText(WRITTEN);
  await expect(chat.athleteMessages).toHaveCount(1);
});

test("a second press on Stop tries again", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed();
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    feed.startReply([{ messageId: "m1", text: ASKED, attachments: [] }], WRITTEN);
    feed.answer(({ kind }) => {
      const { reply } = feed.state();
      if (kind !== "stop" || reply === null) return undefined;
      feed.show({ reply: { ...reply, stopError: true } });
      return { status: "refused", reason: "stop-failed" };
    });
    await chat.stop.click();
    await expect(chat.log.getByRole("alert")).toHaveText(
      "Couldn’t stop the reply. Press Stop again.",
    );
    feed.answer(null);
    await chat.stop.click();
    await expect(chat.notice).toContainText(STOPPED);
    expect(feed.actions.map(({ kind }) => kind)).toEqual(["stop", "stop"]);
  } finally {
    await app.close();
  }
});

test("a reply that could not be saved keeps its text, and Retry or Discard lets later messages go", async ({
  playwright,
}, testInfo) => {
  const notSaved: StoppedReply = {
    turnId: "t1",
    messages: [{ messageId: "m1", text: ASKED, attachments: [] }],
    text: FULL,
    reason: "not-saved",
  };
  const feed = createNewChatFeed({ stopped: notSaved, sending: { kind: "no-ai" } });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    await expect(chat.coachMessages).toContainText([FULL]);
    await expect(chat.notice).toContainText(
      "This reply isn’t saved yet, so keep Enduragent open and check that your disk has free space.",
    );
    await chat.say(LATER);
    await expect(chat.waiting).toContainText("Sends after this reply is saved or discarded.");
    await app.page.screenshot({ path: testInfo.outputPath("not-saved.png") });

    feed.answer(({ kind }) =>
      kind === "retry" ? { status: "refused", reason: "failed" } : undefined,
    );
    await chat.retry.click();
    await expect.poll(() => feed.actions.at(-1)).toEqual({ kind: "retry", turnId: "t1" });
    await expect(chat.coachMessages).toContainText([FULL]);
    await expect(chat.retry).toBeEnabled();

    feed.answer(({ kind }) => {
      if (kind !== "retry") return undefined;
      feed.show({ stopped: null, items: [turnItem(1, ASKED, FULL)] });
      return { status: "refused", reason: "gone" };
    });
    await chat.retry.click();
    await expect(chat.notice).toHaveCount(0);
    await expect(chat.coachMessages).toContainText([FULL]);
    await expect(chat.athleteMessages.last()).toContainText(LATER);

    feed.answer(null);
    feed.show({ stopped: notSaved });
    await expect(chat.coachMessages).toHaveCount(2);
    await chat.discard.click();
    await expect(chat.notice).toHaveCount(0);
    await expect(chat.coachMessages).toHaveCount(1);
    await expect(chat.athleteMessages.last()).toContainText(LATER);
  } finally {
    await app.close();
  }
});
