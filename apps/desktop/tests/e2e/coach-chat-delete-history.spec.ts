import { expect, type Page } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  AS_WRITTEN,
  complete,
  FOUR_BY_TEN,
  FOUR_BY_TEN_ASK,
  fourByTen,
  preparing,
  scripted,
  signInToIntervals,
  WorkoutCalendarFake,
  workoutCard,
  type ScriptStep,
} from "../helpers/workout-calendar-fake.js";

const AFTER = "Can I ride long on Sunday?";
const AFTER_REPLY = "Yes, keep the first hour easy.";
const SENDING = "Wait until the workout is sent";

let calendar: WorkoutCalendarFake;
let script: ScriptStep[] = [];

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body) => (body.includes(AFTER) ? AFTER_REPLY : scripted(script)(body)),
  prepareHome: async (home) => {
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
  },
  launch: () => calendar.launch(),
});

test.afterEach(async () => {
  script = [];
  await calendar.stop();
});

async function openDelete(page: Page, scope: "Older than 90 days" | "Everything") {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const row = page.locator("[data-conversation-history]");
  await row.scrollIntoViewIfNeeded();
  await row.getByRole("button", { name: "Delete history…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete conversation history?" });
  await dialog.getByRole("radio", { name: scope }).check();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  return { row, dialog };
}

async function deleteHistory(page: Page, scope: "Older than 90 days" | "Everything") {
  const { row, dialog } = await openDelete(page, scope);
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect(row.getByRole("status")).toHaveText("History deleted.");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
}

async function showCard(page: Page): Promise<void> {
  const chat = newChatPage(page);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await chat.say(FOUR_BY_TEN_ASK);
  await expect(workoutCard(page).getByRole("heading")).toHaveText(FOUR_BY_TEN);
  await expect(chat.coachMessages.last()).toContainText(AS_WRITTEN);
}

test("US5.4 FR-037: Everything clears the messages and the waiting workout, and the first message after it gets an answer", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  await showCard(app.page);
  const chat = newChatPage(app.page);

  await deleteHistory(app.page, "Everything");
  await expect(workoutCard(app.page)).toHaveCount(0);
  await expect(chat.athleteMessages).toHaveCount(0);
  await expect(chat.coachMessages).toHaveCount(0);
  await app.page.screenshot({ path: testInfo.outputPath("after-everything.png") });

  await chat.say(AFTER);
  await expect(chat.athleteMessages).toHaveCount(1);
  await expect(chat.athleteMessages).toContainText([AFTER]);
  await expect(chat.coachMessages.last()).toContainText(AFTER_REPLY);
  expect(calendar.events.size, "nothing reached intervals.icu").toBe(0);
});

test("US5.5 #1457: a workout that is being sent refuses the delete and says so, then the delete works", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  await showCard(app.page);

  calendar.nextWrites("hold");
  await workoutCard(app.page).getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect.poll(() => calendar.writes.length).toBe(1);
  await app.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const row = app.page.locator("[data-conversation-history]");
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText(SENDING, { timeout: 30_000 });
  await expect(row.getByRole("button", { name: "Delete history…", exact: true })).toBeDisabled();
  await app.page.screenshot({ path: testInfo.outputPath("refused-while-sending.png") });

  calendar.deliverHeld();
  await expect.poll(() => calendar.events.size).toBe(1);
  await deleteHistory(app.page, "Everything");
  await expect(newChatPage(app.page).athleteMessages).toHaveCount(0);
});

test("US5.6: Older than 90 days keeps today's workout card, and it can still be sent", async ({
  app,
}) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  await showCard(app.page);

  await deleteHistory(app.page, "Older than 90 days");
  const card = workoutCard(app.page);
  await expect(card.getByRole("heading")).toHaveText(FOUR_BY_TEN);
  await expect(newChatPage(app.page).athleteMessages).toContainText([FOUR_BY_TEN_ASK]);
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect.poll(() => calendar.events.size).toBe(1);
});
