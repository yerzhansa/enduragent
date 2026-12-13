import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page, type PlaywrightWorkerArgs } from "@playwright/test";
import {
  PlanChangeWorkoutSchema,
  PlanCreationDraftSchema,
  type PlanChangeIntent,
} from "@enduragent/coach-contract";
import { launchDesktopFixture, type RunningDesktopFixture } from "../helpers/desktop-fixture.js";
import { askForChangeInChat, expectSentNote } from "../helpers/plan-change-ask.js";
import { planChangeChat, type PlanChangeChat } from "../helpers/plan-change-chat.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const token = "d".repeat(43);
const previews = fileURLToPath(new URL("./previews/plan-change-events/", import.meta.url));

interface Scenario {
  readonly backend: PlanCreationBackend;
  readonly chat: PlanChangeChat;
  readonly fixture: RunningDesktopFixture;
  readonly scratch: string;
  readonly colorScheme: "light" | "dark";
  readonly width: number;
  readonly seed: Awaited<ReturnType<PlanCreationBackend["seedActiveTraining"]>>;
  browser: Browser;
  page: Page;
}

type Playwright = PlaywrightWorkerArgs["playwright"];

async function connect(
  playwright: Playwright,
  fixture: RunningDesktopFixture,
  colorScheme: "light" | "dark",
  initializeAppearance = false,
) {
  const browser = await playwright.chromium.connectOverCDP(fixture.remoteDebuggingUrl);
  const page = browser
    .contexts()[0]
    ?.pages()
    .find((candidate) => candidate.url().startsWith("enduragent://app/"));
  if (page === undefined) throw new TypeError("Plan Change renderer is unavailable");
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
    timeout: 30_000,
  });
  await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
  if (initializeAppearance) {
    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    await navigation.getByRole("button", { name: "Settings", exact: true }).click();
    const appearance = page
      .getByRole("group", { name: "Appearance", exact: true })
      .getByRole("button", { name: colorScheme === "light" ? "Light" : "Dark", exact: true });
    await appearance.click();
    await expect(appearance).toHaveAttribute("aria-pressed", "true");
    await navigation.getByRole("button", { name: "Coach", exact: true }).click();
  }
  await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
  expect(await page.evaluate(() => localStorage.getItem("enduragent.ui.appearance"))).toBe(
    colorScheme,
  );
  return { browser, page };
}

async function launch(
  playwright: Playwright,
  appearance: { readonly width: number; readonly colorScheme: "light" | "dark" },
  synchronized = false,
): Promise<Scenario> {
  const scratch = await mkdtemp(join(tmpdir(), "plan-change-events-"));
  const backend = new PlanCreationBackend(join(scratch, "store.db"), false, {
    calendarConnected: synchronized,
    lightPlanList: true,
  });
  const chat = planChangeChat(backend);
  let fixture: RunningDesktopFixture | undefined;
  try {
    await backend.open();
    const seed = await backend.seedActiveTraining();
    if (synchronized) {
      if (seed.planId === null) throw new TypeError("Active Plan is unavailable");
      await backend.recordSuccessfulSync();
    }
    await chat.showPlan();
    fixture = await launchDesktopFixture({
      script: chat.wrap(backend.script),
      chatFeed: chat.feed,
      token,
      width: appearance.width,
      height: 820,
      colorScheme: appearance.colorScheme,
      reducedMotion: true,
      hidden: true,
      routeChatAttachmentComposer: true,
    });
    await fixture.setViewport(appearance.width, 820);
    const connected = await connect(playwright, fixture, appearance.colorScheme, true);
    expect(await connected.page.evaluate(() => innerWidth)).toBe(appearance.width);
    return { backend, chat, fixture, scratch, seed, ...appearance, ...connected };
  } catch (error) {
    try {
      await fixture?.close();
    } finally {
      try {
        await backend.close();
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    }
    throw error;
  }
}

async function capture(scenario: Scenario, name: string): Promise<void> {
  await mkdir(previews, { recursive: true });
  const screenshotPath = join(previews, `${name}-${scenario.width}-${scenario.colorScheme}.png`);
  await scenario.page.screenshot({ path: screenshotPath });
  await test.info().attach(`${name}-screenshot`, {
    path: screenshotPath,
    contentType: "image/png",
  });
  await test.info().attach(`${name}-dom`, {
    body: await scenario.page.content(),
    contentType: "text/html",
  });
  expect(
    await scenario.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  await expect(scenario.page.locator("html")).toHaveAttribute("data-theme", scenario.colorScheme);
}

async function close(scenario: Scenario): Promise<void> {
  try {
    await test.info().attach("stored-plan-change", {
      body: JSON.stringify({
        card: await scenario.backend.card(),
        activation: await scenario.backend.inspectActivation(),
        requests: scenario.backend.creationRequests,
        seed: scenario.seed,
        library: await scenario.backend.library(),
        responses: scenario.backend.changeApplyResponses,
      }),
      contentType: "application/json",
    });
    await capture(scenario, "final");
  } finally {
    await scenario.browser.close().catch(() => {});
    try {
      const cleanup = await scenario.fixture.close();
      await test.info().attach("cleanup", {
        body: JSON.stringify(cleanup),
        contentType: "application/json",
      });
      expect(cleanup).toEqual({ livePids: [], listenerCount: 0 });
    } finally {
      try {
        await scenario.backend.close();
      } finally {
        await rm(scenario.scratch, { recursive: true, force: true });
      }
    }
  }
}

const appearances = [
  { width: 1180, colorScheme: "light" },
  { width: 1180, colorScheme: "dark" },
  { width: 720, colorScheme: "light" },
  { width: 720, colorScheme: "dark" },
] as const;

function changes(scenario: Scenario) {
  return scenario.page.getByRole("log", { name: "Coach conversation" });
}

function changeCard(scenario: Scenario, title: string) {
  return changes(scenario)
    .getByRole("region", { name: title, exact: true })
    .and(scenario.page.locator('[data-coach-card="plan-change"]'));
}

function decidedLine(scenario: Scenario, text: string) {
  return changes(scenario)
    .locator('[data-coach-card-line="plan-change"]')
    .filter({ hasText: text });
}

async function previewEvent(
  scenario: Scenario,
  title: string,
  text: string,
  intent: PlanChangeIntent,
) {
  await askForChangeInChat(scenario, text, intent);
  const card = changeCard(scenario, title);
  await expect(card.getByRole("heading", { name: title, exact: true })).toBeFocused();
  await expect(card.getByText("Other races before", { exact: true })).toBeVisible();
  await expect(card.getByText("Other races after", { exact: true })).toBeVisible();
  return card;
}

async function applyEvent(scenario: Scenario, title: string, line = `Applied · ${title}`) {
  await changeCard(scenario, title)
    .getByRole("button", { name: "Apply to Plan", exact: true })
    .click();
  await expectSentNote(
    decidedLine(scenario, line),
    "intervals.icu isn’t connected, so nothing was sent.",
  );
  return latestDraft(scenario);
}

async function latestDraft(scenario: Scenario) {
  const stored = await scenario.backend.inspectActivation();
  const latest = stored.revisions.at(-1);
  if (typeof latest?.snapshot_json !== "string")
    throw new TypeError("Plan revision is unavailable");
  return PlanCreationDraftSchema.parse(JSON.parse(latest.snapshot_json));
}

for (const appearance of appearances) {
  test(`adds, changes role, renames, removes and undoes a Supporting Event at ${appearance.width} in ${appearance.colorScheme}`, async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launch(playwright, appearance);
    try {
      const addedCard = await previewEvent(
        scenario,
        "Add a Supporting Event",
        "Add Meadow ride on 10 January as a training ride",
        {
          kind: "supporting-event",
          operation: "add",
          name: "Meadow ride",
          date: "1998-01-10",
          role: "Training",
        },
      );
      await expect(
        addedCard.getByText("Meadow ride · 10 Jan 1998 · Training", { exact: true }),
      ).toBeVisible();
      await capture(scenario, "manual-preview");
      const added = await applyEvent(scenario, "Add a Supporting Event");
      const event = added.supportingEvents[0];
      if (event === undefined) throw new TypeError("Accepted event is unavailable");
      expect(event).toMatchObject({
        name: "Meadow ride",
        date: "1998-01-10",
        role: "Training",
        source: { kind: "manual" },
      });
      const eventWorkout = added.weeks
        .flatMap((week) => week.workouts)
        .find((workout) => workout.supportingEventId === event.id);
      expect(eventWorkout).toMatchObject({
        kind: "event",
        minutes: 45,
        pinned: true,
        date: "1998-01-10",
      });

      const roleCard = await previewEvent(
        scenario,
        "Change a Supporting Event role",
        "Meadow ride is important",
        { kind: "supporting-event", operation: "role", eventId: event.id, role: "Important" },
      );
      await expect(
        roleCard.getByText("Meadow ride · 10 Jan 1998 · Important", { exact: true }),
      ).toBeVisible();
      await capture(scenario, "important-preview");
      const important = await applyEvent(scenario, "Change a Supporting Event role");
      expect(important.supportingEvents[0]).toMatchObject({ id: event.id, role: "Important" });
      const importantWorkouts = important.weeks.flatMap((week) => week.workouts);
      const capped = importantWorkouts.filter(
        (workout) =>
          !workout.pinned &&
          workout.date !== null &&
          workout.date >= "1998-01-05" &&
          workout.date <= "1998-01-11",
      );
      expect(capped.length).toBeGreaterThan(0);
      for (const workout of capped) {
        expect(workout.minutes).toBeLessThanOrEqual(30);
        expect(workout.kind).not.toBe("hard");
      }
      const outsideWeek = added.weeks
        .flatMap((week) => week.workouts)
        .filter(
          (workout) =>
            workout.date === null || workout.date < "1998-01-05" || workout.date > "1998-01-11",
        );
      expect(outsideWeek.length).toBeGreaterThan(0);
      for (const workout of outsideWeek) {
        expect(importantWorkouts.find((item) => item.id === workout.id)).toEqual(workout);
      }
      expect(importantWorkouts.find((workout) => workout.supportingEventId === event.id)?.id).toBe(
        eventWorkout?.id,
      );

      const renameCard = await previewEvent(
        scenario,
        "Rename a Supporting Event",
        "Call Meadow ride Meadow loop",
        { kind: "supporting-event", operation: "name", eventId: event.id, name: "Meadow loop" },
      );
      await expect(renameCard.getByText("No Workout changes.", { exact: true })).toBeVisible();
      await expect(
        renameCard.getByText("Meadow loop · 10 Jan 1998 · Important", { exact: true }),
      ).toBeVisible();
      const rename = (await scenario.backend.library()).changes.find(
        (change) => change.status === "pending",
      );
      expect(rename?.diff).toEqual([]);
      await capture(scenario, "rename-preview");
      const renamed = await applyEvent(scenario, "Rename a Supporting Event");
      expect(renamed.weeks).toEqual(important.weeks);
      expect(renamed.supportingEvents[0]).toMatchObject({ id: event.id, name: "Meadow loop" });

      const removal = await previewEvent(
        scenario,
        "Remove a Supporting Event",
        "Take Meadow loop out of the Plan",
        { kind: "supporting-event", operation: "remove", eventId: event.id },
      );
      await expect(removal.getByText("None", { exact: true })).toBeVisible();
      const removed = await applyEvent(scenario, "Remove a Supporting Event");
      expect(removed.supportingEvents).toEqual([]);
      expect(
        removed.weeks
          .flatMap((week) => week.workouts)
          .some((workout) => workout.supportingEventId === event.id),
      ).toBe(false);
      await capture(scenario, "removed-event");
      await decidedLine(scenario, "Applied · Remove a Supporting Event")
        .getByRole("button", { name: "Undo", exact: true })
        .click();
      const undoTitle = "Undo: Remove a Supporting Event";
      await expect(changeCard(scenario, undoTitle).getByRole("heading")).toBeFocused();
      const restored = await applyEvent(scenario, undoTitle, "Undone · Remove a Supporting Event");
      expect(restored.supportingEvents).toEqual(renamed.supportingEvents);
      expect(restored.weeks).toEqual(renamed.weeks);
      expect((await scenario.backend.inspectActivation()).planningPlans[0]).toMatchObject({
        current_revision_number: 6,
      });
      await expect(
        changes(scenario).getByRole("button", { name: "Undo", exact: true }),
      ).toHaveCount(0);
      await capture(scenario, "restored-event");
    } finally {
      await close(scenario);
    }
  });

  test(`refuses changed synchronized event details at ${appearance.width} in ${appearance.colorScheme}`, async ({
    playwright,
  }) => {
    test.setTimeout(90_000);
    const scenario = await launch(playwright, appearance, true);
    try {
      const pending = await previewEvent(
        scenario,
        "Add a Supporting Event",
        "Add the Local supporting ride from intervals.icu",
        {
          kind: "supporting-event",
          operation: "add",
          name: "Local supporting ride",
          date: "1998-01-10",
          role: "Training",
          providerId: "17",
        },
      );
      await expect(
        pending.getByText("Local supporting ride · 10 Jan 1998 · Training", { exact: true }),
      ).toBeVisible();
      const viewEvidence = pending.getByRole("button", { name: "View evidence", exact: true });
      await viewEvidence.click();
      const evidence = pending.getByRole("region", { name: "Source details", exact: true });
      await expect(evidence).toContainText("Local supporting ride");
      await expect(evidence).toContainText("10 Jan 1998");
      await expect(evidence).toContainText("RACE_B");
      await expect(evidence).toContainText("Intervals.icu event");
      await capture(scenario, "synchronized-evidence");
      await viewEvidence.click();
      await expect(viewEvidence).toBeFocused();
      await expect(evidence).toHaveCount(0);
      const before = await scenario.backend.inspectActivation();
      scenario.backend.setSyncedEventCandidate({ name: "Changed supporting ride" });
      await pending.getByRole("button", { name: "Apply to Plan", exact: true }).click();
      await expect(pending.getByRole("alert")).toHaveText(
        "The race changed in intervals.icu, so ask the coach for a fresh preview.",
      );
      await expect(pending).toBeVisible();
      expect(scenario.backend.changeApplyResponses.at(-1)?.result).toMatchObject({
        status: "rejected",
        reason: "event-source-changed",
      });
      const after = await scenario.backend.inspectActivation();
      expect(after.revisions).toEqual(before.revisions);
      expect(after.workouts).toEqual(before.workouts);
      expect(after.planningPlans).toEqual(before.planningPlans);
      const workouts = after.workouts.map((row) =>
        PlanChangeWorkoutSchema.parse(JSON.parse(String(row.structure_json))),
      );
      expect(workouts.some((workout) => workout.kind === "event")).toBe(false);
      await pending.getByRole("alert").scrollIntoViewIfNeeded();
      await capture(scenario, "synchronized-drift-refusal");
    } finally {
      await close(scenario);
    }
  });
}
