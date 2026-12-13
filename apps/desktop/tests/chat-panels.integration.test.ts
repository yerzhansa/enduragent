import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatAction, ChatWatchEvent, WaitingItem } from "@enduragent/coach-contract";
import { createPhrasebook } from "@enduragent/i18n/messages";
import type { Page } from "@playwright/test";
import { afterEach, describe, expect, it } from "vitest";
import { preferencesContract } from "../../../tools/ui-verification/contracts.js";
import {
  checkStructure,
  probeExpression,
  type StructuralSnapshot,
} from "../../../tools/ui-verification/structure.js";
import { isDesktopRendererUrl } from "../src/main/renderer-navigation.js";
import { activityReviewReply, reviewRideId } from "./helpers/activity-review-fake.js";
import type { RunningDesktopFixture } from "./helpers/desktop-fixture.js";
import { chatRpcDefault, type ChatRpcRequest } from "./helpers/hidden-chat-app.js";
import { createNewChatFeed, type NewChatFeed } from "./helpers/new-chat-feed.js";
import type { NewChatPage } from "./helpers/new-chat-page.js";
import { newChatWindows, runsDesktop } from "./helpers/new-chat-window.js";
import { timelineItemsOf, timelinePageOf } from "./helpers/timeline-pages.js";

const token = "t".repeat(43);
const scratchPaths: string[] = [];
const windows = newChatWindows();
const AT_END = 2;
const streamQuestion = "Keep streaming while I compare the earlier notes.";
const streamDraft = "Keep this draft while I read.";
const firstStreamDelta = Array.from(
  { length: 28 },
  (_, index) => `Following update ${index + 1}: hold the aerobic effort steady.`,
).join("\n\n");
const secondStreamDelta = Array.from(
  { length: 12 },
  (_, index) => `Reading update ${index + 1}: preserve the current comparison point.`,
).join("\n\n");
const thirdStreamDelta = Array.from(
  { length: 12 },
  (_, index) => `Hidden update ${index + 1}: continue without moving the reader.`,
).join("\n\n");
const firstDelta = "## Today’s ride\n\nHold   **ste";
const finalText = `${firstDelta}ady**.

<script>globalThis.hostile = true</script>

| Segment | Prescription |
| --- | --- |
| Endurance | ${"steady".repeat(40)} |

\`\`\`text
${"nonwrapping".repeat(36)}
\`\`\`

[Guide](https://example.test/guide)`;

const BRIDGE_KEYS = [
    "acknowledgeTelegramGapWarning",
    "addTelegramAllowedSender",
    "answerCoachCard",
    "applyLlmSelection",
    "beginTelegramPairing",
    "cancelChatgptLogin",
    "cancelIntervalsSignIn",
    "cancelOpenRouterSignIn",
    "cancelTelegramPairing",
    "changeUsageEvents",
    "chatgptLogin",
    "chatgptStatus",
    "checkForUpdates",
    "chooseChatAttachments",
    "chooseImportFiles",
    "claudeCliRecheck",
    "claudeCliStatus",
    "credentialRecoveryStatus",
    "credentialStatuses",
    "deleteConversationHistory",
    "deleteCredential",
    "disableTelegram",
    "enableTelegram",
    "exportTrainingFile",
    "getConversationHistory",
    "getConversationMigration",
    "getDaemonConnection",
    "getPlanningReadModel",
    "getTimelinePage",
    "getUpdateState",
    "initialSetupStatusSettled",
    "listTelegramAllowedSenders",
    "listTimelineDays",
    "llmConfiguration",
    "onChatgptLoginProgress",
    "onDroppedChatAttachments",
    "onDroppedImportFiles",
    "onIntervalsSignInProgress",
    "onOpenRouterSignInProgress",
    "onOpenSettings",
    "onUpdateState",
    "openOpenRouterPage",
    "openRouterFreeRoute",
    "openRouterSignIn",
    "pasteChatAttachment",
    "pasteTelegramTokenFromClipboard",
    "platform",
    "readStartAtLogin",
    "readUsageEvents",
    "reconcileTelegram",
    "recordUsageEvent",
    "removeTelegram",
    "removeTelegramAllowedSender",
    "removeTelegramWebhook",
    "reopenIntervalsSignIn",
    "reopenOpenRouterSignIn",
    "resetAllCredentials",
    "restartToUpdate",
    "retryConversationMigration",
    "retryCredentialRecovery",
    "retryFailedCredentials",
    "searchTimeline",
    "setAppearance",
    "setStartAtLogin",
    "signInWithIntervals",
    "startOpenRouterCodeSignIn",
    "submitAthleteFeedback",
    "telegramStatus",
    "useCopiedOpenRouterCode",
    "useOpenRouterFreeModel",
    "writeCredential",
];


const trainingContext = {
  performanceProgress: { kind: "unavailable", reason: "not-synced" },
  recentRides: {
    kind: "computed",
    asOf: "2026-07-19T08:00:00.000Z",
    windowDays: 28,
    items: [
      {
        id: "c".repeat(64),
        subSport: "road",
        startEpochSeconds: 1_784_358_000,
        timezoneOffsetSeconds: 18_000,
        localDate: "2026-07-18",
        elapsedSeconds: 5_460,
        movingSeconds: 5_100,
        distanceMeters: 42_120,
      },
      {
        id: "d".repeat(64),
        subSport: "indoor_cycling",
        startEpochSeconds: 1_784_268_000,
        timezoneOffsetSeconds: null,
        localDate: "2026-07-17",
        elapsedSeconds: 3_600,
        movingSeconds: 3_600,
        distanceMeters: null,
      },
    ],
  },
  trainingHistory: {
    kind: "computed",
    asOf: "2026-07-19T08:00:00.000Z",
    calendarTimeZone: "Asia/Almaty",
    displayMode: "current",
    coverage: {
      kind: "contiguous",
      start: "2026-06-01",
      through: "2026-07-19",
      committedAt: "2026-07-19T07:55:00.000Z",
    },
    anchorWeek: {
      id: "anchor",
      window: { start: "2026-07-13", end: "2026-07-19" },
      calendarState: "closed",
      coverage: { kind: "complete" },
      totals: {
        rideCount: { kind: "computed", value: 1 },
        ridingSeconds: { kind: "computed", value: 5_100 },
        distanceMeters: { kind: "computed", value: 42_120 },
        load: { kind: "unavailable", reason: "no-recorded-value" },
      },
      rides: {
        count: { kind: "exact", value: 1 },
        items: [
          {
            id: "c".repeat(64),
            title: null,
            subSport: "road",
            startEpochSeconds: 1_784_358_000,
            timezoneOffsetSeconds: 18_000,
            localDate: "2026-07-18",
            ridingSeconds: 5_100,
            ridingTimeBasis: "moving",
            elapsedSeconds: 5_460,
            distanceMeters: 42_120,
            load: null,
            averagePowerWatts: null,
            averageHeartRateBpm: null,
            perceivedExertion: null,
            energyKilojoules: null,
          },
        ],
        truncated: false,
      },
      trend: { kind: "unavailable", reason: "limited-history" },
      callout: null,
    },
    previousWeek: null,
  },
  anchorZones: {
    kind: "computed",
    asOf: "2026-07-19T08:00:00.000Z",
    anchor: {
      watts: 300,
      validFrom: "2026-07-01",
      source: "intervals.icu",
      confidence: "platform",
      ageDays: 18,
      stalenessBand: "fresh",
      stale: false,
    },
    zones: [
      { name: "Recovery", range: "0–164 W", overlaps: false },
      { name: "Endurance", range: "165–224 W", overlaps: false },
      { name: "Tempo", range: "225–269 W", overlaps: false },
      { name: "Threshold", range: "270–314 W", overlaps: false },
      { name: "VO₂ max", range: "315–359 W", overlaps: false },
      { name: "Anaerobic", range: "360+ W", overlaps: false },
    ],
  },
  cyclingLoad: {
    kind: "computed",
    asOf: "2026-07-19T08:00:00.000Z",
    source: "intervals.icu",
    windowDays: 7,
    value: 240,
    activityCount: 3,
    missingLoadCount: 1,
  },
  plan: {
    kind: "computed",
    asOf: "2026-07-19T08:00:00.000Z",
    items: [
      {
        id: "plan-1",
        date: "2026-07-20",
        name: "Tempo ride",
        category: "WORKOUT",
        workoutType: "Ride",
      },
    ],
  },
  adherence: {
    kind: "computed",
    asOf: "2026-07-19T08:00:00.000Z",
    ratio: 0.8,
    plannedDays: 5,
    completedDays: 4,
    matchedDays: 4,
  },
  wellnessTrend: {
    kind: "computed",
    asOf: "2026-07-19T08:00:00.000Z",
    windowDays: 7,
    series: [
      { metric: "hrv", unit: "ms", points: [{ date: "2026-07-19", value: 65 }] },
      { metric: "sleep", unit: "seconds", points: [{ date: "2026-07-19", value: 27_000 }] },
      { metric: "resting-hr", unit: "bpm", points: [{ date: "2026-07-19", value: 48 }] },
    ],
  },
} as const;

const athleteState = {
  schemaVersion: "1",
  lastUpdated: "2026-07-19T08:00:00.000Z",
  freshness: "fresh",
  degraded: false,
  lastSynced: "2026-07-19T07:55:00.000Z",
  athleteProfile: {},
  currentStatus: {},
  derivedMetrics: {},
  recentActivities: [],
  plannedWorkouts: [],
  wellness: {},
  trainingContext,
} as const;

const readySetupStatus = {
  schemaVersion: 1,
  durableTrainingData: true,
} as const;

const emptyAttachmentComposer = {
  schemaVersion: 1,
  capabilities: {
    schemaVersion: 1,
    active: { provider: "test", model: "text-only", transport: "test" },
    documents: { enabled: true, extensions: ["pdf", "txt", "csv", "docx"] },
    completedActivities: { enabled: true, extensions: ["fit", "tcx", "gpx"] },
    plannedWorkouts: { enabled: true, extensions: ["zwo", "erg", "mrc"] },
    images: {
      enabled: false,
      mediaTypes: [],
      reason: "model_incompatible",
      source: "maintained_catalogue",
      checkedAt: "2026-08-26T00:00:00.000Z",
    },
  },
  draft: null,
} as const;

const tallTurn =
  "Long ride notes that make the newest restored turn taller than the window. ".repeat(52);

const persistedTimeline = timelineItemsOf([
  {
    turnId: "persisted-turn-1",
    completedAt: "2001-01-01T00:00:00.000Z",
    athleteText: "Persisted athlete 1",
    coachText: "Persisted coach 1",
  },
  {
    turnId: "persisted-turn-2",
    completedAt: "2001-01-02T00:00:00.000Z",
    athleteText: "Persisted athlete 2",
    coachText: "Persisted coach 2",
  },
  {
    turnId: "persisted-turn-3",
    completedAt: "2001-01-03T00:00:00.000Z",
    athleteText: "Persisted athlete 3",
    coachText: "**Persisted coach 3**",
    attachments: [
      {
        attachmentId: "attachment-persisted-3",
        displayName: "training-notes.txt",
        kind: "document",
        extension: "txt",
      },
    ],
  },
  {
    turnId: "persisted-turn-4",
    completedAt: "2001-01-04T00:00:00.000Z",
    athleteText: `Persisted athlete 4 ${tallTurn}`,
    coachText: "Persisted coach 4",
  },
]);
const persistedPageSize = 2;

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

type SyncOutcome = "no-change" | "partial";

interface ScriptRequest {
  readonly jsonrpc: "2.0";
  readonly method: string;
  readonly params: unknown;
}

function makeScript(
  calls: ScriptRequest[],
  syncOutcome: SyncOutcome,
  pages: Promise<void> | undefined,
  initialDraftSaveFailures = 0,
): (request: ChatRpcRequest) => Promise<readonly string[]> {
  let units: "metric" | "imperial" = "metric";
  let lastSynced: string = athleteState.lastSynced;
  let draftSaveFailures = initialDraftSaveFailures;
  return async (value) => {
    const request = { jsonrpc: "2.0", ...value } as const;
    calls.push(request);
    switch (request.method) {
      case "getAthleteState":
        return response({ ...athleteState, lastSynced });
      case "getSetupStatus":
        return response(readySetupStatus);
      case "plan.calendar":
        return response(activityReviewReply(request.params));
      case "getUnitsPreference":
        return response({ value: units, source: units === "metric" ? "default" : "cycling" });
      case "setUnitsPreference":
        units = (request.params as { readonly value: "metric" | "imperial" }).value;
        return response({ value: units, source: "cycling" });
      case "saveChatAttachmentDraftText":
        if (draftSaveFailures > 0) {
          draftSaveFailures -= 1;
          throw new Error("synthetic draft save failure");
        }
        return chatRpcDefault(request);
      case "getTimelinePage":
        await pages;
        return response(timelinePageOf(persistedTimeline, request.params, persistedPageSize));
      case "sync": {
        lastSynced = "2026-07-19T07:55:01.000Z";
        const partial = syncOutcome === "partial";
        return [
          JSON.stringify({ phase: "started", completed: 0, total: 1 }),
          JSON.stringify({ phase: "completed", completed: 1, total: 1 }),
          JSON.stringify({
            schemaVersion: 1,
            published: partial,
            referenceSucceeded: !partial,
            requests: { store: 1, reference: 1, total: 2 },
            droppedActivities: {
              overall: { total: 0, visible: 0, restrictions: [], other: 0 },
              recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
            },
          }),
        ];
      }
      case "configureRuntime":
        return response({
          schemaVersion: 3,
          status: "applied",
          applied: { llm: true, intervals: true, session: true },
        });
      case "getRuntimeConfig":
        return response({
          schemaVersion: 3,
          llm: { provider: "codex-agent", model: "synthetic-codex", credential_configured: true },
          intervals: {
            athlete_id: "0",
            credential_configured: true,
            managedByEnvironment: { athleteId: false },
          },
          session: {
            historyTokenBudgetRatio: 0.3,
            idleMinutes: 0,
            dailyResetHour: 4,
            resetArchiveRetentionDays: 0,
            timezone: "UTC",
            managedByEnvironment: {
              historyTokenBudgetRatio: false,
              idleMinutes: false,
              dailyResetHour: false,
              resetArchiveRetentionDays: false,
              timezone: false,
            },
          },
        });
      default:
        return chatRpcDefault(request);
    }
  };
}

function heldUntil(feed: NewChatFeed, opened: Promise<void>): NewChatFeed {
  return {
    ...feed,
    chat: {
      ...feed.chat,
      watch(listener) {
        const early: ChatWatchEvent[] = [];
        let open = false;
        void opened.then(() => {
          open = true;
          early.splice(0).forEach(listener);
        });
        return feed.chat.watch((event) => (open ? listener(event) : (early.push(event), true)));
      },
    },
  };
}

type ChatWindow = NewChatPage & { readonly page: Page };

async function launch(input: {
  readonly width: number;
  readonly height: number;
  readonly reducedMotion: boolean;
  readonly colorScheme?: "light" | "dark";
  readonly syncOutcome?: SyncOutcome;
  readonly feed?: NewChatFeed;
  readonly pages?: Promise<void>;
  readonly draftSaveFailures?: number;
  readonly opened?: Promise<void>;
}): Promise<{
  readonly fixture: RunningDesktopFixture;
  readonly calls: ScriptRequest[];
  readonly feed: NewChatFeed;
  readonly chat: ChatWindow;
}> {
  const calls: ScriptRequest[] = [];
  const feed = input.feed ?? createNewChatFeed();
  const fixture = await windows.launch({
    feed: input.opened === undefined ? feed : heldUntil(feed, input.opened),
    token,
    onRequest: makeScript(
      calls,
      input.syncOutcome ?? "no-change",
      input.pages,
      input.draftSaveFailures,
    ),
    launch: {
      width: input.width,
      height: input.height,
      colorScheme: input.colorScheme ?? "light",
      reducedMotion: input.reducedMotion,
    },
  });
  await fixture.evaluate<void>(`
    const deadline = Date.now() + 10000;
    await document.fonts.ready;
    const chipStatus = () => document.querySelector(".sync-chip")?.dataset.status;
    while ((document.documentElement.dataset.rpc !== "connected" || chipStatus() === undefined || chipStatus() === "loading") && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const onboardingState = () =>
      document.querySelector("[data-onboarding]")?.getAttribute("data-onboarding") ?? null;
    while (onboardingState() !== "settled" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (onboardingState() !== "settled") {
      throw new Error("onboarding startup decision did not settle");
    }
  `);
  const chat = await windows.open(fixture);
  expect(await chat.page.locator("[data-setup-host]").count()).toBe(0);
  return { fixture, calls, feed, chat };
}

const sendsOf = (feed: NewChatFeed) =>
  feed.actions.filter(
    (action): action is Extract<ChatAction, { kind: "send" }> => action.kind === "send",
  );
const savesOf = (calls: readonly ScriptRequest[]) =>
  calls
    .filter(({ method }) => method === "saveChatAttachmentDraftText")
    .map(({ params }) => (params as { readonly text: string }).text);

const waiting = (count: number): WaitingItem[] =>
  Array.from({ length: count }, (_, index) => ({
    kind: "message",
    submissionId: `waiting-${index + 1}`,
    text: `Waiting message ${index + 1} about the long ride.`,
    attachments: [],
    answersQuestionId: null,
  }));

async function bottomGap(chat: ChatWindow): Promise<number> {
  return chat.log.evaluate((view) => view.scrollHeight - view.scrollTop - view.clientHeight);
}

async function stackedComposerGeometry(page: Page) {
  return page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const shell = document.querySelector(".composer-shell");
    const frame = shell?.parentElement;
    const list = shell?.querySelector(":scope > .composer-adjacent ul");
    const form = shell?.querySelector(":scope > form");
    const disclaimer = frame?.querySelector(":scope > p:last-child");
    if (
      !(shell instanceof HTMLElement) ||
      !(list instanceof HTMLElement) ||
      !(form instanceof HTMLFormElement) ||
      !(disclaimer instanceof HTMLElement)
    ) {
      throw new Error("stacked composer surface is incomplete");
    }
    const inView = (rect: DOMRect) => rect.top >= 0 && rect.bottom <= window.innerHeight;
    const shown = getComputedStyle(disclaimer).display !== "none";
    const disclaimerBefore = disclaimer.getBoundingClientRect();
    list.scrollTop = list.scrollHeight;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const disclaimerAfter = disclaimer.getBoundingClientRect();
    return {
      composerWithinViewport: inView(shell.getBoundingClientRect()),
      disclaimerWithinViewport: !shown || inView(disclaimerAfter),
      adjacentScrollsLocally:
        getComputedStyle(list).overflowY === "auto" && list.scrollHeight > list.clientHeight,
      disclaimerStableAfterAdjacentScroll:
        Math.abs(disclaimerBefore.top - disclaimerAfter.top) < 1 &&
        Math.abs(disclaimerBefore.bottom - disclaimerAfter.bottom) < 1,
      footerOrder: shell.nextElementSibling === disclaimer && list.closest("form") === null,
      documentVerticalOverflow:
        document.documentElement.scrollHeight > document.documentElement.clientHeight,
    };
  });
}

const STACKED = {
  composerWithinViewport: true,
  disclaimerWithinViewport: true,
  adjacentScrollsLocally: true,
  disclaimerStableAfterAdjacentScroll: true,
  footerOrder: true,
  documentVerticalOverflow: false,
};

async function readingRoom(chat: ChatWindow) {
  await chat.log.evaluate((view) => {
    view.scrollTop = view.scrollHeight;
  });
  return chat.page.evaluate(() => {
    const shell = document.querySelector(".composer-shell");
    const last = [...document.querySelectorAll('[role="log"] article')].at(-1);
    if (!(shell instanceof HTMLElement) || !(last instanceof HTMLElement)) {
      throw new Error("reading room is incomplete");
    }
    const composerRect = shell.getBoundingClientRect();
    return {
      documentOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      composerHeight: composerRect.height,
      composerOpaque: getComputedStyle(shell).backgroundColor !== "rgba(0, 0, 0, 0)",
      finalTranscriptClearsComposer: last.getBoundingClientRect().bottom <= composerRect.top + 1,
    };
  });
}

afterEach(async () => {
  await windows.close();
  await Promise.all(
    scratchPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe.skipIf(!runsDesktop)("desktop chat panels", () => {
  it("keeps a draft visible and saves it again after a failed save", async () => {
    const { feed, calls, chat } = await launch({
      width: 1180,
      height: 820,
      reducedMotion: true,
      draftSaveFailures: 1,
    });
    await chat.box.fill("test");
    await expect.poll(() => savesOf(calls)).toEqual(["test"]);
    expect({
      draft: await chat.box.inputValue(),
      // FR-026: a failed save shows no notice; the text stays in the box and is saved again.
      alerts: await chat.page.getByRole("alert").count(),
      files: await chat.page.locator("[data-chat-attachment]").count(),
    }).toEqual({ draft: "test", alerts: 0, files: 0 });

    await chat.box.fill("test again");
    await expect.poll(() => savesOf(calls)).toEqual(["test", "test again"]);
    expect(await chat.box.inputValue()).toBe("test again");
    expect(await chat.page.getByRole("alert").count()).toBe(0);
    expect(sendsOf(feed)).toEqual([]);
  }, 90_000);

  it("keeps Send on while Chat is still connecting, and saves the text once it connects", async () => {
    const opened = deferred<void>();
    const { feed, calls, chat } = await launch({
      width: 1180,
      height: 820,
      reducedMotion: true,
      opened: opened.promise,
    });
    await chat.log.getByText("Loading chat…").waitFor();
    await chat.box.fill("test");
    expect({
      // FR-001: Send is off only when there is nothing to send.
      sendEnabled: await chat.send.isEnabled(),
      draft: await chat.box.inputValue(),
      alerts: await chat.page.getByRole("alert").count(),
      saves: savesOf(calls),
    }).toEqual({ sendEnabled: true, draft: "test", alerts: 0, saves: [] });

    opened.resolve();
    await chat.log.getByText("Try asking").waitFor();
    expect(await chat.log.getByText("Loading chat…").count()).toBe(0);
    await expect.poll(() => savesOf(calls)).toEqual(["test"]);
    expect({
      sendEnabled: await chat.send.isEnabled(),
      draft: await chat.box.inputValue(),
      alerts: await chat.page.getByRole("alert").count(),
    }).toEqual({ sendEnabled: true, draft: "test", alerts: 0 });
    expect(sendsOf(feed)).toEqual([]);
  }, 90_000);

  it("hydrates persisted conversation pages without replay, focus loss, or row churn", async () => {
    const pages = deferred<void>();
    const feed = createNewChatFeed({ items: persistedTimeline.slice(-2), reachedStart: false });
    const { calls, chat } = await launch({
      width: 1440,
      height: 900,
      reducedMotion: false,
      feed,
      pages: pages.promise,
    });
    const rows = chat.log.getByRole("article");
    await expect.poll(() => rows.count()).toBe(4);
    expect(await bottomGap(chat)).toBeLessThanOrEqual(AT_END);
    await rows.evaluateAll((all) =>
      all.forEach((row, index) => row.setAttribute("data-first-page", String(index))),
    );
    await chat.box.focus();
    await chat.log.evaluate((view) => {
      view.scrollTop = 0;
      view.dispatchEvent(new Event("scroll"));
    });
    await chat.log.getByText("Loading earlier messages…").waitFor();
    const anchorTop = (await rows.first().boundingBox())?.y ?? Number.NaN;
    const liveWhileLoading = await chat.log.getAttribute("aria-live");
    pages.resolve();
    await expect.poll(() => rows.count()).toBe(8);
    await chat.log.getByText("Start of your conversation with your coach").waitFor();
    const athleteThree = chat.athleteMessages.filter({ hasText: "Persisted athlete 3" });
    const coachThree = chat.coachMessages.filter({ hasText: "Persisted coach 3" });
    expect({
      newerRowsStable: await rows.evaluateAll((all) =>
        all.map((row) => row.getAttribute("data-first-page")),
      ),
      anchorPreserved:
        Math.abs(
          ((await chat.log.locator('[data-first-page="0"]').boundingBox())?.y ?? Number.NaN) -
            anchorTop,
        ) <= 1,
      focusPreserved: await chat.box.evaluate((box) => document.activeElement === box),
      historySilent: liveWhileLoading,
      athleteLiteral: await athleteThree.locator("strong").count(),
      coachMarkdown: await coachThree.locator("strong").innerText(),
      sentAttachmentRestored: await athleteThree.getByText("training-notes.txt").count(),
      loading: await chat.log.getByText("Loading earlier messages…").count(),
    }).toEqual({
      newerRowsStable: [null, null, null, null, "0", "1", "2", "3"],
      anchorPreserved: true,
      focusPreserved: true,
      historySilent: "off",
      athleteLiteral: 0,
      coachMarkdown: "Persisted coach 3",
      sentAttachmentRestored: 1,
      loading: 0,
    });
    expect(
      calls.filter(({ method }) => method === "getTimelinePage").map(({ params }) => params),
    ).toEqual([{ anchor: { kind: "before", seq: 3 }, limit: 50 }]);
  }, 90_000);

  it("follows a live Chat stream only near the bottom and preserves reading position across navigation", async () => {
    const feed = createNewChatFeed({ items: persistedTimeline });
    feed.answer((action) => {
      if (action.kind !== "send") return undefined;
      const { submissionId, text } = action;
      feed.startReply([{ messageId: submissionId, text, attachments: [] }]);
      return { status: "accepted" };
    });
    const { chat } = await launch({ width: 1180, height: 820, reducedMotion: true, feed });
    await expect.poll(() => chat.log.getByRole("article").count()).toBe(8);
    await chat.say(streamQuestion);
    await chat.log.locator("[data-chat-reply]").waitFor();
    expect(await bottomGap(chat)).toBeLessThanOrEqual(AT_END);
    expect(await chat.box.inputValue()).toBe("");

    const before = await chat.log.evaluate((view) => view.scrollHeight);
    feed.write(firstStreamDelta);
    await chat.coachMessages.getByText("Following update 28", { exact: false }).waitFor();
    await expect.poll(() => bottomGap(chat)).toBeLessThanOrEqual(AT_END);
    expect(await chat.log.evaluate((view) => view.scrollHeight)).toBeGreaterThan(before);

    await chat.box.fill(streamDraft);
    const reading = await chat.log.evaluate((view) => {
      view.scrollTop = view.scrollHeight - view.clientHeight - 160;
      view.dispatchEvent(new Event("scroll"));
      return view.scrollTop;
    });
    await expect.poll(() => chat.jumpToLatest.count()).toBe(1);
    const anchor = chat.log.getByText("Following update 10:", { exact: false });
    const anchorTop = (await anchor.boundingBox())?.y ?? Number.NaN;

    feed.write(`\n\n${secondStreamDelta}`);
    await chat.coachMessages.getByText("Reading update 12", { exact: false }).waitFor();
    const afterReading = {
      scrollTop: await chat.log.evaluate((view) => view.scrollTop),
      anchorTop: (await anchor.boundingBox())?.y ?? Number.NaN,
      gap: await bottomGap(chat),
      draft: await chat.box.inputValue(),
      streaming: await chat.log.locator("[data-chat-reply]").count(),
    };
    expect(Math.abs(afterReading.scrollTop - reading)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterReading.anchorTop - anchorTop)).toBeLessThanOrEqual(1);
    expect(afterReading.gap).toBeGreaterThan(160);
    expect(afterReading).toMatchObject({ draft: streamDraft, streaming: 1 });

    const navigation = chat.page.getByRole("navigation", { name: "Main navigation" });
    await navigation.getByRole("button", { name: "Settings" }).click();
    await chat.page.getByRole("region", { name: "Settings" }).waitFor();
    feed.write(`\n\n${thirdStreamDelta}`);
    await expect
      .poll(() => feed.state().reply?.text.includes("Hidden update 12") ?? false)
      .toBe(true);
    await navigation.getByRole("button", { name: "Coach" }).click();
    await chat.coachMessages.getByText("Hidden update 12", { exact: false }).waitFor();
    const returned = {
      scrollTop: await chat.log.evaluate((view) => view.scrollTop),
      anchorTop: (await anchor.boundingBox())?.y ?? Number.NaN,
      draft: await chat.box.inputValue(),
      streaming: await chat.log.locator("[data-chat-reply]").count(),
    };
    expect(Math.abs(returned.scrollTop - reading)).toBeLessThanOrEqual(1);
    expect(Math.abs(returned.anchorTop - anchorTop)).toBeLessThanOrEqual(1);
    expect(returned).toMatchObject({ draft: streamDraft, streaming: 1 });

    feed.finishReply();
    await expect.poll(() => chat.log.locator("[data-chat-reply]").count()).toBe(0);
    expect(Math.abs((await chat.log.evaluate((view) => view.scrollTop)) - reading)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(((await anchor.boundingBox())?.y ?? Number.NaN) - anchorTop)).toBeLessThanOrEqual(
      1,
    );
    expect(await bottomGap(chat)).toBeGreaterThan(160);
    expect(await chat.box.inputValue()).toBe(streamDraft);
    expect(await chat.coachMessages.getByText("Hidden update 12", { exact: false }).count()).toBe(1);
    expect(sendsOf(feed).map(({ text }) => text)).toEqual([streamQuestion]);
  }, 150_000);

  // Finding for the coordinator: when a reply finishes, the new Chat replaces the rows of that
  // turn (Conversation row kind "reply" becomes "entry"). The old Chat kept them. The athlete
  // loses a selection in the message and focus in the reply, and the polite log gets the athlete
  // message as new text again. it.fails turns red once the product keeps the rows.
  it.fails("keeps the message and the reply in place when the reply finishes", async () => {
    const feed = createNewChatFeed();
    feed.answer((action) => {
      if (action.kind !== "send") return undefined;
      feed.startReply([{ messageId: action.submissionId, text: action.text, attachments: [] }]);
      return { status: "accepted" };
    });
    const { chat } = await launch({ width: 1180, height: 820, reducedMotion: true, feed });
    await chat.say("What should I ride today?");
    await chat.log.locator("[data-chat-reply]").waitFor();
    feed.write("Ride [the guide](https://example.test/guide) easy for an hour.");
    const link = chat.coachMessages.getByRole("link", { name: "the guide" });
    await link.focus();
    await chat.page.evaluate(() => {
      const log = document.querySelector('[role="log"]');
      const message = [...(log?.querySelectorAll("article") ?? [])].find((row) =>
        row.textContent?.includes("What should I ride today?"),
      );
      if (log === null || message === undefined) throw new Error("the sent message is missing");
      message.setAttribute("data-before-finish", "");
      const range = document.createRange();
      range.selectNodeContents(message);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      const added: string[] = [];
      (window as unknown as { added: string[] }).added = added;
      new MutationObserver((records) => {
        for (const { addedNodes } of records)
          for (const node of addedNodes) added.push(node.textContent ?? "");
      }).observe(log, { childList: true, subtree: true });
    });
    feed.finishReply();
    await expect.poll(() => chat.log.locator("[data-chat-reply]").count()).toBe(0);
    expect({
      sameRow: await chat.log.locator("[data-before-finish]").count(),
      selection: await chat.page.evaluate(() => getSelection()?.toString() ?? ""),
      focusInReply: await link.evaluate((element) => document.activeElement === element),
      announcedAgain: await chat.page.evaluate(() =>
        (window as unknown as { added: string[] }).added.some((text) =>
          text.includes("What should I ride today?"),
        ),
      ),
    }).toEqual({
      sameRow: 1,
      selection: expect.stringContaining("What should I ride today?"),
      focusInReply: true,
      announcedAgain: false,
    });
  }, 90_000);

  it("preserves IME composition until committed Enter", async () => {
    const { feed, chat } = await launch({ width: 1440, height: 900, reducedMotion: false });
    const composingDraft = "回復走を";
    const composingEnter = await chat.page.evaluate(async (draft) => {
      const textarea = document.querySelector("#message");
      if (!(textarea instanceof HTMLTextAreaElement)) throw new Error("text box missing");
      const starters = [...document.querySelectorAll("[data-starter-prompts] button")];
      let starterClicks = 0;
      const count = () => {
        starterClicks += 1;
      };
      starters.forEach((starter) => starter.addEventListener("click", count));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        textarea,
        draft,
      );
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      textarea.focus();
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      });
      const dispatchResult = textarea.dispatchEvent(event);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      starters.forEach((starter) => starter.removeEventListener("click", count));
      return {
        isComposing: event.isComposing,
        dispatchResult,
        defaultPrevented: event.defaultPrevented,
        text: textarea.value,
        focused: document.activeElement === textarea,
        starterClicks,
      };
    }, composingDraft);
    expect(composingEnter).toEqual({
      isComposing: true,
      dispatchResult: true,
      defaultPrevented: false,
      text: composingDraft,
      focused: true,
      starterClicks: 0,
    });
    expect(await chat.athleteMessages.count()).toBe(0);
    expect(sendsOf(feed)).toEqual([]);

    const committedMessage = "回復走を30分します。";
    await chat.box.fill(committedMessage);
    await chat.box.press("Enter");
    await chat.athleteMessages.getByText(committedMessage).waitFor();
    expect(await chat.athleteMessages.allInnerTexts()).toEqual([
      expect.stringContaining(committedMessage),
    ]);
    expect(sendsOf(feed).map(({ text }) => text)).toEqual([committedMessage]);
  }, 90_000);

  it("streams chat, proves no-change sync, preserves focus, and fits desktop geometry", async () => {
    const feed = createNewChatFeed();
    feed.answer((action) => {
      if (action.kind !== "send" || action.text !== "What should I ride?") return undefined;
      feed.startReply([{ messageId: action.submissionId, text: action.text, attachments: [] }]);
      return { status: "accepted" };
    });
    const { fixture, calls, chat } = await launch({
      width: 1440,
      height: 900,
      reducedMotion: false,
      feed,
    });
    const { page } = chat;
    const bridgeKeys = await page.evaluate(() =>
      Object.keys((window as unknown as { enduragentAuth: object }).enduragentAuth).sort(),
    );
    await chat.say("What should I ride?");
    const running = chat.log.locator("[data-chat-reply]");
    await running.waitFor();
    feed.write(firstDelta);
    await running.getByRole("heading", { name: "Today’s ride" }).waitFor();
    expect(await running.getAttribute("aria-busy")).toBe("true");
    await chat.box.fill("How should I recover?");
    const streaming = {
      inputEnabled: await chat.box.isEnabled(),
      stopEnabled: await chat.stop.isEnabled(),
      startersAbsent: (await page.locator("[data-starter-prompts]").count()) === 0,
    };
    await chat.box.press("Enter");
    await chat.waitingItems.filter({ hasText: "How should I recover?" }).waitFor();
    const queued = {
      draftCleared: (await chat.box.inputValue()) === "",
      focusPreserved: await chat.box.evaluate((box) => document.activeElement === box),
      waiting: await chat.waitingItems.allInnerTexts(),
    };
    await chat.waitingItems.getByRole("button", { name: /^Remove/u }).click();
    await expect.poll(() => chat.waiting.count()).toBe(0);
    await chat.box.fill("How should I recover?");
    await chat.box.focus();
    feed.write(finalText.slice(firstDelta.length));
    feed.finishReply();
    const coach = chat.coachMessages.filter({ hasText: "Guide" });
    await coach.waitFor();
    await expect.poll(() => running.count()).toBe(0);
    const link = coach.getByRole("link", { name: "Guide" });
    expect(isDesktopRendererUrl(page.url())).toBe(true);
    expect({
      ...streaming,
      ...queued,
      settledSendEnabled: await chat.send.isEnabled(),
      settledDraftPreserved: (await chat.box.inputValue()) === "How should I recover?",
      settledFocusPreserved: await chat.box.evaluate((box) => document.activeElement === box),
      heading: await coach.getByRole("heading").innerText(),
      strong: await coach.locator("strong").first().innerText(),
      hostileTextVisible: (await coach.innerText()).includes(
        "<script>globalThis.hostile = true</script>",
      ),
      hostileElementCount: await coach.locator("script, img").count(),
      link: {
        href: await link.getAttribute("href"),
        target: await link.getAttribute("target"),
        rel: await link.getAttribute("rel"),
        referrerPolicy: await link.getAttribute("referrerpolicy"),
      },
      syncChip: await page.locator("[data-sync-chip]").evaluate((chip) => ({
        status: chip.querySelector<HTMLElement>(".sync-chip")?.dataset.status ?? "missing",
        text: chip.textContent ?? "missing",
      })),
      documentOverflow: await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    }).toEqual({
      inputEnabled: true,
      stopEnabled: true,
      startersAbsent: true,
      draftCleared: true,
      focusPreserved: true,
      waiting: [expect.stringContaining("How should I recover?")],
      settledSendEnabled: true,
      settledDraftPreserved: true,
      settledFocusPreserved: true,
      heading: "Today’s ride",
      strong: "steady",
      hostileTextVisible: true,
      hostileElementCount: 0,
      link: {
        href: "https://example.test/guide",
        target: "_blank",
        rel: "noopener noreferrer",
        referrerPolicy: "no-referrer",
      },
      syncChip: { status: "synced", text: "Training data syncedSync" },
      documentOverflow: false,
    });
    expect(bridgeKeys).toEqual(BRIDGE_KEYS);
    expect(calls.filter((call) => call.method === "hasSession")).toEqual([]);

    await chat.box.fill("  keep draft\n");
    const room = await readingRoom(chat);
    expect({
      heading: await page.locator("[data-page-header] h1").innerText(),
      startersAbsent: (await page.locator("[data-starter-prompts]").count()) === 0,
      draft: await chat.box.inputValue(),
      ...room,
    }).toEqual({
      heading: "Coach",
      startersAbsent: true,
      draft: "  keep draft\n",
      documentOverflow: false,
      composerHeight: expect.any(Number),
      composerOpaque: true,
      finalTranscriptClearsComposer: true,
    });
    expect(room.composerHeight).toBeGreaterThan(0);
    feed.show({ stopped: { turnId: "held", messages: [], text: "", reason: "unknown" } });
    feed.show({ waiting: waiting(10) });
    await chat.waitingItems.first().waitFor();
    await fixture.setViewport(1180, 820);
    expect(await stackedComposerGeometry(page)).toEqual(STACKED);
    await fixture.setViewport(760, 820);
    expect(await stackedComposerGeometry(page)).toEqual(STACKED);
    feed.show({ stopped: null, waiting: [] });
    await expect.poll(() => chat.waiting.count()).toBe(0);
    await fixture.setViewport(720, 800);
    const compactRoom = await readingRoom(chat);
    expect({
      tableScrollsLocally: await coach.locator(".chat-markdown__table-scroll").evaluate(
        (scroll) =>
          scroll.scrollWidth > scroll.clientWidth && getComputedStyle(scroll).overflowX === "auto",
      ),
      codeScrollsLocally: await coach.locator("pre").evaluate(
        (code) =>
          code.scrollWidth > code.clientWidth && getComputedStyle(code).overflowX === "auto",
      ),
      ...compactRoom,
    }).toEqual({
      tableScrollsLocally: true,
      codeScrollsLocally: true,
      documentOverflow: false,
      composerHeight: expect.any(Number),
      composerOpaque: true,
      finalTranscriptClearsComposer: true,
    });
    expect(compactRoom.composerHeight).toBeGreaterThan(0);

    await fixture.setViewport(760, 800);
    const syncCallsBefore = calls.length;
    const activityReview = await fixture.evaluate<{
      readonly current: string | null;
      readonly rideListed: boolean;
      readonly pageOverflow: boolean;
      readonly documentOverflow: boolean;
      readonly sync: {
        readonly buttonResident: boolean;
        readonly initialStatus: string;
        readonly initialLabel: string | null;
        readonly syncingObserved: boolean;
        readonly syncingLabel: string | null;
        readonly actionHiddenWhileSyncing: boolean;
        readonly disabledWhileSyncing: boolean;
        readonly ariaBusyAbsentWhileSyncing: boolean;
        readonly terminalStatus: string;
        readonly terminalLabel: string | null;
        readonly busyCleared: boolean;
        readonly keyboardFocusRestored: boolean;
        readonly syncDetailChanged: boolean;
        readonly reviewSettledAfterSync: boolean;
        readonly reviewUnchanged: boolean;
        readonly detailBefore: string;
        readonly detailAfter: string;
        readonly chipFitsSidebar: boolean;
        readonly chipHasNoOverflow: boolean;
        readonly buttonReachable: boolean;
      };
    }>(`
      const rail = document.querySelector('nav[aria-label="Main navigation"]');
      const reviewNav = Array.from(rail.querySelectorAll("button")).find(
        (entry) => entry.textContent.trim() === "Activity review",
      );
      reviewNav.click();
      const reviewSettled = () => {
        const review = document.querySelector('section[aria-label="Activity review"]');
        return (
          review !== null &&
          review.getAttribute("aria-busy") !== "true" &&
          review.querySelector('[data-activity-review-state="ready"]') !== null &&
          review.querySelector("[data-coach-verdict]") !== null
        );
      };
      const mountDeadline = Date.now() + 5000;
      while (!reviewSettled() && Date.now() < mountDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const page = document.querySelector('section[aria-label="Activity review"]');
      const opened = {
        current: reviewNav.getAttribute("aria-current"),
        rideListed:
          page.querySelector(
            'nav[aria-label="Activities"] [data-ride-id="${reviewRideId}"]',
          ) !== null,
      };
      const syncButton = document.querySelector("button.sync-chip");
      const syncSurface = document.querySelector("[data-sync-chip]");
      const sidebar = syncSurface.closest("aside");
      const syncDetail = () => syncSurface.querySelector('[role="status"]')?.textContent ?? "";
      const reviewBefore = page.textContent ?? "";
      const initialStatus = syncButton.dataset.status;
      const initialLabel = syncButton.getAttribute("aria-label");
      const detailBefore = syncDetail();
      syncButton.focus();
      syncButton.click();
      const syncingDeadline = Date.now() + 5000;
      while (syncButton.dataset.status !== "syncing" && Date.now() < syncingDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      const syncingObserved = syncButton.dataset.status === "syncing";
      const syncingLabel = syncButton.getAttribute("aria-label");
      const actionHiddenWhileSyncing =
        syncSurface.querySelector("[data-sync-action]") === null;
      const disabledWhileSyncing = syncButton.disabled;
      const ariaBusyAbsentWhileSyncing = !syncButton.hasAttribute("aria-busy");
      syncButton.click();
      syncButton.blur();
      const syncDeadline = Date.now() + 5000;
      while (
        (syncButton.dataset.status !== "synced" ||
          syncDetail() === detailBefore ||
          !reviewSettled()) &&
        Date.now() < syncDeadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const detailAfter = syncDetail();
      const reviewAfter = page.textContent ?? "";
      const syncButtonRect = syncButton.getBoundingClientRect();
      const syncSurfaceRect = syncSurface.getBoundingClientRect();
      const sidebarRect = sidebar.getBoundingClientRect();
      const syncResult = {
        buttonResident:
          syncButton === document.querySelector("button.sync-chip") &&
          document.querySelectorAll("button.sync-chip").length === 1,
        initialStatus,
        initialLabel,
        syncingObserved,
        syncingLabel,
        actionHiddenWhileSyncing,
        disabledWhileSyncing,
        ariaBusyAbsentWhileSyncing,
        terminalStatus: syncButton.dataset.status,
        terminalLabel: syncButton.getAttribute("aria-label"),
        busyCleared: !syncButton.hasAttribute("aria-busy") && !syncButton.disabled,
        keyboardFocusRestored: document.activeElement === syncButton,
        syncDetailChanged: detailAfter !== detailBefore,
        reviewSettledAfterSync: reviewSettled(),
        reviewUnchanged: reviewBefore.length > 0 && reviewBefore === reviewAfter,
        detailBefore,
        detailAfter,
        chipFitsSidebar:
          syncSurfaceRect.left >= sidebarRect.left && syncSurfaceRect.right <= sidebarRect.right,
        chipHasNoOverflow: syncSurface.scrollWidth <= syncSurface.clientWidth,
        buttonReachable:
          syncButtonRect.left >= 0 &&
          syncButtonRect.right <= window.innerWidth &&
          syncButtonRect.top >= 0 &&
          syncButtonRect.bottom <= window.innerHeight,
      };
      return {
        ...opened,
        pageOverflow: Array.from(page.querySelectorAll("section, div, ol, dl")).some(
          (node) => node.scrollWidth > node.clientWidth,
        ),
        documentOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        sync: syncResult,
      };
    `);
    expect(activityReview).toEqual({
      current: "page",
      rideListed: true,
      pageOverflow: false,
      documentOverflow: false,
      sync: {
        buttonResident: true,
        initialStatus: "synced",
        initialLabel: "Sync · Training data synced",
        syncingObserved: true,
        syncingLabel: "Syncing",
        actionHiddenWhileSyncing: true,
        disabledWhileSyncing: true,
        ariaBusyAbsentWhileSyncing: true,
        terminalStatus: "synced",
        terminalLabel: "Sync · Training data synced · Sync finished.",
        busyCleared: true,
        keyboardFocusRestored: true,
        syncDetailChanged: true,
        reviewSettledAfterSync: true,
        reviewUnchanged: true,
        detailBefore: "",
        detailAfter: "Sync finished.",
        chipFitsSidebar: true,
        chipHasNoOverflow: true,
        buttonReachable: true,
      },
    });
    const callsDuringReview = calls.slice(syncCallsBefore);
    const syncedAt = callsDuringReview.findIndex((call) => call.method === "sync");
    expect(syncedAt).toBeGreaterThan(-1);
    expect(
      callsDuringReview.slice(syncedAt + 1).filter((call) => call.method === "plan.calendar"),
    ).toContainEqual({
      jsonrpc: "2.0",
      method: "plan.calendar",
      params: { action: "rides", startDateKey: expect.any(Number), endDateKey: expect.any(Number) },
    });
    const units = await fixture.evaluate<{
      readonly pressed: string | null;
      readonly enabled: boolean;
    }>(`
      const rail = document.querySelector('nav[aria-label="Main navigation"]');
      Array.from(rail.querySelectorAll("button"))
        .find((entry) => entry.textContent.includes("Settings"))
        .click();
      const mountDeadline = Date.now() + 5000;
      while (!document.querySelector('[role="group"][aria-label="Display units"]') && Date.now() < mountDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const group = document.querySelector('[role="group"][aria-label="Display units"]');
      const imperial = Array.from(group.querySelectorAll("button")).find(
        (entry) => entry.textContent === "Imperial",
      );
      imperial.click();
      const unitsDeadline = Date.now() + 5000;
      while (imperial.getAttribute("aria-pressed") !== "true" && Date.now() < unitsDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      const settled = Array.from(
        document.querySelectorAll('[role="group"][aria-label="Display units"] button'),
      ).find((entry) => entry.textContent === "Imperial");
      Array.from(document.querySelectorAll('nav[aria-label="Main navigation"] button'))
        .find((entry) => entry.textContent.includes("Coach"))
        .click();
      return {
        pressed: settled.getAttribute("aria-pressed"),
        enabled: !settled.disabled,
      };
    `);
    expect(units).toEqual({ pressed: "true", enabled: true });
    const syncCallIndex = calls.findIndex((call) => call.method === "sync");
    expect(syncCallIndex).toBeGreaterThan(-1);
    expect(calls.filter((call) => call.method === "sync")).toEqual([
      { jsonrpc: "2.0", method: "sync", params: {} },
    ]);
    expect(
      calls.slice(syncCallIndex + 1).filter((call) => call.method === "getAthleteState"),
    ).toHaveLength(1);
    expect(sendsOf(feed).map(({ text }) => text)).toEqual([
      "What should I ride?",
      "How should I recover?",
    ]);
    expect(feed.actions.filter(({ kind }) => kind === "remove")).toHaveLength(1);
    expect(calls.filter((call) => call.method === "setUnitsPreference")).toEqual([
      { jsonrpc: "2.0", method: "setUnitsPreference", params: { value: "imperial" } },
    ]);
    await fixture.setViewport(720, 800);
    const compactReviewGeometry = await fixture.evaluate<{
      readonly documentOverflow: boolean;
      readonly settingsResident: boolean;
      readonly settingsReachable: boolean;
      readonly settingsAccessibleLabel: string;
      readonly sidebarFullyVisible: boolean;
      readonly chipReachable: boolean;
      readonly syncFitsRail: boolean;
      readonly syncHasNoOverflow: boolean;
      readonly conciseSuccessVisible: boolean;
      readonly surfaceMinWidthZero: boolean;
      readonly readableWrapping: boolean;
      readonly reviewOpen: boolean;
      readonly chipResident: boolean;
      readonly chipAccessibleLabel: string | null;
      readonly syncOutcomeAnnounced: boolean;
      readonly horizontalOverflow: boolean;
    }>(`
      const rail = document.querySelector('nav[aria-label="Main navigation"]');
      Array.from(rail.querySelectorAll("button"))
        .find((entry) => entry.textContent.trim() === "Activity review")
        .click();
      const mountDeadline = Date.now() + 5000;
      while (
        !document.querySelector('[data-activity-review-state="ready"]') &&
        Date.now() < mountDeadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      const settings = Array.from(rail.querySelectorAll("button")).find(
        (entry) => entry.textContent.includes("Settings"),
      );
      const page = document.querySelector('section[aria-label="Activity review"]');
      const chip = document.querySelector("button.sync-chip");
      const syncSurface = document.querySelector("[data-sync-chip]");
      const sidebar = syncSurface.closest("aside");
      const headline = syncSurface.querySelector("[data-sync-headline]");
      const detail = syncSurface.querySelector("[data-sync-detail]");
      const action = syncSurface.querySelector("[data-sync-action]");
      const railRect = rail.getBoundingClientRect();
      const settingsRect = settings.getBoundingClientRect();
      const chipRect = chip.getBoundingClientRect();
      const syncRect = syncSurface.getBoundingClientRect();
      const sidebarRect = sidebar.getBoundingClientRect();
      return {
        documentOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        settingsResident: rail.contains(settings),
        settingsReachable:
          settingsRect.left >= railRect.left &&
          settingsRect.right <= railRect.right &&
          settingsRect.top >= railRect.top &&
          settingsRect.bottom <= railRect.bottom,
        settingsAccessibleLabel: settings.textContent.trim(),
        sidebarFullyVisible:
          sidebarRect.left >= 0 &&
          sidebarRect.right <= window.innerWidth &&
          sidebarRect.top >= 0 &&
          sidebarRect.bottom <= window.innerHeight,
        chipReachable:
          chipRect.left >= 0 &&
          chipRect.right <= window.innerWidth &&
          chipRect.bottom <= window.innerHeight,
        syncFitsRail:
          syncRect.left >= sidebarRect.left && syncRect.right <= sidebarRect.right,
        syncHasNoOverflow: syncSurface.scrollWidth <= syncSurface.clientWidth,
        conciseSuccessVisible:
          headline.textContent === "Training data synced" &&
          detail.textContent === "Sync finished." &&
          action.textContent === "Sync" &&
          headline.classList.contains("sr-only") &&
          detail.classList.contains("sr-only") &&
          !action.classList.contains("sr-only") &&
          getComputedStyle(action).display !== "none",
        surfaceMinWidthZero: getComputedStyle(syncSurface).minWidth === "0px",
        readableWrapping:
          syncSurface.querySelectorAll(".truncate").length === 0 &&
          getComputedStyle(action).whiteSpace === "normal" &&
          action.scrollWidth <= action.clientWidth,
        reviewOpen: page.querySelector('[data-activity-review-state="ready"]') !== null,
        chipResident:
          sidebar.contains(chip) && document.querySelectorAll("button.sync-chip").length === 1,
        chipAccessibleLabel: chip.getAttribute("aria-label"),
        syncOutcomeAnnounced:
          detail.getAttribute("role") === "status" &&
          detail.getAttribute("aria-live") === "polite" &&
          detail.textContent === "Sync finished.",
        horizontalOverflow: page.scrollWidth > page.clientWidth,
      };
    `);
    expect(compactReviewGeometry).toEqual({
      documentOverflow: false,
      settingsResident: true,
      settingsReachable: true,
      settingsAccessibleLabel: "Settings",
      sidebarFullyVisible: true,
      chipReachable: true,
      syncFitsRail: true,
      syncHasNoOverflow: true,
      conciseSuccessVisible: true,
      surfaceMinWidthZero: true,
      readableWrapping: true,
      reviewOpen: true,
      chipResident: true,
      chipAccessibleLabel: "Sync · Training data synced · Sync finished.",
      syncOutcomeAnnounced: true,
      horizontalOverflow: false,
    });
    const runtimeReadsBeforeSettings = calls.filter(
      (call) => call.method === "getRuntimeConfig",
    ).length;
    const english = await createPhrasebook({ tag: "en", locale: "en-US" });
    const settingsLoadingCopy = (
      [
        "settings.athlete.loading",
        "settings.coach.loading",
        "settings.conversation.loading",
        "settings.conversation.refreshing",
        "settings.credentials.loading",
        "settings.telegram.sender.loading",
      ] as const
    ).map((key) => english.say(key));
    const compactSettingsGeometry = await fixture.evaluate<{
      readonly open: boolean;
      readonly onePage: boolean;
      readonly hasEverySection: boolean;
      readonly horizontalOverflow: boolean;
      readonly withinViewport: boolean;
      readonly timezoneReachableAfterScroll: boolean;
      readonly scrolled: boolean;
      readonly technicalConversationControlsAbsent: boolean;
      readonly paletteSwatchesFillButtons: boolean;
    }>(`
      const settings = Array.from(
        document.querySelectorAll('nav[aria-label="Main navigation"] button'),
      ).find((entry) => entry.textContent.includes("Settings"));
      settings.click();
      const deadline = Date.now() + 5000;
      while (
        !document.querySelector('section[aria-label="Conversation and time"] input') &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const page = document.querySelector('section[aria-label="Settings"]');
      const timezone = document.querySelector("#conversation-timezone");
      if (!(timezone instanceof HTMLInputElement)) throw new Error("timezone input did not mount");
      const loadingCopy = ${JSON.stringify(settingsLoadingCopy)};
      const stillLoading = () =>
        timezone.disabled || loadingCopy.some((text) => page.textContent.includes(text));
      while (stillLoading() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      if (stillLoading()) throw new Error("Settings sections did not finish loading");
      const rect = page.getBoundingClientRect();
      const scroll = page.querySelector("[data-page-scroll]");
      if (!(scroll instanceof HTMLElement)) throw new Error("page scrollport did not mount");
      const layoutDeadline = Date.now() + 2000;
      let previousScrollHeight = -1;
      let stableFrames = 0;
      while (stableFrames < 2 && Date.now() < layoutDeadline) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const nextScrollHeight = scroll.scrollHeight;
        stableFrames = nextScrollHeight === previousScrollHeight ? stableFrames + 1 : 0;
        previousScrollHeight = nextScrollHeight;
      }
      if (stableFrames < 2) throw new Error("page scrollport did not stabilize");
      timezone.scrollIntoView({ block: "nearest" });
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const timezoneRect = timezone.getBoundingClientRect();
      const scrollRect = scroll.getBoundingClientRect();
      const subpixelTolerance = 1;
      const copy = page.textContent;
      const paletteButtons = Array.from(
        page.querySelectorAll('button[aria-label^="Use the "][aria-label$=" palette"]'),
      );
      return {
        open: page.getAttribute("aria-hidden") === null,
        onePage: document.querySelectorAll('section[aria-label="Settings"]').length === 1,
        hasEverySection:
          ["Coach", "Conversation and time", "Spending", "Preferences", "Application"].every(
            (label) => page.querySelectorAll('section[aria-label="' + label + '"]').length === 1,
          ) &&
          copy.includes("Coach route") &&
          !copy.includes("Training account") &&
          !copy.includes("Athlete ID") &&
          copy.includes("Timezone"),
        horizontalOverflow:
          document.documentElement.scrollWidth > document.documentElement.clientWidth ||
          Array.from(page.querySelectorAll("section, div")).some(
            (node) => node.scrollWidth > node.clientWidth,
          ),
        withinViewport:
          rect.left >= 0 &&
          rect.right <= window.innerWidth &&
          rect.top >= 0 &&
          rect.bottom <= window.innerHeight,
        timezoneReachableAfterScroll:
          timezoneRect.left >= scrollRect.left - subpixelTolerance &&
          timezoneRect.right <= scrollRect.right + subpixelTolerance &&
          timezoneRect.top >= scrollRect.top - subpixelTolerance &&
          timezoneRect.bottom <= scrollRect.bottom + subpixelTolerance,
        scrolled: scroll.scrollTop > 0,
        technicalConversationControlsAbsent:
          !copy.includes("Daily reset hour") &&
          !copy.includes("Idle reset") &&
          !copy.includes("Archive retention") &&
          !copy.includes("History budget") &&
          !copy.includes("Save conversation settings"),
        paletteSwatchesFillButtons:
          paletteButtons.length > 0 &&
          paletteButtons.every((button) => {
            const swatch = button.firstElementChild;
            return (
              swatch !== null &&
              Math.abs(swatch.getBoundingClientRect().width - button.getBoundingClientRect().width) < 1
            );
          }),
      };
    `);
    expect(compactSettingsGeometry).toEqual({
      open: true,
      onePage: true,
      hasEverySection: true,
      horizontalOverflow: false,
      withinViewport: true,
      timezoneReachableAfterScroll: true,
      scrolled: true,
      technicalConversationControlsAbsent: true,
      paletteSwatchesFillButtons: true,
    });
    const preferences = await fixture.evaluate<StructuralSnapshot>(
      `return ${probeExpression(preferencesContract.anchors)}`,
    );
    expect(checkStructure(preferences, preferencesContract)).toEqual([]);
    const runtimeReads = calls.filter((call) => call.method === "getRuntimeConfig");
    expect(runtimeReads.length).toBeGreaterThan(runtimeReadsBeforeSettings);
    expect(runtimeReads).toEqual(
      runtimeReads.map(() => ({
        jsonrpc: "2.0",
        method: "getRuntimeConfig",
        params: {},
      })),
    );
    const base = await realpath(process.platform === "darwin" ? "/tmp" : tmpdir());
    const screenshotRoot = await mkdtemp(join(base, "eap-shot-"));
    scratchPaths.push(screenshotRoot);
    const screenshotPath = join(screenshotRoot, "chat-panels.png");
    await mkdir(screenshotRoot, { recursive: true, mode: 0o700 });
    await fixture.screenshot(screenshotPath);
    const screenshot = await readFile(screenshotPath);
    expect(screenshot.includes(Buffer.from(token))).toBe(false);
    for (const name of ["location", "console", "stdout", "stderr", "dom"] as const) {
      expect(fixture.readCapturedSurface(name)).not.toContain(token);
    }
    expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  }, 90_000);

  it("keeps partial-sync attention reachable without sidebar overflow at 720×800", async () => {
    const { fixture, calls } = await launch({
      width: 720,
      height: 800,
      reducedMotion: false,
      syncOutcome: "partial",
    });
    const compact = await fixture.evaluate<{
      readonly reviewOpen: boolean;
      readonly chipResident: boolean;
      readonly chipReachable: boolean;
      readonly sidebarFullyVisible: boolean;
      readonly syncingObserved: boolean;
      readonly actionHiddenWhileSyncing: boolean;
      readonly disabledWhileSyncing: boolean;
      readonly ariaBusyAbsentWhileSyncing: boolean;
      readonly terminalStatus: string;
      readonly terminalLabel: string | null;
      readonly terminalText: string;
      readonly enabledAfterSync: boolean;
      readonly longStatusPresent: boolean;
      readonly surfaceMinWidthZero: boolean;
      readonly readableStatus: boolean;
      readonly chipHasNoOverflow: boolean;
      readonly keyboardFocusRestored: boolean;
      readonly horizontalOverflow: boolean;
    }>(`
      Array.from(document.querySelectorAll('nav[aria-label="Main navigation"] button'))
        .find((entry) => entry.textContent.trim() === "Activity review")
        .click();
      const mountDeadline = Date.now() + 5000;
      while (
        !document.querySelector('[data-activity-review-state="ready"]') &&
        Date.now() < mountDeadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const page = document.querySelector('section[aria-label="Activity review"]');
      const syncButton = document.querySelector("button.sync-chip");
      const syncSurface = document.querySelector("[data-sync-chip]");
      const sidebar = syncSurface.closest("aside");
      syncButton.focus();
      syncButton.click();
      const syncingDeadline = Date.now() + 5000;
      while (syncButton.dataset.status !== "syncing" && Date.now() < syncingDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      const syncingObserved = syncButton.dataset.status === "syncing";
      const actionHiddenWhileSyncing =
        syncSurface.querySelector("[data-sync-action]") === null;
      const disabledWhileSyncing = syncButton.disabled;
      const ariaBusyAbsentWhileSyncing = !syncButton.hasAttribute("aria-busy");
      syncButton.click();
      syncButton.blur();
      const deadline = Date.now() + 5000;
      while (syncButton.dataset.status !== "attention" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const chipRect = syncButton.getBoundingClientRect();
      const syncRect = syncSurface.getBoundingClientRect();
      const sidebarRect = sidebar.getBoundingClientRect();
      const headline = syncSurface.querySelector("[data-sync-headline]");
      const action = syncSurface.querySelector("[data-sync-action]");
      return {
        reviewOpen: page.querySelector('[data-activity-review-state="ready"]') !== null,
        chipResident:
          sidebar.contains(syncButton) && document.querySelectorAll("button.sync-chip").length === 1,
        chipReachable:
          chipRect.left >= sidebarRect.left &&
          chipRect.right <= sidebarRect.right &&
          chipRect.top >= 0 &&
          chipRect.bottom <= window.innerHeight,
        sidebarFullyVisible:
          sidebarRect.left >= 0 &&
          sidebarRect.right <= window.innerWidth &&
          sidebarRect.top >= 0 &&
          sidebarRect.bottom <= window.innerHeight,
        syncingObserved,
        actionHiddenWhileSyncing,
        disabledWhileSyncing,
        ariaBusyAbsentWhileSyncing,
        terminalStatus: syncButton.dataset.status,
        terminalLabel: syncButton.getAttribute("aria-label"),
        terminalText: syncSurface.textContent ?? "",
        enabledAfterSync: !syncButton.disabled,
        longStatusPresent: syncSurface.textContent.includes(
          "Training-data processing partially completed. Try again to finish.",
        ),
        surfaceMinWidthZero: getComputedStyle(syncSurface).minWidth === "0px",
        readableStatus:
          headline.textContent === "Sync needs attention" &&
          action.textContent === "Try again" &&
          getComputedStyle(headline).whiteSpace === "normal" &&
          getComputedStyle(action).display !== "none" &&
          headline.scrollWidth <= headline.clientWidth &&
          action.scrollWidth <= action.clientWidth,
        chipHasNoOverflow:
          syncRect.left >= sidebarRect.left &&
          syncRect.right <= sidebarRect.right &&
          syncSurface.scrollWidth <= syncSurface.clientWidth,
        keyboardFocusRestored: document.activeElement === syncButton,
        horizontalOverflow:
          document.documentElement.scrollWidth > document.documentElement.clientWidth ||
          page.scrollWidth > page.clientWidth,
      };
    `);
    expect(compact).toEqual({
      reviewOpen: true,
      chipResident: true,
      chipReachable: true,
      sidebarFullyVisible: true,
      syncingObserved: true,
      actionHiddenWhileSyncing: true,
      disabledWhileSyncing: true,
      ariaBusyAbsentWhileSyncing: true,
      terminalStatus: "attention",
      terminalLabel:
        "Try again · Sync needs attention · Training-data processing partially completed. Try again to finish.",
      terminalText:
        "Sync needs attentionTraining-data processing partially completed. Try again to finish.Try again",
      enabledAfterSync: true,
      longStatusPresent: true,
      surfaceMinWidthZero: true,
      readableStatus: true,
      chipHasNoOverflow: true,
      keyboardFocusRestored: true,
      horizontalOverflow: false,
    });
    const syncCallIndex = calls.findIndex((call) => call.method === "sync");
    expect(syncCallIndex).toBeGreaterThan(-1);
    expect(calls.filter((call) => call.method === "sync")).toEqual([
      { jsonrpc: "2.0", method: "sync", params: {} },
    ]);
    expect(
      calls.slice(syncCallIndex + 1).filter((call) => call.method === "getAthleteState"),
    ).toHaveLength(1);
    expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  }, 90_000);

  it("keeps the dark Reading room usable at wide and compact viewports", async () => {
    const feed = createNewChatFeed({
      items: persistedTimeline,
      stopped: { turnId: "held", messages: [], text: "", reason: "unknown" },
      waiting: waiting(10),
    });
    const { fixture, chat } = await launch({
      width: 1180,
      height: 820,
      reducedMotion: false,
      colorScheme: "dark",
      feed,
    });
    const { page } = chat;
    await chat.waitingItems.first().waitFor();
    const look = () =>
      page.evaluate(() => {
        const shell = document.querySelector(".composer-shell");
        const disclaimer = shell?.parentElement?.querySelector(":scope > p:last-child");
        if (!(shell instanceof HTMLElement) || !(disclaimer instanceof HTMLElement)) {
          throw new Error("text box frame is incomplete");
        }
        const rect = shell.getBoundingClientRect();
        return {
          theme: document.documentElement.dataset.theme,
          colorScheme: getComputedStyle(document.documentElement).colorScheme,
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          composerOpaque: getComputedStyle(shell).backgroundColor !== "rgba(0, 0, 0, 0)",
          composerVisible: rect.top >= 0 && rect.bottom <= window.innerHeight,
          disclaimerCentered: getComputedStyle(disclaimer).textAlign === "center",
          disclaimerShown: getComputedStyle(disclaimer).display !== "none",
        };
      });
    const wide = {
      theme: "dark",
      colorScheme: "dark",
      overflow: false,
      composerOpaque: true,
      composerVisible: true,
      disclaimerCentered: true,
      disclaimerShown: true,
    };
    expect(await look()).toEqual(wide);
    expect(await stackedComposerGeometry(page)).toEqual(STACKED);

    await fixture.setViewport(760, 820);
    expect(await stackedComposerGeometry(page)).toEqual(STACKED);
    // The board hides the disclaimer below 768 px wide.
    expect(await look()).toEqual({ ...wide, disclaimerShown: false });
    expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  }, 90_000);

  it("honors reduced motion at the compact viewport", async () => {
    const { fixture } = await launch({ width: 720, height: 800, reducedMotion: true });
    expect(
      await fixture.evaluate<{
        readonly reduced: boolean;
        readonly overflow: boolean;
        readonly railWidth: number;
      }>(`
      return {
        reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        railWidth: document.querySelector('nav[aria-label="Main navigation"]').closest("aside").getBoundingClientRect().width,
      };
    `),
    ).toEqual({ reduced: true, overflow: false, railWidth: 184 });
    expect(await fixture.close()).toEqual({ livePids: [], listenerCount: 0 });
  }, 90_000);
});
