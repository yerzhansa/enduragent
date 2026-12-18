import { expect, test, type Locator, type Page } from "@playwright/test";
import type { PlanChangeModel, TimelinePageItem } from "@enduragent/coach-contract";
import { ringOnFocus, watchFocusNeverLost } from "../helpers/focus-never-lost.js";
import { openFakeCoachChat, rpcReply, type ChatRpcRequest } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, turnItem, type NewChatFeed } from "../helpers/new-chat-feed.js";
import {
  launchNewChatFlow,
  startCreationFromCalendar,
  type NewChatFlow,
} from "../helpers/new-chat-plan-creation.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { CHANGE, CHANGE_ID, ONE_RIDE, plan } from "../helpers/plan-change-feed.js";
import { draftCard, pickFocus, stepCard } from "../helpers/plan-creation-flow.js";

const TODAY = "1998-08-26";
const HELD_MS = 800;

const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function pressHeld(
  page: Page,
  button: Locator,
  done: () => Promise<void>,
  how: "Enter" | "click" | "Enter, quick" = "Enter",
) {
  await expect(button).toBeEnabled();
  await button.focus();
  const stop = await watchFocusNeverLost(page);
  if (how === "click") await button.click();
  else await page.keyboard.press("Enter");
  if (how !== "Enter, quick") {
    await expect(button, "the pressed button keeps focus while it is busy").toBeFocused();
    await expect(button).toHaveAttribute("aria-disabled", "true");
  }
  await done();
  await page.waitForTimeout(300);
  expect(await stop(), "focus never drops to <body>").toEqual([]);
}

const short = ({
  name,
  kind,
  date,
  minutes,
}: NonNullable<PlanChangeModel["diff"][0]["before"]>) => ({
  name,
  kind,
  date,
  minutes,
});

const decided = {
  changeId: CHANGE_ID,
  status: "applied" as const,
  title: CHANGE.title,
  intent: CHANGE.intent,
  resultRevisionNumber: 2,
  undo: { eligible: true as const },
  changedWorkouts: 2,
  shortDiff: CHANGE.diff.map(({ before, after }) => ({
    before: before && short(before),
    after: after && short(after),
  })),
  eventSource: null,
};

function previewing(feed: NewChatFeed, change: PlanChangeModel, base: ReturnType<typeof plan>) {
  return async (request: ChatRpcRequest) => {
    if (request.method !== "plan_change.preview") return undefined;
    await later(HELD_MS);
    feed.show({
      plan: { ...base, pending: [change] },
      planPlaces: [...feed.state().planPlaces, { changeId: change.changeId, afterSeq: 1 }],
      waitingCards: [{ seq: null, card: "plan-change" }],
    });
    return rpcReply({ status: "previewed", change, version: 4 });
  };
}

test("keyboard focus: Undo on a decided Plan Change keeps focus until the undo card takes it", async ({
  playwright,
}, testInfo) => {
  const inverse: PlanChangeModel = {
    ...CHANGE,
    changeId: "01J00000000000000000000NVS",
    title: "Undo: Limit weekday duration",
    intent: { kind: "inverse", changeId: CHANGE_ID },
  };
  const base = plan({ decided: [decided] });
  const feed = createNewChatFeed({
    items: [turnItem(1, "Ask", "Reply")],
    plan: base,
    planPlaces: [{ changeId: CHANGE_ID, afterSeq: 1 }],
  });
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    onRequest: previewing(feed, inverse, base),
  });
  try {
    const page = app.page;
    await pressHeld(page, page.getByRole("button", { name: "Undo", exact: true }), async () => {
      const card = page.getByRole("region", { name: inverse.title });
      await expect(card.getByRole("heading")).toBeFocused();
    });
  } finally {
    await app.close();
  }
});

test("keyboard focus: a sidebar item the athlete moves to while an Undo preview runs keeps focus", async ({
  playwright,
}, testInfo) => {
  const inverse: PlanChangeModel = {
    ...CHANGE,
    changeId: "01J00000000000000000000NVS",
    title: "Undo: Limit weekday duration",
    intent: { kind: "inverse", changeId: CHANGE_ID },
  };
  const base = plan({ decided: [decided] });
  const feed = createNewChatFeed({
    items: [turnItem(1, "Ask", "Reply")],
    plan: base,
    planPlaces: [{ changeId: CHANGE_ID, afterSeq: 1 }],
  });
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    onRequest: previewing(feed, inverse, base),
  });
  try {
    const page = app.page;
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await undo.focus();
    await page.keyboard.press("Enter");
    await expect(undo).toHaveAttribute("aria-disabled", "true");
    const sidebar = page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Calendar", exact: true });
    await sidebar.focus();
    const stop = await watchFocusNeverLost(page);
    await expect(page.getByRole("region", { name: inverse.title })).toBeVisible();
    await page.waitForTimeout(300);
    await expect(sidebar, "the new card does not take focus from the sidebar").toBeFocused();
    expect(await stop(), "focus never drops to <body>").toEqual([]);
  } finally {
    await app.close();
  }
});

test("keyboard focus: a change the coach proposes after an Enter-send leaves focus in the text box", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed({
    items: [turnItem(1, "Ask", "Reply")],
    plan: plan(),
  });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const page = app.page;
    const { box, log } = newChatPage(page);
    await box.focus();
    await page.keyboard.type("Wednesdays at most 30 minutes please");
    await page.keyboard.press("Enter");
    await expect.poll(() => feed.actions.filter(({ kind }) => kind === "send").length).toBe(1);
    await expect(box).toHaveValue("");
    await expect(box).toBeFocused();
    const stop = await watchFocusNeverLost(page);
    feed.show({
      plan: plan({ pending: [CHANGE] }),
      planPlaces: [{ changeId: CHANGE_ID, afterSeq: 1 }],
      waitingCards: [{ seq: null, card: "plan-change" }],
    });
    const card = log.getByRole("region", { name: CHANGE.title });
    await expect(card).toBeVisible();
    await expect(log, "the log announces the card while it follows").toHaveAttribute(
      "aria-live",
      "polite",
    );
    await expect(log).toContainText(CHANGE.title);
    await page.waitForTimeout(300);
    await expect(box, "the new card does not take focus from the text box").toBeFocused();
    expect(await stop(), "focus never drops to <body>").toEqual([]);
    let presses = 0;
    while (presses < 10 && (await card.locator(":focus").count()) === 0) {
      await page.keyboard.press("Shift+Tab");
      presses += 1;
    }
    console.log(`SHIFT_TAB_PRESSES ${presses}`);
    await expect(card.locator(":focus"), "Shift+Tab reaches the new card").toHaveCount(1);
    expect(presses, "the card is one Shift+Tab from the text box").toBe(1);
  } finally {
    await app.close();
  }
});

test("keyboard focus: Review on today's choice keeps focus until the change card takes it", async ({
  playwright,
}, testInfo) => {
  const active = plan().active;
  if (active === null) throw new TypeError("No active Plan");
  const base = plan({
    active: {
      ...active,
      todayChoice: {
        date: TODAY,
        dayStartMs: Date.UTC(1998, 7, 26),
        eligible: [{ workoutId: "w3", name: "Easy ride", minutes: 45, kind: "endurance" }],
        blocked: [],
        reason: null,
      },
    },
  });
  const chosen: PlanChangeModel = {
    ...ONE_RIDE,
    changeId: "01J00000000000000000000CHS",
    intent: { kind: "choose-workout", workoutId: "w3" },
  };
  const feed = createNewChatFeed({
    items: [turnItem(1, "Ask", "Reply")],
    plan: base,
    planPlaces: [{ changeId: null, afterSeq: 1 }],
    waitingCards: [{ seq: null, card: "today-choice" }],
  });
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    onRequest: previewing(feed, chosen, base),
  });
  try {
    const page = app.page;
    const review = page.getByRole("button", { name: "Review Easy ride", exact: true });
    await pressHeld(page, review, async () => {
      const heading = page.getByRole("heading", { name: "Friday: Easy ride becomes 30 min" });
      await expect(heading).toBeFocused();
    });
  } finally {
    await app.close();
  }
});

const WORKOUT = {
  planWorkoutId: "01J0000000000000000000000A",
  name: "Controlled effort",
  durationS: 5400,
};
const CARD_ID = `card:morning-check:${TODAY}`;
const morningCheck = {
  seq: 2,
  localDay: TODAY,
  entry: {
    kind: "card",
    cardId: CARD_ID,
    recordedAt: `${TODAY}T07:00:00.000Z`,
    card: {
      cardType: "morning-check",
      localDay: TODAY,
      workout: WORKOUT,
      facts: {
        hrv: { ms: 58, changePercent: -12 },
        sleepS: 20_400,
        form: -11,
        restingHeartRateBpm: 49,
      },
      body: "Sleep was short and HRV is below your usual.",
      actions: ["ride-as-planned", "make-it-easier"],
    },
  },
} as unknown as TimelinePageItem;
const riding = {
  seq: 3,
  localDay: TODAY,
  entry: {
    kind: "card-resolved",
    cardId: CARD_ID,
    recordedAt: `${TODAY}T07:05:00.000Z`,
    resolution: { answer: "ride-as-planned", workout: WORKOUT },
  },
} as unknown as TimelinePageItem;

test("keyboard focus: Ride as planned pressed while an Undo preview runs keeps focus when the undo card arrives", async ({
  playwright,
}, testInfo) => {
  const inverse: PlanChangeModel = {
    ...CHANGE,
    changeId: "01J00000000000000000000NVS",
    title: "Undo: Limit weekday duration",
    intent: { kind: "inverse", changeId: CHANGE_ID },
  };
  const base = plan({ decided: [decided] });
  const feed = createNewChatFeed({
    today: TODAY,
    items: [turnItem(1, "Ask", "Reply"), morningCheck],
    plan: base,
    planPlaces: [{ changeId: CHANGE_ID, afterSeq: 1 }],
  });
  let previewSent = () => {};
  const previewHeld = new Promise<void>((resolve) => (previewSent = resolve));
  let answerSent = () => {};
  const answerHeld = new Promise<void>((resolve) => (answerSent = resolve));
  const preview = previewing(feed, inverse, base);
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    onRequest: async (request: ChatRpcRequest) => {
      if (request.method === "answerCoachCard") {
        await answerHeld;
        return rpcReply({ schemaVersion: 1, status: "answered", item: riding });
      }
      if (request.method !== "plan_change.preview") return undefined;
      await previewHeld;
      return preview(request);
    },
  });
  try {
    const page = app.page;
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await undo.focus();
    await page.keyboard.press("Enter");
    await expect(undo).toHaveAttribute("aria-disabled", "true");
    const ride = page.getByRole("button", { name: "Ride as planned", exact: true });
    await ride.focus();
    await page.keyboard.press("Enter");
    await expect(ride).toHaveAttribute("aria-disabled", "true");
    const stop = await watchFocusNeverLost(page);
    previewSent();
    await expect(page.getByRole("region", { name: inverse.title })).toBeVisible();
    await page.waitForTimeout(300);
    await expect(ride, "the undo card does not take focus from Ride as planned").toBeFocused();
    await expect(ride).toHaveAttribute("aria-disabled", "true");
    expect(await stop(), "focus never drops to <body>").toEqual([]);
  } finally {
    answerSent();
    previewSent();
    await app.close();
  }
});

for (const how of ["Enter", "click"] as const) {
  test(`keyboard focus: Ride as planned (${how}) hands focus to the receipt line, with no ring`, async ({
    playwright,
  }, testInfo) => {
    const feed = createNewChatFeed({
      today: TODAY,
      items: [turnItem(1, "Morning", "Hi"), morningCheck],
    });
    const app = await openFakeCoachChat({
      playwright,
      testInfo,
      feed,
      onRequest: async (request: ChatRpcRequest) => {
        if (request.method !== "answerCoachCard") return undefined;
        await later(HELD_MS);
        feed.show({ items: [...feed.state().items, riding] });
        return rpcReply({ schemaVersion: 1, status: "answered", item: riding });
      },
    });
    try {
      const page = app.page;
      const ride = page.getByRole("button", { name: "Ride as planned", exact: true });
      await pressHeld(
        page,
        ride,
        async () => {
          const line = page.locator(`[data-focus-line="${CARD_ID}"]`);
          await expect(line).toHaveText("Riding as planned · Controlled effort, 1 h 30 min");
          await expect(line).toBeFocused();
          expect(await ringOnFocus(page), "the receipt line takes focus without a ring").toBe(
            "none",
          );
        },
        how,
      );
    } finally {
      await app.close();
    }
  });
}

test("keyboard focus: Attach files keeps focus while the file picker is open", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed({ items: [turnItem(1, "Ask", "Reply")] });
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    launch: { inspectMain: true },
  });
  try {
    const page = app.page;
    await app.fixture.evaluateMain(`
      const require = process.getBuiltinModule("module").createRequire(process.cwd() + "/package.json");
      require("electron").dialog.showOpenDialog = () =>
        new Promise((resolve) => setTimeout(() => resolve({ canceled: true, filePaths: [] }), ${HELD_MS}));
      return true;
    `);
    const attach = page.getByRole("button", { name: "Attach files" });
    await pressHeld(page, attach, async () => {
      await expect(attach).not.toHaveAttribute("aria-disabled", "true");
      await expect(attach).toBeFocused();
    });
  } finally {
    await app.close();
  }
});

test("keyboard focus: Attach files keeps focus when the window loses focus to the file picker", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed({ items: [turnItem(1, "Ask", "Reply")] });
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    launch: { inspectMain: true },
  });
  try {
    const page = app.page;
    await app.fixture.evaluateMain(`
      const require = process.getBuiltinModule("module").createRequire(process.cwd() + "/package.json");
      const { BrowserWindow, dialog } = require("electron");
      dialog.showOpenDialog = () =>
        new Promise((resolve) => {
          for (const window of BrowserWindow.getAllWindows()) window.blur();
          setTimeout(() => {
            for (const window of BrowserWindow.getAllWindows()) window.focus();
            resolve({ canceled: true, filePaths: [] });
          }, ${HELD_MS});
        });
      return true;
    `);
    const attach = page.getByRole("button", { name: "Attach files" });
    await pressHeld(page, attach, async () => {
      await attach.evaluate((button) => {
        button.dispatchEvent(new FocusEvent("blur", { relatedTarget: null }));
        button.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
      });
      await expect(attach, "a window blur does not end the hold").toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await expect(attach).toBeFocused();
      await expect(attach).not.toHaveAttribute("aria-disabled", "true");
      await expect(attach).toBeFocused();
    });
  } finally {
    await app.close();
  }
});

async function toDraft(scenario: NewChatFlow): Promise<void> {
  const { page, backend } = scenario;
  await startCreationFromCalendar(page);
  await backend.seedUsualWeekHistory();
  await pickFocus(page, "General fitness");
  await stepCard(page, "week").getByRole("button", { name: "Looks right", exact: true }).click();
  await stepCard(page, "limits").getByRole("button", { name: "Skip", exact: true }).click();
  await expect(draftCard(page)).toBeVisible();
}

for (const ending of [
  { open: "Discard", confirm: /^Discard creation$/u, line: "Plan creation discarded" },
  { open: "Activate Plan", confirm: /^Activate Plan$/u, line: "Plan activated locally." },
] as const) {
  test(`keyboard focus: ${ending.open} in Plan creation hands focus to the line that ends it`, async ({
    playwright,
  }, testInfo) => {
    test.setTimeout(150_000);
    const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    });
    try {
      const { page } = scenario;
      await toDraft(scenario);
      await draftCard(page).getByRole("button", { name: ending.open, exact: true }).focus();
      await page.keyboard.press("Enter");
      const button = page.getByRole("dialog").getByRole("button", { name: ending.confirm });
      await pressHeld(
        page,
        button,
        async () => {
          const line = page.locator('[data-focus-line="plan-creation:ended"]');
          await expect(line).toHaveText(ending.line);
          await expect(line).toBeFocused();
          expect(await ringOnFocus(page)).toBe("none");
        },
        "Enter, quick",
      );
    } finally {
      await scenario.finish();
    }
  });
}

async function draftScenario(
  playwright: Parameters<typeof launchNewChatFlow>[0],
  testInfo: Parameters<typeof launchNewChatFlow>[1],
  options: Parameters<typeof launchNewChatFlow>[4] = {},
) {
  const scenario = await launchNewChatFlow(
    playwright,
    testInfo,
    async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
    },
    undefined,
    options,
  );
  await toDraft(scenario);
  return scenario;
}

test("keyboard focus: Activate Plan on a connected calendar lands on the Calendar heading, never on <body>", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await draftScenario(playwright, testInfo, { waitForApprove: true });
  try {
    const { page } = scenario;
    await draftCard(page).getByRole("button", { name: "Activate Plan", exact: true }).focus();
    await page.keyboard.press("Enter");
    const button = page.getByRole("dialog").getByRole("button", { name: /^Activate Plan$/u });
    await pressHeld(
      page,
      button,
      async () => {
        await expect(page.getByRole("heading", { level: 1, name: "Calendar" })).toBeFocused();
        await expect(
          page
            .locator("[data-approve-sheet]")
            .getByRole("heading", { name: "Send the first two Training Weeks to intervals.icu?" }),
        ).toBeVisible();
        await page.waitForTimeout(500);
        await expect(
          page.getByRole("heading", { level: 1, name: "Calendar" }),
          "the Approve panel does not take focus from the Calendar heading",
        ).toBeFocused();
      },
      "Enter, quick",
    );
  } finally {
    await scenario.finish();
  }
});

test("keyboard focus: a refused Activate Plan gives focus back to the card's Activate Plan button", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await draftScenario(playwright, testInfo, {
    wrapScript: (script) => ({
      ...script,
      async onRequest(value) {
        const { method } = value as { readonly method: string };
        if (method === "plan_creation.activate") throw new Error("refused for the test");
        return script.onRequest(value);
      },
    }),
  });
  try {
    const { page } = scenario;
    const open = draftCard(page).getByRole("button", { name: "Activate Plan", exact: true });
    await open.focus();
    await page.keyboard.press("Enter");
    const button = page.getByRole("dialog").getByRole("button", { name: /^Activate Plan$/u });
    await pressHeld(
      page,
      button,
      async () => {
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(draftCard(page).getByRole("alert")).toBeVisible();
        await expect(open).toBeFocused();
      },
      "Enter, quick",
    );
  } finally {
    await scenario.finish();
  }
});
