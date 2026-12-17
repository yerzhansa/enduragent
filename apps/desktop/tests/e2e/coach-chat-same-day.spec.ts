import { expect, type Locator, type Page } from "@playwright/test";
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

const THREE_BY_TEN = "3 × 10 min at 120 W";
const REMOVE_FAILED = "Couldn’t remove it from intervals.icu. Try again.";

async function sentAndRemoving(page: Page, open: (log: Locator) => Locator): Promise<Locator> {
  const card = await cardOnTheRideDay(page);
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  const log = page.getByRole("log");
  await expect(log).toContainText(`Sent ${FOUR_BY_TEN} (`);
  await open(log).click();
  const sheet = page.getByRole("dialog", { name: FOUR_BY_TEN });
  await expect(sheet).toBeVisible();
  calendar.nextWrites("hold-then-fail");
  await sheet.getByRole("button", { name: "Remove…" }).click();
  await sheet.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(sheet.locator("[data-custom-remove]")).toHaveAttribute(
    "data-custom-remove",
    "removing",
  );
  await expect
    .poll(() => calendar.writes.filter(({ method }) => method === "DELETE").length)
    .toBe(1);
  return sheet;
}

async function failureShown(page: Page, sheet: Locator): Promise<void> {
  calendar.deliverHeld();
  await expect(sheet.locator("[data-custom-remove]")).toHaveAttribute(
    "data-custom-remove",
    "failed",
  );
  await expect(sheet).toContainText(REMOVE_FAILED);
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  expect(
    [...calendar.events.values()].map(({ name }) => name),
    "the workout is still on intervals.icu",
  ).toContain(FOUR_BY_TEN);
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

test("FR-041: Open Calendar for a workout on another week keeps a running Remove and shows its failure", async ({
  app,
}, testInfo) => {
  await app.onboard();
  const page = app.page;
  const far = new Date(`${ride.date}T00:00:00Z`);
  far.setUTCDate(far.getUTCDate() + 35);
  const sheet = await sentAndRemoving(page, (log) =>
    log.getByRole("button", { name: "Open Calendar" }).first(),
  );
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
  script = preparing(complete(fourByTen(3, far.toISOString().slice(0, 10))), AS_WRITTEN);
  await newChatPage(page).say(FOUR_BY_TEN_ASK);
  await workoutCard(page).last().getByRole("button", { name: "Send to intervals.icu" }).click();
  const log = page.getByRole("log");
  await expect(log).toContainText(`Sent ${THREE_BY_TEN} (`);
  await log.getByRole("button", { name: "Open Calendar" }).last().click();
  await expect(page.locator("[data-custom-event-id]", { hasText: THREE_BY_TEN })).toBeVisible();
  await expect(
    page.locator("[data-custom-event-id]", { hasText: THREE_BY_TEN }),
    "the requested workout's tile is marked",
  ).toHaveAttribute("data-highlighted", "");
  await expect(page.locator(`[data-workout-id="${ride.id}"]`)).toHaveCount(0);
  await expect(sheet.locator("[data-custom-remove]")).toHaveAttribute(
    "data-custom-remove",
    "removing",
  );
  await page.screenshot({ path: testInfo.outputPath("removing-on-far-week.png") });
  await failureShown(page, sheet);
  await page.screenshot({ path: testInfo.outputPath("failed-on-far-week.png") });
});

test("FR-041: a Remove that fails after Next week still shows its failure", async ({
  app,
}, testInfo) => {
  await app.onboard();
  const page = app.page;
  const sheet = await sentAndRemoving(page, (log) =>
    log.getByRole("button", { name: "Open Calendar" }),
  );
  const next = page.getByRole("button", { name: "Next week", exact: true });
  for (let week = 0; week < 5; week += 1) await next.click();
  await expect(page.locator(`[data-workout-id="${ride.id}"]`)).toHaveCount(0);
  await expect(page.locator("[data-calendar-state=ready]")).toBeVisible();
  await failureShown(page, sheet);
  await page.screenshot({ path: testInfo.outputPath("failed-after-next-week.png") });
});

test("FR-044: a Replace send that lands while Calendar is open shows there at once", async ({
  app,
}, testInfo) => {
  await app.onboard();
  const card = await cardOnTheRideDay(app.page);
  await card.getByRole("radio", { name: /^Replace /u }).check();
  calendar.nextWrites("hold");
  await card.getByRole("button", { name: "Replace and send" }).click();
  await expect.poll(() => calendar.writes.length).toBeGreaterThan(0);
  await openCalendar(app.page);
  const planRide = app.page.locator(`[data-workout-id="${ride.id}"]`);
  await expect(app.page.locator("[data-custom-event-id]")).toHaveCount(0);
  await app.page.waitForTimeout(8_000);
  await expect(app.page.locator("[data-custom-event-id]")).toHaveCount(0);
  calendar.deliverHeld();
  await expect(app.page.locator("[data-custom-event-id]")).toContainText(`Custom${FOUR_BY_TEN}`);
  await expect(planRide).toHaveAttribute("data-replaced-by", FOUR_BY_TEN);
  await app.page.screenshot({ path: testInfo.outputPath("send-landed-on-calendar.png") });
});

test("FR-042: Open Calendar for a far workout while a Restore meets a deleted workout says so and writes nothing", async ({
  app,
}, testInfo) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnTheRideDay(page);
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  const log = page.getByRole("log");
  await expect(log).toContainText(`Sent ${FOUR_BY_TEN} (`);
  const far = new Date(`${ride.date}T00:00:00Z`);
  far.setUTCDate(far.getUTCDate() + 35);
  script = preparing(complete(fourByTen(3, far.toISOString().slice(0, 10))), AS_WRITTEN);
  await newChatPage(page).say(FOUR_BY_TEN_ASK);
  await workoutCard(page).last().getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect(log).toContainText(`Sent ${THREE_BY_TEN} (`);
  const own = [...calendar.events.values()].find(({ name }) => name === FOUR_BY_TEN);
  if (own === undefined) throw new TypeError("The first workout is not on intervals.icu.");
  calendar.events.set(own.id, { ...own, moving_time: 2_400 });
  await log.getByRole("button", { name: "Open Calendar" }).first().click();
  const sheet = page.getByRole("dialog", { name: FOUR_BY_TEN });
  await expect(sheet).toContainText("Changed in intervals.icu. It’s now 40m.");
  const writes = calendar.writes.length;
  let release: () => void = () => undefined;
  try {
    const held = calendar.holdNextRead(own.id, new Promise((resolve) => (release = resolve)));
    await sheet.getByRole("button", { name: /^Restore /u }).click();
    await held.reached;
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Coach", exact: true })
      .click();
    await log.getByRole("button", { name: "Open Calendar" }).last().click();
    const farTile = page.locator("[data-custom-event-id]", { hasText: THREE_BY_TEN });
    await expect(farTile).toHaveAttribute("data-highlighted", "");
    await expect(sheet.getByRole("button", { name: /Restoring/u })).toBeDisabled();
    calendar.events.delete(own.id);
  } finally {
    release();
  }
  await expect(sheet.getByRole("status")).toHaveText("Not on intervals.icu");
  await expect(sheet.locator("[data-custom-changed]")).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: /^(Keep|Restore) /u })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Close", exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  expect(calendar.writes.slice(writes), "nothing is written to intervals.icu").toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("gone-on-far-week.png") });
  await sheet.getByRole("button", { name: /^Show the week of /u }).click();
  await expect(page.locator("[data-custom-event-id]", { hasText: FOUR_BY_TEN })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(sheet).toHaveCount(0);
});
