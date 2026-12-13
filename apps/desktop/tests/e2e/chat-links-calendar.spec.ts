import { expect, test, type Locator } from "@playwright/test";
import type { ActivePlanReadModel, TranscriptPageTurn } from "@enduragent/coach-contract";
import { backendChatFeed, type BackendChatFeed } from "../helpers/backend-chat-feed.js";
import {
  close,
  launch,
  openCalendar,
  openWorkoutCard,
  showPlan,
  snap,
  type Playwright,
  type Scenario,
} from "../helpers/calendar-app.js";
import { openView } from "../helpers/coach-setup.js";
import { createNewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import type { PlanCreationBackend } from "../helpers/plan-creation-backend.js";

const TODAY = "1998-01-05";
const FTP = 250;

interface ChatScenario {
  readonly scenario: Scenario;
  readonly plan: ActivePlanReadModel;
  readonly feed: BackendChatFeed;
}

type CoachReply = {
  readonly text: string;
  readonly planReference: NonNullable<TranscriptPageTurn["planReference"]>;
};

interface StepCell {
  readonly text: string;
  readonly width: number;
  readonly font: string;
}

async function launchChat(
  playwright: Playwright,
  prepare?: (backend: PlanCreationBackend, feed: BackendChatFeed) => void,
): Promise<ChatScenario> {
  let plan: ActivePlanReadModel | null = null;
  const feed = backendChatFeed();
  const scenario = await launch(
    playwright,
    async (backend) => {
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
      prepare?.(backend, feed);
      await feed.follow(backend);
      return TODAY;
    },
    "light",
    { newChat: feed, lightPlanList: true },
  );
  if (plan === null) throw new TypeError("The Chat Plan was not read");
  await expect(newChatPage(scenario.page).log).toBeVisible();
  return { scenario, plan, feed };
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

async function ask(chat: ChatScenario, question: string, reply: CoachReply): Promise<void> {
  const { scenario, feed } = chat;
  feed.answer((action) => {
    if (action.kind !== "send" || action.text !== question) return undefined;
    scenario.backend.addPastTurn({
      turnId: action.submissionId,
      completedAt: `${TODAY}T09:00:00.000Z`,
      athleteText: question,
      coachText: reply.text,
      planReference: reply.planReference,
    });
    return feed.refresh().then(() => ({ status: "accepted" }) as const);
  });
  const { box, send } = newChatPage(scenario.page);
  await box.fill(question);
  await send.click();
  await expect(scenario.page.getByText(reply.text, { exact: true })).toBeVisible();
}

async function askAboutWorkout(chat: ChatScenario): Promise<Locator> {
  const { scenario, plan } = chat;
  const workout = firstWorkout(plan);
  await ask(chat, "Tell me about this workout.", {
    text: "Here is that workout.",
    planReference: { kind: "workout_detail", planId: plan.id, workoutId: workout.id },
  });
  return chatCard(scenario, workout.name);
}

async function askAboutWeek(chat: ChatScenario): Promise<Locator> {
  const { scenario, plan } = chat;
  const week = plan.currentWeek ?? 1;
  await ask(chat, "What is on this week?", {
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

async function expectCalendarOnThisWeek(scenario: Scenario): Promise<void> {
  const page = scenario.page;
  await expect(page.locator('[data-calendar-state="ready"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await expect(page.getByRole("cell").filter({ hasText: "5 · Today" })).toBeVisible();
}

function chatCard(scenario: Scenario, title: string): Locator {
  return newChatPage(scenario.page).log.getByRole("region", { name: title, exact: true });
}

test.describe("Chat opens the Calendar where the old Plan page used to open", () => {
  test("the Plan card renders for a Chat Plan and Open Plan details opens Plan details in the Calendar", async ({
    playwright,
  }) => {
    const chat = await launchChat(playwright);
    const { scenario, plan } = chat;
    try {
      await ask(chat, "Where am I in my Plan?", {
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
    const chat = await launchChat(playwright);
    const { scenario, plan } = chat;
    try {
      const workout = firstWorkout(plan);
      const card = await askAboutWeek(chat);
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
    const chat = await launchChat(playwright);
    const { scenario, plan } = chat;
    try {
      const workout = firstWorkout(plan);
      const card = await askAboutWorkout(chat);
      await expect(card, "the coach's workout card renders for a Chat Plan").toBeVisible();
      const cardSteps = card.getByRole("list", { name: "Steps", exact: true });
      await expect(cardSteps.getByRole("listitem").first()).toContainText(/\d+ W$/u);
      await expect(card).toContainText("Purpose");
      await expect(card).not.toContainText("Safety guardrail");
      await expect(card).not.toContainText("Targets");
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

  test("the workout card's step rows neither break a word nor overlap at 506 px wide", async ({
    playwright,
  }) => {
    const chat = await launchChat(playwright);
    const { scenario } = chat;
    try {
      const card = await askAboutWorkout(chat);
      await expect(card).toBeVisible();
      await snap(scenario, "4-workout-card-1280", card);
      await scenario.fixture.setViewport(506, 600);
      await expect.poll(() => scenario.page.evaluate(() => innerWidth)).toBe(506);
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
        page.getByText("This request went to the old Plan page, so ask here in Chat to continue."),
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
    const { scenario } = await launchChat(playwright, (_backend, feed) => {
      feed.showDraft("", [
        {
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
        },
      ]);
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
});

test("the week card's Open Calendar closes a workout sheet left open from an earlier visit", async ({
  playwright,
}) => {
  const chat = await launchChat(playwright);
  const { scenario } = chat;
  try {
    const card = await askAboutWorkout(chat);
    await card.getByRole("button", { name: "Open workout", exact: true }).click();
    await expect(scenario.page.locator("[data-workout-sheet]")).toBeVisible();
    await openView(scenario.page, "Coach");
    const week = await askAboutWeek(chat);
    await week.getByRole("button", { name: "Open Calendar", exact: true }).click();
    await expectCalendarOnThisWeek(scenario);
    await snap(scenario, "7-week-card-after-sheet");
    await expect(
      scenario.page.locator("[data-workout-sheet]"),
      "the earlier workout sheet no longer covers the week",
    ).toHaveCount(0);
  } finally {
    await close(scenario);
  }
});

test("the Chat header's Open Calendar opens the Calendar on this week and closes a workout sheet left open", async ({
  playwright,
}) => {
  const feed = createNewChatFeed();
  const scenario = await launch(
    playwright,
    async (backend) => {
      await backend.seedActiveTraining();
      await backend.calendarIdle();
      return TODAY;
    },
    "light",
    { newChat: feed },
  );
  try {
    const { page, backend } = scenario;
    const header = page.locator("[data-page-header]").filter({ hasText: "Coach" });
    const open = header.getByRole("button", { name: "Open Calendar", exact: true });
    await expect(header).toBeVisible();
    await expect(open, "there is no Plan yet").toHaveCount(0);
    await showPlan(backend, feed);
    await expect(open, "the Chat header offers Open Calendar").toBeEnabled();
    await expect(header.getByRole("button", { name: "Open Active Plan" })).toHaveCount(0);

    await openCalendar(scenario);
    await openWorkoutCard(page, page.locator("[data-workout-id]").first());
    await expect(page.locator("[data-workout-sheet]")).toBeVisible();
    await openView(page, "Coach");
    await snap(scenario, "1-chat-header");
    await open.click();
    await expectCalendarOnThisWeek(scenario);
    await expect(
      page.locator("[data-workout-sheet]"),
      "the earlier workout sheet no longer covers the week",
    ).toHaveCount(0);
    await snap(scenario, "1-calendar-from-header");
  } finally {
    await close(scenario);
  }
});
