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
  launchFlow,
  stepCard,
} from "../helpers/plan-creation-flow.js";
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
    const scenario = await launchFlow(playwright, testInfo, async (backend, databasePath) => {
      await landV1Creation(backend, databasePath, "in-progress-fitness");
    });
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
    const scenario = await launchFlow(playwright, testInfo, async (backend, databasePath) => {
      await landV1Creation(backend, databasePath, "in-progress-pending-check");
    });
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
});
