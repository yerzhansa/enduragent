import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  AS_WRITTEN,
  complete,
  deferred,
  expectOnlyTheFake,
  signInToIntervals,
  FOUR_BY_TEN,
  FOUR_BY_TEN_ASK,
  fourByTen,
  preparing,
  revising,
  scripted,
  WorkoutCalendarFake,
  workoutCard,
  type ScriptStep,
} from "../helpers/workout-calendar-fake.js";

const MILLION = 1_000_000;
let calendar: WorkoutCalendarFake;
let script: ScriptStep[] = [];

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body) => scripted(script)(body),
  prepareHome: async (home) => {
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
    await writeFile(
      join(home, "config", "daily-spend-cap.json"),
      JSON.stringify({ version: 2, dailyCapUsd: 0.05, mode: "enforce" }),
      { mode: 0o600 },
    );
  },
  launch: () => calendar.launch(),
});

test.afterEach(async () => {
  script = [];
  await calendar.stop();
});

test("US2.1: the 4 x 10 request shows one card below its reply, and it says that the steps add up to 1h 30m", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  const chat = newChatPage(app.page);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await chat.say(FOUR_BY_TEN_ASK);

  const card = workoutCard(app.page);
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("heading")).toHaveText(FOUR_BY_TEN);
  await expect(card).toContainText("You asked for 50m; these steps add up to 1h 30m.");
  await expect(chat.coachMessages.last()).toContainText(AS_WRITTEN);
  const below = () =>
    card.evaluate((element, said) => {
      const reply = [...document.querySelectorAll('[role="log"] article')].find((article) =>
        article.textContent?.includes(said),
      );
      return reply !== undefined && Boolean(reply.compareDocumentPosition(element) & 4);
    }, AS_WRITTEN);
  await expect.poll(below, "the card stands below the reply that made it").toBe(true);
  await app.page.screenshot({ path: testInfo.outputPath("card.png") });
  expect(calendar.writes, "nothing is written before Send").toEqual([]);
});

async function recordRows(page: Page): Promise<() => Promise<readonly Frame[]>> {
  await page.evaluate(() => {
    const page = window as unknown as { frames: Frame[] };
    page.frames = [];
    let last = "";
    let sent = false;
    new MutationObserver(() => {
      const running = document.querySelector("[data-chat-reply]") !== null;
      const rows = [...document.querySelectorAll('[role="log"] [data-row]')].map(
        (row) => `${row.getAttribute("data-row")} ${row.textContent ?? ""}`,
      );
      const send = [...document.querySelectorAll('[data-coach-card="workout"] button')].find(
        (button) => button.textContent?.trim() === "Send to intervals.icu",
      );
      if (!sent && running && send instanceof HTMLButtonElement && !send.disabled) {
        sent = true;
        send.click();
        page.frames.push({ running, rows, pressed: true });
      }
      const order = `${running} ${rows.join("\n")}`;
      if (order !== last) page.frames.push({ running, rows, pressed: false });
      last = order;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  return () => page.evaluate(() => (window as unknown as { frames: Frame[] }).frames);
}

interface Frame {
  readonly running: boolean;
  readonly rows: readonly string[];
  readonly pressed: boolean;
}

const SENT = `Sent ${FOUR_BY_TEN} (`;

test("FR-028: the card, and its Sent line after Send during the reply, show below the request and the reply in every frame", async ({
  app,
}) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  const frames = await recordRows(app.page);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await newChatPage(app.page).say(FOUR_BY_TEN_ASK);
  await expect(app.page.getByRole("log")).toContainText(SENT);
  await expect(app.page.locator("[data-chat-reply]")).toHaveCount(0);

  const recorded = await frames();
  const at = (rows: readonly string[], shown: (row: string) => boolean) => rows.findIndex(shown);
  const card = (row: string) => row.startsWith("workout:");
  const sent = (row: string) => row.includes(SENT);
  for (const { rows } of recorded) {
    const above = Math.max(
      at(rows, (row) => row.includes(FOUR_BY_TEN_ASK)),
      at(rows, (row) => row.includes(AS_WRITTEN)),
    );
    for (const below of [card, sent]) {
      const index = at(rows, below);
      if (index >= 0) expect(index, rows.join("\n")).toBeGreaterThan(above);
    }
  }
  const whileRunning = recorded.filter(({ running }) => running);
  expect(
    whileRunning.some(({ rows }) => rows.some(card)),
    "the card showed while the reply ran",
  ).toBe(true);
  expect(
    whileRunning.some(({ pressed }) => pressed),
    "Send was pressed while the reply ran",
  ).toBe(true);
  expect(calendar.writes.filter(({ method }) => method === "POST")).toEqual([
    { method: "POST", name: FOUR_BY_TEN },
  ]);
});

test("US2.3: make it 50 min changes the same card, and no second card appears", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  const chat = newChatPage(app.page);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await chat.say(FOUR_BY_TEN_ASK);
  const card = workoutCard(app.page);
  await expect(card.getByRole("heading")).toHaveText(FOUR_BY_TEN);

  script = revising(fourByTen(2), "I updated the workout above: two repeats instead of four.");
  await chat.say("make it 50 min");
  await expect(card.getByRole("heading")).toHaveText("2 × 10 min at 120 W");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Updated");
  await expect(card).toContainText(/Duration 1h\s30m → 50m · Repeats 4 → 2/u);
  await expect(card).not.toContainText("You asked for");
  await app.page.screenshot({ path: testInfo.outputPath("updated.png") });
  expect(calendar.writes).toEqual([]);
});

test("EC-04: Stop while the Coach prepares a workout leaves no card, and the next request makes one", async ({
  app,
}) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  const chat = newChatPage(app.page);
  const never = deferred();
  script = preparing(complete(fourByTen()), AS_WRITTEN, never.promise);
  await chat.say(FOUR_BY_TEN_ASK);
  await expect(app.page.locator("[data-chat-reply]")).toContainText("Coach is replying…");
  await expect
    .poll(() => app.provider.requests.some(({ body }) => body.includes(FOUR_BY_TEN_ASK)))
    .toBe(true);
  await chat.stop.click();
  await expect(chat.discard).toBeVisible();
  await expect(workoutCard(app.page)).toHaveCount(0);
  await chat.discard.click();

  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await chat.say(FOUR_BY_TEN_ASK);
  await expect(workoutCard(app.page).getByRole("heading")).toHaveText(FOUR_BY_TEN);
  never.resolve();
  await expect(workoutCard(app.page)).toHaveCount(1);
});

test("EC-10: Send to intervals.icu works while the daily limit holds messages", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  const chat = newChatPage(app.page);
  const call = {
    name: "prepare_workout_changes",
    arguments: { preparation: complete(fourByTen()) },
  };
  script = [
    { toolCalls: [call] },
    { stallAfter: AS_WRITTEN, rest: Promise.resolve(""), inputTokens: MILLION },
  ];
  await chat.say(FOUR_BY_TEN_ASK);
  await expect(chat.notice).toContainText("spend cap, so new messages wait until tomorrow.");
  await chat.say("And for tomorrow?");
  await expect(chat.waitingItems).toContainText(["And for tomorrow?"]);

  const card = workoutCard(app.page);
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect(card).toHaveCount(0);
  expect(calendar.events.size).toBe(1);
  await expect(chat.waitingItems).toContainText(["And for tomorrow?"]);
  await app.page.screenshot({ path: testInfo.outputPath("sent-at-the-limit.png") });
});

test("FR-015: the card is there after a restart, with no new AI call", async ({ app }) => {
  await app.onboard();
  await signInToIntervals(app.page, calendar);
  const chat = newChatPage(app.page);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await chat.say(FOUR_BY_TEN_ASK);
  await expect(workoutCard(app.page).getByRole("heading")).toHaveText(FOUR_BY_TEN);
  const replies = app.provider.requests.filter(({ stream }) => stream).length;

  const page = await app.relaunch();
  await expect(workoutCard(page).getByRole("heading")).toHaveText(FOUR_BY_TEN);
  await expect(workoutCard(page)).toContainText("You asked for 50m; these steps add up to 1h 30m.");
  expect(app.provider.requests.filter(({ stream }) => stream)).toHaveLength(replies);
});

test("US2.5, US2.9: with no intervals.icu at the start the card shows, Send says to connect, and Send works after Connect", async ({
  app,
}, testInfo) => {
  await app.onboard();
  await expectOnlyTheFake(calendar);
  const chat = newChatPage(app.page);
  script = preparing(complete(fourByTen()), AS_WRITTEN);
  await chat.say(FOUR_BY_TEN_ASK);
  const card = workoutCard(app.page);
  await card.getByRole("button", { name: "Send to intervals.icu" }).click();
  await expect(card).toContainText("Connect intervals.icu to send workouts.");
  await app.page.screenshot({ path: testInfo.outputPath("not-connected.png") });
  expect(calendar.writes).toEqual([]);

  await card.getByRole("button", { name: "Connect intervals.icu" }).click();
  await signInToIntervals(app.page, calendar);
  const send = card.getByRole("button", { name: "Send to intervals.icu" });
  await expect(send, "the next look of the feed clears the note").toBeEnabled({ timeout: 30_000 });
  await send.click();
  await expect(card).toHaveCount(0);
  expect(calendar.events.size).toBe(1);
});
