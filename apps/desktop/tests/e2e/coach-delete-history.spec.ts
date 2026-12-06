import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { listLegacyDesktopFiles } from "../../../../packages/coach/src/coach-timeline/legacy-files.js";
import {
  attachmentBytesPath,
  countInStore,
  formatCompactionNote,
  seedThreeConversations,
  writeDailyNote,
} from "../helpers/coach-timeline-seed.js";
import { realCoachAppTest, sendToCoach } from "../helpers/real-coach-app.js";

const TIMEZONE = "Europe/Madrid";
const QUESTION = "Is today a rest day?";
const REPLY = "Yes, rest today and ride tomorrow.";
const AFTER_ERASE = "Can I ride long on Sunday?";
const AFTER_ERASE_REPLY = "Yes, keep the first hour easy.";
const OLD_LINE = "Here are my notes from the weekend rides.";
const CURRENT_LINE = "The upload failed halfway.";
const ATTACHMENTS = ["att-a01", "att-a02", "att-a03"] as const;
const COMPACTION_MARKER = "### Compaction summary";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());

const test = realCoachAppTest({
  timezone: TIMEZONE,
  reply: (body) =>
    body.includes(AFTER_ERASE) ? AFTER_ERASE_REPLY : body.includes(QUESTION) ? REPLY : "null",
  prepareHome: async (athleteHome) => {
    await seedThreeConversations(athleteHome);
    await writeDailyNote(
      athleteHome,
      "1998-03-02",
      `Felt rested.\n${formatCompactionNote("Old talk about hills.")}\nLong ride planned.`,
    );
    await writeDailyNote(
      athleteHome,
      today,
      `Rode easy.\n${formatCompactionNote("Recent talk about the knee.")}`,
    );
  },
});

const note = (athleteHome: string, day: string): string =>
  readFileSync(join(athleteHome, "memory", `${day}.md`), "utf8");

const legacyFiles = (athleteHome: string): readonly string[] =>
  listLegacyDesktopFiles(athleteHome, "darwin").all;

async function deleteHistory(
  page: Page,
  scope: "Older than 90 days" | "Everything",
  shot: (name: string) => Promise<unknown>,
  name: string,
): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const row = page.locator("[data-conversation-history]");
  await row.scrollIntoViewIfNeeded();
  const open = row.getByRole("button", { name: "Delete history…", exact: true });
  await expect(open, "Delete history is enabled once the coach is idle").toBeEnabled({
    timeout: 30_000,
  });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Delete conversation history?" });
  await expect(dialog.getByRole("radio", { name: "Older than 90 days" })).toBeChecked();
  await dialog.getByRole("radio", { name: scope }).check();
  await shot(`${name}-dialog`);
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect(row.getByRole("status")).toHaveText("History deleted.");
  await shot(`${name}-settings`);
}

async function openCoach(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
  await expect(page.getByRole("combobox", { name: "Message your coach" })).toBeVisible();
}

test("Delete history removes old entries, their files and summaries, then everything, and the next message still reaches the coach", async ({
  app,
}, testInfo) => {
  test.setTimeout(240_000);
  const { page, athleteHome } = app;
  const conversation = page.getByRole("log", { name: "Coach conversation" });
  const row = page.locator("[data-conversation-history]");
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await app.onboard();
  await expect(
    conversation.getByText(OLD_LINE),
    "the 1998 Past chat was moved into the timeline",
  ).toBeVisible({ timeout: 30_000 });
  await sendToCoach(page, QUESTION);
  await expect(conversation.getByText(REPLY)).toBeVisible({ timeout: 30_000 });
  expect(legacyFiles(athleteHome), "the legacy files are kept until a delete").not.toEqual([]);
  for (const id of ATTACHMENTS) expect(existsSync(attachmentBytesPath(athleteHome, id))).toBe(true);

  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText(/Kept on this computer: \d+ messages since 2 Mar 1998\./u);
  await shot("01-history-before");

  await deleteHistory(page, "Older than 90 days", shot, "02-ninety-days");
  await expect(row, "only today's messages are kept").not.toContainText("1998");
  await expect(row).toContainText(/Kept on this computer: \d+ messages since /u);
  for (const id of ATTACHMENTS) {
    expect(existsSync(attachmentBytesPath(athleteHome, id)), `${id} bytes are removed`).toBe(false);
  }
  expect(await countInStore(athleteHome, "SELECT COUNT(*) AS count FROM chat_attachment")).toBe(0);
  expect(legacyFiles(athleteHome), "the legacy files are removed").toEqual([]);
  expect(note(athleteHome, "1998-03-02"), "the old summary block is removed").toBe(
    "Felt rested.\nLong ride planned.",
  );
  expect(note(athleteHome, today), "today's summary block stays").toContain(
    "Recent talk about the knee.",
  );

  await openCoach(page);
  await expect(conversation.getByText(REPLY)).toBeVisible();
  await expect(conversation.getByText(QUESTION)).toBeVisible();
  await expect(conversation.getByText(OLD_LINE), "the 1998 entries are gone").toHaveCount(0);
  await expect(conversation.getByText(CURRENT_LINE)).toHaveCount(0);
  await expect(
    conversation.getByRole("article", { name: "Choice consequence" }),
    "the 1998 choice went with its entries",
  ).toHaveCount(0);
  await expect(
    conversation
      .getByRole("status")
      .filter({ hasText: "Start of your conversation with your coach" }),
  ).not.toContainText("1998");
  await shot("03-ninety-days-timeline");

  await deleteHistory(page, "Everything", shot, "04-everything");
  await expect(row).toContainText("Nothing is kept on this computer yet.");
  expect(legacyFiles(athleteHome)).toEqual([]);
  expect(
    await countInStore(athleteHome, "SELECT COUNT(*) AS count FROM coach_timeline_entry"),
  ).toBe(0);
  expect(note(athleteHome, today), "every summary block is removed").not.toContain(
    COMPACTION_MARKER,
  );
  expect(note(athleteHome, today), "the athlete's own note stays").toContain("Rode easy.");

  await openCoach(page);
  await expect(conversation.locator("[data-message-id]"), "the timeline is empty").toHaveCount(0);
  await shot("05-everything-timeline");

  await sendToCoach(page, AFTER_ERASE);
  await expect(
    conversation.getByText(AFTER_ERASE_REPLY),
    "the first message after Delete everything is sent and answered",
  ).toBeVisible({ timeout: 30_000 });
  await expect(conversation.getByText(AFTER_ERASE)).toBeVisible();
  await shot("06-first-message-after-everything");
});
