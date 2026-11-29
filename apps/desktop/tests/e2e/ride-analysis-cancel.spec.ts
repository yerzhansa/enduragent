import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Browser, type Page } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { isoDay, rideKey } from "../helpers/calendar-app.js";
import {
  launchDesktopFixture,
  type DesktopFixtureScript,
  type RunningDesktopFixture,
} from "../helpers/desktop-fixture.js";
import { createMemoryPlanCalendar } from "../helpers/plan-calendar-fake.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const TOKEN = "r".repeat(43);
const TODAY = 19980115;
const SURFACES: readonly ("console" | "stderr" | "dom")[] = ["console", "stderr", "dom"];

function deferred<T>() {
  let settle: { resolve: (value: T) => void; reject: (reason: unknown) => void } | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    settle = { resolve, reject };
  });
  if (settle === undefined) throw new TypeError("Promise executor did not run");
  return { promise, ...settle };
}

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
}

function text(value: unknown, name: string): string {
  const found = field(value, name);
  if (typeof found !== "string") throw new TypeError(`Request has no ${name}`);
  return found;
}

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
}

class HoldingCoach {
  readonly calls: string[] = [];
  readonly syncRelease = deferred<void>();
  readonly detailRelease = deferred<void>();
  readonly chatFinish = deferred<string>();
  readonly chatAttached = deferred<void>();
  readonly detailRequested = deferred<void>();
  readonly syncRequested = deferred<void>();
  private emit: ((frame: string) => void) | undefined;
  private queueRevision = 0;
  private queueItems: unknown[] = [];

  constructor(private readonly backend: DesktopFixtureScript) {
    this.detailRelease.promise.catch(() => undefined);
  }

  emitChat(event: unknown): void {
    this.emit?.(JSON.stringify(event));
  }

  release(): void {
    this.syncRelease.resolve();
    this.detailRelease.reject(new Error("fixture closed"));
    this.chatFinish.resolve("Closed.");
  }

  private snapshot() {
    return { schemaVersion: 1, revision: this.queueRevision, items: this.queueItems };
  }

  readonly script: DesktopFixtureScript = {
    onStreamRequest: async (value, emitFrame) => {
      const method = text(value, "method");
      this.calls.push(method);
      if (method !== "resumeChatQueue") {
        const stream = this.backend.onStreamRequest;
        if (stream === undefined) throw new TypeError("The backend fake has no streamed requests");
        return stream(value, emitFrame);
      }
      this.emit = emitFrame;
      this.chatAttached.resolve();
      const reply = await this.chatFinish.promise;
      this.queueItems = [];
      this.queueRevision += 1;
      return JSON.stringify({ snapshot: this.snapshot(), response: { text: reply } });
    },
    onRequest: async (value) => {
      const method = text(value, "method");
      this.calls.push(method);
      const params = field(value, "params");
      if (method === "getChatQueue") return response(this.snapshot());
      if (method === "enqueueChatMessage") {
        this.queueRevision += 1;
        this.queueItems = [
          {
            queuedMessageId: `queued-${this.queueRevision}`,
            messageId: `message-${this.queueRevision}`,
            submissionId: text(params, "submissionId"),
            attachmentIds: [],
            text: text(params, "text"),
            kind: "ordinary",
            position: 0,
            restored: false,
          },
        ];
        return response(this.snapshot());
      }
      if (method === "sync") {
        this.syncRequested.resolve();
        await this.syncRelease.promise;
      }
      if (method === "plan.calendar" && field(params, "action") === "ride-plan-detail") {
        this.detailRequested.resolve();
        await this.detailRelease.promise;
      }
      return this.backend.onRequest(value);
    },
  };
}

interface Desktop {
  readonly page: Page;
  readonly coach: HoldingCoach;
  readonly fileRequests: readonly string[];
  readonly matchedFile: string;
}

const test = base.extend<{ desktop: Desktop }>({
  desktop: async ({ playwright }, use, testInfo) => {
    const scratch = await mkdtemp(join(tmpdir(), "ride-review-slow-"));
    const calendar = createMemoryPlanCalendar();
    const backend = new PlanCreationBackend(join(scratch, "store.db"), false, true, {
      calendar,
      calendarConnected: true,
    });
    const coach = new HoldingCoach(backend.script);
    let matchedFile = "";
    let fixture: RunningDesktopFixture | undefined;
    let browser: Browser | undefined;
    try {
      backend.setCivilDate("1998-01-05");
      await backend.open();
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      await backend.calendarIdle();
      backend.setCivilDate(isoDay(TODAY));
      const matched = (await backend.physicalWorkouts(seed.planId))
        .flatMap(({ id, dateKey }) =>
          dateKey !== null && dateKey < TODAY ? [{ id, dateKey }] : [],
        )
        .sort((left, right) => right.dateKey - left.dateKey)[0];
      if (matched === undefined) throw new TypeError("Training Plan has no Workout before today");
      await backend.seedCalendarRide({
        key: rideKey(1),
        dateKey: matched.dateKey,
        name: "Synthetic road ride",
        movingS: 3_600,
        distanceM: 28_000,
        averageWatts: 180,
        file: { laps: [3_600], held: true },
        match: { planId: seed.planId, planWorkoutId: matched.id, decision: "confirmed" },
      });
      await backend.seedCalendarRide({
        key: rideKey(2),
        dateKey: addCivilDays(matched.dateKey, -1),
        name: "Synthetic gravel ride",
        movingS: 3_600,
        distanceM: 28_000,
      });
      matchedFile = `i${rideKey(1).slice(0, 6)}${matched.dateKey}`;
      await backend.recordSuccessfulSync(Date.parse(`${isoDay(TODAY)}T06:00:00Z`));
      fixture = await launchDesktopFixture({
        script: coach.script,
        token: TOKEN,
        width: 1180,
        height: 820,
        colorScheme: "light",
        reducedMotion: true,
        hidden: true,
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
      await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
        timeout: 30_000,
      });
      await page.clock.setFixedTime(new Date(`${isoDay(TODAY)}T12:00:00Z`));
      await use({ page, coach, fileRequests: backend.rideFiles.requests, matchedFile });
      const failed = testInfo.status !== testInfo.expectedStatus;
      await context.tracing
        .stop(failed ? { path: testInfo.outputPath("trace.zip") } : undefined)
        .catch(() => undefined);
    } finally {
      coach.release();
      backend.rideFiles.release(matchedFile);
      if (fixture !== undefined) {
        const running = fixture;
        const surfaces = SURFACES.map(
          (surface) => `${surface}\n${running.readCapturedSurface(surface)}`,
        );
        await writeFile(
          testInfo.outputPath("desktop.log"),
          [`coach calls: ${coach.calls.join(", ")}`, ...surfaces].join("\n\n"),
        ).catch(() => undefined);
      }
      await browser?.close().catch(() => undefined);
      try {
        await fixture?.close();
      } finally {
        try {
          await backend.close();
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      }
    }
  },
});

function rides(page: Page) {
  return page.getByRole("navigation", { name: "Activities" });
}

async function streamingReplySyncAndLoadingReview(desktop: Desktop): Promise<void> {
  const { page, coach } = desktop;
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  const composer = page.locator("textarea#message");
  await expect(composer).toBeEnabled({ timeout: 15_000 });
  await composer.fill("How did my ride go?");
  await composer.press("Enter");
  await coach.chatAttached.promise;
  coach.emitChat({ type: "turn-start", turnId: "turn-repro", chatId: "desktop" });
  coach.emitChat({ type: "text_delta", turnId: "turn-repro", delta: "Your ride looked " });
  await expect(page.locator("[data-chat-status]")).toHaveAttribute("data-chat-status", "streaming");
  await page.locator("button.sync-chip").click();
  await coach.syncRequested.promise;
  await expect(page.locator("[data-sync-chip]")).toHaveAttribute("data-status", "syncing");
  await navigation.getByRole("button", { name: "Activity review", exact: true }).click();
  await expect(rides(page).locator(`[data-ride-id="${rideKey(1)}"]`)).toBeVisible();
  await coach.detailRequested.promise;
}

test("moving to another ride while its detail loads keeps the sync and the coach reply going", async ({
  desktop,
}, testInfo) => {
  const { page } = desktop;
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  const chip = page.locator("[data-sync-chip]");
  await streamingReplySyncAndLoadingReview(desktop);

  await rides(page)
    .locator(`[data-ride-id="${rideKey(2)}"]`)
    .click();
  await page.waitForTimeout(1_500);
  await page.screenshot({ path: testInfo.outputPath("bad-state.png") });

  await expect
    .soft(chip, "The sidebar says the sync needs attention, though the athlete only changed rides")
    .not.toHaveAttribute("data-status", "attention");
  await expect
    .soft(
      chip.locator("[data-sync-detail]"),
      "The sidebar says the connection was interrupted and Enduragent won't retry",
    )
    .not.toContainText("Connection interrupted");

  await navigation.getByRole("button", { name: "Chat", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("chat-after.png") });
  await expect
    .soft(
      page.locator("[data-chat-status]"),
      "The coach reply that was streaming was cut off when the athlete changed rides",
    )
    .toHaveAttribute("data-chat-status", "streaming", { timeout: 2_000 });
});

test("path B: a sync that finishes while a ride's detail and file load does not cut off the coach reply", async ({
  desktop,
}, testInfo) => {
  const { page, coach } = desktop;
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await streamingReplySyncAndLoadingReview(desktop);

  coach.detailRelease.resolve();
  await expect
    .poll(() => desktop.fileRequests, "the ride's original file is being read")
    .toContain(desktop.matchedFile);
  coach.syncRelease.resolve();
  await expect(page.locator("[data-sync-chip]")).toHaveAttribute("data-status", "synced");
  await page.waitForTimeout(1_000);
  await navigation.getByRole("button", { name: "Chat", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("bad-state.png") });
  await expect(
    page.locator("[data-chat-status]"),
    "The coach reply that was streaming was cut off when the sync finished",
  ).toHaveAttribute("data-chat-status", "streaming", { timeout: 2_000 });
});

test("control: with the detail left loading and nothing else happening, the sync and the reply keep going", async ({
  desktop,
}) => {
  const { page, coach } = desktop;
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  const chip = page.locator("[data-sync-chip]");
  await streamingReplySyncAndLoadingReview(desktop);
  await page.waitForTimeout(1_500);

  await expect(chip).toHaveAttribute("data-status", "syncing");
  await navigation.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(page.locator("[data-chat-status]")).toHaveAttribute("data-chat-status", "streaming");
  coach.emitChat({ type: "final-text", turnId: "turn-repro", text: "Your ride looked steady." });
  coach.chatFinish.resolve("Your ride looked steady.");
  await expect(page.locator(".conversation")).toContainText("Your ride looked steady.");
  coach.syncRelease.resolve();
  await expect(chip).toHaveAttribute("data-status", "synced");
});
