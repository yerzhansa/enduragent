import { expect, test } from "@playwright/test";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import {
  loadV1Fixture,
  type V1FixtureName,
} from "../../../../packages/coach/tests/helpers/plan-creation-v1-fixtures.js";
import {
  activate,
  answeredRow,
  answers,
  coachPage,
  draftCard,
  draftChip,
  stepCard,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow } from "../helpers/new-chat-plan-creation.js";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const BACK_AN_HOUR_LATER = Date.parse("1998-01-05T10:00:00.000Z");

async function landV1Creation(
  backend: PlanCreationBackend,
  databasePath: string,
  name: V1FixtureName,
): Promise<void> {
  backend.setSyncClock(BACK_AN_HOUR_LATER);
  const store = openSqliteStorage(databasePath);
  try {
    await loadV1Fixture(store, name);
  } finally {
    store.close();
  }
}

test.describe("An unfinished Plan creation from the 10-question intake", () => {
  test("opens as the Draft card with its answers carried over, and activates", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(
      playwright,
      testInfo,
      async (backend, databasePath) => {
        await landV1Creation(backend, databasePath, "in-progress-fitness");
      },
    );
    try {
      const { page, backend } = scenario;
      await coachPage(page).click();
      await expect(
        draftCard(page),
        "the unfinished intake opens as the three-input Draft card",
      ).toBeVisible();
      await expect(draftCard(page)).toContainText("12 weeks · General fitness");
      const carried = answers(page);
      await expect(carried.locator('[data-parity="draft.answer.goal"]')).toContainText(
        "General fitness · 12 weeks",
      );
      await expect(carried.locator('[data-parity="draft.answer.week"]')).toContainText(
        /^Week8 h · .+ · longest 3 h/u,
      );
      await expect(carried.locator('[data-parity="draft.answer.limits"]')).toContainText(
        "No rides on Thu",
      );
      expect(await backend.card()).toMatchObject({
        step: "draft",
        goal: { kind: "focus", focus: "general", weeks: 12 },
        limits: { rules: [{ kind: "weekday-unavailable", day: 4 }] },
      });

      await activate(page);
      await expect.poll(async () => (await backend.library()).active?.name).toBe("General fitness");
    } finally {
      await scenario.finish();
    }
  });

  test("opens a creation stopped mid-intake on the step still to answer", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(
      playwright,
      testInfo,
      async (backend, databasePath) => {
        await landV1Creation(backend, databasePath, "in-progress-pending-check");
      },
    );
    try {
      const { page, backend } = scenario;
      await coachPage(page).click();
      await expect(
        stepCard(page, "week"),
        "the unfinished intake opens on the three-input Week step",
      ).toBeVisible();
      await expect(answeredRow(page, "goal")).toContainText("General fitness · 8 weeks");
      expect(await backend.card()).toMatchObject({
        step: "week",
        goal: { kind: "focus", focus: "general", weeks: 8 },
        limits: null,
      });
    } finally {
      await scenario.finish();
    }
  });

  test("opens a creation in review on a Draft for its race, and activates it", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(
      playwright,
      testInfo,
      async (backend, databasePath) => {
        await backend.syncFtp();
        await backend.landIcuEstimates([19980104], 276);
        await landV1Creation(backend, databasePath, "in-review-event");
      },
    );
    try {
      const { page, backend } = scenario;
      await coachPage(page).click();
      const draft = draftCard(page);
      await expect(draft.getByRole("heading", { level: 3 })).toHaveText(
        "16 weeks to Valley Gran Fondo",
      );
      const carried = answers(page);
      await expect(carried.locator('[data-parity="draft.answer.goal"]')).toContainText(
        "Valley Gran Fondo · Sat 25 Apr",
      );
      await expect(carried.locator('[data-parity="draft.answer.week"]')).toContainText(
        "6 h · ride days change · longest 2 h",
      );
      const limits = carried.locator('[data-parity="draft.answer.limits"]');
      await expect(limits).toContainText(" every Wed");
      await expect(limits).toContainText("Rides up to 1 h 30 until Sun 25 Jan");
      await expect(draftChip(page, /^Any days$/u)).toBeVisible();
      await expect(
        draftChip(page, /^FTP 276 W$/u),
        "the confirmed eFTP carries over",
      ).toBeVisible();
      await expect(
        draft.locator('[data-parity="draft.phases"]').getByRole("img"),
        "a race Plan ends on its Race phase",
      ).toHaveAttribute("aria-label", /^Weekly time over 16 weeks: Base .+, and Race /u);

      await activate(page);
      await expect(draft).toHaveCount(0);
      await expect
        .poll(async () => (await backend.library()).active?.name)
        .toBe("Valley Gran Fondo");
    } finally {
      await scenario.finish();
    }
  });
});

test.describe("An active Plan from the 10-question intake", () => {
  test("still takes a Plan Change", async ({ playwright }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(
      playwright,
      testInfo,
      async (backend, databasePath) => {
        await landV1Creation(backend, databasePath, "activated-fixed-week-with-an-eftp");
      },
    );
    try {
      const { page, backend } = scenario;
      const active = (await backend.library()).active;
      if (active === null) throw new Error("the v1 Plan is not active");
      const preview = await backend.previewChange({
        commandId: "v1-monday-preview",
        planId: active.planId,
        expectedVersion: active.version,
        intent: { kind: "weekday-duration", day: 1, minutes: 30 },
      });
      expect(preview.status).toBe("previewed");
      await scenario.showPlan();
      const card = page
        .locator('[data-coach-card="plan-change"]')
        .filter({ hasText: "Limit weekday duration" });
      await expect(card, "the v1 Plan's Monday ride is cut to 30 minutes").toContainText("30 min");
      await card.getByRole("button", { name: "Apply to Plan", exact: true }).click();
      await expect(
        page.locator('[data-coach-card-line="plan-change"]').filter({ hasText: "Applied" }),
      ).toContainText("Limit weekday duration");
    } finally {
      await scenario.finish();
    }
  });
});
