import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { PlaywrightWorkerArgs } from "@playwright/test";
import {
  ChatAttachmentComposerReadModelSchema,
  type ChatAttachmentComposerItem,
  type TranscriptPageTurn,
} from "@enduragent/coach-contract";
import { askForChange } from "../helpers/calendar-app.js";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
  type HiddenChatApp,
} from "../helpers/hidden-chat-app.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { timelineItemsOf, timelinePageOf } from "../helpers/timeline-pages.js";

type Playwright = PlaywrightWorkerArgs["playwright"];

const TOKEN = "chat-chrome-notices-e2e-0123456789abcdefghi";
const CHAT_ID = "desktop";
const MESSAGE = "Explain why this week has two rest days";
const PARTIAL_REPLY =
  "Two rest days give your legs time to absorb last week's long ride. The first one follows the hardest session, so your body can rebuild before the tempo work on Thursday. ".repeat(
    3,
  );
const STOPPED_COPY = "Response stopped. Your partial response is preserved.";
const CANCELLED_COPY = "Change cancelled. Training is unchanged; the preview remains in history.";
const ORDINARY_REPLY = "Keep the effort conversational and finish feeling fresh.";
const LONG_COACH_TEXT =
  "Hold the endurance pace, keep cadence smooth and fuel every forty minutes so the last hour feels as steady as the first. ".repeat(
    5,
  );

interface QueueItem {
  readonly queuedMessageId: string;
  readonly messageId: string;
  readonly submissionId: string;
  readonly text: string;
  readonly kind: "ordinary";
  readonly attachmentIds: readonly string[];
  readonly restored: false;
}

interface QueueClaim {
  readonly claimId: string;
  readonly queuedMessageIds: readonly string[];
  readonly turnId: string;
  status: "claimed" | "retry-required";
}

interface Rect {
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
}

function pastTurns(count: number): TranscriptPageTurn[] {
  return Array.from({ length: count }, (_, index) => ({
    turnId: `past-turn-${index + 1}`,
    completedAt: `1998-03-02T${String(index + 6).padStart(2, "0")}:00:00.000Z`,
    athleteText: `Past question ${index + 1}`,
    coachText: `Past reply ${index + 1}. ${LONG_COACH_TEXT}`,
  }));
}

function draftWithFiles(): unknown {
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

function createCoach(
  options: { readonly past?: readonly TranscriptPageTurn[]; readonly draft?: unknown } = {},
) {
  const past = options.past ?? [];
  let revision = 0;
  let items: QueueItem[] = [];
  let claim: QueueClaim | undefined;
  let turns = 0;
  let stop!: () => void;
  const stopped = new Promise<void>((resolve) => {
    stop = resolve;
  });
  const discardedClaims: string[] = [];
  const deletedScopes: unknown[] = [];
  const snapshot = () => ({
    schemaVersion: 1 as const,
    revision,
    items: items.map((item, position) => ({ ...item, position })),
    ...(claim?.status === "retry-required"
      ? {
          retryRequired: {
            claimId: claim.claimId,
            queuedMessageIds: claim.queuedMessageIds,
            turnId: claim.turnId,
            status: "retry-required" as const,
          },
        }
      : {}),
  });

  return {
    discardedClaims,
    deletedScopes,
    release: () => stop(),
    script: {
      onRequest(value: unknown): readonly string[] {
        const request = value as ChatRpcRequest;
        switch (request.method) {
          case "getChatQueue":
            return rpcReply(snapshot());
          case "enqueueChatMessage": {
            const params = request.params as { submissionId: string; text: string };
            if (!items.some((item) => item.submissionId === params.submissionId)) {
              revision += 1;
              items.push({
                queuedMessageId: `queued-${revision}`,
                messageId: `message-${revision}`,
                submissionId: params.submissionId,
                text: params.text,
                kind: "ordinary",
                attachmentIds: [],
                restored: false,
              });
            }
            return rpcReply(snapshot());
          }
          case "stopChat":
            stop();
            return rpcReply({ stopped: true });
          case "discardQueuedTurn": {
            const { claimId } = request.params as { claimId: string };
            discardedClaims.push(claimId);
            if (claim?.claimId !== claimId || claim.status !== "retry-required") {
              throw new Error("Coach was asked to drop a message it is not holding");
            }
            const ids = claim.queuedMessageIds;
            items = items.filter((item) => !ids.includes(item.queuedMessageId));
            claim = undefined;
            revision += 1;
            return rpcReply(snapshot());
          }
          case "hasSession":
            return rpcReply({ hasSession: turns > 0 || past.length > 0 });
          case "getTimelinePage":
            return rpcReply(timelinePageOf(timelineItemsOf(past), request.params));
          case "getChatAttachmentComposer":
          case "saveChatAttachmentDraftText":
            return options.draft === undefined ? chatRpcDefault(request) : rpcReply(options.draft);
          case "getConversationHistory":
            return rpcReply({ schemaVersion: 1, messages: 24, firstLocalDay: "1998-03-02" });
          case "deleteConversationHistory":
            deletedScopes.push(request.params);
            return rpcReply({ schemaVersion: 1, status: "deleted", deletedEntries: 24 });
          default:
            return chatRpcDefault(request);
        }
      },
      async onStreamRequest(value: unknown, emitFrame: (frame: string) => void): Promise<string> {
        const request = value as ChatRpcRequest;
        if (request.method !== "resumeChatQueue") {
          throw new Error(`Coach did not expect ${request.method}`);
        }
        if (claim !== undefined || items.length === 0) {
          return JSON.stringify({ snapshot: snapshot() });
        }
        turns += 1;
        const turnId = `turn-${turns}`;
        revision += 1;
        claim = {
          claimId: `claim-${turns}`,
          queuedMessageIds: items.map((item) => item.queuedMessageId),
          turnId,
          status: "claimed",
        };
        emitFrame(JSON.stringify({ type: "turn-start", turnId, chatId: CHAT_ID }));
        emitFrame(JSON.stringify({ type: "text_delta", turnId, delta: PARTIAL_REPLY }));
        await stopped;
        emitFrame(
          JSON.stringify({ type: "interrupted", turnId, chatId: CHAT_ID, text: PARTIAL_REPLY }),
        );
        claim.status = "retry-required";
        revision += 1;
        return JSON.stringify({ snapshot: snapshot(), response: { text: PARTIAL_REPLY } });
      },
    },
  };
}

async function openCoach(
  playwright: Playwright,
  testInfo: TestInfo,
  options: Parameters<typeof createCoach>[0] = {},
): Promise<HiddenChatApp & { readonly coach: ReturnType<typeof createCoach> }> {
  const coach = createCoach(options);
  const app = await openHiddenChatApp({ playwright, testInfo, script: coach.script, token: TOKEN });
  return {
    ...app,
    coach,
    async close() {
      coach.release();
      await holdLastFrame(app.page);
      await app.close();
    },
  };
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
          await holdLastFrame(app.page);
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

async function holdLastFrame(page: Page): Promise<void> {
  await page.waitForTimeout(1_000).catch(() => undefined);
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

async function resize(app: HiddenChatApp, width: number, height: number): Promise<void> {
  await app.fixture.setViewport(width, height);
  await app.page.setViewportSize({ width, height });
  await expect
    .poll(() => app.page.evaluate(() => [innerWidth, innerHeight]))
    .toEqual([width, height]);
  await frames(app.page);
}

async function sendAndStop(page: Page): Promise<Locator> {
  await page.getByRole("combobox", { name: "Message your coach" }).fill(MESSAGE);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText(PARTIAL_REPLY.trim(), { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: "Stop responding" }).click();
  const notice = page.locator(".chat-notice").filter({ hasText: STOPPED_COPY });
  await expect(notice).toBeVisible();
  await frames(page);
  return notice;
}

async function scrollAwayFromLatest(page: Page): Promise<Locator> {
  await page.locator(".conversation").evaluate((element) => {
    element.scrollTop = 0;
    element.dispatchEvent(new Event("scroll"));
  });
  const pill = page.locator("[data-slot=floating-pill-button]");
  await expect(pill).toHaveText("Jump to latest");
  await frames(page);
  return pill;
}

async function expectPillOnComposerEdge(page: Page, pill: Locator, testInfo: TestInfo) {
  const pillBox = await rect(pill);
  const shell = await rect(page.locator(".composer-shell"));
  const conversation = await rect(page.locator(".conversation"));
  const centre = pillBox.top + pillBox.height / 2;
  const covered = overlap(pillBox, conversation);
  testInfo.annotations.push({
    type: "jump-to-latest",
    description: JSON.stringify({ pill: pillBox, shell, conversation, centre, covered }),
  });
  expect
    .soft(
      Math.abs(centre - shell.top),
      `Jump to latest floats ${Math.round(shell.top - centre)}px above the message box instead of sitting on its top edge`,
    )
    .toBeLessThanOrEqual(2);
  expect
    .soft(
      covered,
      `Jump to latest covers ${Math.round(covered)}px of the conversation, hiding the newest lines`,
    )
    .toBeLessThanOrEqual(16);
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

async function visibleText(locator: Locator): Promise<string[]> {
  return locator.evaluateAll((elements) =>
    elements
      .filter((element) => element instanceof HTMLElement && element.offsetParent !== null)
      .map((element) => element.textContent?.trim() ?? ""),
  );
}

test("the Stop notice sits right above the message box, not at the top of the conversation", async ({
  playwright,
}, testInfo) => {
  const app = await openCoach(playwright, testInfo);
  try {
    const { page } = app;
    const notice = await sendAndStop(page);
    const noticeBox = await rect(notice);
    const shell = await rect(page.locator(".composer-shell"));
    const gap = shell.top - noticeBox.bottom;
    await page.screenshot({ path: testInfo.outputPath("stopped.png") });

    expect
      .soft(
        gap >= -1 && gap <= 16,
        `The Stop notice is ${Math.round(gap)}px above the message box, so the athlete has to look away from where they type to find Retry`,
      )
      .toBe(true);
    expect
      .soft(
        await notice.evaluate((element) => element.closest(".chat-pinned-row") !== null),
        "The Stop notice is pinned to the top of the conversation",
      )
      .toBe(false);
    expect
      .soft(
        await notice.evaluate((element) => element.closest(".composer-wrap") !== null),
        "The Stop notice is not part of the message box area",
      )
      .toBe(true);
  } finally {
    await app.close();
  }
});

test("the Stop notice offers Dismiss, which closes it and keeps the partial reply", async ({
  playwright,
}, testInfo) => {
  const app = await openCoach(playwright, testInfo);
  try {
    const { page, coach } = app;
    const notice = await sendAndStop(page);

    expect(
      await visibleText(notice.getByRole("button")),
      'The Stop notice says "Discard" beside "Your partial response is preserved", which reads as deleting the partial reply',
    ).toEqual(["Dismiss", "Retry message"]);

    await notice.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect.poll(() => coach.discardedClaims).toEqual(["claim-1"]);
    await expect(page.locator(".chat-notice").filter({ hasText: STOPPED_COPY })).toBeHidden();
    await expect(
      page.getByText(PARTIAL_REPLY.trim(), { exact: false }).first(),
      "Dismiss removed the partial reply from the conversation",
    ).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("dismissed.png") });
  } finally {
    await app.close();
  }
});

test("Jump to latest does not cover the conversation when scrolled up", async ({
  playwright,
}, testInfo) => {
  const app = await openCoach(playwright, testInfo, { past: pastTurns(14) });
  try {
    const { page } = app;
    await expect(page.getByText("Past reply 14.", { exact: false })).toBeVisible();
    const pill = await scrollAwayFromLatest(page);
    await page.screenshot({ path: testInfo.outputPath("scrolled-up.png") });
    await expectPillOnComposerEdge(page, pill, testInfo);
  } finally {
    await app.close();
  }
});

test("Jump to latest does not cover the conversation while the Stop notice shows", async ({
  playwright,
}, testInfo) => {
  const app = await openCoach(playwright, testInfo, { past: pastTurns(14) });
  try {
    const { page } = app;
    await expect(page.getByText("Past reply 14.", { exact: false })).toBeVisible();
    await sendAndStop(page);
    const pill = await scrollAwayFromLatest(page);
    await expect(page.locator(".chat-notice").filter({ hasText: STOPPED_COPY })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("stopped-scrolled-up.png") });
    await expectPillOnComposerEdge(page, pill, testInfo);
    const noticeBox = await page
      .locator(".chat-notice")
      .filter({ hasText: STOPPED_COPY })
      .boundingBox();
    const pillBox = await pill.boundingBox();
    if (noticeBox === null || pillBox === null) throw new Error("Stop notice or pill has no box");
    expect(
      pillBox.y,
      "Jump to latest covers the bottom of the Stop notice, so the two controls overlap",
    ).toBeGreaterThanOrEqual(noticeBox.y + noticeBox.height - 0.5);
  } finally {
    await app.close();
  }
});

test("several attached files scroll in their own tray instead of covering the conversation", async ({
  playwright,
}, testInfo) => {
  const app = await openCoach(playwright, testInfo, { draft: draftWithFiles() });
  try {
    const { page } = app;
    const tray = page.locator(".composer-adjacent");
    await expect(page.getByText("saturday-ride-1.fit")).toBeVisible();
    await expect(page.getByText("training-notes-5.txt")).toBeVisible();
    await frames(page);
    const measured = await tray.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      cap: Math.min(innerHeight * 0.4, 320),
      conversation: document.querySelector(".conversation")?.getBoundingClientRect().height ?? 0,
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

test("Coach shows one Open Calendar button, in the page header, at every width", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(90_000);
  const app = await openWithActivePlan(playwright, testInfo);
  try {
    const { page, planName } = app;
    const header = page.locator("[data-page-header]").filter({ hasText: "Coach" });
    const panel = page.locator(".training-context");
    const openCalendar = page.getByRole("button", { name: "Open Calendar", exact: true });
    await expect(panel.getByText(planName, { exact: true })).toBeVisible();
    await expect(header.getByRole("button", { name: "Open Calendar", exact: true })).toBeVisible();
    await frames(page);
    await page.screenshot({ path: testInfo.outputPath("wide.png") });

    expect
      .soft(
        (await visibleText(openCalendar)).length,
        'Coach shows "Open Calendar" twice: in the page header and again in the Training context panel',
      )
      .toBe(1);
    expect
      .soft(
        await visibleText(panel.getByRole("button", { name: "Open Calendar", exact: true })),
        'The Training context panel repeats the header\'s "Open Calendar"',
      )
      .toEqual([]);

    await resize(app, 760, 820);
    await expect(
      header.getByRole("button", { name: "Open Calendar", exact: true }),
      'The page header drops "Open Calendar" in a narrow window',
    ).toBeVisible();
    await page.getByRole("button", { name: "Show training context", exact: true }).click();
    const drawer = page.getByRole("dialog");
    await expect(
      drawer.locator(".training-context").getByText(planName, { exact: true }),
    ).toBeVisible();
    await frames(page);
    await page.screenshot({ path: testInfo.outputPath("narrow-drawer.png") });
    expect
      .soft(
        await visibleText(drawer.getByRole("button", { name: "Open Calendar", exact: true })),
        'The narrow Training context drawer repeats the header\'s "Open Calendar"',
      )
      .toEqual([]);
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

test("focus returns to Delete history… after Cancel, Escape or Delete", async ({
  playwright,
}, testInfo) => {
  const app = await openCoach(playwright, testInfo);
  try {
    await expectFocusBackOnDeleteHistory(app.page, (trigger) => trigger.click(), testInfo);
    expect(app.coach.deletedScopes).toEqual([{ scope: "older-than-90-days" }]);
  } finally {
    await app.close();
  }
});

test("focus returns to Delete history… when pressing it did not move focus there first", async ({
  playwright,
}, testInfo) => {
  const app = await openCoach(playwright, testInfo);
  try {
    await expectFocusBackOnDeleteHistory(
      app.page,
      (trigger) => trigger.dispatchEvent("click"),
      testInfo,
    );
    expect(app.coach.deletedScopes).toEqual([{ scope: "older-than-90-days" }]);
  } finally {
    await app.close();
  }
});
