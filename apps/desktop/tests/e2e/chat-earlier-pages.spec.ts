import { expect, test } from "@playwright/test";
import type { GetTimelinePageRpcResult } from "@enduragent/coach-contract";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
} from "../helpers/hidden-chat-app.js";
import { timelineItemsOf, timelinePageOf } from "../helpers/timeline-pages.js";

const TOKEN = "chat-earlier-pages-e2e-0123456789abcdef0123";
const START = "Start of your conversation with your coach";
const LOADING_EARLIER = "Loading earlier messages…";

function conversation(turns: number) {
  return timelineItemsOf(
    Array.from({ length: turns }, (_, index) => {
      const number = index + 1;
      const day = String(1 + Math.floor(index / 2)).padStart(2, "0");
      return {
        turnId: `earlier-pages-turn-${number}`,
        completedAt: `1998-08-${day}T08:00:00.000Z`,
        athleteText: `Athlete note ${number}`,
        coachText: `Coach reply ${number}`,
      };
    }),
  );
}

function createCoach(input: { readonly turns: number; readonly pageSize?: number }) {
  const items = conversation(input.turns);
  const anchors: string[] = [];
  let holdNextPoll = false;
  let releasePoll: (() => void) | undefined;
  const page = (params: unknown): GetTimelinePageRpcResult =>
    timelinePageOf(items, params, input.pageSize);

  return {
    anchors,
    holdNextPoll() {
      holdNextPoll = true;
    },
    pollHeld: () => releasePoll !== undefined,
    releasePoll() {
      releasePoll?.();
    },
    script: {
      async onRequest(value: unknown): Promise<readonly string[]> {
        const request = value as ChatRpcRequest;
        if (request.method !== "getTimelinePage") return chatRpcDefault(request);
        const anchor = (request.params as { anchor: { kind: string; seq?: number } }).anchor;
        anchors.push(anchor.seq === undefined ? anchor.kind : `${anchor.kind} ${anchor.seq}`);
        if (anchor.kind === "after" && holdNextPoll) {
          holdNextPoll = false;
          await new Promise<void>((resolve) => {
            releasePoll = resolve;
          });
        }
        return rpcReply(page(request.params));
      },
    },
  };
}

test("a first page shorter than the Coach page loads the messages before it", async ({
  playwright,
}, testInfo) => {
  const coach = createCoach({ turns: 4, pageSize: 2 });
  const app = await openHiddenChatApp({ playwright, testInfo, script: coach.script, token: TOKEN });
  try {
    const { page } = app;
    const transcript = page.getByRole("log", { name: "Coach conversation" });
    await expect(transcript.getByText("Athlete note 4", { exact: true })).toBeVisible();

    await expect(
      transcript.getByText("Athlete note 1", { exact: true }),
      "The Coach page stays stuck on Loading earlier messages",
    ).toBeVisible();
    await expect(page.getByText(START)).toBeVisible();
    await expect(page.getByText(LOADING_EARLIER)).toHaveCount(0);
    await page.waitForTimeout(800);
    await page.screenshot({ path: testInfo.outputPath("first-page-filled.png") });
    expect(coach.anchors.slice(0, 2)).toEqual(["latest", "before 3"]);
  } finally {
    await app.close();
  }
});

test("scrolling up while the Coach checks for new messages loads the earlier page", async ({
  playwright,
}, testInfo) => {
  const coach = createCoach({ turns: 40 });
  const app = await openHiddenChatApp({ playwright, testInfo, script: coach.script, token: TOKEN });
  try {
    const { page } = app;
    const transcript = page.getByRole("log", { name: "Coach conversation" });
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    await expect(transcript.getByText("Athlete note 40", { exact: true })).toBeVisible();
    await page.waitForTimeout(600);

    coach.holdNextPoll();
    await navigation.getByRole("button", { name: "Calendar", exact: true }).click();
    await navigation.getByRole("button", { name: "Coach", exact: true }).click();
    await expect
      .poll(coach.pollHeld, { message: "the Coach never checked for new messages" })
      .toBe(true);

    const scroller = page.locator(".conversation");
    await scroller.hover();
    await page.mouse.wheel(0, -100_000);
    await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(0);
    await page.waitForTimeout(600);
    coach.releasePoll();

    await expect(
      transcript.getByText("Athlete note 15", { exact: true }),
      "Scrolling up during the check for new messages loads nothing",
    ).toBeVisible();
    await expect(page.getByText(START)).toBeVisible();
    await page.waitForTimeout(800);
    await page.screenshot({ path: testInfo.outputPath("earlier-page-after-poll.png") });
    expect(coach.anchors).toContain("before 16");
  } finally {
    await app.close();
  }
});
