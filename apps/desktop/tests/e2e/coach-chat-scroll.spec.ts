import { expect, test, type Locator, type PlaywrightWorkerArgs } from "@playwright/test";
import type { TestInfo } from "@playwright/test";
import { openView } from "../helpers/coach-setup.js";
import { openFakeCoachChat, rpcReply, type HiddenChatApp } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, turnItem, type NewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage, type NewChatPage } from "../helpers/new-chat-page.js";
import { timelinePageOf } from "../helpers/timeline-pages.js";

const TOTAL = 130;
const SHOWN_FIRST = 50;
const LONG = "Hold the endurance pace, keep cadence smooth and fuel every forty minutes. ".repeat(
  3,
);
const ASKED = { messageId: "m1", text: "How was my ride yesterday", attachments: [] };

const HISTORY = Array.from({ length: TOTAL }, (_, index) => {
  const seq = index + 1;
  const at = new Date(Date.UTC(1998, 7, 26, 8) - (TOTAL - seq) * 8 * 3_600_000);
  return turnItem(seq, `Question ${seq}.`, `Answer ${seq}. ${LONG}`, at);
});

interface LongChat extends NewChatPage {
  readonly app: HiddenChatApp;
  readonly feed: NewChatFeed;
  holdPages(): () => void;
}

async function withLongChat(
  playwright: PlaywrightWorkerArgs["playwright"],
  testInfo: TestInfo,
  run: (chat: LongChat) => Promise<void>,
): Promise<void> {
  const feed = createNewChatFeed({ items: HISTORY.slice(-SHOWN_FIRST), reachedStart: false });
  let gate: Promise<void> = Promise.resolve();
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    async onRequest({ method, params }) {
      if (method !== "getTimelinePage") return undefined;
      await gate;
      return rpcReply(timelinePageOf(HISTORY, params));
    },
  });
  const chat = newChatPage(app.page);
  try {
    await expect(question(chat, TOTAL)).toBeInViewport();
    await run({
      ...chat,
      app,
      feed,
      holdPages() {
        let open: () => void = () => undefined;
        gate = new Promise((resolve) => {
          open = resolve;
        });
        return open;
      },
    });
  } finally {
    await app.close();
  }
}

const question = ({ log }: NewChatPage, seq: number): Locator =>
  log.getByText(`Question ${seq}.`, { exact: true });

const below = (log: Locator): Promise<number> =>
  log.evaluate((view) => view.scrollHeight - view.scrollTop - view.clientHeight);

async function topOf(row: Locator): Promise<number> {
  const box = await row.boundingBox();
  if (box === null) throw new Error("the row is not on the screen");
  return box.y;
}

async function scrollBy(chat: LongChat, pixels: number): Promise<void> {
  await chat.log.hover();
  await chat.app.page.mouse.wheel(0, pixels);
}

async function scrollUntilShown(chat: LongChat, seq: number): Promise<void> {
  await expect(async () => {
    await scrollBy(chat, -600);
    await expect(question(chat, seq)).toBeInViewport({ timeout: 150 });
  }).toPass({ timeout: 30_000, intervals: [30] });
}

test("older messages load to the first one and the view does not jump", async ({
  playwright,
}, testInfo) => {
  await withLongChat(playwright, testInfo, async (chat) => {
    const firstShown = TOTAL - SHOWN_FIRST + 1;
    const openPages = chat.holdPages();
    await scrollUntilShown(chat, firstShown);
    await expect(chat.log).toContainText("Loading earlier messages…");
    const before = await topOf(question(chat, firstShown));
    openPages();
    await expect(question(chat, firstShown - 1)).toHaveCount(1);
    expect(Math.abs((await topOf(question(chat, firstShown))) - before)).toBeLessThanOrEqual(1);

    await scrollUntilShown(chat, 1);
    await expect(chat.log).toContainText("Start of your conversation with your coach");
    await expect(chat.log).not.toContainText("Loading earlier messages…");
    await expect(chat.athleteMessages).toHaveCount(TOTAL);
  });
});

test("a new message leaves the view in place and shows Jump to latest", async ({
  playwright,
}, testInfo) => {
  await withLongChat(playwright, testInfo, async (chat) => {
    await scrollUntilShown(chat, TOTAL - 8);
    const before = await topOf(question(chat, TOTAL - 8));
    chat.feed.startReply([ASKED], "You rode easy.");
    chat.feed.write(` ${LONG}`);
    chat.feed.finishReply();
    await expect(chat.athleteMessages.last()).toContainText(ASKED.text);
    expect(Math.abs((await topOf(question(chat, TOTAL - 8))) - before)).toBeLessThanOrEqual(1);

    await chat.jumpToLatest.click();
    await expect(chat.coachMessages.last()).toBeInViewport({ ratio: 1 });
    await expect(chat.jumpToLatest).toHaveCount(0);
  });
});

test("Jump to latest hides no message", async ({ playwright }, testInfo) => {
  await withLongChat(playwright, testInfo, async (chat) => {
    const { log, jumpToLatest, app } = chat;
    await scrollUntilShown(chat, TOTAL - 8);
    await expect(jumpToLatest).toBeVisible();
    await app.page.screenshot({ path: testInfo.outputPath("scrolled-up.png") });
    const [pill, view, frame] = await Promise.all([
      jumpToLatest.boundingBox(),
      log.boundingBox(),
      app.page.locator(".composer-shell").boundingBox(),
    ]);
    if (pill === null || view === null || frame === null) throw new Error("Chat is hidden");
    const fadedFrom = await log.evaluate((element) => {
      const stops = [...getComputedStyle(element).maskImage.matchAll(/100% - (\d+)px/gu)];
      return Number(stops.at(-1)?.[1]);
    });
    expect(pill.y).toBeGreaterThanOrEqual(view.y + view.height - fadedFrom);
    expect(pill.y + pill.height).toBeLessThanOrEqual(frame.y);

    await expect(async () => {
      await scrollBy(chat, 300);
      expect(await below(log)).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 20_000, intervals: [30] });
    await expect(jumpToLatest).toHaveCount(0);
    await expect(log).toHaveCSS("mask-image", "none");
    await expect(chat.coachMessages.last()).toBeInViewport({ ratio: 1 });
  });
});

test("Chat follows the newest item unless the athlete scrolled up", async ({
  playwright,
}, testInfo) => {
  await withLongChat(playwright, testInfo, async (chat) => {
    const { feed, log } = chat;
    feed.startReply([ASKED]);
    await expect(chat.athleteMessages.last()).toContainText(ASKED.text);
    for (let part = 0; part < 12; part += 1) {
      feed.write(`${LONG}\n\n`);
      await expect.poll(() => below(log)).toBeLessThanOrEqual(1);
    }

    await scrollBy(chat, -400);
    await expect(chat.jumpToLatest).toBeVisible();
    const top = await log.evaluate((view) => view.scrollTop);
    for (let part = 0; part < 6; part += 1) feed.write(`${LONG}\n\n`);
    await expect.poll(() => below(log)).toBeGreaterThan(600);
    expect(await log.evaluate((view) => view.scrollTop)).toBe(top);

    await chat.say("And what should I do tomorrow");
    await expect.poll(() => below(log)).toBeLessThanOrEqual(1);
    await chat.app.fixture.setViewport(760, 600);
    await expect.poll(() => chat.app.page.evaluate(() => innerWidth)).toBe(760);
    await expect.poll(() => below(log)).toBeLessThanOrEqual(1);
  });
});

test("Chat follows the newest item after a visit to another page", async ({
  playwright,
}, testInfo) => {
  await withLongChat(playwright, testInfo, async (chat) => {
    const { feed, log, app } = chat;
    await openView(app.page, "Settings");
    await expect(log).toBeHidden();
    feed.startReply([ASKED], `${LONG}\n\n${LONG}`);
    feed.finishReply();
    await openView(app.page, "Coach");
    await expect(chat.coachMessages.last()).toContainText("Hold the endurance pace");
    await expect.poll(() => below(log)).toBeLessThanOrEqual(1);

    await scrollUntilShown(chat, TOTAL - 8);
    const before = await topOf(question(chat, TOTAL - 8));
    await openView(app.page, "Settings");
    await openView(app.page, "Coach");
    await expect
      .poll(async () => Math.abs((await topOf(question(chat, TOTAL - 8))) - before))
      .toBeLessThanOrEqual(1);
  });
});

test("older messages load during a change of the feed", async ({ playwright }, testInfo) => {
  await withLongChat(playwright, testInfo, async (chat) => {
    const { feed } = chat;
    const firstShown = TOTAL - SHOWN_FIRST + 1;
    const openPages = chat.holdPages();
    feed.startReply([ASKED], "You rode");
    await scrollUntilShown(chat, firstShown);
    const before = await topOf(question(chat, firstShown));
    feed.write(" easy.");
    feed.startAgain();
    feed.finishReply();
    openPages();
    await expect(question(chat, firstShown - 1)).toHaveCount(1);
    expect(Math.abs((await topOf(question(chat, firstShown))) - before)).toBeLessThanOrEqual(1);
    await expect(chat.coachMessages.last()).toContainText("You rode easy.");
    await expect(chat.athleteMessages.last()).toContainText(ASKED.text);

    await scrollUntilShown(chat, 1);
    await expect(chat.athleteMessages).toHaveCount(TOTAL + 1);
  });
});
