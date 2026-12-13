import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../../helpers/desktop-fixture.js";
import { createNewChatFeed, type NewChatFeed } from "../../helpers/new-chat-feed.js";
import { desktopFixtureWindowHidden } from "../../helpers/desktop-fixture-launch-args.js";

const token = "p".repeat(43);
const intervalsApproval = "a".repeat(64);

interface ScriptRequest {
  readonly jsonrpc: "2.0";
  readonly method: string;
  readonly params: unknown;
}

export interface ScriptedCoach {
  waitForPrompt(expected: string): Promise<void>;
  emitText(delta: string): void;
  finish(finalText: string): void;
}

interface ChatDesktop {
  readonly page: Page;
  readonly coach: ScriptedCoach;
  openedExternalUrls(): Promise<readonly string[]>;
  approveIntervalsSignIn(): Promise<void>;
}

interface ChatDesktopFixtures {
  readonly chatDesktop: ChatDesktop;
}

interface ChatDesktopScriptOptions {
  readonly durableTrainingData: boolean;
  readonly intervalsRuntimeApplies: boolean;
}

interface ChatDesktopOptions extends ChatDesktopScriptOptions {
  readonly desktopExtraEnv: Readonly<Record<string, string>>;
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

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
}

function scriptedCoach(feed: NewChatFeed): ScriptedCoach {
  const prompts: string[] = [];
  let streamed = "";
  feed.answer((action) => {
    if (action.kind !== "send") return undefined;
    prompts.push(action.text);
    feed.startReply([{ messageId: action.submissionId, text: action.text, attachments: [] }]);
    return { status: "accepted" };
  });
  return {
    async waitForPrompt(expected) {
      await expect.poll(() => prompts.at(-1), { timeout: 10_000 }).toBe(expected);
    },
    emitText(delta) {
      streamed += delta;
      feed.write(delta);
    },
    finish(finalText) {
      if (finalText !== streamed)
        throw new Error("Coach final text does not match its streamed text");
      streamed = "";
      feed.finishReply(finalText);
    },
  };
}

function createScript(options: ChatDesktopScriptOptions): DesktopFixtureScript {
  let durableTrainingData = options.durableTrainingData;
  return {
    onRequest(value) {
      const request = value as ScriptRequest;
      if (request.method === "getAthleteState") {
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
      }
      if (request.method === "getSetupStatus") {
        return response({ schemaVersion: 1, durableTrainingData });
      }
      if (request.method === "getLanguagePreference") {
        return response({ value: null });
      }
      if (request.method === "setLanguagePreference") {
        return response(request.params);
      }
      if (request.method === "getUnitsPreference") {
        return response({ value: "metric", source: "default" });
      }
      if (request.method === "setUnitsPreference") {
        return response({ value: "metric", source: "cycling" });
      }
      if (
        request.method === "getChatAttachmentComposer" ||
        request.method === "saveChatAttachmentDraftText" ||
        request.method === "removeChatAttachment" ||
        request.method === "retryChatAttachment" ||
        request.method === "selectChatAttachmentWorkout" ||
        request.method === "clearChatAttachmentDraft"
      ) {
        return response(emptyAttachmentComposer);
      }
      if (request.method === "getCoachDecision") return response({ decision: null });
      if (request.method === "getTimelinePage") {
        return response({
          schemaVersion: 1,
          status: "page",
          items: [],
          reachedStart: true,
          reachedEnd: true,
        });
      }
      if (request.method === "getConversationMigration") {
        return response({ schemaVersion: 1, status: "empty" });
      }
      if (request.method === "getConversationHistory") {
        return response({ schemaVersion: 1, messages: 0, firstLocalDay: null });
      }
      if (request.method === "sync") {
        return response({
          schemaVersion: 1,
          published: false,
          referenceSucceeded: true,
          requests: { store: 0, reference: 0, total: 0 },
          droppedActivities: {
            overall: { total: 0, visible: 0, restrictions: [], other: 0 },
            recent7Days: { total: 0, visible: 0, restrictions: [], other: 0 },
          },
        });
      }
      if (request.method === "importFiles") {
        durableTrainingData = true;
        return response({
          schemaVersion: 2,
          files: { total: 1, imported: 1, quarantined: 0 },
          changes: {
            rawFilesInserted: 1,
            sourceRecordsInserted: 1,
            sourceRecordsUpdated: 0,
            relinkedSourceRecords: 0,
          },
          publication: { scope: "activities-and-streams", status: "available" },
        });
      }
      if (request.method === "verify_intervals_credential") {
        return response({ approval: intervalsApproval });
      }
      if (request.method === "configureRuntime") {
        const params = request.params as { readonly intervals?: unknown };
        if (params.intervals !== undefined && !options.intervalsRuntimeApplies) {
          throw new Error("Synthetic Coach could not apply the Intervals.icu sign-in");
        }
        return response({
          schemaVersion: 3,
          status: "applied",
          applied: { llm: true, intervals: true, session: true },
        });
      }
      if (request.method === "getRuntimeConfig") {
        return response({
          schemaVersion: 3,
          llm: {
            provider: "codex-agent",
            model: "synthetic-codex",
            credential_configured: true,
          },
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
      }
      throw new Error(`Unexpected Coach request: ${request.method}`);
    },
  };
}

async function approveIntervalsSignIn(authorizeLog: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  let logged = "";
  while (logged === "" && Date.now() < deadline) {
    logged = (await readFile(authorizeLog, "utf8").catch(() => "")).trim();
    if (logged === "") await new Promise((resolve) => setTimeout(resolve, 20));
  }
  if (logged === "") throw new Error("The Intervals.icu sign-in page was never requested");
  const authorize = new URL(logged.split("\n").at(-1) ?? "");
  const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("code", "acceptance-code");
  callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
  const reply = await fetch(callback);
  if (!reply.ok) throw new Error(`The Intervals.icu sign-in callback answered ${reply.status}`);
}

function capturedLog(fixture: RunningDesktopFixture, messages: readonly string[]): string {
  const surfaces = ["location", "console", "stdout", "stderr"] as const;
  return [
    `playwright renderer\n${messages.join("\n")}`,
    ...surfaces.map((surface) => `${surface}\n${fixture.readCapturedSurface(surface)}`),
  ].join("\n\n");
}

export const test = base.extend<ChatDesktopFixtures & ChatDesktopOptions>({
  durableTrainingData: [true, { option: true }],
  intervalsRuntimeApplies: [true, { option: true }],
  desktopExtraEnv: [{}, { option: true }],
  chatDesktop: async (
    { playwright, durableTrainingData, intervalsRuntimeApplies, desktopExtraEnv },
    use,
    testInfo,
  ) => {
    const feed = createNewChatFeed();
    const coach = scriptedCoach(feed);
    const directory = await mkdtemp(join(tmpdir(), "chat-desktop-e2e-"));
    const externalUrlLog = join(directory, "external-urls.log");
    const intervalsAuthorizeLog = join(directory, "intervals-authorize.log");
    let fixture: RunningDesktopFixture | undefined;
    let browser: Browser | undefined;
    let page: Page | undefined;
    const messages: string[] = [];
    try {
      fixture = await launchDesktopFixture({
        script: createScript({ durableTrainingData, intervalsRuntimeApplies }),
        token,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        hidden: desktopFixtureWindowHidden(process.env.PWDEBUG),
        routeChatAttachmentComposer: true,
        chatFeed: feed,
        extraEnv: {
          ...desktopExtraEnv,
          ENDURAGENT_ACCEPTANCE_OPENROUTER_AUTHORIZE_LOG: externalUrlLog,
          ENDURAGENT_ACCEPTANCE_INTERVALS_AUTHORIZE_LOG: intervalsAuthorizeLog,
        },
      });
      browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      const context = browser.contexts()[0];
      if (context === undefined) throw new Error("Playwright did not find the Electron context");
      page = context.pages().find((candidate) => candidate.url().startsWith("enduragent://app/"));
      if (page === undefined) throw new Error("Playwright did not find the Electron renderer");
      page.on("console", (message) =>
        messages.push(`renderer ${message.type()}: ${message.text()}`),
      );
      page.on("pageerror", (error) => messages.push(`renderer error: ${error.message}`));
      await context.route(/^https?:\/\//, (route) => route.abort("blockedbyclient"));
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      const shell = page.locator("[data-shell]");
      await expect(shell).toHaveAttribute("data-onboarding", "settled", { timeout: 30_000 });
      await expect(shell).toHaveAttribute("data-shell", "app");
      await expect(page.getByRole("heading", { name: "Coach", exact: true })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Message your coach" })).toBeEnabled();
      await expect(page.locator('[data-coach-card="setup"]')).toHaveCount(0);
      if (!durableTrainingData) {
        await expect(page.locator('[data-coach-card="rides-chip"]')).toBeVisible();
      }
      await use({
        page,
        coach,
        async openedExternalUrls() {
          const text = await readFile(externalUrlLog, "utf8").catch(() => "");
          return text.split("\n").filter((line) => line.length > 0);
        },
        approveIntervalsSignIn: () => approveIntervalsSignIn(intervalsAuthorizeLog),
      });
    } finally {
      const failed = testInfo.status !== testInfo.expectedStatus;
      if (page !== undefined) {
        if (failed) {
          await page
            .screenshot({ path: testInfo.outputPath("desktop.png"), fullPage: true })
            .catch(() => {});
          await page
            .context()
            .tracing.stop({ path: testInfo.outputPath("trace.zip") })
            .catch(() => {});
        } else {
          await page
            .context()
            .tracing.stop()
            .catch(() => {});
        }
      }
      if (failed && fixture !== undefined) {
        await writeFile(testInfo.outputPath("desktop.log"), capturedLog(fixture, messages)).catch(
          () => {},
        );
      }
      await browser?.close().catch(() => {});
      await fixture?.close().catch(() => {});
      await rm(directory, { recursive: true, force: true });
    }
  },
});

export { expect };
