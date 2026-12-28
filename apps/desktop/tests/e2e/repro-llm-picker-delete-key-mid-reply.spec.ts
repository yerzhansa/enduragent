import { writeFile } from "node:fs/promises";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import { coachSetupCard, connectApiKeyInCoach, expectOpenOnCoach } from "../helpers/coach-setup.js";
import { recordScreencast } from "../helpers/screencast.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";

const TOKEN = "d".repeat(43);
const ANTHROPIC_KEY = `sk-ant-api03-${"0".repeat(80)}`;
const NOT_DELETED = "The coach could not stop using this credential safely. It was not deleted.";
const RELOAD_NOTICE = "Saved credential status needs to be reloaded before setup can continue.";

interface ScriptRequest {
  readonly method: string;
  readonly params: unknown;
}

interface LlmRuntimeRequest {
  readonly provider?: string;
  readonly model?: string;
  readonly api_key?: string;
  readonly clear_credential?: boolean;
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
  readonly llmRequests: LlmRuntimeRequest[] = [];
  readonly unexpected: string[] = [];
  private llm = { provider: "anthropic", model: "claude-sonnet-5-6", configured: false };
  private releaseReply: (() => void) | undefined;
  replyStreaming = false;

  readonly feed = createNewChatFeed();

  constructor() {
    this.feed.answer((action) => {
      if (action.kind !== "send") return undefined;
      const message = { messageId: action.submissionId, text: action.text, attachments: [] };
      this.feed.startReply([message], "Here is your plan for");
      this.replyStreaming = true;
      this.releaseReply = () => {
        this.replyStreaming = false;
        this.feed.finishReply("Here is your plan for the week.");
      };
      return { status: "accepted" };
    });
  }

  release(): void {
    this.releaseReply?.();
    this.releaseReply = undefined;
  }

  get credentialConfigured(): boolean {
    return this.llm.configured;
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
        case "configureRuntime":
          return response(this.configure(request.params));
        case "getRuntimeConfig":
          return response(this.runtimeConfig());
        default:
          this.unexpected.push(request.method);
          throw new Error(`Unexpected Coach request: ${request.method}`);
      }
    },
  };

  private configure(params: unknown) {
    const request = params as {
      readonly llm?: LlmRuntimeRequest;
      readonly intervals?: unknown;
      readonly session?: unknown;
    };
    const llm = request.llm;
    if (llm !== undefined) {
      this.llmRequests.push(llm);
      if (this.replyStreaming) {
        return { schemaVersion: 3, status: "refused", reason: "busy-replying" };
      }
      if (llm.clear_credential === true) {
        if (llm.provider === this.llm.provider) this.llm = { ...this.llm, configured: false };
      } else {
        this.llm = {
          provider: llm.provider ?? this.llm.provider,
          model: llm.model ?? this.llm.model,
          configured: this.llm.configured || llm.api_key !== undefined,
        };
      }
    }
    return {
      schemaVersion: 3,
      status: "applied",
      applied: {
        llm: llm !== undefined,
        intervals: request.intervals !== undefined,
        session: request.session !== undefined,
      },
    };
  }

  private runtimeConfig() {
    return {
      schemaVersion: 3,
      llm: {
        provider: this.llm.provider,
        model: this.llm.model,
        credential_configured: this.llm.configured,
      },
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
    };
  }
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
      coach.release();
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

test("deleting the active AI key while the coach replies keeps the key and never shows the Setup gate", async ({
  desktop,
}, testInfo) => {
  const { page, coach } = desktop;
  const shell = page.locator("[data-shell]");

  await expectOpenOnCoach(page);
  await connectApiKeyInCoach(page, { slot: "anthropic", key: ANTHROPIC_KEY });
  await expect(coachSetupCard(page)).toHaveCount(0);
  await expect(shell).toHaveAttribute("data-shell", "app");

  const box = page.getByRole("textbox", { name: "Message your coach" });
  await box.fill("Build me a training plan for next month.");
  await box.press("Enter");
  await expect(page.getByText("Here is your plan for", { exact: true })).toBeVisible();
  await expect.poll(() => coach.replyStreaming).toBe(true);
  await page.waitForTimeout(1_000);

  await navigate(page, "Settings");
  await expect(page.getByRole("button", { name: "Delete the Anthropic credential" })).toBeVisible();
  await page.waitForTimeout(1_000);
  await page.getByRole("button", { name: "Delete the Anthropic credential" }).click();
  await page.getByRole("button", { name: "Confirm deletion of the Anthropic credential" }).click();
  await expect
    .poll(() => coach.llmRequests.some((request) => request.clear_credential === true))
    .toBe(true);
  await expect(page.getByText(NOT_DELETED).or(page.getByText(RELOAD_NOTICE)).first()).toBeVisible();
  await page.waitForTimeout(1_500);
  await page.screenshot({ path: testInfo.outputPath("after-delete-mid-reply.png") });

  await expect(
    shell,
    "Deleting the key in use while the coach replies sends the athlete out of the app",
  ).toHaveAttribute("data-shell", "app", { timeout: 1_000 });
  await expect(
    page.getByText(RELOAD_NOTICE),
    "The athlete is told saved credential status needs reloading only because a reply was running",
  ).toHaveCount(0, { timeout: 1_000 });
  await expect(
    page.getByText(NOT_DELETED),
    "Settings says the key was not deleted because the coach is still using it",
  ).toBeVisible({ timeout: 1_000 });
  await expect(
    page.getByRole("button", { name: "Delete the Anthropic credential" }),
    "The Anthropic key is still listed in Settings",
  ).toBeVisible({ timeout: 1_000 });
  expect(coach.credentialConfigured, "The coach keeps the key it is replying with").toBe(true);
});
