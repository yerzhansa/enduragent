import { expect, test, type Page } from "@playwright/test";
import type {
  ChatState,
  TimelinePageItem,
  WorkoutCardItem,
  WorkoutCardView,
} from "@enduragent/coach-contract";
import { openFakeCoachChat, type ChatRpcRequest } from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, type NewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";
import { applying, card, CHANGE, withCard } from "../helpers/plan-change-feed.js";

const QUESTION = "Choose tomorrow’s priority";
const asked: TimelinePageItem = {
  seq: 3,
  localDay: "1998-08-26",
  entry: {
    kind: "decision-requested",
    recordedAt: "1998-08-26T08:01:00.000Z",
    athleteText: "What should tomorrow look like?",
    decision: {
      status: "unanswered",
      decisionId: "q1",
      chatId: "desktop",
      messageId: "m1",
      question: QUESTION,
      options: [
        {
          id: "rest",
          label: "Prioritize recovery",
          description: "Easy.",
          recommended: true,
          consequence: "Easy day.",
        },
        {
          id: "tempo",
          label: "Keep tempo",
          description: "Tempo.",
          recommended: false,
          consequence: "Tempo stays.",
        },
      ],
    },
  },
};

const RIDE: WorkoutCardItem = {
  id: "workout-1",
  change: "create",
  sport: "cycling",
  before: null,
  after: {
    name: "Easy spin",
    date: "1998-08-27",
    durationSeconds: 2_700,
    trainingLoad: null,
    description: null,
    power: null,
    steps: [],
  },
  mismatch: null,
  delivery: "not-tried",
};
const WORKOUT: WorkoutCardView = {
  setId: "set-1",
  revision: 1,
  entrySeq: null,
  workouts: [RIDE],
  state: { kind: "ready", note: "none" },
};

function everything(): Partial<ChatState> {
  const plan = withCard(CHANGE);
  return {
    ...plan,
    items: [...(plan.items ?? []), asked],
    question: { questionId: "q1", entrySeq: 3, answer: "open", optionId: null },
    workout: WORKOUT,
    waitingCards: [
      { seq: null, card: "plan-change" },
      { seq: null, card: "workout" },
    ],
  };
}

const workoutCard = (page: Page) => page.locator('[data-coach-card="workout"]');
const sends = (feed: NewChatFeed) =>
  feed.actions.flatMap((action) => (action.kind === "send" ? [action] : []));

test("US1.1 FR-001 SC-001: every typed message goes to the Coach once while a Plan Change, a question and a workout wait", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(everything());
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    const chat = newChatPage(app.page);
    await expect(card(app.page)).toBeVisible();
    await expect(app.page.getByRole("region", { name: QUESTION })).toBeVisible();
    await expect(workoutCard(app.page)).toBeVisible();
    await app.page.screenshot({ path: testInfo.outputPath("every-card-waits.png") });

    for (const text of ["First thought", "Second thought", "Third thought"]) {
      await expect(chat.box).toBeEditable();
      await chat.say(text);
      await expect(chat.box).toHaveValue("");
    }
    await expect
      .poll(() => sends(feed).map((action) => action.text))
      .toEqual(["First thought", "Second thought", "Third thought"]);
    expect(sends(feed)[0]).toMatchObject({ seenQuestionId: "q1" });
    await expect(card(app.page)).toBeVisible();
    await expect(workoutCard(app.page)).toBeVisible();
  } finally {
    await app.close();
  }
});

test("US3.4 D-001: deciding the workout leaves the Plan Change waiting", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(everything());
  const app = await openFakeCoachChat({ playwright, testInfo, feed });
  try {
    await workoutCard(app.page).getByRole("button", { name: "Send to intervals.icu" }).click();
    await expect
      .poll(() => feed.actions.filter(({ kind }) => kind === "workout"))
      .toEqual([{ kind: "workout", setId: "set-1", revision: 1, press: "send" }]);
    feed.show({ workout: null, waitingCards: [{ seq: null, card: "plan-change" }] });
    await expect(workoutCard(app.page)).toHaveCount(0);
    await expect(card(app.page).getByRole("button", { name: "Apply to Plan" })).toBeEnabled();
  } finally {
    await app.close();
  }
});

test("US3.4 D-001: deciding the Plan Change leaves the workout waiting", async ({
  playwright,
}, testInfo) => {
  const feed = createNewChatFeed(everything());
  const requests: ChatRpcRequest[] = [];
  const app = await openFakeCoachChat({
    playwright,
    testInfo,
    feed,
    onRequest: applying(feed, requests),
  });
  try {
    await card(app.page).getByRole("button", { name: "Apply to Plan" }).click();
    await expect(newChatPage(app.page).log).toContainText("Applied · Limit weekday duration");
    expect(requests).toHaveLength(1);
    await expect(
      workoutCard(app.page).getByRole("button", { name: "Send to intervals.icu" }),
    ).toBeEnabled();
    expect(feed.actions.filter(({ kind }) => kind === "workout")).toEqual([]);
  } finally {
    await app.close();
  }
});
