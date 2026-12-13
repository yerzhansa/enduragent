import { expect, test as base } from "@playwright/test";
import { killCoach, waitForNewCoach } from "../helpers/coach-process.js";
import { createNewChatFeed, turnItem } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { realCoachAppTest, type StubReply } from "../helpers/real-coach-app.js";

const ASKED = "How was my ride yesterday";
const UNSENT = "And what should I do tom";
const WRITTEN = "Yesterday you rode easy";

let answer: (body: string) => StubReply;

const test = realCoachAppTest({ timezone: "UTC", newChat: true, reply: (body) => answer(body) });

test.beforeEach(() => {
  answer = () => ({ stallAfter: WRITTEN });
});

test("Chat shows the current state after the coach process comes back, and the text is still there", async ({
  app,
}, testInfo) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  await chat.say(ASKED);
  await expect(chat.coachMessages).toContainText(WRITTEN);
  await chat.box.fill(UNSENT);

  const killed = await killCoach(app.application);
  await chat.box.press("End");
  await chat.box.pressSequentially("orrow");
  await expect(chat.box).toHaveValue(`${UNSENT}orrow`);
  await app.page.screenshot({ path: testInfo.outputPath("coach-is-away.png") });
  await waitForNewCoach(app.application, killed);

  await expect(chat.notice).toContainText("The reply was cut off before any of it was saved.", {
    timeout: 30_000,
  });
  await expect(chat.athleteMessages).toContainText([ASKED]);
  await app.page.screenshot({ path: testInfo.outputPath("crash-nothing-saved.png") });
  await expect(chat.box).toHaveValue(`${UNSENT}orrow`);
  await expect(chat.box).toBeFocused();

  answer = () => "You rode easy.";
  await chat.discard.click();
  await chat.box.press("Enter");
  await expect(chat.coachMessages.last()).toContainText("You rode easy.");
  await expect(chat.athleteMessages.last()).toContainText(`${UNSENT}orrow`);
  await expect(chat.box).toHaveValue("");
});

test("a message sent while the coach process is away goes when it comes back", async ({ app }) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  answer = () => "You rode easy.";
  const killed = await killCoach(app.application);
  await chat.say(ASKED);
  await expect(chat.box).toHaveValue("");
  await waitForNewCoach(app.application, killed);
  await expect(chat.coachMessages).toContainText(["You rode easy."], { timeout: 30_000 });
  await expect(chat.athleteMessages).toHaveCount(1);
});

base(
  "unsent text is saved again after the connection returns",
  async ({ playwright }, testInfo) => {
    const feed = createNewChatFeed();
    const saved: unknown[] = [];
    let reachable = false;
    const app = await openFakeCoachChat({
      playwright,
      testInfo,
      feed,
      onRequest({ method, params }) {
        if (method !== "saveChatAttachmentDraftText") return undefined;
        if (!reachable) throw new Error("the disk is busy");
        saved.push(params.text);
        feed.showDraft(String(params.text), []);
        return undefined;
      },
    });
    try {
      const chat = newChatPage(app.page);
      await chat.box.fill(UNSENT);
      await app.page.waitForTimeout(1_000);
      expect(saved).toEqual([]);
      reachable = true;
      feed.startAgain();
      await expect.poll(() => saved).toEqual([UNSENT]);
      await expect(chat.box).toHaveValue(UNSENT);

      await app.page.reload();
      await expect(chat.box).toHaveValue(UNSENT, { timeout: 30_000 });
    } finally {
      await app.close();
    }
  },
);

base("Chat opens after a failed first load", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed({ items: [turnItem(1, ASKED, "You rode easy.")] });
  feed.failToOpen(true);
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    const problem = chat.log.getByRole("alert");
    await expect(problem).toContainText("Couldn’t load earlier messages.");
    await chat.box.fill(UNSENT);
    await app.page.screenshot({ path: testInfo.outputPath("failed-first-load.png") });

    feed.failToOpen(false);
    await problem.getByRole("button", { name: "Try again" }).click();
    await expect(chat.coachMessages).toContainText(["You rode easy."]);
    await expect(problem).toHaveCount(0);
    await expect(chat.box).toHaveValue(UNSENT);
  } finally {
    await app.close();
  }
});
