import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { openReadonlySqliteStorage } from "@enduragent/kernel-node/sqlite";
import { storePath } from "../helpers/coach-timeline-seed.js";
import { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import { realCoachAppTest, sendToCoach } from "../helpers/real-coach-app.js";

const TIMEZONE = "UTC";
const QUESTION = "Is today a rest day?";
const REPLY = "Yes, rest today and ride tomorrow.";
const CHANGE_TITLE = "Limit weekday duration";
const INVERSE_TITLE = "Undo the latest Change";
const CANCELLED_NOTICE = "Change cancelled. Training is unchanged; the preview remains in history.";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());

let seededPlanName = "";

const test = realCoachAppTest({
  timezone: TIMEZONE,
  reply: (body) => (body.includes(QUESTION) ? REPLY : "null"),
  prepareHome: async (athleteHome) => {
    for (const child of ["store", "archive"]) {
      await mkdir(join(athleteHome, child), { recursive: true, mode: 0o700 });
    }
    const backend = new PlanCreationBackend(storePath(athleteHome));
    await backend.open();
    try {
      backend.setCivilDate(today);
      const { planId } = await backend.seedActiveTraining();
      const preview = await backend.previewChange({
        commandId: "seed-duration-preview",
        planId,
        expectedVersion: 1,
        intent: { kind: "weekday-duration", day: 3, minutes: 30 },
      });
      if (preview.status !== "previewed") {
        throw new TypeError(`The seeded Plan Change was not previewed: ${preview.status}`);
      }
      const applied = await backend.applyChange({
        commandId: "seed-duration-apply",
        planId,
        changeId: preview.change.changeId,
        expectedVersion: 1,
        decision: "apply",
      });
      if (applied.status !== "applied")
        throw new TypeError("The seeded Plan Change was not applied");
      seededPlanName = (await backend.library()).active?.name ?? "";
    } finally {
      await backend.close();
    }
  },
});

interface StoredPlan {
  readonly plans: readonly Record<string, unknown>[];
  readonly revisions: number;
  readonly changes: readonly Record<string, unknown>[];
  readonly workouts: number;
}

async function storedPlan(athleteHome: string): Promise<StoredPlan> {
  const store = openReadonlySqliteStorage(storePath(athleteHome));
  try {
    return {
      plans: await store.all(
        "SELECT plan_id, status, version, current_revision_number FROM planning_plan ORDER BY plan_id",
      ),
      revisions: Number((await store.get("SELECT COUNT(*) AS count FROM plan_revision"))?.count),
      changes: await store.all("SELECT id, status FROM plan_change ORDER BY created_at_ms, id"),
      workouts: Number((await store.get("SELECT COUNT(*) AS count FROM plan_workout"))?.count),
    };
  } finally {
    await store.close();
  }
}

const planChangeCards = (page: Page) =>
  page.locator('[data-conversation-projection^="plan-change:"]');

const planChangeReceipts = (page: Page) =>
  page.locator('[data-conversation-projection^="plan-change-receipt:"]');

function changeCard(page: Page, title: string, status: string) {
  return planChangeCards(page)
    .getByRole("region", { name: title, exact: true })
    .filter({ has: page.getByText(status, { exact: true }) });
}

async function openCoach(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
  await expect(page.getByRole("combobox", { name: "Message your coach" })).toBeVisible();
}

async function deleteEverything(page: Page): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  const row = page.locator("[data-conversation-history]");
  await row.scrollIntoViewIfNeeded();
  const open = row.getByRole("button", { name: "Delete history…", exact: true });
  await expect(open, "Delete history is enabled once the coach is idle").toBeEnabled({
    timeout: 30_000,
  });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Delete conversation history?" });
  await dialog.getByRole("radio", { name: "Everything" }).check();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect(row.getByRole("status")).toHaveText("History deleted.");
  await expect(row).toContainText("Nothing is kept on this computer yet.");
}

async function expectConversationErased(page: Page, when: string): Promise<void> {
  const conversation = page.getByRole("log", { name: "Coach conversation" });
  await expect
    .soft(conversation.locator("[data-message-id]"), `${when}: messages are gone`)
    .toHaveCount(0);
  await expect.soft(planChangeCards(page), `${when}: Plan Change cards are gone`).toHaveCount(0);
  await expect
    .soft(planChangeReceipts(page), `${when}: Plan Change receipts are gone`)
    .toHaveCount(0);
  await expect
    .soft(conversation.getByRole("button", { name: "Undo", exact: true }), `${when}: Undo is gone`)
    .toHaveCount(0);
  await expect
    .soft(
      page.getByRole("region", { name: "Source details", exact: true }),
      `${when}: the open Evidence panel is gone`,
    )
    .toHaveCount(0);
  await expect
    .soft(page.getByText(CANCELLED_NOTICE), `${when}: the stale Plan Change notice is gone`)
    .toHaveCount(0);
}

test("Delete history › Everything removes Plan Change cards and Undo, keeps the Plan, and stays gone after a restart", async ({
  app,
}, testInfo) => {
  test.setTimeout(240_000);
  let page = app.page;
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await app.onboard();
  const conversation = page.getByRole("log", { name: "Coach conversation" });
  await sendToCoach(page, QUESTION);
  await expect(conversation.getByText(REPLY)).toBeVisible({ timeout: 30_000 });

  const applied = changeCard(page, CHANGE_TITLE, "Applied");
  await expect(applied, "the seeded applied Plan Change shows in Coach").toBeVisible({
    timeout: 30_000,
  });
  await applied.getByRole("button", { name: "Undo", exact: true }).click();
  await changeCard(page, INVERSE_TITLE, "Pending")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(page.locator("#plan-changes-notice")).toHaveText(CANCELLED_NOTICE);
  await expect(changeCard(page, INVERSE_TITLE, "Cancelled")).toBeVisible();
  await expect(planChangeCards(page)).toHaveCount(2);
  await expect(applied.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();
  await applied.getByRole("button", { name: "Read historical evidence", exact: true }).click();
  await expect(page.getByRole("region", { name: "Source details", exact: true })).toBeVisible();
  await shot("01-before-delete");
  const planBefore = await storedPlan(app.athleteHome);
  expect(planBefore.plans).toMatchObject([{ status: "active", current_revision_number: 2 }]);
  expect(planBefore.changes).toHaveLength(2);

  await deleteEverything(page);
  await shot("02-settings-after-delete");
  await openCoach(page);
  await expectConversationErased(page, "right after Delete everything");
  await shot("03-coach-after-delete");

  expect(await storedPlan(app.athleteHome), "the Plan and its history stay on disk").toEqual(
    planBefore,
  );
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  await expect(
    page.getByText(seededPlanName, { exact: false }).first(),
    "the Active Plan stays on the Calendar",
  ).toBeVisible({ timeout: 30_000 });
  await shot("04-calendar-after-delete");

  page = await app.relaunch();
  await openCoach(page);
  await expectConversationErased(page, "after a restart");
  await shot("05-coach-after-restart");
  expect(await storedPlan(app.athleteHome)).toEqual(planBefore);
});
