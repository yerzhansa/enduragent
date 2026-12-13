import { expect, test, type Locator, type Page } from "@playwright/test";
import type { LanguageTag } from "@enduragent/coach-contract";
import { describeLanguage } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { syncRaces } from "../helpers/plan-creation-sources.js";
import { draftCard, stepCard } from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow } from "../helpers/new-chat-plan-creation.js";

const WIDTH = 760;
const HEIGHT = 860;
const LIMIT = "No rides on Fridays";

type Phrasebook = Awaited<ReturnType<typeof createPhrasebook>>;

async function speak(page: Page, tag: LanguageTag): Promise<Phrasebook> {
  const english = await createPhrasebook({ tag: "en", locale: "en-US" });
  const language = describeLanguage(tag);
  const book = await createPhrasebook({ tag, locale: language.defaultLocale });
  if (tag === "en") return book;
  await page
    .getByRole("navigation", { name: english.say("sidebar.navigation") })
    .getByRole("button", { name: english.say("sidebar.views.settings"), exact: true })
    .click();
  await page.getByRole("combobox", { name: english.say("settings.language.title") }).click();
  await page.getByRole("option", { name: language.endonym, exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", tag, { timeout: 15_000 });
  return book;
}

async function misfits(region: Locator): Promise<string[]> {
  return region.evaluate((root) => {
    const problems: string[] = [];
    const describe = (element: Element) =>
      `${element.tagName.toLowerCase()} "${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 48)}"`;
    const shown = (element: Element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return box.width > 1 && box.height > 1 && style.visibility !== "hidden";
    };
    const overlap = (left: DOMRect, right: DOMRect) =>
      Math.max(0, Math.min(left.right, right.right) - Math.max(left.left, right.left)) *
      Math.max(0, Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top));
    const sideways = document.documentElement.scrollWidth - window.innerWidth;
    if (sideways > 0) problems.push(`the window scrolls sideways by ${sideways}px`);
    const card = root.getBoundingClientRect();
    if (card.left < -0.5 || card.right > window.innerWidth + 0.5) {
      problems.push(`the card runs past the window (${card.left}..${card.right})`);
    }
    const parts = [...root.querySelectorAll("*")].filter(shown);
    for (const element of parts) {
      const box = element.getBoundingClientRect();
      if (box.left < card.left - 1 || box.right > card.right + 1) {
        problems.push(`${describe(element)} sticks out of the card`);
      }
      const style = getComputedStyle(element);
      if (
        style.overflowX === "hidden" || style.overflowX === "clip"
          ? element.scrollWidth > element.clientWidth + 1 && style.textOverflow !== "ellipsis"
          : false
      ) {
        problems.push(`${describe(element)} cuts off its content`);
      }
    }
    const texts = parts.filter((element) =>
      [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
      ),
    );
    const textBox = (element: Element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect();
    };
    for (const [index, element] of texts.entries()) {
      const box = textBox(element);
      for (const other of texts.slice(index + 1)) {
        if (element.contains(other) || other.contains(element)) continue;
        if (overlap(box, textBox(other)) > 4) {
          problems.push(`${describe(element)} overlaps ${describe(other)}`);
        }
      }
    }
    const controls = parts.filter((element) =>
      element.matches(
        'button, input, textarea, select, [role="radio"], [role="checkbox"], [role="switch"]',
      ),
    );
    for (const [index, element] of controls.entries()) {
      for (const other of controls.slice(index + 1)) {
        if (element.contains(other) || other.contains(element)) continue;
        if (overlap(element.getBoundingClientRect(), other.getBoundingClientRect()) > 4) {
          problems.push(`${describe(element)} overlaps ${describe(other)}`);
        }
      }
    }
    return problems;
  });
}

async function expectFits(region: Locator, state: string): Promise<void> {
  await expect(region).toBeVisible();
  expect(await misfits(region), `${state} fits a ${WIDTH} px window`).toEqual([]);
}

async function expectReachable(control: Locator, state: string): Promise<void> {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeVisible();
  const cover = await control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight)
      return "outside the window";
    const top = document.elementFromPoint(x, y);
    if (top !== null && (top === element || element.contains(top))) return null;
    const label = top?.closest("[data-parity]")?.getAttribute("data-parity") ?? "";
    return `${top?.tagName.toLowerCase() ?? "nothing"} ${label} "${(top?.textContent ?? "").trim().slice(0, 40)}"`;
  });
  expect(cover, `${state} is not covered by the composer or anything else`).toBeNull();
}

async function snap(page: Page, name: string): Promise<void> {
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path });
  await test.info().attach(name, { path, contentType: "image/png" });
}

for (const tag of ["en", "pl"] as const) {
  test(`fits every Plan creation step in a ${WIDTH} px window, in ${tag}`, async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(240_000);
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
      await scenario.fixture.setViewport(WIDTH, HEIGHT);
      expect(await page.evaluate(() => window.innerWidth)).toBe(WIDTH);
      const say = (await speak(page, tag)).say;
      await page
        .getByRole("navigation", { name: say("sidebar.navigation") })
        .getByRole("button", { name: say("sidebar.views.calendar"), exact: true })
        .click();
      await page
        .getByRole("button", { name: say("plan.calendar.noPlan.start"), exact: true })
        .click();

      const goal = stepCard(page, "goal");
      await expect(
        goal.getByRole("heading", { name: say("coachChat.planCreation.goal.title") }),
      ).toBeVisible();
      await expectFits(goal, "the Goal step");
      await snap(page, `goal-${tag}`);
      await goal.getByRole("radio", { name: say("coachChat.planCreation.goal.another") }).click();
      await goal.getByLabel(say("coachChat.planCreation.goal.eventName")).fill("Hill Climb");
      await goal.getByLabel(say("coachChat.planCreation.goal.eventDate")).fill("1998-04-19");
      await expectFits(goal, "the Goal step with Another event open");
      await expectReachable(
        goal.getByRole("button", { name: say("coachChat.planCreation.goal.useEvent") }),
        "Use this event",
      );

      await backend.seedUsualWeekHistory();
      await goal
        .getByRole("radiogroup", { name: say("coachChat.planCreation.goal.races") })
        .getByRole("radio", { name: /Valley Gran Fondo/u })
        .click();
      const week = stepCard(page, "week");
      await expect(week.locator('[data-parity="week.bars"]')).toBeVisible();
      await expectFits(week, "the Week step with intervals.icu history");
      const columns = await week
        .locator('[data-parity="week.bars"] > div')
        .evaluateAll((elements) =>
          elements.map((column) => {
            const label = column.firstElementChild;
            if (label === null) return { label: "", fits: false };
            const inner = label.getBoundingClientRect();
            const outer = column.getBoundingClientRect();
            return {
              label: label.textContent ?? "",
              fits: inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5,
            };
          }),
        );
      expect(columns.length).toBeGreaterThan(0);
      expect(
        columns.filter((column) => !column.fits),
        "every week's hours fit above its bar",
      ).toEqual([]);
      await snap(page, `week-${tag}`);
      await expectReachable(
        week.getByRole("button", {
          name: say("coachChat.planCreation.week.looksRight"),
          exact: true,
        }),
        "Looks right",
      );
      await week
        .getByRole("button", { name: say("coachChat.planCreation.week.looksRight"), exact: true })
        .click();

      const limits = stepCard(page, "limits");
      backend.checker.understandLimits(LIMIT, {
        rules: [{ kind: "weekday-unavailable", day: 5 }],
        unmatched: [],
      });
      const field = limits.getByLabel(say("coachChat.planCreation.limits.field"));
      await field.fill(LIMIT);
      await field.press("Enter");
      await expect(limits.getByRole("listitem")).toHaveCount(1);
      await expectFits(limits, "the Limits step with one limit");
      await snap(page, `limits-${tag}`);
      const next = limits.getByRole("button", {
        name: say("coachChat.planCreation.continue"),
        exact: true,
      });
      await expectReachable(next, "Continue on the Limits step");
      await next.click();

      const draft = draftCard(page);
      await expect(
        draft.getByRole("group", { name: say("coachChat.planCreation.chip.group") }),
      ).toBeVisible();
      await expectFits(draft, "the Draft");
      await snap(page, `draft-${tag}`);
      await draft
        .getByRole("group", { name: say("coachChat.planCreation.chip.group") })
        .getByRole("button")
        .first()
        .click();
      const popover = page.getByRole("dialog");
      await expectFits(popover, "the Start popover");
      await snap(page, `draft-start-${tag}`);
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);

      const activatePlan = draft.getByRole("button", {
        name: say("coachChat.planCreation.activate"),
        exact: true,
      });
      await expectReachable(activatePlan, "Activate Plan");
      await activatePlan.click();
      await expectFits(page.getByRole("dialog"), "the Activate dialog");
      await snap(page, `activate-${tag}`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expectReachable(
        page.getByRole("textbox", { name: say("coachChat.composer.label") }),
        "the composer",
      );
    } finally {
      await scenario.finish();
    }
  });
}

for (const tag of ["en", "pl"] as const) {
  test(`fits the race list, flexible week, Limits states, empty Draft and FTP alert in a ${WIDTH} px window, in ${tag}`, async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(240_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
      syncRaces(backend, [
        {
          id: 51,
          name: "Valley Gran Fondo",
          start_date_local: "1998-04-19T08:00:00",
          category: "RACE_A",
        },
        {
          id: 52,
          name: "Spring Classic",
          start_date_local: "1998-03-01T09:00:00",
          category: "RACE_B",
        },
        {
          id: 53,
          name: "Winter Crit",
          start_date_local: "1998-02-01T10:00:00",
          category: "RACE_C",
        },
      ]);
    });
    try {
      const { page, backend } = scenario;
      await scenario.fixture.setViewport(WIDTH, HEIGHT);
      expect(await page.evaluate(() => window.innerWidth)).toBe(WIDTH);
      const say = (await speak(page, tag)).say;
      await page
        .getByRole("navigation", { name: say("sidebar.navigation") })
        .getByRole("button", { name: say("sidebar.views.calendar"), exact: true })
        .click();
      await page
        .getByRole("button", { name: say("plan.calendar.noPlan.start"), exact: true })
        .click();

      const goal = stepCard(page, "goal");
      await expect(goal.locator('[data-parity="goal.race"]')).toHaveCount(3);
      await expectFits(goal, "the Goal step with an A, a B and a C race");
      await snap(page, `goal-races-${tag}`);
      await backend.seedUsualWeekHistory();
      await goal
        .getByRole("button", {
          name: new RegExp(`^${say("coachChat.planCreation.focus.general")}`, "u"),
        })
        .click();

      const week = stepCard(page, "week");
      const flexible = week.getByRole("checkbox", {
        name: say("coachChat.planCreation.week.flexible"),
      });
      await flexible.check();
      await expect(week.locator('[data-parity="week.days"]')).toHaveCount(0);
      await expectFits(week, "the Week step set to flexible");
      await snap(page, `week-flexible-${tag}`);
      await flexible.uncheck();
      await week
        .getByRole("button", { name: say("coachChat.planCreation.week.looksRight"), exact: true })
        .click();

      const limits = stepCard(page, "limits");
      const field = limits.getByLabel(say("coachChat.planCreation.limits.field"));
      backend.checker.understandLimits("No riding at all for now", {
        rules: [{ kind: "no-training" }],
        unmatched: [],
      });
      backend.checker.failures = 1;
      await field.fill("No riding at all for now");
      await field.press("Enter");
      await expect(limits.getByRole("alert")).toBeVisible();
      await expectFits(limits, "the Limits step with a read failure");
      await snap(page, `limits-read-failed-${tag}`);
      await limits
        .getByRole("button", { name: say("coachChat.planCreation.limits.add"), exact: true })
        .click();
      await expect(limits.getByRole("listitem")).toHaveCount(1);
      const summary = page.locator('[data-parity="limits.draft-summary"]');
      await expect(summary).toContainText(
        say("coachChat.planCreation.feedback.workoutsUnavailable"),
      );
      await expectFits(summary, "the Limits summary with no workouts");
      await limits
        .getByRole("button", { name: say("coachChat.planCreation.continue"), exact: true })
        .click();

      const draft = draftCard(page);
      await expect(draft.getByRole("heading", { level: 3 })).toHaveText(
        say("coachChat.planCreation.draft.noWorkoutsTitle"),
      );
      await expectFits(draft, "a Draft with no workouts");
      await snap(page, `draft-no-workouts-${tag}`);

      await page
        .locator('[data-parity="draft.answer.limits"]')
        .getByRole("button", { name: say("coachChat.planCreation.rows.change"), exact: true })
        .click();
      await limits.locator('[data-parity="limits.chip"]').getByRole("button").click();
      const restrictions =
        "Sore knee, no hard efforts until 20 January, no riding 24 to 27 January, and rides up to 90 minutes";
      backend.checker.understandLimits(restrictions, {
        rules: [
          { kind: "no-hard-training", end: "1998-01-20" },
          { kind: "no-training", start: "1998-01-24", end: "1998-01-27" },
          { kind: "max-duration", minutes: 90 },
        ],
        unmatched: [],
      });
      await field.fill(restrictions);
      await field.press("Enter");
      await expect(limits.getByRole("listitem")).toHaveCount(3);
      await expectFits(limits, "the Limits step with three Training Restrictions");
      await snap(page, `limits-restrictions-${tag}`);
      await limits
        .getByRole("button", { name: say("coachChat.planCreation.continue"), exact: true })
        .click();

      await expect(
        draft.getByRole("group", { name: say("coachChat.planCreation.chip.group") }),
      ).toBeVisible();
      await draft.locator('[data-parity="draft.chip.ftp"]').click();
      const popover = page.getByRole("dialog");
      await popover
        .getByRole("radio", { name: say("coachChat.planCreation.chip.ftpTyped") })
        .click();
      const watts = popover.getByRole("textbox", {
        name: say("coachChat.planCreation.chip.ftpWatts"),
      });
      await watts.fill("40");
      await watts.press("Enter");
      await expect(popover.getByRole("alert")).toBeVisible();
      await expectFits(popover, "the FTP popover with its alert");
      await snap(page, `draft-ftp-alert-${tag}`);
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);

      await draft
        .getByRole("button", {
          name: say("coachChat.planCreation.weeks.showAll", { count: 8, weeks: "8" }),
        })
        .click();
      await expect(draft.locator('[data-parity="draft.week"]')).toHaveCount(8);
      await expectFits(draft, "the Draft with every week shown");
      await snap(page, `draft-all-weeks-${tag}`);
    } finally {
      await scenario.finish();
    }
  });
}
