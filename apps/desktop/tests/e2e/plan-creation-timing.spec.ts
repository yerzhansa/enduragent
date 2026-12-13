import { performance } from "node:perf_hooks";
import { expect, test } from "@playwright/test";
import {
  acceptHistoryWeek,
  activate,
  draftCard,
  skipLimits,
  stepCard,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

const BUDGET_MS = 30_000;

test("takes an athlete with intervals.icu history from opening Plan creation to an active Plan within 30 seconds", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(120_000);
  const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
    await backend.syncFtp();
    await backend.landIcuEstimates([19980104], 276);
    backend.setSyncedEventCandidate({
      id: 41,
      name: "Valley Gran Fondo",
      start_date_local: "1998-03-01T08:00:00",
      category: "RACE_A",
    });
  });
  try {
    const { page, backend } = scenario;
    const opened = performance.now();
    await startCreationFromCalendar(page);
    const seeding = performance.now();
    await backend.seedUsualWeekHistory();
    const seeded = performance.now() - seeding;
    await stepCard(page, "goal")
      .getByRole("radiogroup", { name: "Races" })
      .getByRole("radio", { name: /Valley Gran Fondo/u })
      .click();
    await acceptHistoryWeek(page);
    await skipLimits(page);
    await expect(draftCard(page).getByRole("group", { name: "Edit the Draft" })).toBeVisible();
    const drafted = performance.now() - opened - seeded;
    await activate(page);
    await expect
      .poll(async () => (await backend.library()).active?.name, { timeout: BUDGET_MS })
      .toBe("Valley Gran Fondo");
    await expect(draftCard(page)).toHaveCount(0);
    const active = performance.now() - opened - seeded;
    const line = `Plan creation timing: Draft after ${(drafted / 1000).toFixed(1)} s, active Plan after ${(active / 1000).toFixed(1)} s (budget ${BUDGET_MS / 1000} s)`;
    console.log(line);
    await testInfo.attach("timing", { body: line, contentType: "text/plain" });
    expect(
      active,
      "opening Plan creation to an active Plan takes at most 30 seconds",
    ).toBeLessThanOrEqual(BUDGET_MS);
  } finally {
    await scenario.finish();
  }
});
