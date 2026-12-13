import { writeFile } from "node:fs/promises";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import { createNewChatFeed, type NewChatFeed } from "../helpers/new-chat-feed.js";
import { recordScreencast } from "../helpers/screencast.js";

const TOKEN = "u".repeat(43);

interface ScriptRequest {
  readonly method: string;
  readonly params: unknown;
}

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
      checkedAt: "1998-08-26T00:00:00.000Z",
    },
  },
  draft: null,
} as const;

const runtimeConfig = {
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
} as const;

function replyingFeed(reply: string): NewChatFeed {
  const feed = createNewChatFeed();
  feed.answer((action) => {
    if (action.kind !== "send") return undefined;
    feed.startReply([{ messageId: action.submissionId, text: action.text, attachments: [] }]);
    feed.finishReply(reply);
    return { status: "accepted" };
  });
  return feed;
}

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
}

class UnitsCoach {
  readonly unexpected: string[] = [];
  unitReads = 0;

  readonly script: DesktopFixtureScript = {
    onRequest: async (value) => {
      const request = value as ScriptRequest;
      switch (request.method) {
        case "getSetupStatus":
          return response({ schemaVersion: 1, durableTrainingData: true });
        case "getLanguagePreference":
          return response({ value: null });
        case "getUnitsPreference":
          this.unitReads += 1;
          if (this.unitReads === 1) throw new Error("coach busy");
          return response({ value: "imperial", source: "athlete" });
        case "getChatAttachmentComposer":
        case "saveChatAttachmentDraftText":
        case "clearChatAttachmentDraft":
          return response(emptyAttachmentComposer);
        case "getCoachDecision":
          return response({ decision: null });
        case "getTimelinePage":
          return response({
            schemaVersion: 1,
            status: "page",
            items: [],
            reachedStart: true,
            reachedEnd: true,
          });
        case "getConversationMigration":
          return response({ schemaVersion: 1, status: "empty" });
        case "getConversationHistory":
          return response({ schemaVersion: 1, messages: 0, firstLocalDay: null });
        case "listPlanningRequests":
          return response({ deliveries: [], planCreation: null });
        case "resumePlanningRequests":
          return response({ deliveries: [] });
        case "getAthleteState":
          return response({
            schemaVersion: "1",
            lastUpdated: "1998-08-26T08:00:00.000Z",
            freshness: "fresh",
            degraded: false,
            lastSynced: null,
            athleteProfile: {},
            currentStatus: {},
            derivedMetrics: {},
            recentActivities: [],
            plannedWorkouts: [],
            wellness: {},
          });
        case "getSpendSummary":
          return response({
            schemaVersion: 1,
            currency: "USD",
            today: { spend: 0, cap: null },
            routes: [],
          });
        case "configureRuntime":
          return response({
            schemaVersion: 3,
            status: "applied",
            applied: { llm: true, intervals: true, session: true },
          });
        case "getRuntimeConfig":
          return response(runtimeConfig);
        case "getPlanningReadModel":
        case "plan.calendar":
        case "plan.list":
          throw new Error("Plan unavailable in this fixture");
        default:
          this.unexpected.push(request.method);
          throw new Error(`Unexpected Coach request: ${request.method}`);
      }
    },
  };
}

interface UnitsApp {
  readonly page: Page;
  readonly coach: UnitsCoach;
}

const test = base.extend<{ unitsApp: UnitsApp }>({
  unitsApp: async ({ playwright }, use, testInfo) => {
    const coach = new UnitsCoach();
    let fixture: RunningDesktopFixture | undefined;
    let browser: Browser | undefined;
    try {
      fixture = await launchDesktopFixture({
        script: coach.script,
        chatFeed: replyingFeed("Ride easy today."),
        token: TOKEN,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        routeChatAttachmentComposer: true,
        extraEnv: { LANG: "en_US.UTF-8", TZ: "UTC" },
      });
      browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      const context = browser.contexts()[0];
      const page = context?.pages().find((entry) => entry.url().startsWith("enduragent://app/"));
      if (context === undefined || page === undefined) {
        throw new Error("Playwright did not find the Electron renderer");
      }
      await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      await context.tracing.start({ screenshots: true, snapshots: true }).catch(() => undefined);
      const stopScreencast = await recordScreencast(context, page, { testInfo });
      try {
        const shell = page.locator("[data-shell]");
        await expect(shell).toHaveAttribute("data-onboarding", "settled", { timeout: 30_000 });
        await expect(shell).toHaveAttribute("data-shell", "app");
        await expect(page.getByRole("textbox", { name: "Message your coach" })).toBeEnabled();
        await use({ page, coach });
      } finally {
        const failed = testInfo.status !== testInfo.expectedStatus;
        await stopScreencast(testInfo.outputPath("video.webm")).catch(() => undefined);
        await context.tracing
          .stop(failed ? { path: testInfo.outputPath("trace.zip") } : undefined)
          .catch(() => undefined);
      }
    } finally {
      if (testInfo.status !== testInfo.expectedStatus && fixture !== undefined) {
        const surfaces = (["console", "stdout", "stderr"] as const).map(
          (surface) => `${surface}\n${fixture?.readCapturedSurface(surface) ?? ""}`,
        );
        await writeFile(
          testInfo.outputPath("desktop.log"),
          [`unexpected coach requests: ${coach.unexpected.join(", ")}`, ...surfaces].join("\n\n"),
        ).catch(() => undefined);
      }
      await browser?.close().catch(() => undefined);
      const outcome = await fixture?.close();
      if (outcome !== undefined) expect(outcome.livePids).toEqual([]);
    }
  },
});

test("saved imperial units show after a chat turn when the launch read failed", async ({
  unitsApp: { page, coach },
}, testInfo) => {
  const box = page.getByRole("textbox", { name: "Message your coach" });
  await box.fill("What should I ride today?");
  await box.press("Enter");
  await expect(page.getByText("Ride easy today.", { exact: true })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const units = page.getByRole("group", { name: "Display units" });
  await expect(units).toBeVisible();
  await units.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1_000);
  await page.screenshot({ path: testInfo.outputPath("settings-units.png") });
  expect(
    {
      imperialSelected: await units
        .getByRole("button", { name: "Imperial" })
        .getAttribute("aria-pressed"),
      unavailableShown: await page.getByText("Units preference unavailable").isVisible(),
      coachUnitReads: coach.unitReads,
    },
    "The athlete saved imperial units, and the app keeps showing metric",
  ).toEqual({ imperialSelected: "true", unavailableShown: false, coachUnitReads: 2 });
  expect(coach.unexpected).toEqual([]);
});
