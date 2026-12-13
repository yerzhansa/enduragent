import { expect } from "@playwright/test";
import { createNewChatFeed, readyFile } from "../helpers/new-chat-feed.js";
import { newChatPage, watchAdded } from "../helpers/new-chat-page.js";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { realCoachAppTest, type StubReply } from "../helpers/real-coach-app.js";

const FIRST = "How was my ride yesterday";
const SECOND = "And what should I do tomorrow";
const THIRD = "Is the long ride on Sunday too much";
const WRITTEN = "Yesterday you rode easy";
const ANSWER = "Rest tomorrow, and Sunday is fine.";
const REST = " for two hours, and that was right.";

let answer: (body: string) => StubReply;

const test = realCoachAppTest({ timezone: "UTC", newChat: true, reply: (body) => answer(body) });

test.beforeEach(() => {
  answer = () => "Noted.";
});

function holdTheFirstReply(): () => void {
  let finish: () => void = () => undefined;
  const rest = new Promise<string>((resolve) => {
    finish = () => resolve(REST);
  });
  answer = (body) => (body.includes(SECOND) ? ANSWER : { stallAfter: WRITTEN, rest });
  return finish;
}

test("two messages sent during a reply show as waiting and go in order", async ({
  app,
}, testInfo) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  const finish = holdTheFirstReply();
  await chat.say(FIRST);
  await expect(chat.coachMessages).toContainText(WRITTEN);
  await chat.say(SECOND);
  await chat.say(THIRD);

  await expect(chat.waitingItems).toContainText([SECOND, THIRD]);
  await expect(chat.waiting).toContainText("Sends after this reply.");
  await app.page.screenshot({ path: testInfo.outputPath("waiting.png") });

  finish();
  await expect(chat.coachMessages).toContainText([`${WRITTEN}${REST}`, ANSWER]);
  await expect(chat.athleteMessages).toContainText([
    FIRST,
    new RegExp(`${SECOND}\\s+${THIRD}`, "u"),
  ]);
  await expect(chat.waiting).toHaveCount(0);
  await app.page.screenshot({ path: testInfo.outputPath("answered.png") });
});

test("a message shows once while the Coach works on it", async ({ app }) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  const finish = holdTheFirstReply();
  await app.page.evaluate(() => {
    const most = { messages: 0 };
    Object.assign(globalThis, { most });
    new MutationObserver(() => {
      const shown = [...document.querySelectorAll('[role="log"] article')].filter((message) =>
        message.textContent?.includes("How was my ride yesterday"),
      );
      most.messages = Math.max(most.messages, shown.length);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await chat.say(FIRST);
  await expect(chat.coachMessages).toContainText(WRITTEN);
  finish();
  await expect(chat.coachMessages).toContainText(`${WRITTEN}${REST}`);
  await expect(app.page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(chat.athleteMessages).toHaveCount(1);
  const most = await app.page.evaluate(
    () => (globalThis as unknown as { most: { messages: number } }).most.messages,
  );
  expect(most).toBe(1);
});

test("a sent message is added to the log once while the Coach replies (WCAG 4.1.3)", async ({
  app,
}) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  const finish = holdTheFirstReply();
  const added = await watchAdded(app.page, FIRST);
  await chat.say(FIRST);
  await expect(chat.coachMessages).toContainText(WRITTEN);
  finish();
  await expect(chat.coachMessages).toContainText(REST.trim());
  await expect(chat.log.locator("[data-chat-reply]")).toHaveCount(0);
  expect(await added()).toBe(1);
});

test("a finished reply keeps the message, a selection in it and the focus on a link (FR-028)", async ({
  app,
}) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  let finish: () => void = () => undefined;
  const rest = new Promise<string>((resolve) => {
    finish = () => resolve(" easy for an hour.");
  });
  answer = () => ({ stallAfter: "Ride [the guide](https://example.test/guide)", rest });
  await chat.say(FIRST);
  const link = chat.coachMessages.getByRole("link", { name: "the guide" });
  await link.focus();
  await app.page.evaluate((asked) => {
    const log = document.querySelector('[role="log"]');
    const message = [...(log?.querySelectorAll("article") ?? [])].find((row) =>
      row.textContent?.includes(asked),
    );
    if (log === null || message === undefined) throw new Error("the sent message is missing");
    message.setAttribute("data-before-finish", "");
    const range = document.createRange();
    range.selectNodeContents(message);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    const added: string[] = [];
    Object.assign(globalThis, { added });
    new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes) added.push(node.textContent ?? "");
    }).observe(log, { childList: true, subtree: true });
  }, FIRST);
  finish();
  await expect(chat.coachMessages).toContainText("easy for an hour.");
  await expect(chat.log.locator("[data-chat-reply]")).toHaveCount(0);
  expect({
    sameMessage: await chat.log.locator("[data-before-finish]").count(),
    selection: await app.page.evaluate(() => getSelection()?.toString() ?? ""),
    focusOnLink: await link.evaluate((element) => document.activeElement === element),
    messageAddedAgain: await app.page.evaluate(
      (asked) =>
        (globalThis as unknown as { added: string[] }).added.some((text) => text.includes(asked)),
      FIRST,
    ),
  }).toEqual({
    sameMessage: 1,
    selection: expect.stringContaining(FIRST),
    focusOnLink: true,
    messageAddedAgain: false,
  });
});

test("a reply finished while the window was closed shows when it opens", async ({ app }) => {
  await app.onboard();
  const finish = holdTheFirstReply();
  const before = newChatPage(app.page);
  await before.say(FIRST);
  await expect(before.coachMessages).toContainText(WRITTEN);

  const { application } = app;
  await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.destroy());
  finish();
  const reopened = application.waitForEvent("window");
  await application.evaluate(({ app: electron }) => {
    electron.emit("activate");
  });
  const after = newChatPage(await reopened);
  await expect(after.coachMessages).toContainText(`${WRITTEN}${REST}`, { timeout: 30_000 });
  await expect(after.athleteMessages).toHaveCount(1);
});

test("text that starts with / goes to the Coach, with and without a file, and no menu opens", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed();
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    await chat.box.fill("/review");
    await expect(app.page.getByRole("listbox")).toHaveCount(0);
    await expect(app.page.getByRole("menu")).toHaveCount(0);
    await chat.box.press("Enter");
    await expect.poll(() => feed.actions).toMatchObject([{ kind: "send", text: "/review" }]);
    await expect(chat.box).toHaveValue("");

    feed.showDraft("", [readyFile("file-1", "ride notes.txt")]);
    await chat.say("/analyze this");
    await expect
      .poll(() => feed.actions.at(-1))
      .toMatchObject({ kind: "send", text: "/analyze this", attachmentIds: ["file-1"] });
  } finally {
    await app.close();
  }
});
