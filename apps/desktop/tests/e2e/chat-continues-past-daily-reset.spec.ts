import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";

const QUESTION_BEFORE = "My left knee is sore after Sunday's ride.";
const REPLY_BEFORE = "Rest the knee today, then ride easy tomorrow.";
const QUESTION_AFTER = "Should I still ride this evening?";
const REPLY_AFTER = "Yes, 40 minutes easy, and stop if the knee hurts.";
const RESET_HOUR_UTC = 4;
const DEFER_WINDOW_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

function lastTurnBeforeResetHour(now: number): string {
  const today = new Date(now);
  const resetToday = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
    RESET_HOUR_UTC,
  );
  const lastReset = now >= resetToday ? resetToday : resetToday - DAY_MS;
  const fiveToReset = lastReset - 5 * 60_000;
  return new Date(
    now - fiveToReset > DEFER_WINDOW_MS + 60_000 ? fiveToReset : fiveToReset - DAY_MS,
  ).toISOString();
}

async function seedConversationBeforeResetHour(athleteHome: string): Promise<void> {
  const at = lastTurnBeforeResetHour(Date.now());
  const line = (value: object) => `${JSON.stringify(value)}\n`;
  for (const child of ["sessions", "transcripts"]) {
    await mkdir(join(athleteHome, child), { recursive: true, mode: 0o700 });
  }
  await writeFile(
    join(athleteHome, "sessions", "desktop.jsonl"),
    line({ role: "user", content: QUESTION_BEFORE, ts: at }) +
      line({ role: "assistant", content: REPLY_BEFORE, ts: at }),
    { mode: 0o600 },
  );
  await writeFile(
    join(
      athleteHome,
      "transcripts",
      `${createHash("sha256").update("desktop").digest("hex")}.jsonl`,
    ),
    line({
      version: 1,
      kind: "turn-completed",
      chatId: "desktop",
      turnId: "turn-before-reset",
      completedAt: at,
      athleteText: QUESTION_BEFORE,
      coachText: REPLY_BEFORE,
    }),
    { mode: 0o600 },
  );
}

const test = realCoachAppTest({
  timezone: "UTC",
  newChat: true,
  reply: () => REPLY_AFTER,
  prepareHome: seedConversationBeforeResetHour,
});

test("the coach conversation continues past the daily reset hour", async ({ app }, testInfo) => {
  test.setTimeout(240_000);
  const { page, provider } = app;
  const shell = page.locator("[data-shell]");
  const conversation = page.getByRole("log", { name: "Coach conversation" });
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await app.onboard();
  await expect(
    conversation.getByText(REPLY_BEFORE),
    "the conversation saved before 04:00 is on the Coach page",
  ).toBeVisible({ timeout: 30_000 });
  await shot("01-before-the-reset-hour");

  await newChatPage(page).say(QUESTION_AFTER);
  await expect(conversation.getByText(REPLY_AFTER)).toBeVisible({ timeout: 20_000 });
  expect(
    provider.turnRequest(QUESTION_AFTER),
    "the coach still has the message sent before 04:00 in context",
  ).toContain(QUESTION_BEFORE);

  await page.reload();
  await expect(shell).toHaveAttribute("data-shell", "app", { timeout: 30_000 });
  await expect(conversation.getByText(REPLY_AFTER)).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1_000);
  await shot("02-after-the-reset-hour");
  await expect(
    conversation.getByText(QUESTION_BEFORE),
    "the message sent before 04:00 is still in the conversation after it",
  ).toBeVisible();
  await expect(conversation.getByText(REPLY_BEFORE)).toBeVisible();
  await expect(conversation.getByText(QUESTION_AFTER)).toBeVisible();
  await expect(
    page.getByText(/fresh session/iu),
    "the coach does not announce a fresh session",
  ).toHaveCount(0);

  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Past chats", exact: true }),
    "no Past chats exists to split the conversation into",
  ).toHaveCount(0);
  await shot("03-one-conversation");
});
