import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { addCivilDays } from "@enduragent/kernel/planning";
import { close, isoDay, launch, rideKey, snap, type Scenario } from "../helpers/calendar-app.js";
import { SETTINGS_READ_ONLY_GRANT, type FakeIcuGrant } from "../helpers/icu-ftp-fake.js";
import { approveIntervalsSignIn, IntervalsRuntime } from "../helpers/intervals-runtime-fake.js";
import { INTERVALS_OAUTH_SCOPE } from "../../../../packages/core/src/auth/intervals-oauth.js";

const TODAY = 19980301;
const SYNTHETIC_SIGN_IN = `intervals-oauth:${"r".repeat(43)}`;

async function launchWithProposal(
  playwright: Parameters<typeof launch>[0],
  grant: FakeIcuGrant,
  authorizeLog: string,
  runtime?: IntervalsRuntime,
): Promise<Scenario> {
  return launch(
    playwright,
    async (backend) => {
      const seed = await backend.seedActiveTraining();
      if (seed.planId === null) throw new TypeError("Training Plan was not activated");
      await backend.calendarIdle();
      backend.setCivilDate(isoDay(TODAY));
      await backend.seedCalendarRide({
        key: rideKey(1),
        dateKey: addCivilDays(TODAY, -1),
        name: "Synthetic road ride",
        movingS: 3_600,
        distanceM: 28_000,
      });
      backend.icuFtp.grant = grant;
      backend.icuFtp.settings = {
        id: 77,
        ftp: 268,
        indoorFtp: null,
        updated: `${isoDay(addCivilDays(TODAY, -60))}T08:00:00.120+00:00`,
      };
      await backend.syncFtp();
      await backend.landIcuEstimates(
        Array.from({ length: 14 }, (_, offset) => addCivilDays(TODAY, -offset)),
        291,
      );
      backend.icuFtp.settings = {
        id: 77,
        ftp: 282,
        indoorFtp: 274,
        updated: `${isoDay(addCivilDays(TODAY, -20))}T18:02:00.345+00:00`,
      };
      await backend.syncFtp();
      return isoDay(TODAY);
    },
    "light",
    {
      extraEnv: { ENDURAGENT_ACCEPTANCE_INTERVALS_AUTHORIZE_LOG: authorizeLog },
      ...(runtime === undefined ? {} : { wrapScript: runtime.wrap.bind(runtime) }),
    },
  );
}

async function confirmProposal(scenario: Scenario) {
  const page = scenario.page;
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Activity review", exact: true })
    .click();
  await expect(page.locator('[data-activity-review-state="ready"]')).toBeVisible();
  await page
    .getByRole("navigation", { name: "Activities" })
    .locator(`[data-ride-id="${rideKey(1)}"]`)
    .click();
  await page.locator("[data-ride-ftp]").getByRole("button", { name: "FTP history" }).click();
  const sheet = page.getByRole("complementary", { name: "FTP" });
  await sheet
    .getByRole("region", { name: "The coach’s FTP proposal" })
    .getByRole("button", { name: "Use 288 W from today" })
    .click();
  const confirm = sheet.getByRole("region", { name: "Set your FTP to 288 W in intervals.icu?" });
  await expect(confirm).toBeVisible();
  scenario.backend.setSyncClock(Date.parse(`${isoDay(TODAY)}T18:00:00.000Z`));
  await confirm.getByRole("button", { name: "Set 288 W in intervals.icu" }).click();
  return sheet;
}

async function authorizeScopes(log: string): Promise<string[]> {
  const text = await readFile(log, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => new URL(line).searchParams.get("scope") ?? "");
}

async function storeWorkingSignIn(page: Page): Promise<void> {
  const written = await page.evaluate(
    (value) => window.enduragentAuth.writeCredential({ slot: "intervals-icu", value }),
    SYNTHETIC_SIGN_IN,
  );
  expect(written).toMatchObject({ slot: "intervals-icu", status: "configured" });
  const statuses = await page.evaluate(() => window.enduragentAuth.credentialStatuses());
  expect(statuses.find((entry) => entry.slot === "intervals-icu")).toMatchObject({
    state: "configured",
    runtimeState: "active",
  });
  await page.reload();
  await expect(page.locator("[data-shell]")).toHaveAttribute("data-onboarding", "settled", {
    timeout: 30_000,
  });
}

async function startedSignIn(page: Page, log: string): Promise<void> {
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", {
      name: "Settings",
      exact: true,
    }),
  ).toHaveAttribute("aria-current", "page");
  const signInPanel = page.locator('[data-setup-panel="training"]');
  await expect(signInPanel.locator("[data-intervals-disclosure]")).toBeVisible();
  expect(await authorizeScopes(log), "the disclosure comes before the browser opens").toEqual([]);
  await signInPanel
    .getByRole("button", { name: "Sign in with Intervals.icu", exact: true })
    .click();
  await expect.poll(() => authorizeScopes(log)).toEqual([INTERVALS_OAUTH_SCOPE]);
  expect((await authorizeScopes(log))[0]?.split(",")).toContain("SETTINGS:WRITE");
  await expect(page.getByText("Waiting for browser…").first()).toBeVisible();
}

test.describe("One FTP with a browser sign-in", () => {
  let directory = "";
  let authorizeLog = "";

  test.beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "one-ftp-scope-"));
    authorizeLog = join(directory, "intervals-authorize.log");
  });

  test.afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test("asks to sign in again when the sign-in may only read settings, and that sign-in asks to change them", async ({
    playwright,
  }) => {
    test.setTimeout(120_000);
    const scenario = await launchWithProposal(playwright, SETTINGS_READ_ONLY_GRANT, authorizeLog);
    try {
      const page = scenario.page;
      const sheet = await confirmProposal(scenario);
      const notice = sheet.getByRole("alert");
      await expect(notice).toBeVisible();
      await snap(scenario, "scope-ftp-refused");
      await expect(notice).toContainText(
        "intervals.icu did not let the app change your FTP, so nothing changed. Sign in again to allow it.",
      );
      await expect(notice).not.toContainText("did not answer");
      expect(scenario.backend.icuFtp.writes).toEqual([]);
      expect(scenario.backend.icuFtp.settings.ftp).toBe(282);
      await notice.getByRole("button", { name: "Sign in again", exact: true }).click();
      await startedSignIn(page, authorizeLog);
      await snap(scenario, "scope-ftp-sign-in-again");
    } finally {
      await close(scenario);
    }
  });

  test("asks a working sign-in that may only read settings to sign in again, with the disclosure first", async ({
    playwright,
  }) => {
    test.setTimeout(150_000);
    const runtime = new IntervalsRuntime();
    const scenario = await launchWithProposal(
      playwright,
      SETTINGS_READ_ONLY_GRANT,
      authorizeLog,
      runtime,
    );
    try {
      const page = scenario.page;
      await storeWorkingSignIn(page);
      expect(runtime.configuredWith).toEqual(["oauth"]);
      const sheet = await confirmProposal(scenario);
      const notice = sheet.getByRole("alert");
      await expect(notice).toContainText("Sign in again to allow it.");
      await notice.getByRole("button", { name: "Sign in again", exact: true }).click();

      const trainingRow = page.locator('[data-setup-row="training"]');
      await expect(trainingRow).toHaveAttribute("data-state", "ready");
      const signInPanel = page.locator('[data-setup-panel="training"]');
      await expect(
        signInPanel.getByRole("heading", { name: "Sign in to Intervals.icu again" }),
      ).toBeFocused();
      await snap(scenario, "scope-ftp-working-sign-in-again");
      await startedSignIn(page, authorizeLog);

      await approveIntervalsSignIn(authorizeLog);
      await expect(signInPanel).toHaveCount(0, { timeout: 30_000 });
      await expect(trainingRow).toHaveAttribute("data-state", "ready");
      expect(runtime.configuredWith).toEqual(["oauth", "oauth"]);
    } finally {
      await close(scenario);
    }
  });

  test("sets the FTP when the sign-in may change settings", async ({ playwright }) => {
    test.setTimeout(120_000);
    const scenario = await launchWithProposal(
      playwright,
      { kind: "oauth", scope: INTERVALS_OAUTH_SCOPE },
      authorizeLog,
    );
    try {
      const sheet = await confirmProposal(scenario);
      await expect(sheet.getByRole("status")).toContainText(
        "Your FTP in intervals.icu is now 288 W. Every planned workout follows it from today.",
      );
      expect(scenario.backend.icuFtp.writes.map((write) => write.watts)).toEqual([288]);
      await snap(scenario, "scope-ftp-written");
    } finally {
      await close(scenario);
    }
  });
});
