import { expect, test, type Locator, type Page } from "@playwright/test";
import type { LanguageTag } from "@enduragent/coach-contract";
import { describeLanguage } from "@enduragent/i18n";
import { createPhrasebook } from "@enduragent/i18n/messages";
import { draftCard, launchFlow, stepCard } from "../helpers/plan-creation-flow.js";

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
    const scenario = await launchFlow(playwright, testInfo, async (backend) => {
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
        .getByRole("button", { name: say("sidebar.views.chat"), exact: true })
        .click();
      await page.locator("#message").fill("/plan");
      await page.locator("#message").press("Enter");

      const goal = stepCard(page, "goal");
      await expect(
        goal.getByRole("heading", { name: say("chat.planCreation.goal.title") }),
      ).toBeVisible();
      await expectFits(goal, "the Goal step");
      await snap(page, `goal-${tag}`);
      await goal.getByRole("radio", { name: say("chat.planCreation.goal.another") }).click();
      await goal.getByLabel(say("chat.planCreation.goal.eventName")).fill("Hill Climb");
      await goal.getByLabel(say("chat.planCreation.goal.eventDate")).fill("1998-04-19");
      await expectFits(goal, "the Goal step with Another event open");
      await expectReachable(
        goal.getByRole("button", { name: say("chat.planCreation.goal.useEvent") }),
        "Use this event",
      );

      await backend.seedUsualWeekHistory();
      await goal
        .getByRole("radiogroup", { name: say("chat.planCreation.goal.races") })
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
        week.getByRole("button", { name: say("chat.planCreation.week.looksRight"), exact: true }),
        "Looks right",
      );
      await week
        .getByRole("button", { name: say("chat.planCreation.week.looksRight"), exact: true })
        .click();

      const limits = stepCard(page, "limits");
      backend.checker.understandLimits(LIMIT, {
        rules: [{ kind: "weekday-unavailable", day: 5 }],
        unmatched: [],
      });
      const field = limits.getByLabel(say("chat.planCreation.limits.field"));
      await field.fill(LIMIT);
      await field.press("Enter");
      await expect(limits.getByRole("listitem")).toHaveCount(1);
      await expectFits(limits, "the Limits step with one limit");
      await snap(page, `limits-${tag}`);
      const next = limits.getByRole("button", {
        name: say("chat.planCreation.continue"),
        exact: true,
      });
      await expectReachable(next, "Continue on the Limits step");
      await next.click();

      const draft = draftCard(page);
      await expect(
        draft.getByRole("group", { name: say("chat.planCreation.chip.group") }),
      ).toBeVisible();
      await expectFits(draft, "the Draft");
      await snap(page, `draft-${tag}`);
      await draft
        .getByRole("group", { name: say("chat.planCreation.chip.group") })
        .getByRole("button")
        .first()
        .click();
      const popover = page.getByRole("dialog");
      await expectFits(popover, "the Start popover");
      await snap(page, `draft-start-${tag}`);
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);

      const activatePlan = draft.getByRole("button", {
        name: say("chat.planCreation.activate"),
        exact: true,
      });
      await expectReachable(activatePlan, "Activate Plan");
      await activatePlan.click();
      await expectFits(page.getByRole("dialog"), "the Activate dialog");
      await snap(page, `activate-${tag}`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expectReachable(page.locator("#message"), "the composer");
    } finally {
      await scenario.finish();
    }
  });
}
