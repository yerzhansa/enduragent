import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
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

function setupCard(page: Page): Locator {
  return page.locator('[data-coach-card="setup"]');
}

function aiNeededCard(page: Page): Locator {
  return page.locator('[data-coach-card="ai-needed"]');
}

function conversation(page: Page): Locator {
  return page.getByRole("log", { name: "Coach conversation" });
}

function repliesTo(requests: readonly ModelRequest[], text: string): number {
  return requests.filter((request) => request.stream && request.body.includes(text)).length;
}

function messageSentCount(events: readonly { readonly event: string }[]): number {
  return events.filter((event) => event.event === "message_sent").length;
}

async function send(page: Page, text: string): Promise<void> {
  const composer = page.locator("#message");
  await composer.fill(text);
  await composer.press("Enter");
}

async function connectStubKeyFromReply(page: Page): Promise<void> {
  const card = aiNeededCard(page);
  await card.getByRole("button", { name: "More options", exact: true }).click();
  await expect(card.locator('[data-setup-panel="ai-picker"]')).toBeVisible();
  await card.getByRole("button", { name: "Use an API key instead", exact: true }).click();
  const panel = card.locator('[data-setup-panel="api-key"]');
  await expect(panel).toBeVisible();
  await panel.locator('[id^="onboarding-llm-provider-"]').click();
  await page.getByRole("option", { name: "DeepSeek", exact: true }).click();
  await panel.locator('[id^="credential-deepseek-"]').fill(STUB_KEY);
  await panel.locator("button", { hasText: /^Save$/u }).click();
}

async function expectWaiting(page: Page, text: string): Promise<void> {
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

test.describe("Waiting messages with no AI (ADR-0095 Slice 3)", () => {
  test("a message sent with no AI waits under the ai-needed card and sends once on connect", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    await expect(page.locator("[data-shell]")).toHaveAttribute("data-shell", "app");
    await send(page, QUESTION);
    await expectWaiting(page, QUESTION);
    await expect(page.getByRole("region", { name: /^Queued messages, /u })).toHaveCount(0);
    expect(repliesTo(modelRequests, QUESTION), "NoModelCallWithoutAI").toBe(0);
    await openOnCoach.shot("B3-send-no-ai");

    const release = openOnCoach.holdReplies();
    await connectStubKeyFromReply(page);
    const log = conversation(page);
    await expect(log.getByText("Coach AI connected: DeepSeek")).toBeVisible({ timeout: 30_000 });
    await expect(log.getByText("Sent", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(log.getByText("Coach is replying…")).toBeVisible();
    await expect(page.locator("#message")).toHaveAttribute("placeholder", "Coach is replying…");
    await expect(aiNeededCard(page)).toHaveCount(0);
    await expect(setupCard(page)).toHaveCount(0);
    await expect(page.locator('[data-coach-card="rides-chip"]')).toBeVisible();
    await openOnCoach.shot("B3b-ai-connected-sends");
    release();

    await expect(log.getByText(STUB_REPLY, { exact: true })).toHaveCount(1, { timeout: 30_000 });
    await expect(log.getByText(QUESTION, { exact: true })).toHaveCount(1);
    await expect(log.getByText(WAITING_CAPTION)).toHaveCount(0);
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
    await send(page, QUESTION);
    await expectWaiting(page, QUESTION);
    await expect
      .poll(() => usageEvents.some((event) => event.event === "page_opened"), { timeout: 15_000 })
      .toBe(true);
    await page.getByRole("button", { name: "Calendar", exact: true }).first().click();
    await expect
      .poll(() => usageEvents.filter((event) => event.event === "page_opened").length, {
        timeout: 15_000,
      })
      .toBeGreaterThan(1);
    expect(messageSentCount(usageEvents), "MessageSentOnlyWhenSent").toBe(0);
  });

  test("a waiting message survives a restart and still sends once", async ({ openOnCoach }) => {
    const { modelRequests, usageEvents } = openOnCoach;
    await send(openOnCoach.page, QUESTION);
    await expectWaiting(openOnCoach.page, QUESTION);

    const page = await openOnCoach.relaunch();
    await expectWaiting(page, QUESTION);
    await openOnCoach.shot("waiting-after-restart");
    expect(repliesTo(modelRequests, QUESTION), "NoMessageLost without a model call").toBe(0);

    await connectStubKeyFromReply(page);
    const log = conversation(page);
    await expect(log.getByText(STUB_REPLY, { exact: true })).toHaveCount(1, { timeout: 30_000 });
    expect(repliesTo(modelRequests, QUESTION), "WaitingMessageNeverStuck, sent once").toBe(1);
    await expect.poll(() => messageSentCount(usageEvents), { timeout: 15_000 }).toBe(1);
  });

  test("more waiting messages join the tray and send with the first", async ({ openOnCoach }) => {
    const { page, modelRequests, usageEvents } = openOnCoach;
    await send(page, QUESTION);
    await expectWaiting(page, QUESTION);
    await send(page, FOLLOW_UP);
    const tray = page.getByRole("region", { name: /^Queued messages, /u });
    await expect(tray, "the next message joins Queued messages").toContainText(FOLLOW_UP);
    await expect(tray).not.toContainText(QUESTION);

    await connectStubKeyFromReply(page);
    const log = conversation(page);
    await expect(log.getByText(STUB_REPLY, { exact: true })).toHaveCount(1, { timeout: 30_000 });
    await expect(tray).toHaveCount(0);
    const turns = modelRequests.filter(
      (request) => request.stream && request.body.includes(QUESTION),
    );
    expect(turns, "OneTurnAtATime: both waiting messages go out in one turn").toHaveLength(1);
    expect(turns[0]?.body).toContain(FOLLOW_UP);
    await expect.poll(() => messageSentCount(usageEvents), { timeout: 15_000 }).toBe(2);
  });

  test("a sign-in started from the reply replaces its AI buttons until cancelled", async ({
    openOnCoach,
  }) => {
    const { page, authorizeLog } = openOnCoach;
    await send(page, QUESTION);
    await expectWaiting(page, QUESTION);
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
