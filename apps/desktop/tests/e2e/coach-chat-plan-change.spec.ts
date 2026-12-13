import { expect, test } from "@playwright/test";
import { openFakeCoachChat, type ChatRpcRequest } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, turnItem } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import {
  applying,
  card,
  CHANGE,
  CHANGE_ID,
  ONE_RIDE,
  plan,
  PLAN_ID,
  withCard,
} from "../helpers/plan-change-feed.js";

test("the order is message, reply, card, also after a restart", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(withCard(CHANGE));
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const log = newChatPage(app.page).log;
    await expect(card(app.page)).toBeVisible();
    const order = () =>
      log.evaluate((view) =>
        [...view.querySelectorAll("[data-row]")]
          .map((row) => row.getAttribute("data-row"))
          .filter((name) => name?.startsWith("turn:") || name?.startsWith("plan-change:")),
      );
    const expected = ["turn:turn-1", `plan-change:${CHANGE_ID}`, "turn:turn-2"];
    expect(await order()).toEqual(expected);
    await app.page.screenshot({ path: testInfo.outputPath("plan-change.png") });
    await app.page.reload();
    await expect(card(app.page)).toBeVisible();
    expect(await order()).toEqual(expected);
  } finally {
    await app.close();
  }
});

test("a possible change shows one card, and the Plan changes only after approval", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(withCard(CHANGE));
  const requests: ChatRpcRequest[] = [];
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    onRequest: applying(feed, requests),
  });
  try {
    await expect(app.page.locator('[data-coach-card="plan-change"]')).toHaveCount(1);
    expect(requests).toEqual([]);
    await card(app.page).getByRole("button", { name: "Apply to Plan" }).click();
    await expect(newChatPage(app.page).log).toContainText("Applied · Limit weekday duration");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.params).toMatchObject({
      planId: PLAN_ID,
      changeId: CHANGE_ID,
      decision: "apply",
    });
    await expect(card(app.page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("an unclear request is asked about in the conversation and answered in the text box", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed({
    items: [
      turnItem(
        1,
        "make wednesdays shorter",
        "How long can you ride on Wednesdays: 30, 45 or 60 minutes?",
      ),
    ],
    plan: plan(),
  });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    await expect(chat.coachMessages).toContainText("30, 45 or 60 minutes?");
    await expect(app.page.locator("[data-coach-card]")).toHaveCount(0);
    await chat.say("30 minutes");
    await expect
      .poll(() => feed.actions.filter(({ kind }) => kind === "send"))
      .toEqual([expect.objectContaining({ text: "30 minutes" })]);
  } finally {
    await app.close();
  }
});

test("a second request makes no second card", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed(withCard(CHANGE));
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    await expect(card(app.page)).toBeVisible();
    const said =
      "One change is still waiting for you: Limit weekday duration. Apply or cancel it first.";
    feed.show({ items: [...feed.state().items, turnItem(3, "also no riding on Fridays", said)] });
    await expect(newChatPage(app.page).coachMessages.last()).toContainText(said);
    await expect(app.page.locator('[data-coach-card="plan-change"]')).toHaveCount(1);
  } finally {
    await app.close();
  }
});

test("a paused Plan Change says why on the card and leaves the notice place free", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(
    withCard(CHANGE, { changesPaused: { reason: "sync-stale", lastSuccessfulSyncAtMs: 0 } }),
  );
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    await expect(card(app.page)).toContainText(
      "Not applied: your synced training is more than 24 hours old.",
    );
    await expect(card(app.page).getByRole("button", { name: "Apply to Plan" })).toBeDisabled();
    await expect(newChatPage(app.page).notice).toHaveCount(0);
    await app.page.screenshot({ path: testInfo.outputPath("paused.png") });
  } finally {
    await app.close();
  }
});

test("a change for one ride is asked for in Chat", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed(withCard(ONE_RIDE));
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const shown = app.page.getByRole("region", { name: "Friday: Easy ride becomes 30 min" });
    await expect(shown).toContainText("Workout change · needs your OK");
    await expect(shown.getByRole("button")).toHaveText(["Approve", "Not now"]);
  } finally {
    await app.close();
  }
});
