import type { Page } from "@playwright/test";
import { connectApiKeyInSettings, openView } from "../helpers/coach-setup.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import {
  expect,
  SECOND_STUB_KEY,
  STUB_FAILURES,
  STUB_KEY,
  STUB_REPLY,
  test,
} from "./fixtures/open-on-coach-desktop.js";

const QUESTION = "Plan my week around a Saturday race.";
const WRONG_ADDRESS = { status: 404, body: { error: { message: "Not Found" } } } as const;

async function connectInSettings(page: Page, key = STUB_KEY) {
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-shell", "app", {
    timeout: 45_000,
  });
  await openView(page, "Settings");
  await connectApiKeyInSettings(page, { provider: "DeepSeek", slot: "deepseek", key });
  return page.locator('[data-setup-host="settings"] [data-setup-row="ai"]');
}

test.describe("An AI that cannot answer is found when it is connected", () => {
  test("a rejected key shows where it was saved and above the message box, before any message", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    openOnCoach.failRequests(({ key }) => (key === STUB_KEY ? STUB_FAILURES.rejectedKey : null));
    const row = await connectInSettings(page);
    const refused = "DeepSeek didn’t accept this key.";

    await expect(row, "the result shows where the key was saved").toContainText(refused, {
      timeout: 30_000,
    });
    await expect(row.locator('[data-setup-disc="attention"]')).toBeVisible();
    await openOnCoach.shot("settings-key-rejected");
    expect(modelRequests, "one small request, no reply stream").toHaveLength(1);
    expect(modelRequests[0]).toMatchObject({ stream: false, rejected: true });
    expect(modelRequests[0]?.body).not.toContain("tools");

    await openView(page, "Coach");
    const chat = newChatPage(page);
    await expect(chat.notice).toHaveAttribute("data-chat-notice", "key");
    await expect(chat.notice).toContainText(refused);
    await expect(chat.notice.getByRole("button", { name: "Edit key", exact: true })).toBeVisible();
    await expect(chat.box, "the athlete can still type").toBeEditable();
    await openOnCoach.shot("coach-key-rejected");

    await chat.say(QUESTION);
    await expect(chat.athleteMessages).toContainText([QUESTION]);
    expect(
      modelRequests.filter(({ stream }) => stream),
      "the message waits for a key that works",
    ).toHaveLength(0);

    await openView(page, "Settings");
    await connectApiKeyInSettings(page, {
      provider: "DeepSeek",
      slot: "deepseek",
      key: SECOND_STUB_KEY,
    });
    await expect(row).toContainText("Connected", { timeout: 30_000 });
    await openView(page, "Coach");
    await expect(chat.coachMessages, "it sends by itself once the key works").toContainText(
      [STUB_REPLY],
      { timeout: 30_000 },
    );
    await expect(chat.notice).toHaveCount(0);
  });

  test("a model the key cannot use is named when it is connected", async ({ openOnCoach }) => {
    const { page } = openOnCoach;
    openOnCoach.failRequests(() => STUB_FAILURES.modelNotFound);
    const row = await connectInSettings(page);
    await expect(row).toContainText("The chosen model isn’t available.", { timeout: 30_000 });
    await openOnCoach.shot("settings-model-not-available");
    await openView(page, "Coach");
    const { notice } = newChatPage(page);
    await expect(notice).toContainText("The chosen model isn’t available.");
    await expect(notice.getByRole("button", { name: "Pick another model" })).toBeVisible();
  });

  test("an address that answers wrongly warns at once, and the failed reply offers another AI", async ({
    openOnCoach,
  }) => {
    const { page } = openOnCoach;
    openOnCoach.failRequests(() => WRONG_ADDRESS);
    const row = await connectInSettings(page);
    const warning = "DeepSeek didn’t answer a test message, so replies may fail.";
    await expect(row).toContainText(warning, { timeout: 30_000 });
    await openOnCoach.shot("settings-not-answering");

    await openView(page, "Coach");
    const chat = newChatPage(page);
    await expect(chat.notice).toHaveAttribute("data-chat-notice", "ai-check");
    await expect(chat.notice).toContainText(warning);
    await expect(chat.notice.getByRole("button")).toHaveText(["Choose another AI", "Check again"]);
    await openOnCoach.shot("coach-not-answering");

    await chat.say(QUESTION);
    await expect(chat.notice, "the reply fails with a reason and a way out").toContainText(
      "DeepSeek refused this request.",
      { timeout: 30_000 },
    );
    await expect(chat.notice.getByRole("button")).toHaveText([
      "Choose another AI",
      "Retry",
      "Discard",
    ]);
    await expect(chat.stop).toHaveCount(0);
    await openOnCoach.shot("coach-reply-refused");

    openOnCoach.failRequests(null);
    await chat.retry.click();
    await expect(chat.coachMessages).toContainText([STUB_REPLY], { timeout: 30_000 });
    await expect(chat.notice, "a real reply clears the warning").toHaveCount(0);
  });

  test("an AI that works says so, and is not asked again after a restart", async ({
    openOnCoach,
  }) => {
    const { page, modelRequests } = openOnCoach;
    const row = await connectInSettings(page);
    await expect(row).toContainText("Connected", { timeout: 30_000 });
    await expect.poll(() => modelRequests.length).toBe(1);
    const again = await openOnCoach.restartCoachAndWindow();
    await expect(newChatPage(again).box).toBeEditable({ timeout: 45_000 });
    expect(modelRequests).toHaveLength(1);
  });
});
