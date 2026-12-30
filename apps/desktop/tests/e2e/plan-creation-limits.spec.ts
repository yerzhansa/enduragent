import { expect, test, type Page } from "@playwright/test";
import {
  acceptHistoryWeek,
  answers,
  draftCard,
  draftChip,
  pickFocus,
  stepCard,
  type FlowScenario,
} from "../helpers/plan-creation-flow.js";
import type { DesktopFixtureScript } from "../helpers/desktop-fixture.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

const TYPED =
  "No rides on Fridays, a hard group ride every Saturday for 2 hours, and I like gravel";

const FREE_COACH_WITHOUT_CREDITS_OR_KEY = {
  state: "out-of-credits",
  selected: true,
  credits: 0,
  stale: false,
  keyStored: false,
  usedBefore: true,
  catalog: null,
  signIn: null,
  erase: null,
  modelUpdate: null,
  lastFailure: null,
} as const;

function freeCoachWithoutKey(script: DesktopFixtureScript): DesktopFixtureScript {
  return {
    ...script,
    async onRequest(value) {
      const frames = await script.onRequest(value);
      if ((value as { readonly method: string }).method !== "getRuntimeConfig") return frames;
      const config = JSON.parse(frames[0] ?? "null") as { readonly llm: object };
      const llm = { ...config.llm, provider: "enduragent-free", credential_configured: false };
      return [JSON.stringify({ ...config, llm })];
    },
  };
}

function field(page: Page) {
  return stepCard(page, "limits").getByLabel("Limits to plan around");
}

function chips(page: Page) {
  return stepCard(page, "limits").getByRole("list", { name: "Limits in this Plan" });
}

async function storedLimits(scenario: FlowScenario) {
  return (await scenario.backend.card())?.limits ?? null;
}

function draftWeeks(page: Page) {
  return draftCard(page).locator('[data-parity="draft.weeks"]');
}

async function workoutMinutes(page: Page): Promise<number[]> {
  const weeks = await draftWeeks(page).getByRole("region").allInnerTexts();
  return weeks.flatMap((week) =>
    week
      .split("\n")
      .flatMap((line) => {
        const time = /^(?:(\d+)h[ \u00a0])?(\d+)m$/u.exec(line.trim());
        return time === null ? [] : [Number(time[1] ?? 0) * 60 + Number(time[2])];
      })
      .slice(1),
  );
}

async function addLimits(
  scenario: FlowScenario,
  text: string,
  rules: Parameters<FlowScenario["backend"]["checker"]["understandLimits"]>[1]["rules"],
) {
  scenario.backend.checker.understandLimits(text, { rules, unmatched: [] });
  await field(scenario.page).fill(text);
  await field(scenario.page).press("Enter");
  await expect(field(scenario.page), "the field clears after a read").toHaveValue("");
}

async function reachLimits(scenario: FlowScenario) {
  await startCreationFromCalendar(scenario.page);
  await scenario.backend.seedUsualWeekHistory();
  await pickFocus(scenario.page, "General fitness");
  await acceptHistoryWeek(scenario.page);
}

test.describe("Plan creation's anything to plan around step", () => {
  test("turns typed text into chips at once, drops a removed chip, names the unused words, and Continue confirms the rest", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await reachLimits(scenario);
      backend.checker.understandLimits(TYPED, {
        rules: [
          { kind: "weekday-unavailable", day: 5 },
          { kind: "fixed-ride", day: 6, minutes: 120, effort: "hard" },
        ],
        unmatched: ["I like gravel"],
      });
      const limits = stepCard(page, "limits");
      await expect(limits.getByRole("button", { name: "Skip", exact: true })).toBeVisible();
      await field(page).fill(TYPED);
      await field(page).press("Enter");
      await expect(chips(page).getByRole("listitem")).toHaveCount(2);
      await expect(chips(page)).toContainText("No rides on Fri");
      await expect(chips(page)).toContainText("Hard group ride every Sat · 2 h");
      await expect(limits).toContainText("Not used: I like gravel");
      await expect(limits).toContainText("2 limits added.");
      await expect(field(page), "the field clears after a read").toHaveValue("");
      await expect(page.getByRole("article", { name: "Draft Plan, updated" })).toContainText(
        "Updated for your 2 limits",
      );
      expect(await storedLimits(scenario), "a chip is only a reading until Continue").toBeNull();

      await limits.getByRole("button", { name: "Remove No rides on Fri" }).click();
      await expect(chips(page).getByRole("listitem")).toHaveCount(1);
      await expect(limits).toContainText("1 limit added.");
      await limits.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      expect(await storedLimits(scenario)).toEqual({
        rules: [{ kind: "fixed-ride", day: 6, minutes: 120, effort: "hard" }],
      });
      await expect(answers(page)).toContainText("Hard group ride every Sat · 2 h");
      await expect(answers(page)).not.toContainText("No rides on Fri");
    } finally {
      await scenario.finish();
    }
  });

  test("words in the limits field are used when the athlete presses the button without Enter", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await reachLimits(scenario);
      const goOn = stepCard(page, "limits").locator('[data-usage="plan-creation.limits.continue"]');
      backend.checker.understandLimits("No rides on Fridays", {
        rules: [{ kind: "weekday-unavailable", day: 5 }],
        unmatched: [],
      });
      backend.checker.understandLimits("Away 24 to 27 January", {
        rules: [{ kind: "time-off", start: "1998-01-24", end: "1998-01-27" }],
        unmatched: [],
      });

      await field(page).fill("No rides on Fridays");
      await goOn.click();
      await expect(chips(page).or(draftCard(page)), "the press does something").toBeVisible();
      expect(
        await draftCard(page).count(),
        "the athlete sees the limit before the Draft is made",
      ).toBe(0);
      await expect(chips(page).getByRole("listitem")).toHaveText(["No rides on Fri"]);
      await expect(field(page)).toHaveValue("");

      await field(page).fill("Away 24 to 27 January");
      await goOn.click();
      await expect(
        chips(page).getByRole("listitem"),
        "words added after the first limit are read too",
      ).toHaveText(["No rides on Fri", "Away Sat 24 Jan to Tue 27 Jan"]);
      await expect(field(page)).toHaveValue("");

      await goOn.click();
      await expect(draftCard(page)).toBeVisible();
      const row = answers(page).locator('[data-parity="draft.answer.limits"]');
      await expect(row).toContainText("No rides on Fri");
      await expect(row).toContainText("Away Sat 24 Jan to Tue 27 Jan");
      expect(await storedLimits(scenario)).toEqual({
        rules: [
          { kind: "weekday-unavailable", day: 5 },
          { kind: "time-off", start: "1998-01-24", end: "1998-01-27" },
        ],
      });
    } finally {
      await scenario.finish();
    }
  });

  test("typed words that no AI can read do not disappear without a message", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, undefined, undefined, {
      wrapScript: freeCoachWithoutKey,
    });
    try {
      const { page } = scenario;
      scenario.feed.show({ freeCoach: FREE_COACH_WITHOUT_CREDITS_OR_KEY, migration: "moving" });
      scenario.feed.show({ migration: "ready" });
      await reachLimits(scenario);
      const limits = stepCard(page, "limits");
      const needsWorkingAi = limits.getByText(
        "Your coach needs a working AI to read these limits.",
      );
      await expect(limits).toBeVisible();
      await expect(needsWorkingAi, "no words wait yet").toHaveCount(0);

      await field(page).fill("Sore knee until 20 January");
      await expect(limits.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
      await expect(needsWorkingAi, "the step says why the words are not read").toBeVisible();
      await expect(limits).not.toContainText("Choose an AI below");

      await field(page).fill("");
      await expect(needsWorkingAi).toHaveCount(0);
      await limits.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
    } finally {
      await scenario.finish();
    }
  });

  test("seeds the field from each quick-add chip and reads the finished words", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await reachLimits(scenario);
      const limits = stepCard(page, "limits");
      for (const [chip, seed] of [
        ["+ Group ride", "Group ride every "],
        ["+ Max ride time", "Rides no longer than "],
        ["+ No hard efforts", "No hard efforts until "],
        ["+ Days away", "Away from "],
      ] as const) {
        await limits.getByRole("button", { name: chip, exact: true }).click();
        await expect(field(page)).toHaveValue(seed);
        await expect(field(page), "the field takes the cursor").toBeFocused();
      }
      backend.checker.understandLimits("Away from 24 to 27 January", {
        rules: [{ kind: "time-off", start: "1998-01-24", end: "1998-01-27" }],
        unmatched: [],
      });
      await field(page).pressSequentially("24 to 27 January");
      await limits.getByRole("button", { name: "Add", exact: true }).click();
      await expect(chips(page)).toContainText("Away Sat 24 Jan to Tue 27 Jan");
      await expect(limits).not.toContainText("Not used");
      await limits.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      expect(await storedLimits(scenario)).toEqual({
        rules: [{ kind: "time-off", start: "1998-01-24", end: "1998-01-27" }],
      });
    } finally {
      await scenario.finish();
    }
  });

  test("Skip with an empty field stores an explicit none", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await reachLimits(scenario);
      const limits = stepCard(page, "limits");
      await expect(limits.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
      await limits.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      expect(await storedLimits(scenario)).toEqual({ rules: [] });
      await expect(answers(page)).toContainText("None");
    } finally {
      await scenario.finish();
    }
  });

  test("shows Training Restrictions as chips with their dates, and the Draft keeps to them", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await reachLimits(scenario);
      await addLimits(
        scenario,
        "Sore knee, no hard efforts until 20 January, no riding 24 to 27 January, and rides up to 90 minutes",
        [
          { kind: "no-hard-training", end: "1998-01-20" },
          { kind: "no-training", start: "1998-01-24", end: "1998-01-27" },
          { kind: "max-duration", minutes: 90 },
        ],
      );
      const limits = stepCard(page, "limits");
      await expect(chips(page).getByRole("listitem")).toHaveText([
        "No hard efforts until Tue 20 Jan",
        "No training from Sat 24 Jan to Tue 27 Jan",
        "Rides up to 1 h 30",
      ]);
      await expect(limits).toContainText("3 limits added.");
      await expect(page.getByRole("article", { name: "Draft Plan, updated" })).toContainText(
        "Updated for your 3 limits",
      );
      await limits.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      const row = answers(page).locator('[data-parity="draft.answer.limits"]');
      for (const chip of [
        "No hard efforts until Tue 20 Jan",
        "No training from Sat 24 Jan to Tue 27 Jan",
        "Rides up to 1 h 30",
      ])
        await expect(row).toContainText(chip);

      await draftCard(page)
        .getByRole("button", { name: /^Show all \d+ weeks$/u })
        .click();
      const weeks = draftWeeks(page);
      for (const day of ["Sat 24 Jan", "Sun 25 Jan", "Tue 27 Jan"])
        await expect(weeks.getByText(day, { exact: true }), `no ride on ${day}`).toHaveCount(0);
      for (const number of [1, 2])
        await expect(
          weeks.getByRole("region", { name: `Week ${number}`, exact: true }),
          "no hard workout before Wed 21 Jan",
        ).not.toContainText("Controlled effort");
      await expect(weeks.getByText("Controlled effort").first()).toBeVisible();
      const planned = ((await scenario.backend.card())?.draft?.weeks ?? []).flatMap(
        (week) => week.workouts,
      );
      expect(
        planned.filter(
          (workout) =>
            workout.kind === "hard" && workout.date !== null && workout.date <= "1998-01-20",
        ),
        "no hard workout on or before Tue 20 Jan",
      ).toEqual([]);
      const minutes = await workoutMinutes(page);
      expect(minutes.length, "every ride's time is read").toBe(planned.length);
      expect(Math.max(...minutes), "no ride is longer than 1 h 30").toBeLessThanOrEqual(90);
    } finally {
      await scenario.finish();
    }
  });

  test("keeps the words and says so when they cannot be read, then reads them on a retry", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await reachLimits(scenario);
      const limits = stepCard(page, "limits");
      backend.checker.understandLimits("No rides on Fridays", {
        rules: [{ kind: "weekday-unavailable", day: 5 }],
        unmatched: [],
      });
      backend.checker.failures = 1;
      await field(page).fill("No rides on Fridays");
      await field(page).press("Enter");
      await expect(limits.getByRole("alert")).toHaveText(
        "Those limits could not be read. Try again in other words.",
      );
      await expect(field(page), "the words stay in the field").toHaveValue("No rides on Fridays");
      await expect(chips(page)).toHaveCount(0);
      await expect(limits.getByRole("button", { name: "Skip", exact: true })).toBeVisible();

      await limits.getByRole("button", { name: "Add", exact: true }).click();
      await expect(chips(page).getByRole("listitem")).toHaveText(["No rides on Fri"]);
      await expect(limits.getByRole("alert")).toHaveCount(0);
      await expect(field(page)).toHaveValue("");
      await expect(limits.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
    } finally {
      await scenario.finish();
    }
  });

  test("goes back to Skip once every chip is removed", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await reachLimits(scenario);
      const limits = stepCard(page, "limits");
      await addLimits(scenario, "No rides on Fridays and no hard efforts on Tuesdays", [
        { kind: "weekday-unavailable", day: 5 },
        { kind: "hard-weekday", day: 2 },
      ]);
      await expect(chips(page).getByRole("listitem")).toHaveCount(2);
      await expect(limits.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
      await expect(limits.getByRole("button", { name: "Skip", exact: true })).toHaveCount(0);

      await limits.getByRole("button", { name: "Remove No rides on Fri" }).click();
      await expect(limits).toContainText("1 limit added.");
      await limits.getByRole("button", { name: "Remove No hard efforts on Tue" }).click();
      await expect(chips(page)).toHaveCount(0);
      await expect(limits).not.toContainText("limit added");
      await expect(limits.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
      await expect(page.getByRole("article", { name: "Draft Plan, updated" })).not.toContainText(
        "Updated for your",
      );
      await limits.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      await expect(answers(page).locator('[data-parity="draft.answer.limits"]')).toContainText(
        "None",
      );
    } finally {
      await scenario.finish();
    }
  });

  test("says no workouts fit and offers no Activate until the limits change", async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page } = scenario;
      await reachLimits(scenario);
      const limits = stepCard(page, "limits");
      await addLimits(scenario, "No riding at all for now", [{ kind: "no-training" }]);
      await expect(chips(page).getByRole("listitem")).toHaveText(["No training"]);
      const noFit =
        "No workouts fit in this Plan under your limits, so edit the limits to continue.";
      await expect(page.getByRole("article", { name: "Draft Plan, updated" })).toContainText(noFit);
      await limits.getByRole("button", { name: "Continue", exact: true }).click();

      const draft = draftCard(page);
      await expect(draft.getByRole("heading", { level: 3 })).toHaveText(
        "No workouts fit this Draft",
      );
      await expect(draft).toContainText(noFit);
      await expect(draft.getByRole("button", { name: "Activate Plan" })).toHaveCount(0);
      await expect(draft.getByRole("group", { name: "Edit the Draft" })).toHaveCount(0);
      await expect(draft.getByRole("button", { name: "Discard", exact: true })).toBeEnabled();

      await answers(page)
        .locator('[data-parity="draft.answer.limits"]')
        .getByRole("button", { name: "Change", exact: true })
        .click();
      await limits.getByRole("button", { name: "Remove No training" }).click();
      await limits.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(draft.getByRole("heading", { level: 3 })).toHaveText(
        "8 weeks · General fitness",
      );
      await expect(draftChip(page, /^Starts /u)).toBeVisible();
      await expect(draft.getByRole("button", { name: "Activate Plan" })).toBeEnabled();
    } finally {
      await scenario.finish();
    }
  });

  test("names a ride-time limit under an hour in minutes", async ({ playwright }, testInfo) => {
    test.setTimeout(120_000);
    const scenario = await launchNewChatFlow(playwright, testInfo);
    try {
      const { page, backend } = scenario;
      await reachLimits(scenario);
      const limits = stepCard(page, "limits");
      backend.checker.understandLimits("Rides no longer than 45 minutes", {
        rules: [{ kind: "max-duration", minutes: 45 }],
        unmatched: [],
      });
      await limits.getByRole("button", { name: "+ Max ride time", exact: true }).click();
      await field(page).pressSequentially("45 minutes");
      await field(page).press("Enter");
      await expect(chips(page).getByRole("listitem")).toHaveText(["Rides up to 45 min"]);
      await limits.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(draftCard(page)).toBeVisible();
      await expect(answers(page)).toContainText("Rides up to 45 min");
    } finally {
      await scenario.finish();
    }
  });
});
