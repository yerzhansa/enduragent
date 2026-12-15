import { expect } from "@playwright/test";
import { openView } from "../helpers/coach-setup.js";
import { fakeCoachTest } from "../helpers/fake-coach-test.js";
import { rpcReply } from "../helpers/hidden-chat-app.js";
import { turnItem } from "../helpers/new-chat-feed.js";
import { timelinePageOf } from "../helpers/timeline-pages.js";

const START = "Start of your conversation with your coach";
const LOADING_EARLIER = "Loading earlier messages…";

const history = (turns: number) =>
  Array.from({ length: turns }, (_, index) =>
    turnItem(
      index + 1,
      `Athlete note ${index + 1}`,
      `Coach reply ${index + 1}`,
      new Date(Date.UTC(1998, 7, 1 + Math.floor(index / 2), 8)),
    ),
  );

const SHORT = history(4);
const shortPage = fakeCoachTest(
  { items: SHORT.slice(-2), reachedStart: false },
  {
    onRequest: ({ method, params }) =>
      method === "getTimelinePage" ? rpcReply(timelinePageOf(SHORT, params, 1)) : undefined,
  },
);

shortPage(
  "a first page shorter than the Coach page loads the messages before it",
  async ({ chat }, testInfo) => {
    await expect(chat.log.getByText("Athlete note 4", { exact: true })).toBeVisible();
    await expect(
      chat.log.getByText("Athlete note 1", { exact: true }),
      "The Coach page stays stuck on Loading earlier messages",
    ).toBeVisible();
    await expect(chat.page.getByText(START)).toBeVisible();
    await expect(chat.page.getByText(LOADING_EARLIER)).toHaveCount(0);
    await chat.page.screenshot({ path: testInfo.outputPath("first-page-filled.png") });
  },
);

const LONG = history(40);
const longPage = fakeCoachTest(
  { items: LONG.slice(-25), reachedStart: false },
  {
    onRequest: ({ method, params }) =>
      method === "getTimelinePage" ? rpcReply(timelinePageOf(LONG, params)) : undefined,
  },
);

longPage(
  "scrolling up while the Coach checks for new messages loads the earlier page",
  async ({ chat }, testInfo) => {
    const { page, feed, log } = chat;
    await expect(log.getByText("Athlete note 40", { exact: true })).toBeVisible();
    await openView(page, "Calendar");
    await openView(page, "Coach");

    await log.hover();
    await page.mouse.wheel(0, -100_000);
    feed.startAgain();
    await expect(
      log.getByText("Athlete note 15", { exact: true }),
      "Scrolling up during the check for new messages loads nothing",
    ).toBeVisible();
    await page.mouse.wheel(0, -100_000);
    await expect(page.getByText(START)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("earlier-page-after-poll.png") });
  },
);
