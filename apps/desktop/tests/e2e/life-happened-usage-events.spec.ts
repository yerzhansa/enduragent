import { expect, test, type Locator } from "@playwright/test";
import {
  close,
  isoDay,
  launch,
  openCalendar,
  type Playwright,
  type Scenario,
} from "../helpers/calendar-app.js";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";
import type { createMemoryPlanCalendar } from "../helpers/plan-calendar-fake.js";
import {
  CANT_RIDE,
  ONLY_45,
  TIRED,
  openLifeHappened,
  runningPlan,
} from "../helpers/life-happened.js";
import {
  shareUsageData,
  startWorker,
  usageEventsEnv,
  type WorkerRecorder,
} from "../helpers/usage-events-worker.js";

const WEDNESDAY = 19980107;

const LIFE_HAPPENED_EVENTS = new Set([
  "life_happened_applied",
  "life_happened_undone",
  "keep_it_easy_decided",
]);

function lifeHappened(worker: WorkerRecorder): string[] {
  return worker.captured
    .filter((entry) => LIFE_HAPPENED_EVENTS.has(entry.event))
    .map((entry) => {
      const value = entry.properties.option ?? entry.properties.decision;
      return value === undefined ? entry.event : `${entry.event} ${String(value)}`;
    });
}

function decisions(worker: WorkerRecorder): { decision: unknown; workout_count: unknown }[] {
  return worker.captured
    .filter((entry) => entry.event === "change_set_decided")
    .map(({ properties }) => ({
      decision: properties.decision,
      workout_count: properties.workout_count,
    }));
}

async function launchWithWorker(
  playwright: Playwright,
  worker: WorkerRecorder,
  prepare: (
    backend: PlanCreationBackend,
    calendar: ReturnType<typeof createMemoryPlanCalendar>,
  ) => Promise<void>,
): Promise<Scenario> {
  return launch(
    playwright,
    async (backend, calendar) => {
      await runningPlan(backend);
      await backend.calendarRun();
      await prepare(backend, calendar);
      backend.setCivilDate(isoDay(WEDNESDAY));
      return isoDay(WEDNESDAY);
    },
    "light",
    { extraEnv: usageEventsEnv(worker) },
  );
}

function confirmRows(confirm: Locator): Locator {
  return confirm.locator('[data-parity="confirm-facts"] > p');
}

test.describe("Life happened usage events", () => {
  test("counts each option, its Undo and each Keep it easy decision, and never counts a tap or Undo as a Change Set decision", async ({
    playwright,
  }) => {
    test.setTimeout(150_000);
    const worker = await startWorker();
    const scenario = await launchWithWorker(playwright, worker, async () => undefined);
    try {
      await shareUsageData(scenario.page);
      await openCalendar(scenario);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      const counted: string[] = [];
      const tap = async (option: RegExp | "Undo", event: string) => {
        await dialog.getByRole("button", { name: option, exact: option === "Undo" }).click();
        counted.push(event);
        await expect
          .poll(() => lifeHappened(worker), { message: `${event} is counted`, timeout: 15_000 })
          .toEqual(counted);
        expect(decisions(worker), "a tap or Undo is no Change Set decision").toEqual([]);
      };

      await tap(ONLY_45, "life_happened_applied only-45-min");
      await expect(dialog.getByRole("status")).toHaveText(
        "Today's ride is now 45 min, on intervals.icu too.",
      );
      await tap(CANT_RIDE, "life_happened_applied cant-ride");
      await expect(dialog.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );
      await tap("Undo", "life_happened_undone");
      await expect(dialog.getByRole("status")).toHaveCount(0);
      await tap(TIRED, "life_happened_applied tired-or-sick");
      await expect(dialog.getByRole("status")).toHaveText(
        "Today is now a rest day, on intervals.icu too.",
      );

      await dialog.locator('[data-parity="keep-easy-offer"]').click();
      const keepEasy = dialog.locator('[data-parity="keep-easy-confirm"]');
      await expect(keepEasy).toContainText("Mon 12 Jan");
      const eased = await confirmRows(keepEasy).count();
      await keepEasy.getByRole("button", { name: "Approve", exact: true }).click();
      const banner = scenario.page.locator('[data-parity="keeping-easy-banner"]');
      await expect(banner).toBeVisible();
      counted.push("keep_it_easy_decided started");
      await expect.poll(() => lifeHappened(worker), { timeout: 15_000 }).toEqual(counted);
      await expect
        .poll(() => decisions(worker), { timeout: 15_000 })
        .toEqual([{ decision: "approved", workout_count: eased }]);
      await scenario.page.keyboard.press("Escape");

      await banner.getByRole("button", { name: "I feel better", exact: true }).click();
      const feelBetter = scenario.page.locator('[data-parity="feel-better-confirm"]');
      await expect(feelBetter).toContainText("Mon 12 Jan");
      const restored = await confirmRows(feelBetter).count();
      await feelBetter.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(banner).toHaveCount(0);
      counted.push("keep_it_easy_decided ended-early");
      await expect.poll(() => lifeHappened(worker), { timeout: 15_000 }).toEqual(counted);
      await expect
        .poll(() => decisions(worker), { timeout: 15_000 })
        .toEqual([
          { decision: "approved", workout_count: eased },
          { decision: "approved", workout_count: restored },
        ]);
      expect(worker.refused, "the Worker accepts every event").toEqual([]);
    } finally {
      try {
        await close(scenario);
      } finally {
        await worker.close();
      }
    }
  });

  test("counts a tap approved over an intervals.icu edit once, and its Not now not at all", async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const worker = await startWorker();
    const scenario = await launchWithWorker(playwright, worker, async (backend, calendar) => {
      const today = calendar.events.find(
        (event) => event.dateKey === WEDNESDAY && event.externalId !== null,
      );
      if (today === undefined) throw new TypeError("Today's workout was not sent");
      calendar.editByAthlete(today.id, { durationS: 5400 });
      await backend.calendarRun();
    });
    try {
      await shareUsageData(scenario.page);
      await openCalendar(scenario);
      const dialog = await openLifeHappened(scenario, WEDNESDAY);
      const confirm = dialog.locator('[data-parity="edited-confirm"]');
      await dialog.getByRole("button", { name: ONLY_45 }).click();
      await expect(confirm.getByText("Replaces your intervals.icu edit.")).toBeVisible();
      await confirm.getByRole("button", { name: "Not now", exact: true }).click();
      await expect(confirm).toHaveCount(0);

      await dialog.getByRole("button", { name: ONLY_45 }).click();
      await confirm.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(dialog.getByRole("status")).toHaveText(
        "Today's ride is now 45 min, on intervals.icu too.",
      );
      await expect
        .poll(() => lifeHappened(worker), { timeout: 15_000 })
        .toEqual(["life_happened_applied only-45-min"]);
      expect(
        decisions(worker),
        "the confirm's Not now and Approve are no Change Set decision",
      ).toEqual([]);
      expect(worker.refused, "the Worker accepts every event").toEqual([]);
    } finally {
      try {
        await close(scenario);
      } finally {
        await worker.close();
      }
    }
  });
});
