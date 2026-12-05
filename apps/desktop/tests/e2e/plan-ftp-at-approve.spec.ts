import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { INTERVALS_OAUTH_SCOPE } from "../../../../packages/core/src/auth/intervals-oauth.js";
import {
  cell,
  close,
  isoDay,
  launch,
  openCalendar,
  rideKey,
  snap,
  type Scenario,
} from "../helpers/calendar-app.js";
import { SETTINGS_READ_ONLY_GRANT } from "../helpers/icu-ftp-fake.js";
import { recordScreencast } from "../helpers/screencast.js";

const MONDAY = 19980105;
const WEDNESDAY = 19980107;
const STEPS = /^(?:Warmup\n)?- \d+m /mu;

interface Watch {
  writesAtFirstSend: number | null;
}

async function launchWithFtpQuestion(
  playwright: Parameters<typeof launch>[0],
  watch: Watch,
  extraEnv?: Readonly<Record<string, string>>,
): Promise<Scenario> {
  return launch(
    playwright,
    async (backend, calendar) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
      await backend.seedCalendarRide({
        key: rideKey(1),
        dateKey: MONDAY,
        name: "Synthetic morning ride",
        movingS: 3_000,
        distanceM: 24_000,
      });
      await backend.seedTrainingCreation(undefined, undefined, undefined, "ask");
      calendar.beforeWrite = () => {
        watch.writesAtFirstSend ??= backend.icuFtp.writes.length;
      };
      return isoDay(MONDAY);
    },
    "light",
    { waitForApprove: true, ...(extraEnv === undefined ? {} : { extraEnv }) },
  );
}

function sheet(page: Page) {
  return page.locator("[data-approve-sheet]");
}

async function chooseEftpAndActivate(scenario: Scenario): Promise<void> {
  const page = scenario.page;
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
  const question = page.locator('[data-parity="question.card"][data-question="ftp"]');
  await expect(question, "Plan creation never asks for an FTP").toBeVisible();
  await expect(
    question.getByRole("heading", { name: "Set your FTP before the Plan is built" }),
  ).toBeVisible();
  const eftp = question.locator('[data-parity="choice.row"][data-answer="eftp"]');
  await expect(eftp).toContainText("Use 276 W as my FTP");
  await snap(scenario, "1-ftp-question");
  await eftp.click();
  await page.getByRole("button", { name: "Build Draft", exact: true }).click();
  const inputs = page.getByRole("table", { name: "Draft inputs" });
  await expect(inputs).toContainText("276 W, set in intervals.icu when you approve");
  await page.getByText("How this Plan was built", { exact: true }).click();
  await expect(page.getByRole("table", { name: "How this Plan was built" })).toContainText(
    "Targets as % of FTP 276 W.",
  );
  await snap(scenario, "5-draft-will-be-set");
  await page.getByRole("button", { name: "Activate Plan", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Activate Plan?", exact: true })
    .getByRole("button", { name: "Activate Plan", exact: true })
    .click();
  await expect(sheet(page)).toBeVisible({ timeout: 30_000 });
}

function onIntervals(scenario: Scenario) {
  return scenario.calendar.events;
}

test.describe("The FTP chosen in Plan creation, set at the first Approve", () => {
  test("asks for the FTP, shows it will be set, writes it at Approve, then sends the weeks with steps", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(180_000);
    const watch: Watch = { writesAtFirstSend: null };
    const scenario = await launchWithFtpQuestion(playwright, watch);
    const stopVideo = await recordScreencast(scenario.page.context(), scenario.page, {
      testInfo: { retry: testInfo.retry },
    });
    try {
      const page = scenario.page;
      await chooseEftpAndActivate(scenario);
      const block = sheet(page).locator("[data-approve-ftp]");
      await expect(block).toContainText("Your FTP");
      await expect(block).toContainText("Sets your FTP in intervals.icu to 276 W");
      await expect(block).toContainText("From today. Past rides keep theirs.");
      await expect(
        sheet(page).getByRole("button", { name: /^Approve \d+ workouts$/u }),
      ).toBeEnabled();
      await snap(scenario, "6-approve-sheet-ftp");
      expect(scenario.backend.icuFtp.writes).toEqual([]);

      await sheet(page).getByRole("button", { name: "Not now", exact: true }).click();
      const banner = page.locator("[data-first-weeks-waiting]");
      await expect(banner).toContainText("Your Plan is not on intervals.icu yet.");
      await expect(banner).toContainText(/and your FTP of 276 W wait for Approve\./u);
      await snap(scenario, "8-banner-not-now");

      await cell(scenario, WEDNESDAY).locator("[data-workout-id]").first().click();
      const card = page.getByRole("dialog").filter({ has: page.locator("[data-workout-ftp]") });
      await expect(card.locator("[data-workout-ftp]")).toHaveText(
        "Targets use FTP 276 W, set in intervals.icu when you approve.",
      );
      await expect(card.locator("[data-workout-steps]")).toContainText(/\d+ W/u);
      await snap(scenario, "7b-card-before-approve");
      await card.getByRole("button", { name: "Close", exact: true }).click();

      await banner.getByRole("button", { name: "Review and approve" }).click();
      await sheet(page)
        .getByRole("button", { name: /^Approve \d+ workouts$/u })
        .click();
      await expect(sheet(page)).toBeHidden({ timeout: 30_000 });
      await expect.poll(() => onIntervals(scenario).length).toBeGreaterThan(0);
      expect(scenario.backend.icuFtp.writes.map((write) => write.watts)).toEqual([276]);
      expect(scenario.backend.icuFtp.writes[0]?.body).toMatchObject({
        ftp: 276,
        lthr: 168,
        power_zones: [55, 75, 90, 105, 120, 150, 999],
      });
      expect(watch.writesAtFirstSend, "a workout went out before the FTP was set").toBe(1);
      for (const event of onIntervals(scenario)) expect(event.description).toMatch(STEPS);
      await expect(page.locator("[data-first-weeks-waiting]")).toHaveCount(0);

      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Activity review", exact: true })
        .click();
      await page
        .getByRole("navigation", { name: "Activities" })
        .locator(`[data-ride-id="${rideKey(1)}"]`)
        .click();
      await page.locator("[data-ride-ftp]").getByRole("button", { name: "FTP history" }).click();
      const history = page
        .getByRole("complementary", { name: "FTP" })
        .getByRole("table", { name: "FTP history" })
        .locator("tbody");
      await expect(history.getByRole("row").first()).toContainText(
        "276 Wintervals.icu’s estimate; you chose it when you approved your Plan",
      );
      await snap(scenario, "ftp-history-after-approve");
    } finally {
      await stopVideo(testInfo.outputPath("video.webm")).catch(() => undefined);
      await close(scenario);
    }
  });

  test("sends nothing when setting the FTP fails, keeps it after Not now, and Retry sends", async ({
    playwright,
  }) => {
    test.setTimeout(180_000);
    const watch: Watch = { writesAtFirstSend: null };
    const scenario = await launchWithFtpQuestion(playwright, watch);
    try {
      const page = scenario.page;
      await chooseEftpAndActivate(scenario);
      scenario.backend.icuFtp.failWrites = 2;
      const approve = sheet(page).getByRole("button", { name: /^Approve \d+ workouts$/u });
      await approve.click();
      const failed = sheet(page).locator("[data-approve-ftp-failed]");
      await expect(failed).toHaveText(
        "Your FTP was not set: intervals.icu did not answer. Nothing was sent yet.",
      );
      await expect(sheet(page).getByRole("button", { name: "Retry", exact: true })).toBeVisible();
      await expect(
        sheet(page).getByRole("button", { name: "Send with targets by feel", exact: true }),
      ).toBeVisible();
      await snap(scenario, "9-ftp-failed");
      expect(onIntervals(scenario)).toEqual([]);

      await sheet(page).getByRole("button", { name: "Not now", exact: true }).click();
      const banner = page.locator("[data-first-weeks-waiting]");
      await expect(banner).toContainText(/and your FTP of 276 W wait for Approve\./u);
      await snap(scenario, "9-banner-after-not-now");
      expect(onIntervals(scenario)).toEqual([]);

      await banner.getByRole("button", { name: "Review and approve" }).click();
      await approve.click();
      await expect(failed).toBeVisible();
      await sheet(page).getByRole("button", { name: "Retry", exact: true }).click();
      await expect(sheet(page)).toBeHidden({ timeout: 30_000 });
      await expect.poll(() => onIntervals(scenario).length).toBeGreaterThan(0);
      expect(scenario.backend.icuFtp.writes.map((write) => write.watts)).toEqual([276]);
      expect(watch.writesAtFirstSend).toBe(1);
      for (const event of onIntervals(scenario)) expect(event.description).toMatch(STEPS);
    } finally {
      await close(scenario);
    }
  });

  test("asks to sign in again when the sign-in may only read settings, and Approve sets the FTP after it", async ({
    playwright,
  }) => {
    test.setTimeout(180_000);
    const directory = await mkdtemp(join(tmpdir(), "approve-ftp-scope-"));
    const authorizeLog = join(directory, "intervals-authorize.log");
    const watch: Watch = { writesAtFirstSend: null };
    const scenario = await launchWithFtpQuestion(playwright, watch, {
      ENDURAGENT_ACCEPTANCE_INTERVALS_AUTHORIZE_LOG: authorizeLog,
    });
    try {
      const page = scenario.page;
      await chooseEftpAndActivate(scenario);
      scenario.backend.icuFtp.grant = SETTINGS_READ_ONLY_GRANT;
      await sheet(page)
        .getByRole("button", { name: /^Approve \d+ workouts$/u })
        .click();
      const failed = sheet(page).locator("[data-approve-ftp-failed]");
      await expect(failed).toBeVisible();
      await snap(scenario, "scope-approve-refused");
      await expect(failed).toHaveText(
        "Your FTP was not set: intervals.icu did not let the app change it. Sign in again to allow it. Nothing was sent yet.",
      );
      await expect(sheet(page).getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
      await expect(
        sheet(page).getByRole("button", { name: "Send with targets by feel", exact: true }),
      ).toBeVisible();
      expect(onIntervals(scenario)).toEqual([]);
      expect(scenario.backend.icuFtp.writes).toEqual([]);

      await sheet(page).getByRole("button", { name: "Sign in again", exact: true }).click();
      await expect(
        page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", {
          name: "Settings",
          exact: true,
        }),
      ).toHaveAttribute("aria-current", "page");
      const signInPanel = page.locator('[data-setup-panel="training"]');
      await expect(signInPanel.locator("[data-intervals-disclosure]")).toBeVisible();
      await signInPanel
        .getByRole("button", { name: "Sign in with Intervals.icu", exact: true })
        .click();
      await expect
        .poll(async () =>
          (await readFile(authorizeLog, "utf8").catch(() => ""))
            .split("\n")
            .filter((line) => line.length > 0)
            .map((line) => new URL(line).searchParams.get("scope")),
        )
        .toEqual([INTERVALS_OAUTH_SCOPE]);

      scenario.backend.icuFtp.grant = { kind: "oauth", scope: INTERVALS_OAUTH_SCOPE };
      await openCalendar(scenario);
      await expect(sheet(page)).toBeVisible();
      await expect(sheet(page).locator("[data-approve-ftp-failed]")).toHaveCount(0);
      await sheet(page)
        .getByRole("button", { name: /^Approve \d+ workouts$/u })
        .click();
      await expect(sheet(page)).toBeHidden({ timeout: 30_000 });
      await expect.poll(() => onIntervals(scenario).length).toBeGreaterThan(0);
      expect(scenario.backend.icuFtp.writes.map((write) => write.watts)).toEqual([276]);
      expect(watch.writesAtFirstSend).toBe(1);
    } finally {
      await close(scenario);
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("drops the FTP and sends the weeks without steps on Send with targets by feel", async ({
    playwright,
  }) => {
    test.setTimeout(180_000);
    const watch: Watch = { writesAtFirstSend: null };
    const scenario = await launchWithFtpQuestion(playwright, watch);
    try {
      const page = scenario.page;
      await chooseEftpAndActivate(scenario);
      scenario.backend.icuFtp.failWrites = 1;
      await sheet(page)
        .getByRole("button", { name: /^Approve \d+ workouts$/u })
        .click();
      await expect(sheet(page).locator("[data-approve-ftp-failed]")).toBeVisible();
      await sheet(page)
        .getByRole("button", { name: "Send with targets by feel", exact: true })
        .click();
      await expect(sheet(page)).toBeHidden({ timeout: 30_000 });
      await expect.poll(() => onIntervals(scenario).length).toBeGreaterThan(0);
      expect(scenario.backend.icuFtp.writes).toEqual([]);
      for (const event of onIntervals(scenario)) expect(event.description).toBeNull();
      await cell(scenario, WEDNESDAY).locator("[data-workout-id]").first().click();
      await expect(page.getByRole("dialog").locator("[data-workout-ftp]")).toHaveText(
        "Targets by feel until an FTP is set.",
      );
      await snap(scenario, "9-by-feel-card");
    } finally {
      await close(scenario);
    }
  });

  test("uses an FTP that appeared in intervals.icu, writes nothing and still sends with steps", async ({
    playwright,
  }) => {
    test.setTimeout(180_000);
    const watch: Watch = { writesAtFirstSend: null };
    const scenario = await launchWithFtpQuestion(playwright, watch);
    try {
      const page = scenario.page;
      await chooseEftpAndActivate(scenario);
      await sheet(page).getByRole("button", { name: "Not now", exact: true }).click();
      scenario.backend.icuFtp.settings = {
        ...scenario.backend.icuFtp.settings,
        ftp: 281,
        updated: "1998-01-05T07:00:00.000+00:00",
      };
      await page
        .locator("[data-first-weeks-waiting]")
        .getByRole("button", {
          name: "Review and approve",
        })
        .click();
      const block = sheet(page).locator("[data-approve-ftp]");
      await expect(block).toContainText(
        "intervals.icu now has an FTP: 281 W. Your workouts use it, so the app won’t set 276 W.",
      );
      await snap(scenario, "7-ftp-appeared");
      await sheet(page)
        .getByRole("button", { name: /^Approve \d+ workouts$/u })
        .click();
      await expect(sheet(page)).toBeHidden({ timeout: 30_000 });
      await expect.poll(() => onIntervals(scenario).length).toBeGreaterThan(0);
      expect(scenario.backend.icuFtp.writes).toEqual([]);
      for (const event of onIntervals(scenario)) expect(event.description).toMatch(STEPS);
    } finally {
      await close(scenario);
    }
  });
});

test.describe("Opening the Calendar", () => {
  test("keeps the first Approve sheet's FTP block out of Plans built by feel", async ({
    playwright,
  }) => {
    const scenario = await launch(
      playwright,
      async (backend) => {
        await backend.seedActiveTraining();
        await backend.calendarIdle();
        return isoDay(MONDAY);
      },
      "light",
      { waitForApprove: true },
    );
    try {
      await openCalendar(scenario);
      await expect(sheet(scenario.page)).toBeVisible();
      await expect(sheet(scenario.page).locator("[data-approve-ftp]")).toHaveCount(0);
    } finally {
      await close(scenario);
    }
  });
});
