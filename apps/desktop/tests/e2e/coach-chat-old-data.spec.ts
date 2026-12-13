import { chmod, cp, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";

const OLD_HOMES = resolve(
  import.meta.dirname,
  "../../../../packages/coach/tests/fixtures/old-desktop-home",
);
const REPLY = "Ninety easy minutes is a good start.";
const NEW_QUESTION = "Is an easy spin fine tomorrow?";
const NEW_REPLY = "Yes, keep it short and easy.";

async function makePrivate(path: string): Promise<void> {
  await chmod(path, 0o700);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) await makePrivate(join(path, entry.name));
    else await chmod(join(path, entry.name), 0o600);
  }
}

function oldVersionTest(folder: "waiting" | "plan-check") {
  return realCoachAppTest({
    timezone: "UTC",
    reply: (body) => (body.includes(NEW_QUESTION) ? NEW_REPLY : "Noted."),
    prepareHome: async (home) => {
      for (const part of ["store", "chat-queues", "archive", "data"]) {
        await cp(join(OLD_HOMES, folder, part), join(home, part), { recursive: true });
        await makePrivate(join(home, part));
      }
    },
  });
}

const waitingTest = oldVersionTest("waiting");
const checkTest = oldVersionTest("plan-check");

waitingTest(
  "US1.8 US5.1 FR-035: the old conversation, Plan, question and waiting messages are there, and a / message waits as a normal one that can be removed",
  async ({ app }, testInfo) => {
    const { page, provider } = app;
    const chat = newChatPage(page);
    await expect(chat.athleteMessages).toContainText([
      "Here are my winter notes.",
      "How long should the first long ride be?",
    ]);
    await expect(chat.coachMessages.first()).toContainText(REPLY);
    await expect(page.getByText("Which day suits the long ride?")).toBeVisible();
    await expect(page.locator('[data-coach-card="plan-change"]')).toHaveCount(1);
    await expect(chat.waitingItems).toContainText([
      "Here are two route ideas.",
      "/status",
      "I can also ride on Friday.",
    ]);
    await page.screenshot({ path: testInfo.outputPath("old-waiting-home.png") });

    await chat.waitingItems
      .filter({ hasText: "/status" })
      .getByRole("button", { name: /^Remove queued message/u })
      .click();
    await expect(chat.waitingItems).toHaveCount(2);

    await app.onboard();
    await expect(chat.waitingItems).toHaveCount(0, { timeout: 30_000 });
    await expect(chat.athleteMessages).toContainText(["I can also ride on Friday."]);
    expect(provider.requests.some(({ body }) => body.includes("/status"))).toBe(false);
    await expect(page.locator('[data-coach-card="plan-change"]')).toHaveCount(1);
  },
);

checkTest(
  "US5.7 FR-035: an old Plan Change check is gone, and a new message gets its answer",
  async ({ app }, testInfo) => {
    const { page } = app;
    const chat = newChatPage(page);
    await expect(chat.athleteMessages).toContainText(["How long should the first long ride be?"]);
    await expect(page.getByText("Please keep every ride under half an hour.")).toHaveCount(0);
    await expect(page.getByText("Did I read this right?")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("old-check-gone.png") });

    await app.onboard();
    await chat.say(NEW_QUESTION);
    await expect(chat.coachMessages.last()).toContainText(NEW_REPLY, { timeout: 30_000 });
  },
);
