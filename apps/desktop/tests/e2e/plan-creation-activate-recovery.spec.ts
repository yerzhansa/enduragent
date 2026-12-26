import { expect, test, type Page } from "@playwright/test";
import {
  acceptHistoryWeek,
  activate,
  draftCard,
  pickFocus,
  skipLimits,
  stepCard,
} from "../helpers/plan-creation-flow.js";
import {
  launchNewChatFlow,
  startCreationFromCalendar,
  type NewChatFlow,
} from "../helpers/new-chat-plan-creation.js";
import {
  startWorker,
  usageEventsEnv,
  type WorkerRecorder,
} from "../helpers/usage-events-worker.js";

const ACTIVATE_EVENTS = new Set([
  "plan_activate_pressed",
  "plan_activate_finished",
  "plan_creation_discarded",
  "plan_created",
]);

function activateEvents(worker: WorkerRecorder): string[] {
  return worker.captured
    .filter((entry) => ACTIVATE_EVENTS.has(entry.event))
    .map((entry) =>
      [entry.event, entry.properties.outcome, entry.properties.reason, entry.properties.step]
        .filter((part) => part !== undefined)
        .join(" "),
    )
    .sort();
}

async function reachDraft(scenario: NewChatFlow): Promise<void> {
  await startCreationFromCalendar(scenario.page);
  await scenario.backend.seedUsualWeekHistory();
  await pickFocus(scenario.page, "Raise FTP");
  await acceptHistoryWeek(scenario.page);
  await skipLimits(scenario.page);
  await expect(draftCard(scenario.page)).toBeVisible();
}

function activateButton(page: Page) {
  return draftCard(page).getByRole("button", { name: "Activate Plan", exact: true });
}

async function launch(
  playwright: Parameters<typeof launchNewChatFlow>[0],
  testInfo: Parameters<typeof launchNewChatFlow>[1],
  worker: WorkerRecorder,
): Promise<NewChatFlow> {
  return launchNewChatFlow(
    playwright,
    testInfo,
    async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    },
    usageEventsEnv(worker),
  );
}

test("Activate Plan reads the Plan itself when the Chat has not read it, and never sends the athlete to the Calendar", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const worker = await startWorker();
  const scenario = await launch(playwright, testInfo, worker);
  try {
    const { page, backend, feed } = scenario;
    await reachDraft(scenario);
    feed.show({ unread: ["plan"] });
    await page.waitForTimeout(500);

    await activateButton(page).click();
    await page.screenshot({ path: testInfo.outputPath("unread-plan-press.png") });
    await expect(draftCard(page), "no detour to the Calendar").not.toContainText("Calendar");
    const dialog = page.getByRole("dialog");
    await expect(dialog, "the confirmation opens on the first press").toBeVisible();
    await dialog.getByRole("button", { name: /^Activate (?:new )?Plan$/u }).click();
    await expect.poll(async () => (await backend.library()).active?.name).toBe("Raise FTP");
    await expect
      .poll(() => activateEvents(worker), { timeout: 15_000 })
      .toEqual(["plan_activate_finished activated", "plan_activate_pressed", "plan_created"]);
    expect(worker.refused, "the Worker accepts every event").toEqual([]);
  } finally {
    try {
      await scenario.finish();
    } finally {
      await worker.close();
    }
  }
});

test("Activate Plan says to press again when the Plan cannot be checked, and the next press works", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const worker = await startWorker();
  const scenario = await launch(playwright, testInfo, worker);
  try {
    const { page, backend, feed } = scenario;
    await reachDraft(scenario);
    feed.show({ unread: ["plan"] });
    backend.planListReadFails = true;
    await page.waitForTimeout(500);

    await activateButton(page).click();
    await expect(draftCard(page)).toContainText(
      "Your current Plan could not be checked. Press Activate Plan again.",
    );
    await page.screenshot({ path: testInfo.outputPath("plan-not-checked.png") });
    await expect(page.getByRole("dialog")).toHaveCount(0);

    backend.planListReadFails = false;
    await activate(page);
    await expect.poll(async () => (await backend.library()).active?.name).toBe("Raise FTP");
    await expect
      .poll(() => activateEvents(worker), { timeout: 15_000 })
      .toEqual([
        "plan_activate_finished activated",
        "plan_activate_finished refused plan-unread",
        "plan_activate_pressed",
        "plan_activate_pressed",
        "plan_created",
      ]);
    expect(worker.refused, "the Worker accepts every event").toEqual([]);
  } finally {
    try {
      await scenario.finish();
    } finally {
      await worker.close();
    }
  }
});

test("Activate Plan ends activated and counts one Plan when the first answer is lost", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const worker = await startWorker();
  const scenario = await launch(playwright, testInfo, worker);
  try {
    const { page, backend } = scenario;
    await reachDraft(scenario);
    backend.activateAnswersLost = 1;

    await activate(page);
    await expect.poll(async () => (await backend.library()).active?.name).toBe("Raise FTP");
    await expect(draftCard(page), "the Draft is gone once the Plan is active").toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("lost-answer.png") });
    await expect
      .poll(() => activateEvents(worker), { timeout: 15_000 })
      .toEqual(["plan_activate_finished activated", "plan_activate_pressed", "plan_created"]);
    const commands = backend.creationRequests
      .filter((request) => request.method === "plan_creation.activate")
      .map((request) => (request.params as { commandId: string }).commandId);
    expect(commands, "the same command is asked again").toHaveLength(2);
    expect(new Set(commands).size).toBe(1);
  } finally {
    try {
      await scenario.finish();
    } finally {
      await worker.close();
    }
  }
});

test("Discard at the Draft is counted with its step", async ({ playwright }, testInfo) => {
  test.setTimeout(150_000);
  const worker = await startWorker();
  const scenario = await launch(playwright, testInfo, worker);
  try {
    const { page } = scenario;
    await reachDraft(scenario);
    await draftCard(page).getByRole("button", { name: "Discard", exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath("discard-confirm.png") });
    await page.getByRole("dialog").getByRole("button", { name: "Discard creation" }).click();
    await expect(draftCard(page)).toHaveCount(0);
    await expect(stepCard(page, "goal")).toHaveCount(0);
    await expect
      .poll(() => activateEvents(worker), { timeout: 15_000 })
      .toEqual(["plan_creation_discarded draft"]);
    expect(worker.refused, "the Worker accepts every event").toEqual([]);
  } finally {
    try {
      await scenario.finish();
    } finally {
      await worker.close();
    }
  }
});
