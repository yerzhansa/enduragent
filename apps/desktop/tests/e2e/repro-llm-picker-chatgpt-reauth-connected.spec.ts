import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import { recordScreencast } from "../helpers/screencast.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";

const TOKEN = "c".repeat(43);
const REAUTH_COPY = "Your ChatGPT sign-in is no longer valid.";
const STORED_PROFILE = {
  type: "oauth",
  access: "synthetic-expired-access",
  refresh: "synthetic-revoked-refresh",
  expires: 0,
  accountId: "synthetic-account",
} as const;

interface ScriptRequest {
  readonly method: string;
  readonly params: unknown;
}

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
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

const athleteState = {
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
} as const;

class ScriptedCoach {
  readonly unexpected: string[] = [];
  readonly configureRequests: unknown[] = [];
  profilesPath: string | undefined;

  readonly feed = createNewChatFeed();

  constructor() {
    this.feed.answer((action) => {
      if (action.kind !== "send") return undefined;
      return (async () => {
        if (this.profilesPath !== undefined) {
          await writeFile(
            this.profilesPath,
            JSON.stringify({ "openai-codex": { ...STORED_PROFILE, signInRejected: true } }),
            { mode: 0o600 },
          );
        }
        const messages = [{ messageId: action.submissionId, text: action.text, attachments: [] }];
        const turnId = this.feed.startReply(messages);
        this.feed.show({
          reply: null,
          stopped: { turnId, messages, text: "", reason: "subscription-signed-out" },
        });
        return { status: "accepted" } as const;
      })();
    });
  }

  readonly script: DesktopFixtureScript = {
    onRequest: async (value) => {
      const request = value as ScriptRequest;
      switch (request.method) {
        case "getSetupStatus":
          return response({ schemaVersion: 1, durableTrainingData: true });
        case "getLanguagePreference":
          return response({ value: null });
        case "setLanguagePreference":
          return response(request.params);
        case "getUnitsPreference":
          return response({ value: "metric", source: "default" });
        case "setUnitsPreference":
          return response({ value: "metric", source: "cycling" });
        case "getChatAttachmentComposer":
        case "saveChatAttachmentDraftText":
        case "removeChatAttachment":
        case "retryChatAttachment":
        case "selectChatAttachmentWorkout":
        case "clearChatAttachmentDraft":
          return response(emptyAttachmentComposer);
        case "stopChat":
          return response({ stopped: false });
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
        case "resumePlanningRequests":
          return response({ deliveries: [] });
        case "listPlanningRequests":
          return response({ deliveries: [], planCreation: null });
        case "getSpendSummary":
          return response({
            schemaVersion: 1,
            currency: "USD",
            today: { spend: 0, cap: null },
            routes: [],
          });
        case "getAthleteState":
          return response(athleteState);
        case "configureRuntime": {
          this.configureRequests.push(request.params);
          const params = request.params as {
            readonly llm?: unknown;
            readonly intervals?: unknown;
            readonly session?: unknown;
          };
          return response({
            schemaVersion: 3,
            status: "applied",
            applied: {
              llm: params.llm !== undefined,
              intervals: params.intervals !== undefined,
              session: params.session !== undefined,
            },
          });
        }
        case "getRuntimeConfig":
          return response({
            schemaVersion: 3,
            llm: { provider: "openai-codex", model: "gpt-5.6-sol", credential_configured: true },
            intervals: {
              athlete_id: "0",
              credential_configured: false,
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
          this.unexpected.push(request.method);
          throw new Error(`Unexpected Coach request: ${request.method}`);
      }
    },
  };
}

interface Desktop {
  readonly page: Page;
  readonly coach: ScriptedCoach;
}

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright }, use, testInfo) => {
    const coach = new ScriptedCoach();
    let fixture: RunningDesktopFixture | undefined;
    let browser: Browser | undefined;
    let page: Page | undefined;
    let stopScreencast: ((path: string) => Promise<void>) | undefined;
    try {
      fixture = await launchDesktopFixture({
        script: coach.script,
        chatFeed: coach.feed,
        token: TOKEN,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        routeChatAttachmentComposer: true,
        extraEnv: { LANG: "en_US.UTF-8", TZ: "UTC" },
      });
      coach.profilesPath = join(dirname(fixture.paths.configPath), "auth-profiles.json");
      await writeFile(coach.profilesPath, JSON.stringify({ "openai-codex": STORED_PROFILE }), {
        mode: 0o600,
      });
      browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      const context = browser.contexts()[0];
      page = context?.pages().find((entry) => entry.url().startsWith("enduragent://app/"));
      if (context === undefined || page === undefined) {
        throw new Error("Playwright did not find the Electron renderer");
      }
      await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      await context.tracing.start({ screenshots: true, snapshots: true });
      stopScreencast = await recordScreencast(context, page, { testInfo });
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      await use({ page, coach });
    } finally {
      const failed = testInfo.status !== testInfo.expectedStatus;
      await stopScreencast?.(testInfo.outputPath("video.webm")).catch(() => undefined);
      if (page !== undefined) {
        await page
          .context()
          .tracing.stop(failed ? { path: testInfo.outputPath("trace.zip") } : undefined)
          .catch(() => undefined);
      }
      if (failed && fixture !== undefined) {
        const surfaces = (["console", "stdout", "stderr"] as const).map(
          (surface) => `${surface}\n${fixture?.readCapturedSurface(surface) ?? ""}`,
        );
        await writeFile(
          testInfo.outputPath("desktop.log"),
          [`unexpected coach requests: ${coach.unexpected.join(", ")}`, ...surfaces].join("\n\n"),
        ).catch(() => undefined);
      }
      await browser?.close().catch(() => undefined);
      await fixture?.close().catch(() => undefined);
    }
  },
});

async function navigate(page: Page, name: "Coach" | "Settings") {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true })
    .click();
}

test("after chat says the ChatGPT sign-in is no longer valid, Setup offers to sign in again", async ({
  desktop,
}, testInfo) => {
  const { page } = desktop;
  const shell = page.locator("[data-shell]");

  await expect(shell).toHaveAttribute("data-shell", "app");
  await expect(page.locator('[data-coach-card="setup"]')).toHaveCount(0);

  const box = page.getByRole("textbox", { name: "Message your coach" });
  await box.fill("How should I ride today?");
  await box.press("Enter");
  await expect(page.getByText(REAUTH_COPY).first()).toBeVisible();

  await navigate(page, "Settings");
  const aiRow = page.locator('[data-setup-card] [data-setup-row="ai"]');
  await expect(aiRow).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath("setup-after-reauth-error.png") });
  await page
    .locator("[data-setup-card]")
    .first()
    .screenshot({ path: testInfo.outputPath("chatgpt-row.png") });

  await expect(
    aiRow.locator("[data-setup-row-subtitle]"),
    "Setup still says ChatGPT is connected right after chat said the sign-in is no longer valid",
  ).not.toHaveText(/Connected/u, { timeout: 1_000 });
  await expect(
    page.getByRole("button", { name: "Sign in with ChatGPT" }),
    "Setup gives the athlete no Sign in with ChatGPT button to sign in again",
  ).toBeVisible({ timeout: 1_000 });
});
