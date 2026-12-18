import { expect, test, type PlaywrightWorkerArgs, type TestInfo } from "@playwright/test";
import { watchFocusNeverLost } from "../helpers/focus-never-lost.js";
import { clickBackIntoLog } from "../helpers/mouse-trip.js";
import { openFakeCoachChat, rpcReply, type ChatRpcRequest } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { applying, card, CHANGE_ID, ONE_RIDE, withCard } from "../helpers/plan-change-feed.js";

const TITLE = "Friday: Easy ride becomes 30 min";
const APPLIED = "Applied · Limit weekday duration";

async function approveHeld(
  playwright: PlaywrightWorkerArgs["playwright"],
  testInfo: TestInfo,
  closeFirst = false,
) {
  const feed = createNewChatFeed(withCard(ONE_RIDE));
  const apply = applying(feed, []);
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    onRequest: async (request: ChatRpcRequest) => {
      if (request.method !== "plan_change.apply") return undefined;
      if (closeFirst) await apply(request);
      await released;
      if (!closeFirst) await apply(request);
      return rpcReply({
        status: "applied",
        changeId: CHANGE_ID,
        revisionNumber: 2,
        version: 4,
        intervals: "not-connected",
      });
    },
  });
  const approve = card(app.page, TITLE).getByRole("button", { name: "Approve" });
  await expect(approve).toBeVisible();
  await approve.focus();
  return { app, approve, release };
}

test("keyboard focus: a sidebar item the athlete Tabs to while an Approve runs keeps focus", async ({
  playwright,
}, testInfo) => {
  const { app, approve, release } = await approveHeld(playwright, testInfo);
  try {
    const page = app.page;
    await page.keyboard.press("Enter");
    await expect(approve).toHaveAttribute("aria-disabled", "true");
    await expect(approve).toBeFocused();
    const sidebar = page.getByRole("navigation", { name: "Main navigation" });
    for (let presses = 0; presses < 60; presses += 1) {
      await page.keyboard.press("Shift+Tab");
      if ((await sidebar.locator(":focus").count()) === 1) break;
    }
    await expect(sidebar.locator(":focus")).toHaveCount(1);
    await page.evaluate(() => document.activeElement?.setAttribute("data-athlete-moved-here", ""));
    const stop = await watchFocusNeverLost(page);
    release();
    await expect(newChatPage(page).log).toContainText(APPLIED);
    await expect(card(page, TITLE)).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(page.locator(":focus"), "focus stays on the sidebar item").toHaveAttribute(
      "data-athlete-moved-here",
      "",
    );
    expect(await stop(), "focus never drops to <body>").toEqual([]);
  } finally {
    await app.close();
  }
});

test("keyboard focus: Enter on Approve gives focus back to the text box when the change is applied", async ({
  playwright,
}, testInfo) => {
  const { app, approve, release } = await approveHeld(playwright, testInfo);
  try {
    const page = app.page;
    const stop = await watchFocusNeverLost(page);
    await page.keyboard.press("Enter");
    await expect(approve).toHaveAttribute("aria-disabled", "true");
    await expect(approve).toBeFocused();
    release();
    await expect(newChatPage(page).log).toContainText(APPLIED);
    await expect(newChatPage(page).box).toBeFocused();
    await page.waitForTimeout(300);
    await expect(newChatPage(page).box, "the text box keeps focus").toBeFocused();
    expect(await stop(), "focus never drops to <body>").toEqual([]);
  } finally {
    await app.close();
  }
});

for (const trip of [true, false]) {
  const name = trip
    ? "a click on blank space and back into the conversation keeps focus there"
    : "a click into the held conversation still gives focus to the text box";
  test(`keyboard focus: ${name} when an Approve ends after its card closed`, async ({
    playwright,
  }, testInfo) => {
    const { app, release } = await approveHeld(playwright, testInfo, true);
    try {
      const page = app.page;
      const { log, box } = newChatPage(page);
      const held = await watchFocusNeverLost(page);
      await page.keyboard.press("Enter");
      await expect(card(page, TITLE)).toHaveCount(0);
      await expect(log, "the hold puts focus on the conversation").toBeFocused();
      expect(await held(), "focus never drops to <body> before the click").toEqual([]);
      await clickBackIntoLog(page, log, trip);
      const stop = await watchFocusNeverLost(page);
      release();
      if (!trip) await expect(box, "the text box takes focus from the app's landing").toBeFocused();
      await page.waitForTimeout(500);
      await expect(trip ? log : box, "focus stays where it is").toBeFocused();
      expect(await stop(), "focus never drops to <body> after the click").toEqual([]);
    } finally {
      await app.close();
    }
  });
}
