import { describe, expect, it, onTestFinished } from "vitest";
import { morningCheckCardId, workoutCardId, type WorkoutCard } from "@enduragent/coach-contract";
import { ConversationCompactionScheduler } from "@enduragent/engine";
import { createCoachTimelineRepository, runMigrations } from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import { createCoachCards } from "../src/coach-timeline/cards.js";
import { SqliteConversationStore } from "../src/coach-timeline/sqlite-conversation-store.js";
import { readTimelinePage } from "../src/coach-timeline/timeline-page.js";
import { fakeWorkoutSet, workoutCloseCases } from "./helpers/workout-close-cases.js";

const SET_ID = "8b1f6f3e-0000-4000-8000-000000000001";
const CARD: WorkoutCard = {
  cardType: "workout",
  workouts: [
    { change: "create", name: "Four by ten", date: "1998-03-12", durationS: 5_400 },
    { change: "delete", name: "Easy spin", date: "1998-03-13", durationS: 2_700 },
  ],
};
const SENT = CARD.workouts.map((workout, index) => ({ ...workout, sent: index === 0 }));

const OPTION = { label: "Saturday", description: "Saturday", consequence: "Saturday" };

async function harness() {
  const store = openSqliteStorage(":memory:");
  onTestFinished(async () => {
    await store.close();
  });
  await runMigrations(store, MIGRATIONS);
  const clock = { now: Date.parse("1998-03-11T06:40:00.000Z") };
  const repository = createCoachTimelineRepository(store);
  const options = {
    repository,
    compaction: new ConversationCompactionScheduler({
      localDay: () => "1998-03-11",
      onError: () => undefined,
    }),
    timezone: () => "UTC",
    now: () => clock.now,
  };
  const conversation = await SqliteConversationStore.open(options);
  const cards = createCoachCards({ ...options, conversation, store });
  const at = (time: string) => {
    clock.now = Date.parse(`1998-03-11T${time}.000Z`);
  };
  const turn = (turnId: string, completedAt: string, kind: "completed" | "interrupted") =>
    conversation.appendTurnRecord(`turn-${kind}`, {
      chatId: "desktop",
      turnId,
      completedAt: `1998-03-11T${completedAt}.000Z`,
      athleteText: `Ask ${turnId}`,
      coachText: `Answer ${turnId}`,
    });
  const order = async () => {
    const page = await readTimelinePage(repository, { anchor: { kind: "latest" }, limit: 50 });
    if (page.status !== "page") throw new Error("No page.");
    return page.items.map(({ entry }) =>
      entry.kind === "card" || entry.kind === "card-resolved"
        ? `${entry.kind} ${entry.cardId}`
        : entry.kind === "turn"
          ? entry.coachText
          : entry.kind,
    );
  };
  return { conversation, cards, at, turn, order };
}

describe("workout cards in the conversation", () => {
  it("a workout card posted for a turn is the next entry after it, also when the turn took long", async () => {
    const h = await harness();
    h.at("07:00:00");
    await h.turn("earlier", "07:00:00", "completed");
    await h.turn("long", "07:09:00", "completed");
    h.at("07:20:00");
    await h.turn("later", "07:20:00", "completed");

    await h.cards.postAfterTurn("long", workoutCardId(SET_ID), CARD);
    await h.cards.postAfterTurn("long", workoutCardId(SET_ID), CARD);

    expect(await h.order()).toEqual([
      "Answer earlier",
      "Answer long",
      `card ${workoutCardId(SET_ID)}`,
      "Answer later",
    ]);
  });

  it("stands after the newest entry of the turn after Retry", async () => {
    const h = await harness();
    await h.turn("turn-1", "07:00:00", "interrupted");
    await h.turn("turn-2", "07:05:00", "completed");
    await h.turn("turn-1", "07:10:00", "completed");
    h.at("07:15:00");
    await h.cards.postAfterTurn("turn-1", workoutCardId(SET_ID), CARD);
    expect((await h.order()).slice(-2)).toEqual(["Answer turn-1", `card ${workoutCardId(SET_ID)}`]);
  });

  it("stands after the question that its reply asked", async () => {
    const h = await harness();
    await h.conversation.appendDecisionRequested({
      turnId: "turn-1",
      toolCallId: "call-1",
      athleteText: "Plan my ride",
      requestedAt: "1998-03-11T07:00:00.000Z",
      decision: {
        chatId: "desktop",
        decisionId: "decision-1",
        messageId: "message-1",
        question: "Which day?",
        options: [
          { ...OPTION, id: "a", recommended: true },
          { ...OPTION, id: "b", recommended: false },
        ],
        status: "unanswered",
      },
    });
    await h.turn("turn-2", "07:05:00", "completed");
    h.at("07:15:00");
    await h.cards.postAfterTurn("turn-1", workoutCardId(SET_ID), CARD);
    expect((await h.order()).slice(1)).toEqual([`card ${workoutCardId(SET_ID)}`, "Answer turn-2"]);
  });

  it("gets the time of now when a discarded turn left no entry", async () => {
    const h = await harness();
    await h.turn("turn-1", "07:00:00", "completed");
    h.at("07:30:00");
    await h.cards.postAfterTurn("discarded", workoutCardId(SET_ID), CARD);
    expect((await h.cards.find(workoutCardId(SET_ID)))?.entry).toMatchObject({
      recordedAt: "1998-03-11T07:30:00.000Z",
    });
  });

  it("a workout card and its sent and canceled results are saved, read back in order, and told to the Coach", async () => {
    for (const answer of ["workout-sent", "workout-canceled"] as const) {
      const h = await harness();
      await h.turn("turn-1", "07:00:00", "completed");
      h.at("06:59:00");
      await h.cards.postAfterTurn("turn-1", workoutCardId(SET_ID), CARD);
      await h.cards.resolve(workoutCardId(SET_ID), { answer, workouts: SENT });
      await h.cards.resolve(workoutCardId(SET_ID), { answer, workouts: SENT });

      expect((await h.order()).slice(1)).toEqual([
        `card ${workoutCardId(SET_ID)}`,
        `card-resolved ${workoutCardId(SET_ID)}`,
      ]);
      expect((await h.cards.find(workoutCardId(SET_ID)))?.entry).toMatchObject({
        kind: "card",
        card: CARD,
      });
      const { messages } = await h.conversation.load();
      expect(messages.slice(-2).map(({ content }) => content)).toEqual([
        "[Card 11 Mar 07:00] The app showed the athlete a card with workout changes to send to intervals.icu: new Four by ten (1 h 30 min) on Thu 12 Mar; delete Easy spin (45 min) on Fri 13 Mar.",
        answer === "workout-sent"
          ? "[Card answered 11 Mar 07:00] Workout card: the athlete sent it. Sent: new Four by ten (1 h 30 min) on Thu 12 Mar. Not sent: delete Easy spin (45 min) on Fri 13 Mar."
          : "[Card answered 11 Mar 07:00] Workout card: the athlete closed it. Sent: new Four by ten (1 h 30 min) on Thu 12 Mar. Not sent: delete Easy spin (45 min) on Fri 13 Mar.",
      ]);
    }
  });

  it("tells the Coach to look in the calendar when it is unknown if a workout was sent", async () => {
    const h = await harness();
    await h.turn("turn-1", "07:00:00", "completed");
    await h.cards.postAfterTurn("turn-1", workoutCardId(SET_ID), CARD);
    await h.cards.resolve(workoutCardId(SET_ID), {
      answer: "workout-canceled",
      workouts: CARD.workouts.map((workout) => ({ ...workout, sent: "unknown" as const })),
    });
    const { messages } = await h.conversation.load();
    expect(messages.at(-1)?.content).toContain(
      "Sent: nothing. Not sent: nothing. Unknown, because intervals.icu gave no answer: new Four by ten (1 h 30 min) on Thu 12 Mar; delete Easy spin (45 min) on Fri 13 Mar. It can be in the calendar, so look there before you prepare it again. In the first minute after the send, an empty calendar proves nothing, because the workout can still arrive.",
    );
  });

  it("tells the Coach that a sent workout is in the calendar two times", async () => {
    const h = await harness();
    await h.turn("turn-1", "07:00:00", "completed");
    await h.cards.postAfterTurn("turn-1", workoutCardId(SET_ID), CARD);
    const [first, second] = SENT;
    await h.cards.resolve(workoutCardId(SET_ID), {
      answer: "workout-sent",
      workouts: [
        { ...first!, isTwice: true },
        { ...second!, sent: true },
      ],
    });
    const { messages } = await h.conversation.load();
    expect(messages.at(-1)?.content).toContain(
      "Not sent: nothing. In the calendar two times, because a late write arrived: new Four by ten (1 h 30 min) on Thu 12 Mar. Tell the athlete, who can delete one of them in intervals.icu.",
    );
  });

  it("leaves the other cards as they are", async () => {
    const h = await harness();
    expect(await h.cards.find(morningCheckCardId("1998-03-11"))).toBeNull();
  });
});

describe("the fake set passes the close cases of Delete history", () => {
  workoutCloseCases(fakeWorkoutSet);
});
