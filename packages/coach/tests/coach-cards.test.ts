import { describe, expect, it, onTestFinished } from "vitest";
import {
  AnswerCoachCardRpcResultSchema,
  morningCheckCardId,
  type MorningCheckCard,
} from "@enduragent/coach-contract";
import type { Row, SqlStore } from "@enduragent/kernel/store";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCoachCards } from "../src/coach-timeline/cards.js";
import { SqliteConversationStore } from "../src/coach-timeline/sqlite-conversation-store.js";

const NOW_MS = Date.parse("1998-03-11T06:40:00Z");
const CHANGE_ID = `${"0".repeat(25)}C`;

const MORNING: MorningCheckCard = {
  cardType: "morning-check",
  localDay: "1998-03-11",
  workout: { planWorkoutId: `${"0".repeat(24)}11`, name: "Sweet spot 3 x 12", durationS: 5_400 },
  facts: {
    hrv: { ms: 44, changePercent: -20 },
    sleepS: 20_400,
    form: -8,
    restingHeartRateBpm: null,
  },
  body: null,
  actions: ["ride-as-planned", "make-it-easier"],
};

function changeRow(status: string, workouts: number) {
  return {
    status,
    diff_json: JSON.stringify({
      title: "Shorter long ride",
      intent: {},
      diff: Array.from({ length: workouts }, (_, index) => ({
        workoutId: `${"0".repeat(24)}2${index}`,
        before: { id: "w", name: "Long ride", kind: "endurance", date: "1998-03-14", minutes: 150 },
        after: { id: "w", name: "Long ride", kind: "endurance", date: "1998-03-14", minutes: 120 },
      })),
      totals: {
        before: { plan: 150, weeks: [{ number: 1, minutes: 150 }] },
        after: { plan: 120, weeks: [{ number: 1, minutes: 120 }] },
      },
      supersedes: null,
      premises: [],
      confidence: "high",
    }),
  };
}

async function harness(change?: Row) {
  const store = openSqliteStorage(":memory:");
  await runMigrations(store, MIGRATIONS);
  onTestFinished(async () => {
    await store.close();
  });
  const conversation = await SqliteConversationStore.open({
    repository: createCoachTimelineRepository(store),
    timezone: () => "UTC",
    now: () => NOW_MS,
  });
  const plans: Pick<SqlStore, "get"> = {
    get: async (sql, params) =>
      sql.includes("FROM plan_change") && params?.[0] === CHANGE_ID ? change : undefined,
  };
  const cards = createCoachCards({
    conversation,
    store: plans,
    timezone: () => "UTC",
    now: () => NOW_MS,
  });
  return { store, conversation, cards };
}

describe("coach cards in the timeline", () => {
  it("posts a card once per id and gives the model one user line, never a second system message", async () => {
    const h = await harness();
    await h.cards.post(morningCheckCardId("1998-03-11"), MORNING);
    await h.cards.post(morningCheckCardId("1998-03-11"), { ...MORNING, body: "Changed." });

    const rows = await h.store.all("SELECT id, kind, display_json FROM coach_timeline_entry");
    expect(rows).toHaveLength(1);
    expect(JSON.parse(String(rows[0]?.display_json)).card.body).toBeNull();
    const { messages } = await h.conversation.load();
    expect(messages).toEqual([
      {
        role: "user",
        content:
          "[Card 11 Mar 06:40] The app showed the athlete a morning check for today's Sweet spot 3 x 12 (1 h 30 min): HRV 44 ms (-20% vs 28-day median), sleep 5 h 40 min, Form -8. It had no note from you.",
      },
    ]);
  });

  it("keeps cards out of the legacy transcript page", async () => {
    const h = await harness();
    await h.cards.post(morningCheckCardId("1998-03-11"), MORNING);

    const page = await h.conversation.readCurrentConversationPage({ cursor: null, limit: 10 });
    expect(page).toMatchObject({ status: "page", turns: [] });
  });

  it("answers Ride as planned once with a resolved entry, and refuses a day with no card", async () => {
    const h = await harness();
    await h.cards.post(morningCheckCardId("1998-03-11"), MORNING);

    const answered = AnswerCoachCardRpcResultSchema.parse(
      await h.cards.answer({ answer: "ride-as-planned", localDay: "1998-03-11" }),
    );
    const again = await h.cards.answer({ answer: "ride-as-planned", localDay: "1998-03-11" });

    expect(answered).toMatchObject({
      status: "answered",
      item: {
        entry: {
          kind: "card-resolved",
          cardId: morningCheckCardId("1998-03-11"),
          resolution: { answer: "ride-as-planned", workout: MORNING.workout },
        },
      },
    });
    expect(again).toEqual(answered);
    expect(await h.cards.answer({ answer: "ride-as-planned", localDay: "1998-03-12" })).toEqual({
      schemaVersion: 1,
      status: "refused",
      reason: "unknown-card",
    });
    const { messages } = await h.conversation.load();
    expect(messages.at(-1)).toEqual({
      role: "user",
      content:
        "[Card answered 11 Mar 06:40] Morning check: the athlete chose Ride as planned for Sweet spot 3 x 12 (1 h 30 min).",
    });
  });

  it("records Not now only for a closed one-workout change", async () => {
    const open = await harness(changeRow("preview", 1));
    expect(await open.cards.answer({ answer: "not-now", changeId: CHANGE_ID })).toMatchObject({
      status: "refused",
      reason: "change-not-closed",
    });

    const two = await harness(changeRow("discarded", 2));
    expect(await two.cards.answer({ answer: "not-now", changeId: CHANGE_ID })).toMatchObject({
      status: "refused",
      reason: "unknown-card",
    });

    const closed = await harness(changeRow("discarded", 1));
    expect(await closed.cards.answer({ answer: "not-now", changeId: CHANGE_ID })).toMatchObject({
      status: "answered",
      item: {
        entry: {
          kind: "card-resolved",
          cardId: `card:plan-change:${CHANGE_ID}`,
          resolution: {
            answer: "not-now",
            changeId: CHANGE_ID,
            workout: { date: "1998-03-14", name: "Long ride", minutes: 150 },
          },
        },
      },
    });
    const { messages } = await closed.conversation.load();
    expect(messages).toEqual([
      {
        role: "user",
        content:
          "[Card answered 11 Mar 06:40] Workout change: the athlete chose Not now, so Long ride on 1998-03-14 stays 2 h 30 min and the Plan is unchanged.",
      },
    ]);
  });
});
