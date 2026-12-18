import { expect, test } from "@playwright/test";
import type {
  TimelinePageItem,
  WorkoutCardItem,
  WorkoutCardView,
} from "@enduragent/coach-contract";
import { watchFocusNeverLost } from "../helpers/focus-never-lost.js";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { clickBackIntoLog } from "../helpers/mouse-trip.js";
import { createNewChatFeed, turnItem } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";

const TODAY = "1998-12-08";
const RIDE: WorkoutCardItem = {
  id: "workout-1",
  change: "create",
  sport: "cycling",
  before: null,
  after: {
    name: "Easy spin",
    date: "1998-12-09",
    durationSeconds: 3_000,
    trainingLoad: null,
    description: null,
    power: null,
    steps: [],
  },
  mismatch: null,
  delivery: "not-tried",
};
const view = (state: WorkoutCardView["state"]): WorkoutCardView => ({
  setId: "set-1",
  revision: 1,
  entrySeq: null,
  workouts: [RIDE],
  state,
});
const ASKED = turnItem(1, "A spin for tomorrow please", "Here is an easy spin.");
const SENT: TimelinePageItem = {
  seq: 2,
  localDay: TODAY,
  entry: {
    kind: "card-resolved",
    recordedAt: `${TODAY}T08:00:00.000Z`,
    cardId: "card:workout:set-1",
    resolution: {
      answer: "workout-sent",
      workouts: [
        { change: "create", name: "Easy spin", date: "1998-12-09", durationS: 3_000, sent: true },
      ],
    },
  },
};

for (const trip of [true, false]) {
  const name = trip
    ? "a click on blank space and back into the conversation keeps focus there"
    : "a click into the held conversation still gives focus to the Sent line";
  test(`keyboard focus: ${name} when a send ends after its card closed`, async ({
    playwright,
  }, testInfo) => {
    const feed = createNewChatFeed({
      today: TODAY,
      items: [ASKED],
      workout: view({ kind: "ready", note: "none" }),
    });
    const app = await openFakeCoachChat({ playwright, testInfo, feed });
    try {
      const page = app.page;
      const { log } = newChatPage(page);
      const send = page.getByRole("button", { name: "Send to intervals.icu" });
      await expect(send).toBeVisible();
      await send.focus();
      const held = await watchFocusNeverLost(page);
      await page.keyboard.press("Enter");
      await expect.poll(() => feed.actions.length).toBe(1);
      feed.show({ workout: view({ kind: "sending", done: 0 }) });
      await expect(page.getByRole("button", { name: /Sending/u })).toBeFocused();
      feed.show({ workout: null });
      await expect(page.locator('[data-coach-card="workout"]')).toHaveCount(0);
      await expect(log, "the hold puts focus on the conversation").toBeFocused();
      expect(await held(), "focus never drops to <body> before the click").toEqual([]);
      await clickBackIntoLog(page, log, trip);
      const stop = await watchFocusNeverLost(page);
      feed.show({ items: [ASKED, SENT] });
      const line = log.locator('[data-workout-line="card:workout:set-1"]');
      await expect(line).toBeVisible();
      await page.waitForTimeout(500);
      await expect(trip ? log : line, "focus stays where it is").toBeFocused();
      expect(await stop(), "focus never drops to <body> after the click").toEqual([]);
    } finally {
      await app.close();
    }
  });
}
