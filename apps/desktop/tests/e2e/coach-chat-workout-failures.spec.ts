import { expect, type Page } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  AS_WRITTEN,
  complete,
  deferred,
  FOUR_BY_TEN,
  FOUR_BY_TEN_ASK,
  fourByTen,
  preparing,
  revising,
  scripted,
  signInToIntervals,
  today,
  WorkoutCalendarFake,
  workoutCard,
  type ScriptStep,
} from "../helpers/workout-calendar-fake.js";

let calendar: WorkoutCalendarFake;
let script: ScriptStep[] = [];

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body) => scripted(script)(body),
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

const UNSURE = "I’ll check intervals.icu first, so nothing is sent twice.";
const posts = () => calendar.writes.filter(({ method }) => method === "POST");

function dayAfter(days: number): string {
  const day = new Date(`${today()}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

async function cardReady(page: Page, ask = FOUR_BY_TEN_ASK): Promise<void> {
  await newChatPage(page).say(ask);
  await expect(workoutCard(page).getByRole("button", { name: /^Send/u })).toBeEnabled();
}

test("US2.2: the card is ready and the calendar is empty until Send, and then it has the workout once", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await cardReady(app.page);
  expect(calendar.writes).toEqual([]);
  expect(calendar.events.size).toBe(0);

  await workoutCard(app.page).getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect(workoutCard(app.page)).toHaveCount(0);
  expect(posts()).toEqual([{ method: "POST", name: FOUR_BY_TEN }]);
  expect([...calendar.events.values()]).toMatchObject([
    { name: FOUR_BY_TEN, start_date_local: `${today()}T00:00:00` },
  ]);
  await app.page.screenshot({ path: testInfo.outputPath("sent.png") });
});

test("US2.4: a lost answer during a send is looked up, and the workout is written once", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await cardReady(app.page);
  calendar.nextWrites("lose-the-answer");
  const card = workoutCard(app.page);
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect(card).toContainText(UNSURE);
  await app.page.screenshot({ path: testInfo.outputPath("unsure.png") });

  await card.getByRole("button", { name: "Check and try again" }).click();
  await expect(card).toHaveCount(0);
  expect(posts()).toHaveLength(1);
  expect(calendar.events.size).toBe(1);
});

test("US2.4: a quit during a send writes the workout once, also when the write arrives late", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await cardReady(app.page);
  calendar.nextWrites("hold");
  await workoutCard(app.page).getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect(workoutCard(app.page)).toContainText("Sending to intervals.icu…");
  await expect.poll(() => posts().length).toBe(1);

  const page = await app.relaunch();
  await signInToIntervals(page, calendar);
  const card = workoutCard(page);
  await expect(card).toContainText(UNSURE);
  await page.screenshot({ path: testInfo.outputPath("after-the-quit.png") });
  calendar.deliverHeld();
  await card.getByRole("button", { name: "Check and try again" }).click();
  await expect(card).toHaveCount(0);
  expect(posts()).toHaveLength(1);
  expect(calendar.events.size).toBe(1);
});

test("US2.6: one refused workout of three leaves two sent and offers a retry of the rest", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  const rides = [1, 2, 3].map((days) => fourByTen(2, dayAfter(days)));
  const named = rides.map((ride, index) => ({
    ...ride,
    workout: { ...ride.workout, name: ["Openers", "Threshold", "Easy spin"][index] ?? "Ride" },
  }));
  script = preparing(complete(...named), "Here are three rides for the week.");
  await cardReady(app.page, "plan three rides for the next three days");
  const card = workoutCard(app.page);
  await expect(card.getByRole("button", { name: "Send 3 workouts" })).toBeVisible();

  calendar.nextWrites("lands", "refuse");
  await card.getByRole("button", { name: "Send 3 workouts" }).click();
  const rows = card.getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("sent to intervals.icu");
  await expect(rows.nth(1)).toContainText("not sent: intervals.icu refused it");
  await expect(rows.nth(2)).toContainText("not sent");
  await app.page.screenshot({ path: testInfo.outputPath("two-left.png") });
  expect(calendar.events.size).toBe(1);

  await card.getByRole("button", { name: "Retry remaining" }).click();
  await expect(card).toHaveCount(0);
  expect([...calendar.events.values()].map(({ name }) => name)).toEqual([
    "Openers",
    "Threshold",
    "Easy spin",
  ]);
});

test("US2.7: a card that changes as Send is clicked is not sent, and Send works on the new version", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await cardReady(app.page);
  const card = workoutCard(app.page);

  const change = deferred();
  script = revising(fourByTen(2), "I updated the workout above.", change.promise);
  await newChatPage(app.page).say("make it 50 min");
  await expect
    .poll(() => app.provider.requests.filter(({ body }) => body.includes("make it 50 min")).length)
    .toBeGreaterThan(1);
  await app.page.evaluate(() => {
    setTimeout(() => {
      const until = Date.now() + 5_000;
      while (Date.now() < until);
      const buttons = document.querySelectorAll<HTMLButtonElement>(
        '[data-coach-card="workout"] button',
      );
      [...buttons].find((button) => button.textContent === "Send to intervals.icu")?.click();
    }, 0);
  });
  change.resolve();

  await expect(card).toContainText(
    "Not sent: this workout just changed, so check it and send again.",
  );
  await expect(card.getByRole("heading")).toHaveText("2 × 10 min at 120 W");
  await app.page.screenshot({ path: testInfo.outputPath("changed.png") });
  expect(calendar.writes).toEqual([]);

  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect(card).toHaveCount(0);
  expect(posts()).toEqual([{ method: "POST", name: "2 × 10 min at 120 W" }]);
});

test("EC-07: Stop ends only the Coach's reply, and a running send finishes", async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await cardReady(app.page);
  calendar.nextWrites("hold");
  const card = workoutCard(app.page);
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect(card).toContainText("Sending to intervals.icu…");
  await expect.poll(() => posts().length).toBe(1);

  const chat = newChatPage(app.page);
  script = [{ stallAfter: "Let me look", rest: new Promise<string>(() => undefined) }];
  await chat.say("How hard is it?");
  await expect(chat.coachMessages.last()).toContainText("Let me look");
  await chat.stop.click();
  await expect(chat.discard).toBeVisible();
  await expect(card).toContainText("Sending to intervals.icu…");

  calendar.deliverHeld();
  await expect(card).toHaveCount(0);
  expect(posts()).toHaveLength(1);
  expect(calendar.events.size).toBe(1);
});

test("FR-014: the lines of decided cards show in the conversation (3b, B28, B24)", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await cardReady(app.page);
  calendar.nextWrites("lose-the-answer");
  const card = workoutCard(app.page);
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect(card).toContainText(UNSURE);
  const [written] = calendar.events.values();
  if (written === undefined) throw new Error("the lost write did not land");
  calendar.events.set(written.id + 1, { ...written, id: written.id + 1 });

  await card.getByRole("button", { name: "Check and try again" }).click();
  await expect(card).toHaveCount(0);
  const lines = app.page.locator('[data-coach-card-line="workout"]');
  const named = `${FOUR_BY_TEN} \\(.+\\)`;
  await expect(lines).toHaveText([
    new RegExp(`^Sent ${named} to intervals\\.icu\\. Open Calendar$`, "u"),
    new RegExp(`^${named} may be in intervals\\.icu twice; you can delete one copy there\\.$`, "u"),
  ]);

  script = preparing(complete({ kind: "delete", eventId: written.id }), "Here it is.");
  await newChatPage(app.page).say("remove the first copy");
  await card.getByRole("button", { name: "Delete from intervals.icu" }).click();
  await expect(card).toHaveCount(0);
  await expect(lines.last()).toHaveText(
    new RegExp(`^Deleted ${named} from intervals\\.icu\\.$`, "u"),
  );
  expect(calendar.events.has(written.id)).toBe(false);
  await app.page.screenshot({ path: testInfo.outputPath("decided-lines.png") });
});
