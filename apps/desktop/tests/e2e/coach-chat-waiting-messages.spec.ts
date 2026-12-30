import type { ChatState } from "@enduragent/coach-contract";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { realCoachAppTest, type StubReply } from "../helpers/real-coach-app.js";

const ASKED = "How was my ride yesterday";
const LATER = "And what should I do tomorrow";
const WRITTEN = "Yesterday you rode easy";

const notAcceptedYet = (page: Page): Promise<unknown> =>
  page.evaluate(() => JSON.parse(localStorage.getItem("enduragent.desktop.chat.outbox") ?? "null"));

let answer: (body: string) => StubReply;

const test = realCoachAppTest({ timezone: "UTC", reply: (body) => answer(body) });

test.beforeEach(() => {
  answer = () => ({ stallAfter: WRITTEN });
});

test("a removed message is never sent", async ({ app }) => {
  await app.onboard();
  const chat = newChatPage(app.page);
  let finish: () => void = () => undefined;
  const rest = new Promise<string>((resolve) => {
    finish = () => resolve(".");
  });
  answer = () => ({ stallAfter: WRITTEN, rest });
  await chat.say(ASKED);
  await expect(chat.coachMessages).toContainText(WRITTEN);
  await chat.say(LATER);
  await chat.waitingItems.getByRole("button", { name: "Remove queued message 1" }).click();
  await expect(chat.waiting).toHaveCount(0);
  await expect.poll(() => notAcceptedYet(app.page)).toEqual([]);

  finish();
  await expect(app.page.locator('[aria-busy="true"]')).toHaveCount(0);
  answer = () => "Hello.";
  await chat.say("Hello");
  await expect(chat.coachMessages.last()).toContainText("Hello.");
  expect(app.provider.requests.filter(({ body }) => body.includes(LATER))).toEqual([]);
  await expect(chat.athleteMessages).toContainText([ASKED, "Hello"]);
});

test("a waiting message can be removed before an AI is connected", async ({ app }, testInfo) => {
  const chat = newChatPage(app.page);
  await chat.say(ASKED);
  await expect(chat.athleteMessages).toContainText([ASKED]);
  await expect(chat.log).toContainText("Not sent yet · sends when you connect an AI");
  await app.page.screenshot({ path: testInfo.outputPath("no-ai.png") });
  await chat.log.getByRole("button", { name: "Remove" }).click();
  await expect(chat.athleteMessages).toHaveCount(0);

  answer = () => "Hello.";
  await app.onboard();
  await chat.say("Hello");
  await expect(chat.coachMessages).toContainText(["Hello."]);
  expect(app.provider.requests.filter(({ body }) => body.includes(ASKED))).toEqual([]);
});

const message = (submissionId: string, text: string): ChatState["waiting"][number] => ({
  kind: "message",
  submissionId,
  text,
  attachments: [],
  answersQuestionId: null,
});
const asked = { messageId: "m1", text: ASKED, attachments: [] };

base("each waiting message says why it waits", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed();
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    feed.startReply([asked], WRITTEN);
    feed.show({ waiting: [message("s1", LATER), message("s2", "One more thing")] });
    await expect(chat.waiting).toContainText("Sends after this reply.");

    const stopped = { turnId: "reply-1", messages: [asked], text: WRITTEN };
    feed.show({ reply: null, stopped: { ...stopped, reason: "stopped" } });
    await expect(chat.waiting).toContainText(
      "Sends after you retry or discard the earlier message.",
    );
    feed.show({ stopped: { ...stopped, reason: "not-saved" } });
    await expect(chat.waiting).toContainText("Sends after this reply is saved or discarded.");

    const opensAt = "1998-08-27T00:00:00.000Z";
    feed.show({ stopped: null, sending: { kind: "spend-cap", capUsd: 2, opensAt } });
    await expect(chat.waiting).toContainText("Sends tomorrow, or when you raise the spend cap.");

    feed.show({ sending: { kind: "no-ai" } });
    await expect(chat.log).toContainText("Not sent yet · sends when you connect an AI");
    await expect(chat.waiting).toContainText("Sends after the message above.");
    await expect(chat.waitingItems).toContainText(["One more thing"]);
  } finally {
    await app.close();
  }
});

base("with no AI, Retry is off and Remove and Discard work", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed({
    sending: { kind: "no-ai" },
    stopped: { turnId: "t1", messages: [asked], text: WRITTEN, reason: "stopped" },
    waiting: [message("s1", LATER), message("s2", "One more thing")],
  });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    await expect(chat.retry).toBeDisabled();
    await chat.waitingItems.getByRole("button", { name: "Remove queued message 1" }).click();
    await expect(chat.waitingItems).toContainText(["One more thing"]);
    await expect(chat.waitingItems).toHaveCount(1);
    await chat.discard.click();
    await expect(chat.notice).toHaveCount(0);
    expect(feed.actions).toEqual([
      { kind: "remove", submissionId: "s1" },
      { kind: "discard", turnId: "t1" },
    ]);
  } finally {
    await app.close();
  }
});

const SENTENCE =
  "Can you look at my Saturday ride and tell me if I should keep Sunday long or move the long ride to Monday?";
const LINK = `https://example.invalid/route?${"a1b2c3".repeat(50)}`;

base(
  "a long waiting message keeps Send, Stop and Remove inside the text box frame",
  async ({ playwright }, testInfo) => {
    const feed = createNewChatFeed();
    const app = await openFakeCoachChat({ playwright, testInfo, feed });
    try {
      const chat = newChatPage(app.page);
      const frame = app.page.locator(".composer-shell");
      feed.startReply([asked], WRITTEN);
      feed.show({ waiting: [message("s1", SENTENCE), message("s2", LINK)] });
      await chat.box.fill("And one more thing");
      const controls: Record<string, Locator> = {
        Send: chat.send,
        Stop: chat.stop,
        "Remove 1": chat.waitingItems.getByRole("button", { name: "Remove queued message 1" }),
        "Remove 2": chat.waitingItems.getByRole("button", { name: "Remove queued message 2" }),
      };
      for (const [width, height] of [
        [760, 600],
        [1280, 860],
        [360, 720],
      ] as const) {
        await app.fixture.setViewport(width, height);
        for (const [name, control] of Object.entries(controls)) {
          await expect
            .poll(
              async () => {
                const [outer, inner] = await Promise.all([
                  frame.boundingBox(),
                  control.boundingBox(),
                ]);
                if (outer === null || inner === null) return "not shown";
                return inner.x >= outer.x && inner.x + inner.width <= outer.x + outer.width
                  ? "inside"
                  : `outside: ${Math.round(inner.x)} beyond ${Math.round(outer.x + outer.width)}`;
              },
              { message: `${name} at ${width} px` },
            )
            .toBe("inside");
        }
      }
    } finally {
      await app.close();
    }
  },
);
