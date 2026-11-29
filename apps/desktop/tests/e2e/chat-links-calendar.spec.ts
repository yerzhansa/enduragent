import { expect, test, type Locator } from "@playwright/test";
import type { ActivePlanReadModel } from "@enduragent/coach-contract";
import { close, launch, snap, type Playwright, type Scenario } from "../helpers/calendar-app.js";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const TODAY = "1998-01-05";
const FTP = 250;

interface ChatScenario {
  readonly scenario: Scenario;
  readonly plan: ActivePlanReadModel;
}

type CoachReply = Parameters<PlanCreationBackend["replyNext"]>[0];

interface StepCell {
  readonly text: string;
  readonly width: number;
  readonly font: string;
}

async function launchChat(
  playwright: Playwright,
  prepare?: (backend: PlanCreationBackend) => void,
): Promise<ChatScenario> {
  let plan: ActivePlanReadModel | null = null;
  const scenario = await launch(playwright, async (backend) => {
    const seed = await backend.seedActiveTraining();
    if (seed.planId === null) throw new TypeError("The Chat Plan was not activated");
    await backend.calendarIdle();
    backend.icuFtp.settings = {
      id: 77,
      ftp: FTP,
      indoorFtp: null,
      updated: "1998-01-02T08:00:00.000+00:00",
    };
    await backend.syncFtp();
    const read = await backend.planningReadModel();
    if (read.status !== "ready" || read.plan.currentWeek === null) {
      throw new TypeError("The Chat Plan has no current week");
    }
    plan = read.plan;
    prepare?.(backend);
    return TODAY;
  });
  if (plan === null) throw new TypeError("The Chat Plan was not read");
  await expect(scenario.page.locator(".chat-surface")).toBeVisible();
  return { scenario, plan };
}

function calendarDate(dateKey: number): string {
  const text = String(dateKey);
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}T00:00:00Z`));
}

function firstWorkout(plan: ActivePlanReadModel) {
  const workout = plan.workouts[0];
  if (workout === undefined) throw new TypeError("The current week has no workout");
  return workout;
}

async function ask(scenario: Scenario, question: string, reply: CoachReply): Promise<void> {
  scenario.backend.replyNext(reply);
  const composer = scenario.page.getByRole("combobox", { name: "Message your coach" });
  await composer.fill(question);
  await scenario.page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(scenario.page.getByText(reply.text, { exact: true })).toBeVisible();
}

async function askAboutWorkout(scenario: Scenario, plan: ActivePlanReadModel): Promise<Locator> {
  const workout = firstWorkout(plan);
  await ask(scenario, "Tell me about this workout.", {
    text: "Here is that workout.",
    planReference: { kind: "workout_detail", planId: plan.id, workoutId: workout.id },
  });
  return chatCard(scenario, workout.name);
}

async function askAboutWeek(scenario: Scenario, plan: ActivePlanReadModel): Promise<Locator> {
  const week = plan.currentWeek ?? 1;
  await ask(scenario, "What is on this week?", {
    text: "Here is this Training Week.",
    planReference: { kind: "current_week", planId: plan.id, weekNumber: week },
  });
  return chatCard(scenario, `Week ${week} of ${plan.totalWeeks}`);
}

async function stepRows(steps: Locator): Promise<readonly (readonly StepCell[])[]> {
  return steps.evaluate((list) =>
    Array.from(list.querySelectorAll(":scope > li"), (row) =>
      Array.from(row.children, (cell) => {
        const style = getComputedStyle(cell);
        const text = document.createRange();
        text.selectNodeContents(cell);
        return {
          text: cell.textContent ?? "",
          width: Math.round(text.getBoundingClientRect().width * 10) / 10,
          font: [
            style.fontSize,
            style.fontWeight,
            style.fontVariantNumeric,
            style.fontFeatureSettings,
            style.letterSpacing,
            style.overflowWrap,
          ].join(" "),
        };
      }),
    ),
  );
}

async function stepText(steps: Locator): Promise<{
  readonly brokenWords: readonly string[];
  readonly overlaps: readonly string[];
}> {
  return steps.evaluate((list) => {
    const boxes = (range: Range) =>
      Array.from(range.getClientRects()).filter((box) => box.width > 0 && box.height > 0);
    const brokenWords: string[] = [];
    const overlaps: string[] = [];
    for (const row of Array.from(list.querySelectorAll(":scope > li"))) {
      const cells = Array.from(row.children, (cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          for (const word of (node.textContent ?? "").matchAll(/\S+/gu)) {
            const span = document.createRange();
            span.setStart(node, word.index);
            span.setEnd(node, word.index + word[0].length);
            if (new Set(boxes(span).map((box) => Math.round(box.top))).size > 1) {
              brokenWords.push(word[0]);
            }
          }
        }
        return { text: cell.textContent ?? "", boxes: boxes(range) };
      });
      cells.forEach((cell, index) => {
        for (const other of cells.slice(index + 1)) {
          const hit = cell.boxes.some((box) =>
            other.boxes.some(
              (next) =>
                box.left < next.right - 0.5 &&
                next.left < box.right - 0.5 &&
                box.top < next.bottom - 0.5 &&
                next.top < box.bottom - 0.5,
            ),
          );
          if (hit) overlaps.push(`${cell.text} / ${other.text}`);
        }
      });
    }
    return { brokenWords, overlaps };
  });
}

async function rowTracks(card: Locator): Promise<readonly (readonly string[])[]> {
  return card.evaluate((node) =>
    Array.from(node.querySelectorAll("[role=row]"), (row) =>
      getComputedStyle(row).gridTemplateColumns.split(" "),
    ),
  );
}

async function sidebar(scenario: Scenario, name: string): Promise<void> {
  await scenario.page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true })
    .click();
}

async function expectCalendarOnThisWeek(scenario: Scenario): Promise<void> {
  const page = scenario.page;
  await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await expect(page.getByRole("cell").filter({ hasText: "5 · Today" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Plan library", exact: true })).toHaveCount(0);
}

function chatCard(scenario: Scenario, title: string): Locator {
  return scenario.page.locator(".chat-surface").getByRole("region", { name: title, exact: true });
}

test.describe("Chat opens the Calendar where the old Plan page used to open", () => {
  test("the Chat header's Open Calendar opens the Calendar on this week", async ({
    playwright,
  }) => {
    const { scenario } = await launchChat(playwright);
    try {
      const page = scenario.page;
      const header = page.locator(".chat-surface > header");
      const open = header.getByRole("button", { name: "Open Calendar", exact: true });
      await expect(open, "the Chat header offers Open Calendar").toBeEnabled();
      await expect(header.getByRole("button", { name: "Open Active Plan" })).toHaveCount(0);
      const panel = page.locator("aside.training-context");
      await expect(panel).toContainText("Improve fitness");
      await expect(panel.getByRole("button", { name: "Open Calendar", exact: true })).toBeEnabled();
      await snap(scenario, "1-chat-header-and-panel");
      await open.click();
      await expectCalendarOnThisWeek(scenario);
      await snap(scenario, "1-calendar-from-header");
    } finally {
      await close(scenario);
    }
  });

  test("the Training context panel's Open Calendar opens the Calendar on this week", async ({
    playwright,
  }) => {
    const { scenario } = await launchChat(playwright);
    try {
      const panel = scenario.page.locator("aside.training-context");
      const open = panel.getByRole("button", { name: "Open Calendar", exact: true });
      await expect(open, "the Training context panel offers Open Calendar").toBeEnabled();
      await open.click();
      await expectCalendarOnThisWeek(scenario);
    } finally {
      await close(scenario);
    }
  });

  test("the Plan card renders for a Chat Plan and Open Plan details opens Plan details in the Calendar", async ({
    playwright,
  }) => {
    const { scenario, plan } = await launchChat(playwright);
    try {
      await ask(scenario, "Where am I in my Plan?", {
        text: "Here is where your Plan stands today.",
        planReference: { kind: "active_plan_summary", planId: plan.id },
      });
      const card = chatCard(scenario, plan.name);
      await expect(card, "the coach's Plan card renders for a Chat Plan").toBeVisible();
      await expect(card).toContainText("Current Plan");
      await expect(card).toContainText("1 of 4");
      await expect(card).toContainText("Active");
      await expect(card).not.toContainText("Phase");
      await snap(scenario, "2-plan-card");
      await card.getByRole("button", { name: "Open Plan details", exact: true }).click();
      await expectCalendarOnThisWeek(scenario);
      const details = scenario.page.locator("[data-plan-details]");
      await expect(details.getByRole("heading", { name: "Plan details" })).toBeVisible();
      await snap(scenario, "2-plan-details-from-card");
    } finally {
      await close(scenario);
    }
  });

  test("the week card renders for a Chat Plan and Open Calendar opens that week", async ({
    playwright,
  }) => {
    const { scenario, plan } = await launchChat(playwright);
    try {
      const workout = firstWorkout(plan);
      const card = await askAboutWeek(scenario, plan);
      await expect(card, "the coach's week card renders for a Chat Plan").toBeVisible();
      await expect(card).toContainText(calendarDate(workout.dateKey));
      await expect(card).toContainText(workout.name);
      await snap(scenario, "3-week-card");
      await card.getByRole("button", { name: "Open Calendar", exact: true }).click();
      await expectCalendarOnThisWeek(scenario);
      await expect(scenario.page.locator("[data-workout-sheet]")).toHaveCount(0);
      await expect(scenario.page.locator("[data-plan-details]")).toHaveCount(0);
      await snap(scenario, "3-calendar-week-from-card");
    } finally {
      await close(scenario);
    }
  });

  test("the workout card renders for a Chat Plan with its steps in watts and Open workout opens its sheet", async ({
    playwright,
  }) => {
    const { scenario, plan } = await launchChat(playwright);
    try {
      const workout = firstWorkout(plan);
      const card = await askAboutWorkout(scenario, plan);
      await expect(card, "the coach's workout card renders for a Chat Plan").toBeVisible();
      const cardSteps = card.getByRole("list", { name: "Steps", exact: true });
      await expect(cardSteps.getByRole("listitem").first()).toContainText(/\d+ W$/u);
      await expect(card).toContainText("Purpose");
      await expect(card).not.toContainText("Safety guardrail");
      await expect(card).not.toContainText("Targets");
      expect
        .soft(
          await card.evaluate((node) => node.getBoundingClientRect().width),
          "the workout card is no wider than G14's 520 px cards",
        )
        .toBeLessThanOrEqual(520);
      const cardRows = await stepRows(cardSteps);
      await snap(scenario, "4-workout-card");
      await snap(scenario, "4-workout-card-steps", card);
      await card.getByRole("button", { name: "Open workout", exact: true }).click();
      await expect(scenario.page.locator('[data-calendar-state="ready"]')).toBeVisible();
      const sheet = scenario.page.getByRole("dialog", { name: workout.name, exact: true });
      await expect(sheet, "Open workout opens that workout's sheet").toBeVisible();
      const sheetSteps = sheet.getByRole("list", { name: "Steps", exact: true });
      await expect(sheetSteps).toBeVisible();
      const sheetRows = await stepRows(sheetSteps);
      expect(
        [cardRows[0], cardRows.at(-1)],
        "the card's single-line step rows render as the sheet's do",
      ).toEqual([sheetRows[0], sheetRows.at(-1)]);
      await snap(scenario, "4-workout-sheet-from-card");
      await snap(scenario, "4-workout-sheet-steps", sheetSteps);
    } finally {
      await close(scenario);
    }
  });

  test("the workout card keeps its 110 px label column from 560 px wide and stacks each row and step below that", async ({
    playwright,
  }) => {
    const { scenario, plan } = await launchChat(playwright);
    try {
      const card = await askAboutWorkout(scenario, plan);
      await expect(card).toBeVisible();
      const wide = await rowTracks(card);
      expect(wide.length, "the workout card has rows").toBeGreaterThan(0);
      expect(
        wide.map((tracks) => tracks[0]),
        "each row keeps G14's 110 px label column at 1280 px",
      ).toEqual(wide.map(() => "110px"));
      await snap(scenario, "4-workout-card-1280", card);
      await scenario.fixture.setViewport(506, 600);
      await expect
        .poll(
          async () => (await rowTracks(card)).map((tracks) => tracks.length),
          "each row stacks to one column at 506 px, as the design system's lists do",
        )
        .toEqual(wide.map(() => 1));
      await expect
        .poll(
          () => stepText(card.getByRole("list", { name: "Steps", exact: true })),
          "once Chat settles at 506 px, no word in a step row breaks across lines and no row's texts run into each other",
        )
        .toEqual({ brokenWords: [], overlaps: [] });
      await snap(scenario, "4-workout-card-506", card);
    } finally {
      await close(scenario);
    }
  });

  test("an old handoff card keeps its title, says the request went to the old Plan page and has no button", async ({
    playwright,
  }) => {
    const { scenario } = await launchChat(playwright, (backend) => {
      backend.addPastTurn({
        turnId: "turn-old-handoff",
        completedAt: "1998-01-04T08:00:00.000Z",
        athleteText: "Could my long ride move to Sunday?",
        coachText:
          "That is a question for your Plan. Continue in Plan and I will bring this chat along.",
        planHandoff: {
          kind: "plan_question",
          title: "Move the long ride to Sunday",
          intent: "The athlete asks whether the long ride can move to Sunday.",
        },
      });
    });
    try {
      const page = scenario.page;
      await expect(
        page.getByText(
          "That is a question for your Plan. Continue in Plan and I will bring this chat along.",
        ),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Move the long ride to Sunday", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("This request went to the old Plan page. Ask here in Chat to continue."),
      ).toBeVisible();
      await expect(page.getByText("Plan request", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Continue in Plan" })).toHaveCount(0);
      await snap(scenario, "5-old-handoff-card");
    } finally {
      await close(scenario);
    }
  });

  test("a selected workout attachment says Send asks the coach, with no Review in Plan", async ({
    playwright,
  }) => {
    const { scenario } = await launchChat(playwright, (backend) => {
      backend.attachToDraft({
        schemaVersion: 1,
        attachmentId: "attachment-tempo",
        displayName: "tempo-3x12.zwo",
        kind: "workout",
        extension: "zwo",
        byteSize: 2_400,
        status: "ready",
        preview: {
          kind: "workout",
          sourceFormat: "zwo",
          selectedWorkoutId: "tempo",
          workouts: [
            {
              workoutId: "tempo",
              title: "Tempo 3 × 12",
              durationSeconds: 3_840,
              target: "88–92% FTP",
              purpose: "Sustainable power",
            },
          ],
        },
      });
    });
    try {
      const page = scenario.page;
      const attachment = page.getByRole("region", { name: "tempo-3x12.zwo attachment" });
      await expect(attachment).toContainText("Tempo 3 × 12 selected");
      await expect(attachment).toContainText("Send asks the coach to analyze it.");
      await expect(attachment).not.toContainText("review it in Plan");
      await expect(page.getByRole("button", { name: "Review in Plan" })).toHaveCount(0);
      await snap(scenario, "6-workout-attachment");
    } finally {
      await close(scenario);
    }
  });

  test("the coach can no longer ask for a Plan handoff, so no new card names the old Plan page", async ({
    playwright,
  }) => {
    const { scenario } = await launchChat(playwright);
    try {
      const page = scenario.page;
      await ask(scenario, "Can you build me a new Plan for a spring race?", {
        text: "Let us set that up here in Chat.",
        asksForHandoff: {
          kind: "plan_creation",
          title: "Build a spring race Plan",
          intent: "The athlete wants a new Plan for a spring race.",
        },
      });
      await expect(page.getByRole("heading", { name: "Build a spring race Plan" })).toHaveCount(0);
      await expect(page.getByText("Plan request", { exact: true })).toHaveCount(0);
      await expect(page.getByText(/went to the old Plan page/u)).toHaveCount(0);
    } finally {
      await close(scenario);
    }
  });
});

const OPEN_CALENDAR = [
  {
    name: "the Chat header's",
    shot: "7-header-after-sheet",
    open: async (scenario: Scenario) => {
      await scenario.page
        .locator(".chat-surface > header")
        .getByRole("button", { name: "Open Calendar", exact: true })
        .click();
    },
  },
  {
    name: "the Training context panel's",
    shot: "7-panel-after-sheet",
    open: async (scenario: Scenario) => {
      await scenario.page
        .locator("aside.training-context")
        .getByRole("button", { name: "Open Calendar", exact: true })
        .click();
    },
  },
  {
    name: "the week card's",
    shot: "7-week-card-after-sheet",
    open: async (scenario: Scenario, plan: ActivePlanReadModel) => {
      const card = await askAboutWeek(scenario, plan);
      await card.getByRole("button", { name: "Open Calendar", exact: true }).click();
    },
  },
] as const;

test.describe("Open Calendar from Chat shows this week with no sheet left open", () => {
  for (const entry of OPEN_CALENDAR) {
    test(`${entry.name} Open Calendar closes a workout sheet left open from an earlier visit`, async ({
      playwright,
    }) => {
      const { scenario, plan } = await launchChat(playwright);
      try {
        const card = await askAboutWorkout(scenario, plan);
        await card.getByRole("button", { name: "Open workout", exact: true }).click();
        await expect(scenario.page.locator("[data-workout-sheet]")).toBeVisible();
        await sidebar(scenario, "Chat");
        await expect(scenario.page.locator(".chat-surface")).toBeVisible();
        await entry.open(scenario, plan);
        await expectCalendarOnThisWeek(scenario);
        await snap(scenario, entry.shot);
        await expect(
          scenario.page.locator("[data-workout-sheet]"),
          "the earlier workout sheet no longer covers the week",
        ).toHaveCount(0);
      } finally {
        await close(scenario);
      }
    });
  }
});
