import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { connectApiKeyForNewChat, openView } from "../helpers/coach-setup.js";
import { newChatPage, type NewChatPage } from "../helpers/new-chat-page.js";
import {
  expect,
  STUB_KEY,
  STUB_REPLY,
  test,
  type ModelRequest,
} from "./fixtures/open-on-coach-desktop.js";

const QUESTION = "How should I train this week?";
const FOLLOW_UP = "And what about the weekend?";
const WAITING_CAPTION = "Not sent yet · sends when you connect an AI";

function repliesTo(requests: readonly ModelRequest[], text: string): number {
  return requests.filter((request) => request.stream && request.body.includes(text)).length;
}

function messageSentCount(events: readonly { readonly event: string }[]): number {
  return events.filter((event) => event.event === "message_sent").length;
}

const connectStubKey = (page: Page): Promise<void> =>
  connectApiKeyForNewChat(page, { provider: "DeepSeek", slot: "deepseek", key: STUB_KEY });

async function expectWaiting({ log, athleteMessages }: NewChatPage, text: string): Promise<void> {
  await expect(athleteMessages, "the message shows in Coach").toContainText([text]);
  await expect(log.getByText(WAITING_CAPTION), "the message is visibly waiting").toBeVisible();
}

test.describe("Waiting messages with no AI (ADR-0095 Slice 3)", () => {
  test.use({ newChat: true });

  test("a message sent with no AI waits and sends once on connect", async ({ openOnCoach }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    const chat = newChatPage(page);
    await chat.say(QUESTION);
    await expectWaiting(chat, QUESTION);
    await expect(chat.waiting).toHaveCount(0);
    expect(repliesTo(modelRequests, QUESTION), "NoModelCallWithoutAI").toBe(0);
    await openOnCoach.shot("B3-send-no-ai");

    const release = openOnCoach.holdReplies();
    await connectStubKey(page);
    await expect(chat.log.getByText("Coach is replying…")).toBeVisible({ timeout: 30_000 });
    await expect(chat.box).toHaveAttribute("placeholder", "Coach is replying…");
    await openOnCoach.shot("B3b-ai-connected-sends");
    release();

    await expect(chat.coachMessages).toContainText([STUB_REPLY], { timeout: 30_000 });
    await expect(chat.athleteMessages).toHaveCount(1);
    await expect(chat.log.getByText(WAITING_CAPTION)).toHaveCount(0);
    expect(repliesTo(modelRequests, QUESTION), "OneReplyPerMessage").toBe(1);
    await expect
      .poll(() => messageSentCount(usageEvents), {
        message: "OneMessageSentEvent: message_sent fires once, when the AI accepted it",
        timeout: 15_000,
      })
      .toBe(1);
  });

  test("message_sent never fires while a message waits with no AI", async ({ openOnCoach }) => {
    const { page, usageEvents } = openOnCoach;
    const chat = newChatPage(page);
    await chat.say(QUESTION);
    await expectWaiting(chat, QUESTION);
    const pagesOpened = () => usageEvents.filter(({ event }) => event === "page_opened").length;
    await expect.poll(pagesOpened, { timeout: 15_000 }).toBeGreaterThan(0);
    await openView(page, "Calendar");
    await expect.poll(pagesOpened, { timeout: 15_000 }).toBeGreaterThan(1);
    expect(messageSentCount(usageEvents), "MessageSentOnlyWhenSent").toBe(0);
  });

  test("a waiting message survives a restart and still sends once", async ({ openOnCoach }) => {
    const { modelRequests, usageEvents } = openOnCoach;
    const before = newChatPage(openOnCoach.page);
    await before.say(QUESTION);
    await expectWaiting(before, QUESTION);

    const page = await openOnCoach.relaunch();
    const chat = newChatPage(page);
    await expectWaiting(chat, QUESTION);
    await openOnCoach.shot("waiting-after-restart");
    expect(repliesTo(modelRequests, QUESTION), "NoMessageLost without a model call").toBe(0);

    await connectStubKey(page);
    await expect(chat.coachMessages).toContainText([STUB_REPLY], { timeout: 30_000 });
    expect(repliesTo(modelRequests, QUESTION), "WaitingMessageNeverStuck, sent once").toBe(1);
    await expect.poll(() => messageSentCount(usageEvents), { timeout: 15_000 }).toBe(1);
  });

  test("more waiting messages join the tray and send with the first", async ({ openOnCoach }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    const chat = newChatPage(page);
    await chat.say(QUESTION);
    await expectWaiting(chat, QUESTION);
    await chat.say(FOLLOW_UP);
    await expect(chat.waitingItems, "the next message joins Queued messages").toContainText([
      FOLLOW_UP,
    ]);
    await expect(chat.waiting).not.toContainText(QUESTION);

    await connectStubKey(page);
    await expect(chat.coachMessages).toContainText([STUB_REPLY], { timeout: 30_000 });
    await expect(chat.waiting).toHaveCount(0);
    const turns = modelRequests.filter(({ stream, body }) => stream && body.includes(QUESTION));
    expect(turns, "OneTurnAtATime: both waiting messages go out in one turn").toHaveLength(1);
    expect(turns[0]?.body).toContain(FOLLOW_UP);
    await expect.poll(() => messageSentCount(usageEvents), { timeout: 15_000 }).toBe(2);
  });
});

function setupCard(page: Page): Locator {
  return page.locator('[data-coach-card="setup"]');
}

function aiNeededCard(page: Page): Locator {
  return page.locator('[data-coach-card="ai-needed"]');
}

function conversation(page: Page): Locator {
  return page.getByRole("log", { name: "Coach conversation" });
}

async function send(page: Page, text: string): Promise<void> {
  const composer = page.locator("#message");
  await composer.fill(text);
  await composer.press("Enter");
}

async function expectSignInChoice(page: Page, text: string): Promise<void> {
  const log = conversation(page);
  await expect(log.getByText(text, { exact: true }), "the message shows in Coach").toHaveCount(1);
  await expect(log.getByText(WAITING_CAPTION), "the message is visibly waiting").toBeVisible();
  const card = aiNeededCard(page);
  await expect(card, "a local Coach card asks for an AI").toBeVisible();
  await expect(card.getByText("Choose an AI to get my reply.")).toBeVisible();
  await expect(card.getByRole("button", { name: /^Sign in free with OpenRouter/u })).toBeVisible();
  await expect(
    card.getByRole("button", { name: "Sign in with ChatGPT", exact: true }),
  ).toBeVisible();
  await expect(card.getByRole("button", { name: "More options", exact: true })).toBeVisible();
  const aiRow = setupCard(page).locator('[data-setup-row="ai"]');
  await expect(aiRow, "OnePlaceToChooseAI: the Setup row points to the reply").toContainText(
    "Choose one in the reply below.",
  );
  await expect(aiRow.getByRole("button", { name: "Choose AI", exact: true })).toHaveCount(0);
}

test.describe("The sign-in from a waiting message", () => {
  test.use({ newChat: true });

  test("a sign-in started from the reply replaces its AI buttons until cancelled", async ({
    openOnCoach,
  }) => {
    const { page, authorizeLog } = openOnCoach;
    await send(page, QUESTION);
    await expectSignInChoice(page, QUESTION);
    const card = aiNeededCard(page);
    await card.getByRole("button", { name: /^Sign in free with OpenRouter/u }).click();

    await expect(card.getByText("Waiting for browser…")).toBeVisible({ timeout: 15_000 });
    await expect(
      card.getByText("Finish signing in with OpenRouter in your browser to get my reply."),
    ).toBeVisible();
    await expect(card.getByRole("button", { name: "Cancel sign-in", exact: true })).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Open the sign-in page again", exact: true }),
    ).toBeVisible();
    for (const name of [
      /^Sign in free with OpenRouter/u,
      /^Sign in with ChatGPT$/u,
      /^More options$/u,
    ]) {
      await expect(card.getByRole("button", { name }), "OneSignInAtATime").toHaveCount(0);
    }
    await expect(setupCard(page).locator('[data-setup-row="ai"]')).toContainText(
      "Signing in to OpenRouter in the reply below.",
    );
    await expect
      .poll(
        async () =>
          (await readFile(authorizeLog, "utf8").catch(() => "")).trim().split("\n").filter(Boolean)
            .length,
      )
      .toBe(1);
    await openOnCoach.shot("B3c-signing-in");

    await card.getByRole("button", { name: "Cancel sign-in", exact: true }).click();
    await expect(
      card.getByRole("button", { name: /^Sign in free with OpenRouter/u }),
    ).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Sign in with ChatGPT", exact: true }),
    ).toBeVisible();
    await expect(card.getByText(WAITING_CAPTION)).toHaveCount(0);
    await expect(conversation(page).getByText(WAITING_CAPTION)).toBeVisible();
  });
});
