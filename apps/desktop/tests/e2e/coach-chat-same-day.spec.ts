import { expect, type Page } from "@playwright/test";
import { seedActivePlan, type PlanRide } from "../helpers/custom-workouts-app.js";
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
  today,
  WorkoutCalendarFake,
  workoutCard,
  type ScriptStep,
} from "../helpers/workout-calendar-fake.js";

let calendar: WorkoutCalendarFake;
let script: ScriptStep[] = [];
let ride: PlanRide;

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body) => scripted(script)(body),
  prepareHome: async (home) => {
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
    ride = await seedActivePlan(home, today());
  },
  launch: () => calendar.launch(),
});

test.afterEach(async () => {
  script = [];
  await calendar.stop();
});

async function cardOnTheRideDay(page: Page) {
  await signInToIntervals(page, calendar);
  script = preparing(complete(fourByTen(4, ride.date)), AS_WRITTEN);
  await newChatPage(page).say(FOUR_BY_TEN_ASK);
  const card = workoutCard(page);
  await expect(card.getByRole("radiogroup")).toBeVisible();
  return card;
}

async function openCalendar(page: Page): Promise<void> {
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation.getByRole("button", { name: "Calendar", exact: true }).click();
  await expect(page.locator(`[data-workout-id="${ride.id}"]`)).toBeVisible();
}

test("US11.1: on a day with a Plan ride, Add alongside is selected first", async ({
  app,
}, testInfo) => {
  await app.onboard();
  const card = await cardOnTheRideDay(app.page);
  const choices = card.getByRole("radiogroup");
  await expect(choices).toContainText(`Your Plan has ${ride.name}`);
  await expect(choices.getByRole("radio", { name: /^Add alongside/u })).toBeChecked();
  await expect(choices.getByRole("radio", { name: /^Replace /u })).not.toBeChecked();
  await expect(card.getByRole("button", { name: "Send to intervals.icu" })).toBeEnabled();
  await app.page.screenshot({ path: testInfo.outputPath("add-alongside.png") });
  expect(calendar.writes, "nothing is written before Send").toEqual([]);
});

test("US11.2: Replace marks the Plan ride only after the send", async ({ app }, testInfo) => {
  await app.onboard();
  const card = await cardOnTheRideDay(app.page);
  await card.getByRole("radio", { name: /^Replace /u }).check();
  const send = card.getByRole("button", { name: "Replace and send" });
  await expect(send).toBeEnabled();
  await app.page.screenshot({ path: testInfo.outputPath("replace-chosen.png") });

  await openCalendar(app.page);
  const planRide = app.page.locator(`[data-workout-id="${ride.id}"]`);
  await expect(planRide, "the Plan ride is not marked before the send").not.toHaveAttribute(
    "data-replaced-by",
  );

  await app.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
  await send.click();
  await expect(app.page.getByRole("log")).toContainText(`Sent ${FOUR_BY_TEN} (`);

  await openCalendar(app.page);
  await expect(planRide).toHaveAttribute("data-replaced-by", FOUR_BY_TEN);
  await expect(planRide).toContainText(`${ride.name}Replaced by ${FOUR_BY_TEN}`);
  await expect(app.page.locator("[data-custom-event-id]")).toContainText(`Custom${FOUR_BY_TEN}`);
  await app.page.screenshot({ path: testInfo.outputPath("replaced.png") });
});

test("FR-044: the Sent line opens the workout in Calendar", async ({ app }, testInfo) => {
  await app.onboard();
  const card = await cardOnTheRideDay(app.page);
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  const log = app.page.getByRole("log");
  await expect(log).toContainText(`Sent ${FOUR_BY_TEN} (`);
  await log.getByRole("button", { name: "Open Calendar" }).click();
  const sheet = app.page.getByRole("dialog", { name: FOUR_BY_TEN });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("Custom workout");
  await expect(sheet).toContainText("On intervals.icu");
  await expect(app.page.locator(`[data-workout-id="${ride.id}"]`)).not.toHaveAttribute(
    "data-replaced-by",
  );
  await app.page.screenshot({ path: testInfo.outputPath("opened-from-chat.png") });
});

test("FR-044: the Sent line opens the workout even when an earlier visit left the Approve sheet open", async ({
  app,
}, testInfo) => {
  await app.onboard();
  const card = await cardOnTheRideDay(app.page);
  await openCalendar(app.page);
  const approve = app.page.locator("[data-approve-sheet]");
  await expect(approve).toBeVisible();
  await app.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  const log = app.page.getByRole("log");
  await expect(log).toContainText(`Sent ${FOUR_BY_TEN} (`);
  await log.getByRole("button", { name: "Open Calendar" }).click();
  const sheet = app.page.getByRole("dialog", { name: FOUR_BY_TEN });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("heading", { name: FOUR_BY_TEN })).toBeFocused();
  await expect(approve).toHaveCount(0);
  await app.page.screenshot({ path: testInfo.outputPath("opened-over-approve.png") });
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(approve, "the Plan approval is still waiting").toBeVisible();
});

test("US11.3: a refused Replace says in one line that the Plan ride stays", async ({ app }) => {
  await app.onboard();
  const card = await cardOnTheRideDay(app.page);
  await card.getByRole("radio", { name: /^Replace /u }).check();
  calendar.nextWrites("refuse");
  await card.getByRole("button", { name: "Replace and send" }).click();
  await expect(card.locator("[data-tone]")).toHaveText([
    `intervals.icu refused this day, so ${ride.name} stays in your Plan.`,
  ]);
  await openCalendar(app.page);
  await expect(app.page.locator(`[data-workout-id="${ride.id}"]`)).not.toHaveAttribute(
    "data-replaced-by",
  );
});
