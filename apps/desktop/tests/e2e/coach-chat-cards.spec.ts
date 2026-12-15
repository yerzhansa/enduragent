import { expect, test } from "@playwright/test";
import type { TimelinePageItem } from "@enduragent/coach-contract";
import { openFakeCoachChat } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, turnItem } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";

const TODAY = "1998-08-26";
const WORKOUT = {
  planWorkoutId: "01J0000000000000000000000A",
  name: "Controlled effort",
  durationS: 5400,
};

const morningCheck: TimelinePageItem = {
  seq: 2,
  localDay: TODAY,
  entry: {
    kind: "card",
    cardId: `card:morning-check:${TODAY}`,
    recordedAt: `${TODAY}T07:00:00.000Z`,
    card: {
      cardType: "morning-check",
      localDay: TODAY,
      workout: WORKOUT,
      facts: {
        hrv: { ms: 58, changePercent: -12 },
        sleepS: 20_400,
        form: -11,
        restingHeartRateBpm: 49,
      },
      body: "Sleep was short and HRV is below your usual.",
      actions: ["ride-as-planned", "make-it-easier"],
    },
  },
};

const ridingAsPlanned: TimelinePageItem = {
  seq: 3,
  localDay: TODAY,
  entry: {
    kind: "card-resolved",
    cardId: `card:morning-check:${TODAY}`,
    recordedAt: `${TODAY}T07:05:00.000Z`,
    resolution: { answer: "ride-as-planned", workout: WORKOUT },
  },
};

const card = (page: Parameters<typeof newChatPage>[0]) =>
  page.getByRole("region", { name: "Controlled effort today: 1 h 30 min" });

test("a card about today changes at midnight with the app open", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed({
    today: TODAY,
    items: [turnItem(1, "Morning", "Hi"), morningCheck],
  });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    await expect(card(app.page)).toBeVisible();
    await app.page.screenshot({ path: testInfo.outputPath("before-midnight.png") });
    feed.show({ today: "1998-08-27" });
    await expect(card(app.page)).toHaveCount(0);
    await expect(
      newChatPage(app.page).log.locator('[data-coach-card-line="morning-check"]'),
    ).toHaveText("Morning check · Wed");
    await app.page.screenshot({ path: testInfo.outputPath("after-midnight.png") });
  } finally {
    await app.close();
  }
});

test("a decided card stays one line after a restart", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed({
    today: TODAY,
    items: [turnItem(1, "Morning", "Hi"), morningCheck, ridingAsPlanned],
  });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const line = newChatPage(app.page).log.locator('[data-coach-card-line="morning-check"]');
    await expect(line).toHaveText("Riding as planned · Controlled effort, 1 h 30 min");
    await app.page.reload();
    await expect(line).toHaveText("Riding as planned · Controlled effort, 1 h 30 min");
    await expect(card(app.page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("a card from the daily job shows within 2 seconds", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed({ today: TODAY, items: [turnItem(1, "Morning", "Hi")] });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    await expect(newChatPage(app.page).coachMessages).toContainText("Hi");
    feed.show({ items: [...feed.state().items, morningCheck] });
    await expect(card(app.page)).toBeVisible({ timeout: 2_000 });
  } finally {
    await app.close();
  }
});
