import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { PlaywrightWorkerArgs } from "@playwright/test";
import {
  ChatAttachmentComposerReadModelSchema,
  type ChatAttachmentComposerItem,
  type ChatAttachmentComposerReadModel,
} from "@enduragent/coach-contract";
import { askForChange, close, launch, showPlan } from "../helpers/calendar-app.js";
import { fakeCoachTest, type FakeCoachChat } from "../helpers/fake-coach-test.js";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
  type HiddenChatApp,
} from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, turnItem } from "../helpers/new-chat-feed.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

type Playwright = PlaywrightWorkerArgs["playwright"];

const TOKEN = "chat-chrome-notices-e2e-0123456789abcdefghi";
const CHAT_ID = "desktop";
const MESSAGE = "Explain why this week has two rest days";
const PARTIAL_REPLY =
  "Two rest days give your legs time to absorb last week's long ride. The first one follows the hardest session, so your body can rebuild before the tempo work on Thursday. ".repeat(
    3,
  );
const STOPPED_COPY = "Response stopped, and the part already written is kept.";
const CANCELLED_COPY = "Change cancelled. Training is unchanged; the preview remains in history.";
const ORDINARY_REPLY = "Keep the effort conversational and finish feeling fresh.";
const LONG_COACH_TEXT =
  "Hold the endurance pace, keep cadence smooth and fuel every forty minutes so the last hour feels as steady as the first. ".repeat(
    5,
  );

interface Rect {
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
}

async function frames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function rect(locator: Locator): Promise<Rect> {
  return locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, height: box.height };
  });
}

function overlap(a: Rect, b: Rect): number {
  return Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
}

async function focusedControl(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return "nothing";
    const name = (element.getAttribute("aria-label") ?? element.textContent ?? "").trim();
    return `${element.tagName.toLowerCase()} "${name.slice(0, 40)}"`;
  });
}

async function expectFocusBackOnDeleteHistory(
  page: Page,
  press: (trigger: Locator) => Promise<void>,
  testInfo: TestInfo,
): Promise<void> {
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  const row = page.locator("[data-conversation-history]");
  const trigger = row.getByRole("button", { name: "Delete history…", exact: true });
  const dialog = page.getByRole("dialog", { name: "Delete conversation history?" });
  const steps: Record<string, string> = {};
  for (const close of ["Cancel", "Escape", "Delete"] as const) {
    await navigation.getByRole("button", { name: "Coach", exact: true }).click();
    await navigation.getByRole("button", { name: "Settings", exact: true }).click();
    await row.scrollIntoViewIfNeeded();
    await expect(trigger).toBeEnabled();
    steps[`before ${close}`] = await focusedControl(page);
    await press(trigger);
    await expect(dialog).toBeVisible();
    if (close === "Cancel")
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    else if (close === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await frames(page);
    const now = await focusedControl(page);
    steps[`after ${close}`] = now;
    expect
      .soft(
        now,
        `After ${close} in Delete history, focus jumps to ${now} instead of going back to the Delete history… button`,
      )
      .toBe('button "Delete history…"');
  }
  testInfo.annotations.push({ type: "focus", description: JSON.stringify(steps) });
}

async function askAndStop(chat: FakeCoachChat): Promise<void> {
  await chat.ask(MESSAGE, PARTIAL_REPLY);
  await expect(chat.coachMessages.last()).toContainText("Two rest days give your legs time");
  await chat.stop.click();
  await expect(chat.notice).toContainText(STOPPED_COPY);
  await frames(chat.page);
}

async function scrollAwayFromLatest({ log, page, jumpToLatest }: FakeCoachChat): Promise<void> {
  await log.hover();
  await page.mouse.wheel(0, -100_000);
  await expect(jumpToLatest).toBeVisible();
  await frames(page);
}

async function expectPillBelowTheText(chat: FakeCoachChat, testInfo: TestInfo): Promise<void> {
  const { page, log, jumpToLatest, notice } = chat;
  const pill = await rect(jumpToLatest);
  const conversation = await rect(log);
  const fade = await log.evaluate((view) => {
    const stops = [...getComputedStyle(view).maskImage.matchAll(/100% - (\d+)px/gu)];
    return Number(stops.at(-1)?.[1]);
  });
  const covered = overlap(pill, { ...conversation, bottom: conversation.bottom - fade });
  testInfo.annotations.push({
    type: "jump-to-latest",
    description: JSON.stringify({ pill, conversation, fade, covered }),
  });
  expect(
    covered,
    `Jump to latest covers ${Math.round(covered)}px of the conversation, hiding the newest lines`,
  ).toBe(0);
  const below = (await notice.count()) === 0 ? page.locator(".composer-shell") : notice;
  expect(
    overlap(pill, await rect(below)),
    "Jump to latest covers the Stop notice or the message box, so the two controls overlap",
  ).toBe(0);
}

const stopTest = fakeCoachTest();

stopTest(
  "the Stop notice sits right above the message box, not at the top of the conversation",
  async ({ chat }, testInfo) => {
    const { page, notice, log } = chat;
    await askAndStop(chat);
    const gap = (await rect(page.locator(".composer-shell"))).top - (await rect(notice)).bottom;
    await page.screenshot({ path: testInfo.outputPath("stopped.png") });
    expect(
      gap >= -1 && gap <= 16,
      `The Stop notice is ${Math.round(gap)}px above the message box, so the athlete has to look away from where they type to find Retry`,
    ).toBe(true);
    await expect(
      log.locator(notice),
      "The Stop notice is pinned to the top of the conversation",
    ).toHaveCount(0);
  },
);

stopTest(
  "the Stop notice offers Discard, which closes it and keeps the partial reply",
  async ({ chat }, testInfo) => {
    const { page, notice, feed } = chat;
    await askAndStop(chat);
    await expect(notice.getByRole("button")).toHaveText(["Retry", "Discard"]);

    feed.answer(({ kind }) => {
      if (kind !== "discard") return undefined;
      feed.show({ stopped: null, items: [turnItem(1, MESSAGE, PARTIAL_REPLY)] });
      return { status: "accepted" };
    });
    await chat.discard.click();
    await expect(notice).toHaveCount(0);
    expect(feed.actions.at(-1)?.kind).toBe("discard");
    await expect(
      chat.coachMessages,
      "Discard removed the partial reply from the conversation",
    ).toContainText(["Two rest days give your legs time"]);
    await page.screenshot({ path: testInfo.outputPath("dismissed.png") });
  },
);

const longTest = fakeCoachTest({
  items: Array.from({ length: 14 }, (_, index) =>
    turnItem(
      index + 1,
      `Past question ${index + 1}`,
      `Past reply ${index + 1}. ${LONG_COACH_TEXT}`,
    ),
  ),
});

longTest(
  "Jump to latest does not cover the conversation when scrolled up",
  async ({ chat }, testInfo) => {
    await expect(chat.coachMessages.last()).toContainText("Past reply 14.");
    await scrollAwayFromLatest(chat);
    await chat.page.screenshot({ path: testInfo.outputPath("scrolled-up.png") });
    await expectPillBelowTheText(chat, testInfo);
  },
);

longTest(
  "Jump to latest does not cover the conversation while the Stop notice shows",
  async ({ chat }, testInfo) => {
    await expect(chat.coachMessages.last()).toContainText("Past reply 14.");
    await askAndStop(chat);
    await scrollAwayFromLatest(chat);
    await expect(chat.notice).toContainText(STOPPED_COPY);
    await chat.page.screenshot({ path: testInfo.outputPath("stopped-scrolled-up.png") });
    await expectPillBelowTheText(chat, testInfo);
  },
);

test("Coach shows one Open Calendar button, in the page header, at every width", async ({
  playwright,
}) => {
  const feed = createNewChatFeed();
  const scenario = await launch(
    playwright,
    async (backend) => {
      await backend.seedActiveTraining();
      return "1998-01-05";
    },
    "light",
    { chatFeed: feed },
  );
  try {
    const { page, fixture, backend } = scenario;
    await showPlan(backend, feed);
    const header = page.locator("[data-page-header]").filter({ hasText: "Coach" });
    for (const width of [1280, 760]) {
      await fixture.setViewport(width, 820);
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      const name = { name: "Open Calendar", exact: true };
      await expect(header.getByRole("button", name)).toBeVisible();
      await expect(page.getByRole("button", name)).toHaveCount(1);
    }
  } finally {
    await close(scenario);
  }
});

const deletedScopes: unknown[] = [];
const deleteTest = fakeCoachTest(
  {},
  {
    onRequest({ method, params }) {
      if (method === "getConversationHistory") {
        return rpcReply({ schemaVersion: 1, messages: 24, firstLocalDay: "1998-03-02" });
      }
      if (method !== "deleteConversationHistory") return undefined;
      deletedScopes.push(params);
      return rpcReply({ schemaVersion: 1, status: "deleted", deletedEntries: 24 });
    },
  },
);
deleteTest.beforeEach(() => {
  deletedScopes.length = 0;
});

deleteTest(
  "focus returns to Delete history… after Cancel, Escape or Delete",
  async ({ chat }, testInfo) => {
    await expectFocusBackOnDeleteHistory(chat.page, (trigger) => trigger.click(), testInfo);
    expect(deletedScopes).toEqual([{ scope: "older-than-90-days" }]);
  },
);

deleteTest(
  "focus returns to Delete history… when pressing it did not move focus there first",
  async ({ chat }, testInfo) => {
    await expectFocusBackOnDeleteHistory(
      chat.page,
      (trigger) => trigger.dispatchEvent("click"),
      testInfo,
    );
    expect(deletedScopes).toEqual([{ scope: "older-than-90-days" }]);
  },
);

function draftWithFiles(): ChatAttachmentComposerReadModel {
  const empty = JSON.parse(
    chatRpcDefault({ method: "getChatAttachmentComposer", params: {} })[0] ?? "null",
  ) as Record<string, unknown>;
  const activity = (
    index: number,
    extension: "fit" | "gpx" | "tcx",
  ): ChatAttachmentComposerItem => ({
    schemaVersion: 1,
    attachmentId: `attachment-${index}`,
    displayName: `saturday-ride-${index}.${extension}`,
    kind: "activity",
    extension,
    byteSize: 48_000,
    status: "ready",
    preview: {
      kind: "activity",
      sourceFormat: extension,
      sessions: [
        {
          sport: "cycling",
          startUtc: 888_998_400 + index * 86_400,
          durationSeconds: 5_400,
          distanceMeters: 42_000,
        },
      ],
    },
  });
  const document = (index: number, extension: "pdf" | "txt"): ChatAttachmentComposerItem => ({
    schemaVersion: 1,
    attachmentId: `attachment-${index}`,
    displayName: `training-notes-${index}.${extension}`,
    kind: "document",
    extension,
    byteSize: 3_200,
    status: "ready",
    preview: { kind: "document", extractedTextChars: 2_400, visualPageCount: 0 },
  });
  return ChatAttachmentComposerReadModelSchema.parse({
    ...empty,
    draft: {
      schemaVersion: 1,
      chatId: CHAT_ID,
      text: "",
      state: "restored",
      updatedAt: "1998-03-02T08:00:00.000Z",
      attachments: [
        activity(1, "fit"),
        activity(2, "gpx"),
        document(3, "pdf"),
        activity(4, "tcx"),
        document(5, "txt"),
      ],
    },
  });
}

function openWithFiles(playwright: Playwright, testInfo: TestInfo): Promise<HiddenChatApp> {
  return openHiddenChatApp({
    playwright,
    testInfo,
    token: TOKEN,
    chatFeed: createNewChatFeed({ composer: draftWithFiles() }),
    script: { onRequest: (value) => chatRpcDefault(value as ChatRpcRequest) },
  });
}

async function openWithActivePlan(
  playwright: Playwright,
  testInfo: TestInfo,
): Promise<HiddenChatApp & { readonly backend: PlanCreationBackend; readonly planName: string }> {
  const scratch = await mkdtemp(join(tmpdir(), "chat-chrome-notices-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"));
  const cleanup = async () => {
    try {
      await backend.close();
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  };
  try {
    await backend.open();
    await backend.seedActiveTraining();
    const planName = (await backend.library()).active?.name;
    if (planName === undefined) throw new TypeError("The seeded Plan is not active");
    const app = await openHiddenChatApp({
      playwright,
      testInfo,
      script: backend.script,
      token: TOKEN,
    });
    return {
      ...app,
      backend,
      planName,
      async close() {
        try {
          await app.close();
        } finally {
          await cleanup();
        }
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function resize(app: HiddenChatApp, width: number, height: number): Promise<void> {
  await app.fixture.setViewport(width, height);
  await app.page.setViewportSize({ width, height });
  await expect
    .poll(() => app.page.evaluate(() => [innerWidth, innerHeight]))
    .toEqual([width, height]);
  await frames(app.page);
}

test("several attached files scroll in their own tray instead of covering the conversation", async ({
  playwright,
}, testInfo) => {
  const app = await openWithFiles(playwright, testInfo);
  try {
    const { page } = app;
    await resize(app, 1180, 560);
    const tray = page.locator(".composer-adjacent");
    await expect(page.getByText("saturday-ride-1.fit")).toBeVisible();
    await expect(page.getByText("training-notes-5.txt")).toBeVisible();
    await frames(page);
    const measured = await tray.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      cap: Math.min(innerHeight * 0.4, 320),
      conversation:
        document
          .querySelector('[role="log"][aria-label="Coach conversation"]')
          ?.getBoundingClientRect().height ?? 0,
    }));
    testInfo.annotations.push({ type: "tray", description: JSON.stringify(measured) });
    await page.screenshot({ path: testInfo.outputPath("five-files.png") });

    expect(
      measured.scrollHeight,
      "Five files should be taller than the tray's limit, or this test proves nothing",
    ).toBeGreaterThan(measured.cap + 40);
    expect
      .soft(
        measured.height,
        `The file tray grew to ${Math.round(measured.height)}px and leaves ${Math.round(measured.conversation)}px for the conversation`,
      )
      .toBeLessThanOrEqual(measured.cap + 0.5);
    expect
      .soft(
        measured.scrollHeight > measured.clientHeight,
        "The file tray does not scroll, so the athlete cannot reach every file without losing the conversation",
      )
      .toBe(true);
  } finally {
    await app.close();
  }
});

test("a Plan Change notice stays through a tab switch and goes away after the next message", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(120_000);
  const app = await openWithActivePlan(playwright, testInfo);
  try {
    const { page, backend } = app;
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    const notice = page.locator("#plan-changes-notice");
    await askForChange(app, "Keep Wednesday rides to 30 minutes", {
      kind: "weekday-duration",
      day: 3,
      minutes: 30,
    });
    const pending = page
      .locator('[data-conversation-projection^="plan-change"]')
      .getByRole("region", { name: "Limit weekday duration", exact: true })
      .filter({ has: page.getByText("Pending", { exact: true }) });
    await pending.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(notice).toHaveText(CANCELLED_COPY);

    await navigation.getByRole("button", { name: "Calendar", exact: true }).click();
    await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
    await navigation.getByRole("button", { name: "Coach", exact: true }).click();
    await expect(
      notice,
      "The Plan Change notice disappeared after a tab switch, before the athlete moved on",
    ).toHaveText(CANCELLED_COPY);
    await page.screenshot({ path: testInfo.outputPath("after-tab-switch.png") });

    const previews = () =>
      backend.creationRequests.filter((request) => request.method === "plan_change.preview");
    const previewsBefore = previews().length;
    const composer = page.getByRole("combobox", { name: "Message your coach" });
    await composer.fill("How should I fuel Saturday's long ride?");
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await expect(page.getByText(ORDINARY_REPLY)).toBeVisible();
    expect(previews(), "The next message went to Plan Change, not to the coach").toHaveLength(
      previewsBefore,
    );
    await frames(page);
    await page.screenshot({ path: testInfo.outputPath("after-next-message.png") });

    expect(
      await notice.isVisible(),
      `"${CANCELLED_COPY}" is still pinned above the conversation after the athlete sent an unrelated message`,
    ).toBe(false);
  } finally {
    await app.close();
  }
});

test("the narrow Training context drawer is one colour from top to bottom", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(90_000);
  const app = await openWithActivePlan(playwright, testInfo);
  try {
    const { page, planName } = app;
    await resize(app, 760, 820);
    await page.getByRole("button", { name: "Show training context", exact: true }).click();
    const drawer = page.getByRole("dialog");
    const panel = drawer.locator(".training-context");
    await expect(panel.getByText(planName, { exact: true })).toBeVisible();
    await drawer.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    await frames(page);
    await page.screenshot({ path: testInfo.outputPath("drawer.png") });
    const measured = await drawer.evaluate((element) => {
      const inner = element.querySelector(".training-context");
      if (!(inner instanceof HTMLElement)) throw new TypeError("Training context panel missing");
      return {
        drawerHeight: element.getBoundingClientRect().height,
        panelHeight: inner.getBoundingClientRect().height,
        drawerColour: getComputedStyle(element).backgroundColor,
        panelColour: getComputedStyle(inner).backgroundColor,
      };
    });
    testInfo.annotations.push({ type: "drawer", description: JSON.stringify(measured) });

    expect
      .soft(
        Math.abs(measured.drawerHeight - measured.panelHeight),
        `The drawer's panel stops ${Math.round(measured.drawerHeight - measured.panelHeight)}px short of the bottom, so the drawer is two colours`,
      )
      .toBeLessThanOrEqual(1);
    expect
      .soft(
        measured.drawerColour,
        "The drawer behind the Training context panel is a different colour from the panel",
      )
      .toBe(measured.panelColour);
  } finally {
    await app.close();
  }
});
