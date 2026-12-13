import { expect, test } from "@playwright/test";
import { relaunch } from "../helpers/calendar-app.js";
import {
  acceptHistoryWeek,
  activate,
  answers,
  coachPage,
  draftCard,
  pickFocus,
  skipLimits,
  stepCard,
  TODAY,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";
import {
  startWorker,
  usageEventsEnv,
  type WorkerRecorder,
} from "../helpers/usage-events-worker.js";

const PLAN_EVENTS = new Set([
  "plan_creation_step_reached",
  "plan_creation_week_accepted",
  "plan_created",
]);

function planEvents(worker: WorkerRecorder): string[] {
  return worker.captured
    .filter((entry) => PLAN_EVENTS.has(entry.event))
    .map((entry) => {
      const value = entry.properties.step ?? entry.properties.source;
      return value === undefined ? entry.event : `${entry.event} ${String(value)}`;
    })
    .sort();
}

test("counts each Plan creation step once per creation, the accepted week and only an activated Plan", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(240_000);
  const worker = await startWorker();
  const scenario = await launchNewChatFlow(
    playwright,
    testInfo,
    async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    },
    usageEventsEnv(worker),
  );
  try {
    const { backend } = scenario;
    await startCreationFromCalendar(scenario.page);
    await scenario.page.getByRole("button", { name: "Discard", exact: true }).click();
    await scenario.page
      .getByRole("dialog")
      .getByRole("button", { name: "Discard creation" })
      .click();
    await expect(stepCard(scenario.page, "goal")).toHaveCount(0);

    await startCreationFromCalendar(scenario.page);
    await backend.seedUsualWeekHistory();
    await pickFocus(scenario.page, "Raise FTP");
    await expect(stepCard(scenario.page, "week")).toBeVisible();
    await acceptHistoryWeek(scenario.page);
    await skipLimits(scenario.page);
    await expect
      .poll(() => planEvents(worker), {
        message: "each step of each creation counts once, with the accepted week's source",
        timeout: 15_000,
      })
      .toEqual([
        "plan_creation_step_reached draft",
        "plan_creation_step_reached goal",
        "plan_creation_step_reached goal",
        "plan_creation_step_reached limits",
        "plan_creation_step_reached week",
        "plan_creation_week_accepted history",
      ]);

    await relaunch(playwright, scenario, TODAY);
    const page = scenario.page;
    await coachPage(page).click();
    await expect(draftCard(page), "the reopened app shows the unfinished Draft").toBeVisible();
    await answers(page)
      .locator('[data-parity="draft.answer.goal"]')
      .getByRole("button", { name: "Change", exact: true })
      .click();
    await pickFocus(page, "Endurance", "12 weeks");
    await expect(draftCard(page)).toContainText("12 weeks · Endurance");
    await answers(page)
      .locator('[data-parity="draft.answer.week"]')
      .getByRole("button", { name: "Change", exact: true })
      .click();
    const week = stepCard(page, "week");
    await week
      .getByRole("group", { name: "Hours a week" })
      .getByRole("button", { name: "More", exact: true })
      .click();
    await week.getByRole("button", { name: "Looks right", exact: true }).click();
    await expect(draftCard(page)).toBeVisible();

    await backend.landFtpChange(250);
    await activate(page);
    await expect(draftCard(page).locator('[data-parity="draft.changed"]')).toBeVisible();
    await page.waitForTimeout(1_500);
    expect(
      planEvents(worker),
      "Change goal, Change week and a changed Draft after a relaunch count no step again, and a changed Draft is no Plan",
    ).toEqual([
      "plan_creation_step_reached draft",
      "plan_creation_step_reached goal",
      "plan_creation_step_reached goal",
      "plan_creation_step_reached limits",
      "plan_creation_step_reached week",
      "plan_creation_week_accepted athlete",
      "plan_creation_week_accepted history",
    ]);

    await activate(page);
    await expect.poll(async () => (await backend.library()).active?.name).toBe("Endurance");
    await expect
      .poll(() => planEvents(worker).filter((event) => event === "plan_created"), {
        message: "an activated Plan counts once",
        timeout: 15_000,
      })
      .toEqual(["plan_created"]);
    expect(worker.refused, "the Worker accepts every event").toEqual([]);
  } finally {
    try {
      await scenario.finish();
    } finally {
      await worker.close();
    }
  }
});
