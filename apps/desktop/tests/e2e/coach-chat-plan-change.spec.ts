import { expect, test, type Page } from "@playwright/test";
import type { ChatPlan, ChatState, PlanChangeModel } from "@enduragent/coach-contract";
import { openFakeCoachChat, rpcReply, type ChatRpcRequest } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, turnItem, type NewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";

const PLAN_ID = "01J00000000000000000000PAN";
const CHANGE_ID = "01J00000000000000000000CHG";
const ASK = "Wednesdays at most 30 minutes please";
const REPLY = "I can do that. Your Plan stays as it is until you apply it.";

const ride = (id: string, date: string, minutes: number, name = "Endurance ride") => ({
  id,
  name,
  kind: "endurance" as const,
  date,
  minutes,
  pinned: false,
  guidance: "Steady",
  power: null,
});

const CHANGE: PlanChangeModel = {
  changeId: CHANGE_ID,
  planId: PLAN_ID,
  baseRevisionNumber: 1,
  status: "pending",
  title: "Limit weekday duration",
  intent: { kind: "weekday-duration", day: 3, minutes: 30 },
  diff: [
    { workoutId: "w1", before: ride("w1", "1998-09-02", 100), after: ride("w1", "1998-09-02", 30) },
    { workoutId: "w2", before: ride("w2", "1998-09-09", 110), after: ride("w2", "1998-09-09", 30) },
  ],
  totals: {
    before: {
      plan: 600,
      weeks: [
        { number: 1, minutes: 200 },
        { number: 2, minutes: 200 },
        { number: 3, minutes: 200 },
      ],
    },
    after: {
      plan: 450,
      weeks: [
        { number: 1, minutes: 200 },
        { number: 2, minutes: 130 },
        { number: 3, minutes: 120 },
      ],
    },
  },
  supersedes: null,
  supersededBy: null,
  resultRevisionNumber: null,
  undo: null,
  confidence: "Moderate confidence",
  premises: [],
};

const ONE_RIDE: PlanChangeModel = {
  ...CHANGE,
  title: "Shorter Friday",
  diff: [
    {
      workoutId: "w3",
      before: ride("w3", "1998-08-28", 45, "Easy ride"),
      after: ride("w3", "1998-08-28", 30, "Easy ride"),
    },
  ],
};

function plan(values: Partial<ChatPlan> = {}): ChatPlan {
  return {
    calendarConnected: false,
    changesPaused: null,
    creation: null,
    active: {
      planId: PLAN_ID,
      version: 3,
      name: "General fitness",
      start: "1998-08-24",
      end: "1998-09-20",
      weeks: 4,
      status: "active",
      closeReason: null,
      closedAt: null,
      activatedAt: "1998-08-20",
      creationId: null,
      calendar: { status: "not-connected", window: null, currentThrough: null, error: null },
      todayChoice: null,
    },
    pending: [],
    decided: [],
    ...values,
  };
}

const withCard = (change: PlanChangeModel, values: Partial<ChatPlan> = {}): Partial<ChatState> => ({
  items: [turnItem(1, ASK, REPLY), turnItem(2, "Thanks", "You are welcome.")],
  plan: plan({ pending: [change], ...values }),
  planPlaces: [{ changeId: change.changeId, afterSeq: 1 }],
  waitingCards: [{ seq: null, card: "plan-change" }],
});

const short = ({
  name,
  kind,
  date,
  minutes,
}: NonNullable<PlanChangeModel["diff"][number]["before"]>) => ({
  name,
  kind,
  date,
  minutes,
});

const card = (page: Page, name = CHANGE.title) => page.getByRole("region", { name });

function applying(feed: NewChatFeed, requests: ChatRpcRequest[]) {
  return async (request: ChatRpcRequest) => {
    if (request.method !== "plan_change.apply") return undefined;
    requests.push(request);
    const applied = { ...CHANGE, status: "applied" as const, undo: { eligible: true as const } };
    feed.show({
      plan: plan({
        decided: [
          {
            changeId: CHANGE_ID,
            status: "applied",
            title: applied.title,
            intent: applied.intent,
            resultRevisionNumber: 2,
            undo: { eligible: true },
            changedWorkouts: 2,
            shortDiff: applied.diff.map(({ before, after }) => ({
              before: before && short(before),
              after: after && short(after),
            })),
            eventSource: null,
          },
        ],
      }),
      waitingCards: [],
    });
    return rpcReply({
      status: "applied",
      changeId: CHANGE_ID,
      revisionNumber: 2,
      version: 4,
      intervals: { status: "not-connected" },
    });
  };
}

test("the order is message, reply, card, also after a restart", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(withCard(CHANGE));
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const log = newChatPage(app.page).log;
    await expect(card(app.page)).toBeVisible();
    const order = () =>
      log.evaluate((view) =>
        [...view.querySelectorAll("[data-row]")]
          .map((row) => row.getAttribute("data-row"))
          .filter((name) => name?.startsWith("turn:") || name?.startsWith("plan-change:")),
      );
    const expected = ["turn:turn-1", `plan-change:${CHANGE_ID}`, "turn:turn-2"];
    expect(await order()).toEqual(expected);
    await app.page.screenshot({ path: testInfo.outputPath("plan-change.png") });
    await app.page.reload();
    await expect(card(app.page)).toBeVisible();
    expect(await order()).toEqual(expected);
  } finally {
    await app.close();
  }
});

test("a possible change shows one card, and the Plan changes only after approval", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(withCard(CHANGE));
  const requests: ChatRpcRequest[] = [];
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    onRequest: applying(feed, requests),
  });
  try {
    await expect(app.page.locator('[data-coach-card="plan-change"]')).toHaveCount(1);
    expect(requests).toEqual([]);
    await card(app.page).getByRole("button", { name: "Apply to Plan" }).click();
    await expect(newChatPage(app.page).log).toContainText("Applied · Limit weekday duration");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.params).toMatchObject({
      planId: PLAN_ID,
      changeId: CHANGE_ID,
      decision: "apply",
    });
    await expect(card(app.page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("an unclear request is asked about in the conversation and answered in the text box", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed({
    items: [
      turnItem(
        1,
        "make wednesdays shorter",
        "How long can you ride on Wednesdays: 30, 45 or 60 minutes?",
      ),
    ],
    plan: plan(),
  });
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    await expect(chat.coachMessages).toContainText("30, 45 or 60 minutes?");
    await expect(app.page.locator("[data-coach-card]")).toHaveCount(0);
    await chat.say("30 minutes");
    await expect
      .poll(() => feed.actions.filter(({ kind }) => kind === "send"))
      .toEqual([expect.objectContaining({ text: "30 minutes" })]);
  } finally {
    await app.close();
  }
});

test("a second request makes no second card", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed(withCard(CHANGE));
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    await expect(card(app.page)).toBeVisible();
    const said =
      "One change is still waiting for you: Limit weekday duration. Apply or cancel it first.";
    feed.show({ items: [...feed.state().items, turnItem(3, "also no riding on Fridays", said)] });
    await expect(newChatPage(app.page).coachMessages.last()).toContainText(said);
    await expect(app.page.locator('[data-coach-card="plan-change"]')).toHaveCount(1);
  } finally {
    await app.close();
  }
});

test("a paused Plan Change says why on the card and leaves the notice place free", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(
    withCard(CHANGE, { changesPaused: { reason: "sync-stale", lastSuccessfulSyncAtMs: 0 } }),
  );
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    await expect(card(app.page)).toContainText(
      "Not applied: your synced training is more than 24 hours old.",
    );
    await expect(card(app.page).getByRole("button", { name: "Apply to Plan" })).toBeDisabled();
    await expect(newChatPage(app.page).notice).toHaveCount(0);
    await app.page.screenshot({ path: testInfo.outputPath("paused.png") });
  } finally {
    await app.close();
  }
});

test("a change for one ride is asked for in Chat", async ({ playwright }, testInfo) => {
  const feed = createNewChatFeed(withCard(ONE_RIDE));
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const shown = app.page.getByRole("region", { name: "Friday: Easy ride becomes 30 min" });
    await expect(shown).toContainText("Workout change · needs your OK");
    await expect(shown.getByRole("button")).toHaveText(["Approve", "Not now"]);
  } finally {
    await app.close();
  }
});
