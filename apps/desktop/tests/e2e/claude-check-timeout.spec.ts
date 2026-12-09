import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import { recordScreencast } from "../helpers/screencast.js";

const TOKEN = "c".repeat(43);
const TIMEOUT_MESSAGE = "Enduragent couldn’t finish checking Claude Code on this Mac.";

interface ScriptRequest {
  readonly method: string;
  readonly params: unknown;
}

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
}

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

  readonly script: DesktopFixtureScript = {
    onRequest: (value) => {
      const request = value as ScriptRequest;
      switch (request.method) {
        case "getSetupStatus":
          return response({ schemaVersion: 1, durableTrainingData: true });
        case "getUnitsPreference":
          return response({ value: "metric", source: "default" });
        case "setUnitsPreference":
          return response({ value: "metric", source: "cycling" });
        case "getChatQueue":
          return response({ schemaVersion: 1, revision: 0, items: [] });
        case "resumeChatQueue":
          return response({ snapshot: { schemaVersion: 1, revision: 0, items: [] } });
        case "hasSession":
          return response({ hasSession: false });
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
        case "getAthleteState":
          return response(athleteState);
        case "getRuntimeConfig":
          return response(this.runtimeConfig());
        default:
          this.unexpected.push(request.method);
          throw new Error(`Unexpected Coach request: ${request.method}`);
      }
    },
  };

  private runtimeConfig() {
    return {
      schemaVersion: 3,
      llm: { provider: "anthropic", model: "synthetic-model", credential_configured: false },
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

interface FakeClaude {
  readonly path: string;
  stop(): Promise<void>;
}

async function createFakeClaude(): Promise<FakeClaude> {
  const folder = await mkdtemp(join(tmpdir(), "enduragent-fake-claude-"));
  const path = join(folder, "claude");
  const pids = join(folder, "pids");
  await writeFile(
    path,
    [
      "#!/bin/sh",
      'if [ "$1" = "--version" ]; then',
      '  echo "2.1.999 (Claude Code)"',
      "  /bin/sleep 110 &",
      `  echo $! >> '${pids}'`,
      "  exit 0",
      "fi",
      "exit 1",
      "",
    ].join("\n"),
  );
  await chmod(path, 0o755);
  return {
    path,
    async stop() {
      const started = (await readFile(pids, "utf8").catch(() => ""))
        .split("\n")
        .filter((line) => /^\d+$/u.test(line));
      if (started.length > 0) spawnSync("/bin/kill", ["-KILL", ...started], { stdio: "ignore" });
      await rm(folder, { recursive: true, force: true });
    },
  };
}

interface Desktop {
  readonly page: Page;
}

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright }, use, testInfo) => {
    const coach = new ScriptedCoach();
    const fakeClaude = await createFakeClaude();
    let fixture: RunningDesktopFixture | undefined;
    let browser: Browser | undefined;
    try {
      fixture = await launchDesktopFixture({
        script: coach.script,
        token: TOKEN,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        extraEnv: { LANG: "en_US.UTF-8", TZ: "UTC", CLAUDE_CLI_PATH: fakeClaude.path },
      });
      browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
      const context = browser.contexts()[0];
      const page = context?.pages().find((entry) => entry.url().startsWith("enduragent://app/"));
      if (context === undefined || page === undefined) {
        throw new Error("Playwright did not find the Electron renderer");
      }
      await context.route(/^https?:\/\//u, (route) => route.abort("blockedbyclient"));
      await context.tracing.start({ screenshots: true, snapshots: true });
      const stopScreencast = await recordScreencast(context, page, { testInfo });
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      try {
        await use({ page });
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
      await fakeClaude.stop();
      if (outcome !== undefined) expect(outcome.livePids).toEqual([]);
    }
  },
});

test.setTimeout(180_000);

test("tells the athlete when the Claude Code check does not finish", async ({
  desktop,
}, testInfo) => {
  const { page } = desktop;
  const shell = page.locator("[data-shell]");
  const setup = page.locator('[data-setup-host="settings"]');
  const trigger = setup.locator('[data-setup-trigger="ai"]');

  await expect(shell).toHaveAttribute("data-shell", "app");
  await expect(page.locator('[data-coach-card="setup"]')).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(shell).toHaveAttribute("data-view", "settings");
  await trigger.click();
  await page.locator('[data-setup-menu="ai"] [data-lane="claude-cli"]').click();
  await expect(trigger, "Setup does not start checking Claude Code").toBeDisabled();
  const started = Date.now();

  await expect(trigger, "Setup never stops checking Claude Code").toBeEnabled({
    timeout: 100_000,
  });
  const checkedForSeconds = Math.round((Date.now() - started) / 1_000);
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath("after-check-deadline.png") });

  expect(
    checkedForSeconds,
    "Setup stopped checking Claude Code before the check's 72 s deadline",
  ).toBeGreaterThanOrEqual(65);
  await expect(
    setup.locator("#onboarding-error-settings").getByText(TIMEOUT_MESSAGE),
    `Setup unlocked after checking Claude Code for ${checkedForSeconds} s and never said the check did not finish`,
  ).toBeVisible({ timeout: 1_000 });
});
