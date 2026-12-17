import { expect, type Locator, type Page } from "@playwright/test";
import { seedActivePlan, type PlanRide } from "../helpers/custom-workouts-app.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";
import {
  AS_WRITTEN,
  complete,
  deferred,
  FOUR_BY_TEN,
  FOUR_BY_TEN_ASK,
  fourByTen,
  preparing,
  scripted,
  signInToIntervals,
  today,
  WorkoutCalendarFake,
  workoutCard,
  type ScriptStep,
} from "../helpers/workout-calendar-fake.js";

let calendar: WorkoutCalendarFake;
let script: ScriptStep[] = [];
let ride: PlanRide;

const THREE_BY_TEN = "3 × 10 min at 120 W";

const test = realCoachAppTest({
  timezone: "UTC",
  reply: (body) => scripted(script)(body),
  prepareHome: async (home) => {
    calendar = new WorkoutCalendarFake();
    await calendar.prepare(home);
    ride = await seedActivePlan(home, today());
  },
  launch: () => calendar.launch(),
});

test.afterEach(async () => {
  script = [];
  await calendar.stop();
});

interface Lost {
  readonly why: string;
  readonly at: string;
}

async function watchFocusNeverLost(page: Page): Promise<() => Promise<readonly Lost[]>> {
  await page.evaluate(() => {
    const lost: { why: string; at: string }[] = [];
    const describe = (element: Element | null) =>
      element === null
        ? "null"
        : `${element.tagName.toLowerCase()} ${(element.textContent ?? "").trim().slice(0, 40)}`;
    const check = (why: string) => {
      const active = document.activeElement;
      const gone =
        !(active instanceof HTMLElement) ||
        active === document.body ||
        !active.isConnected ||
        !active.checkVisibility();
      if (gone) lost.push({ why, at: describe(active) });
    };
    const observer = new MutationObserver(() => queueMicrotask(() => check("mutation")));
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    const onFocusOut = () => queueMicrotask(() => check("focusout"));
    document.addEventListener("focusout", onFocusOut, true);
    let watching = true;
    const frame = () => {
      if (!watching) return;
      check("frame");
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    Object.assign(window, {
      stopFocusWatch: () => {
        watching = false;
        observer.disconnect();
        document.removeEventListener("focusout", onFocusOut, true);
        return lost;
      },
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { stopFocusWatch(): Lost[] }).stopFocusWatch());
}

async function pressWithKeyboard(page: Page, control: Locator): Promise<void> {
  await control.focus();
  await page.keyboard.press("Enter");
}

async function pressWatched(page: Page, control: Locator): Promise<() => Promise<readonly Lost[]>> {
  await control.focus();
  const stop = await watchFocusNeverLost(page);
  await page.keyboard.press("Enter");
  return stop;
}

const focused = (page: Page) => page.locator(":focus");

async function ringOnFocus(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return "no focus";
    const style = getComputedStyle(active);
    const outline = style.outlineStyle === "none" || style.outlineWidth === "0px";
    return outline && style.boxShadow === "none" ? "none" : `${style.outline} | ${style.boxShadow}`;
  });
}

async function cardOnDay(page: Page, date: string): Promise<Locator> {
  await signInToIntervals(page, calendar);
  script = preparing(complete(fourByTen(4, date)), AS_WRITTEN);
  await newChatPage(page).say(FOUR_BY_TEN_ASK);
  const card = workoutCard(page);
  await expect(
    card.getByRole("button", { name: /Send to intervals.icu|Replace and send/u }),
  ).toBeVisible();
  return card;
}

function dayAfter(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

async function sendLands(page: Page, card: Locator, send: string): Promise<void> {
  const stop = await pressWatched(page, card.getByRole("button", { name: send }));
  await expect(focused(page)).toHaveAttribute("data-workout-line", /^card:workout:/u);
  await expect(focused(page)).toContainText(`Sent ${FOUR_BY_TEN}`);
  expect(await stop(), "focus never drops to <body>").toEqual([]);
  expect(await ringOnFocus(page), "the Sent line takes focus without a ring").toBe("none");
}

test("keyboard focus: Enter on Send alongside keeps focus from the press to the Sent line", async ({
  app,
}) => {
  await app.onboard();
  const card = await cardOnDay(app.page, ride.date);
  await sendLands(app.page, card, "Send to intervals.icu");
});

test("keyboard focus: Enter on Replace and send keeps focus from the press to the Sent line", async ({
  app,
}) => {
  await app.onboard();
  const card = await cardOnDay(app.page, ride.date);
  await card.getByRole("radio", { name: /^Replace /u }).check();
  await sendLands(app.page, card, "Replace and send");
});

test("keyboard focus: Enter on Send on a day with no Plan ride keeps focus to the Sent line", async ({
  app,
}) => {
  await app.onboard();
  const card = await cardOnDay(app.page, dayAfter(ride.date, 1));
  await expect(card.getByRole("radiogroup")).toHaveCount(0);
  await sendLands(app.page, card, "Send to intervals.icu");
});

test("keyboard focus: a refused Replace moves focus to the line that says why", async ({ app }) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnDay(page, ride.date);
  await card.getByRole("radio", { name: /^Replace /u }).check();
  calendar.nextWrites("refuse");
  const stop = await pressWatched(page, card.getByRole("button", { name: "Replace and send" }));
  await expect(focused(page)).toHaveText(
    `intervals.icu refused this day, so ${ride.name} stays in your Plan.`,
  );
  await expect(focused(page)).toHaveAttribute("data-outcome", "");
  expect(await stop(), "focus never drops to <body>").toEqual([]);
});

test("keyboard focus: a send that loses its answer moves focus to the line that says so", async ({
  app,
}) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnDay(page, dayAfter(ride.date, 1));
  calendar.nextWrites("lose-the-answer", "lose-the-answer", "lose-the-answer");
  const stop = await pressWatched(
    page,
    card.getByRole("button", { name: "Send to intervals.icu" }),
  );
  await expect(focused(page)).toHaveAttribute("data-outcome", "", { timeout: 30_000 });
  expect(await stop(), "focus never drops to <body>").toEqual([]);
});

test("keyboard focus: the first Open Calendar keeps focus through a slow custom read to the sheet heading", async ({
  app,
}) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnDay(page, ride.date);
  await pressWithKeyboard(page, card.getByRole("button", { name: "Send to intervals.icu" }));
  const log = page.getByRole("log");
  await expect(log).toContainText(`Sent ${FOUR_BY_TEN} (`);
  const read = deferred();
  const held = calendar.holdNextList(read.promise);
  const stop = await pressWatched(page, log.getByRole("button", { name: "Open Calendar" }));
  try {
    await held.reached;
    await expect(page.locator("[data-calendar-grid]")).toBeVisible();
    await expect(page.locator("[data-approve-sheet]")).toBeVisible();
    await expect(focused(page), "the Approve panel does not take focus").toHaveText("Calendar");
    expect(await ringOnFocus(page), "the Calendar takes focus without a ring").toBe("none");
  } finally {
    read.resolve();
  }
  const sheet = page.getByRole("dialog", { name: FOUR_BY_TEN });
  await expect(sheet.getByRole("heading", { name: FOUR_BY_TEN })).toBeFocused();
  expect(await stop(), "focus never drops to <body>").toEqual([]);
});

test("keyboard focus: a Calendar tile the athlete Tabs to during a slow custom read keeps focus", async ({
  app,
}) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnDay(page, ride.date);
  await pressWithKeyboard(page, card.getByRole("button", { name: "Send to intervals.icu" }));
  const log = page.getByRole("log");
  await expect(log).toContainText(`Sent ${FOUR_BY_TEN} (`);
  const read = deferred();
  const held = calendar.holdNextList(read.promise);
  try {
    await pressWithKeyboard(page, log.getByRole("button", { name: "Open Calendar" }));
    await held.reached;
    await expect(focused(page)).toHaveText("Calendar");
    const grid = page.locator("[data-calendar-grid]");
    for (let presses = 0; presses < 40; presses += 1) {
      await page.keyboard.press("Tab");
      const onTile = await page.evaluate(() => {
        const active = document.activeElement;
        const grid = document.querySelector("[data-calendar-grid]");
        return active !== grid && grid?.contains(active) === true && active?.tagName === "BUTTON";
      });
      if (onTile) break;
    }
    await page.evaluate(() => document.activeElement?.setAttribute("data-athlete-moved-here", ""));
    await expect(grid.locator(":focus")).toHaveCount(1);
  } finally {
    read.resolve();
  }
  await expect(page.getByRole("dialog", { name: FOUR_BY_TEN })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(focused(page), "focus stays on the tile the athlete moved to").toHaveAttribute(
    "data-athlete-moved-here",
    "",
  );
});

test("keyboard focus: Open Calendar for another workout while a Remove runs lands on the Calendar heading", async ({
  app,
}) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnDay(page, ride.date);
  await pressWithKeyboard(page, card.getByRole("button", { name: "Send to intervals.icu" }));
  const log = page.getByRole("log");
  await expect(log).toContainText(`Sent ${FOUR_BY_TEN} (`);
  await pressWithKeyboard(page, log.getByRole("button", { name: "Open Calendar" }));
  const sheet = page.getByRole("dialog", { name: FOUR_BY_TEN });
  await expect(sheet).toBeVisible();
  calendar.nextWrites("hold-then-fail");
  await sheet.getByRole("button", { name: "Remove…" }).click();
  await sheet.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(sheet.locator("[data-custom-remove]")).toHaveAttribute(
    "data-custom-remove",
    "removing",
  );
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Coach", exact: true })
    .click();
  script = preparing(complete(fourByTen(3, dayAfter(ride.date, 35))), AS_WRITTEN);
  await newChatPage(page).say(FOUR_BY_TEN_ASK);
  await pressWithKeyboard(
    page,
    workoutCard(page).last().getByRole("button", { name: "Send to intervals.icu" }),
  );
  await expect(log).toContainText(`Sent ${THREE_BY_TEN} (`);
  const stop = await pressWatched(page, log.getByRole("button", { name: "Open Calendar" }).last());
  const far = page.locator("[data-custom-event-id]", { hasText: THREE_BY_TEN });
  await expect(far, "the requested workout's tile is marked").toHaveAttribute(
    "data-highlighted",
    "",
  );
  await expect(focused(page)).toHaveText("Calendar");
  await expect(sheet.locator("[data-custom-remove]")).toHaveAttribute(
    "data-custom-remove",
    "removing",
  );
  expect(await stop(), "focus never drops to <body>").toEqual([]);
  await page.keyboard.press("Tab");
  await expect(focused(page), "Tab leaves the Calendar heading").not.toHaveText("Calendar");
  calendar.deliverHeld();
  await expect(sheet.locator("[data-custom-remove]")).toHaveAttribute(
    "data-custom-remove",
    "failed",
  );
});

test("keyboard focus: a sidebar item the athlete moved to keeps focus when a Remove ends and the Approve panel returns", async ({
  app,
}) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnDay(page, ride.date);
  await pressWithKeyboard(page, card.getByRole("button", { name: "Send to intervals.icu" }));
  const log = page.getByRole("log");
  await expect(log).toContainText(`Sent ${FOUR_BY_TEN} (`);
  await pressWithKeyboard(page, log.getByRole("button", { name: "Open Calendar" }));
  const sheet = page.getByRole("dialog", { name: FOUR_BY_TEN });
  await expect(sheet).toBeVisible();
  await expect(
    page.locator("[data-approve-sheet]"),
    "the custom sheet takes the panel's place",
  ).toHaveCount(0);
  calendar.nextWrites("hold");
  const before = calendar.writes.length;
  await sheet.getByRole("button", { name: "Remove…" }).click();
  await sheet.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(sheet.locator("[data-custom-remove]")).toHaveAttribute(
    "data-custom-remove",
    "removing",
  );
  const sidebar = page.getByRole("navigation", { name: "Main navigation" });
  for (let presses = 0; presses < 60; presses += 1) {
    await page.keyboard.press("Shift+Tab");
    if ((await sidebar.locator(":focus").count()) === 1) break;
  }
  await expect(sidebar.locator(":focus")).toHaveCount(1);
  await page.evaluate(() => document.activeElement?.setAttribute("data-athlete-moved-here", ""));
  const stop = await watchFocusNeverLost(page);
  await expect.poll(() => calendar.writes.at(-1)?.method).toBe("DELETE");
  expect(calendar.writes.length).toBeGreaterThan(before);
  calendar.deliverHeld();
  await expect(sheet).toBeHidden();
  await expect(page.locator("[data-approve-sheet]")).toBeVisible();
  await page.waitForTimeout(300);
  await expect(focused(page), "focus stays on the sidebar item").toHaveAttribute(
    "data-athlete-moved-here",
    "",
  );
  expect(await stop(), "focus never drops to <body>").toEqual([]);
});

test("keyboard focus: Tab to the text box while a send runs keeps focus there", async ({ app }) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnDay(page, ride.date);
  calendar.nextWrites("hold");
  await pressWithKeyboard(page, card.getByRole("button", { name: "Send to intervals.icu" }));
  await expect(card.getByRole("button", { name: /Sending/u })).toBeVisible();
  const box = page.getByRole("textbox", { name: "Message your coach" });
  for (let presses = 0; presses < 8; presses += 1) {
    if (await box.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(box).toBeFocused();
  await expect.poll(() => calendar.writes.length).toBeGreaterThan(0);
  calendar.deliverHeld();
  await expect(page.getByRole("log")).toContainText(`Sent ${FOUR_BY_TEN} (`);
  await page.waitForTimeout(500);
  await expect(box, "the Sent line does not take focus from the text box").toBeFocused();
});

test("keyboard focus: Dismiss on a refused Replace moves focus to the line that replaces the card", async ({
  app,
}) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnDay(page, ride.date);
  await card.getByRole("radio", { name: /^Replace /u }).check();
  calendar.nextWrites("refuse");
  await pressWithKeyboard(page, card.getByRole("button", { name: "Replace and send" }));
  await expect(focused(page)).toHaveAttribute("data-outcome", "");
  const stop = await pressWatched(page, card.getByRole("button", { name: "Dismiss" }));
  await expect(focused(page)).toHaveAttribute("data-workout-line", /^card:workout:/u);
  expect(await stop(), "focus never drops to <body>").toEqual([]);
});

test("keyboard focus: a mouse press adds no ring on the way to the Sent line and the sheet", async ({
  app,
}) => {
  await app.onboard();
  const page = app.page;
  const card = await cardOnDay(page, ride.date);
  const send = card.getByRole("button", { name: "Send to intervals.icu" });
  await send.click();
  expect(await ringOnFocus(page), "the busy button shows no ring after a click").toBe("none");
  const log = page.getByRole("log");
  await expect(focused(page)).toHaveAttribute("data-workout-line", /^card:workout:/u);
  expect(await ringOnFocus(page)).toBe("none");
  await log.getByRole("button", { name: "Open Calendar" }).click();
  const sheet = page.getByRole("dialog", { name: FOUR_BY_TEN });
  await expect(sheet.getByRole("heading", { name: FOUR_BY_TEN })).toBeFocused();
  expect(await ringOnFocus(page)).toBe("none");
});

test("keyboard focus: the Calendar grid reads as a table of rows in the accessibility tree", async ({
  app,
}) => {
  await app.onboard();
  const page = app.page;
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Calendar", exact: true })
    .click();
  await expect(page.locator(`[data-workout-id="${ride.id}"]`)).toBeVisible();
  const table = page.getByRole("table", { name: "Calendar" });
  const rows = table.getByRole("row");
  await expect(rows.first().getByRole("columnheader")).toHaveCount(8);
  const weeks = await rows.count();
  expect(weeks).toBeGreaterThan(1);
  for (let index = 1; index < weeks; index += 1) {
    await expect(rows.nth(index).getByRole("rowheader")).toHaveCount(1);
    await expect(rows.nth(index).getByRole("cell")).toHaveCount(7);
  }
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as { nodes: AxNode[] };
  await cdp.detach();
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const role = (node: AxNode | undefined) => String(node?.role?.value ?? "");
  const shown = (node: AxNode): AxNode[] =>
    (node.childIds ?? []).flatMap((id) => {
      const child = byId.get(id);
      if (child === undefined) return [];
      return child.ignored === true || role(child) === "generic" ? shown(child) : [child];
    });
  const grid = nodes.find((node) => role(node) === "table" && node.name?.value === "Calendar");
  if (grid === undefined) throw new Error("Chromium shows no Calendar table");
  const owned = shown(grid);
  expect(new Set(owned.map(role)), "Chromium's table owns only rows").toEqual(new Set(["row"]));
  const [header, ...body] = owned;
  expect(shown(header as AxNode).map(role)).toEqual(Array(8).fill("columnheader"));
  for (const row of body) {
    expect(shown(row).map(role)).toEqual(["rowheader", ...Array(7).fill("cell")]);
  }
});

interface AxNode {
  readonly nodeId: string;
  readonly ignored?: boolean;
  readonly role?: { readonly value?: unknown };
  readonly name?: { readonly value?: unknown };
  readonly childIds?: readonly string[];
}
