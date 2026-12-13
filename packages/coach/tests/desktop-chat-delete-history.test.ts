import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationHistoryScope, WorkoutCardView } from "@enduragent/coach-contract";
import {
  fails,
  gate,
  hangs,
  liveChat,
  refuses,
  steady,
  type LiveChat,
} from "./helpers/live-chat.js";
import {
  fakeWorkoutSet,
  workoutCloseCases,
  type OpenWorkoutSet,
} from "./helpers/workout-close-cases.js";
import { required } from "./helpers/record-old-desktop-home.js";

const workout = vi.hoisted(() => ({ set: null as OpenWorkoutSet | null, sending: false }));

vi.mock("../src/desktop-chat/workout-card.js", async (original) => {
  const real = await original<typeof import("../src/desktop-chat/workout-card.js")>();
  return {
    createWorkoutCard: (...given: Parameters<typeof real.createWorkoutCard>) => ({
      ...real.createWorkoutCard(...given),
      closePostedBefore: async (beforeMs: number) =>
        (await workout.set?.close.closePostedBefore(beforeMs)) ?? "closed",
      view: async () => (workout.sending ? SENDING : null),
    }),
  };
});

const POSTED_AT_MS = Date.parse("1998-03-03T13:00:00.000Z");
const SENDING: WorkoutCardView = {
  setId: "set-1",
  revision: 1,
  entrySeq: null,
  workouts: [],
  state: { kind: "sending" },
} as never;

describe("the fake set of these tests", () => workoutCloseCases(fakeWorkoutSet));

describe("Delete history, in the real coach process", () => {
  let live: LiveChat;
  beforeEach(() => {
    workout.set = null;
    workout.sending = false;
  });
  afterEach(() => live.close());

  const erase = (scope: ConversationHistoryScope = "everything") =>
    required(live.coach.operations.deleteConversationHistory)({ scope });
  const row = async () =>
    (await required(live.coach.operations.getConversationHistory)({})).refusal;
  const refusedFor = async (reason: string) => {
    expect(await row()).toBe(reason);
    expect(await erase()).toEqual({ schemaVersion: 2, status: "refused", reason });
  };

  it("everything closes the workout and the question", async () => {
    live = await liveChat("plan-check");
    live.ai.reply = live.asksWhichDay;
    await live.send("Where does my long ride go?");
    await live.until(({ question }) => question?.answer, "open");
    await live.quiet();
    workout.set = await fakeWorkoutSet("ready", POSTED_AT_MS);
    expect(await row()).toBeNull();
    expect(await erase()).toMatchObject({ status: "deleted" });
    expect(await workout.set.isOpen()).toBe(false);
    expect(await live.state()).toMatchObject({ items: [], question: null, waiting: [] });

    live.ai.reply = steady;
    await live.send("A new start");
    await live.asked(["Where does my long ride go?", "A new start"]);
    expect((await live.quiet()).items.map(({ entry }) => entry)).toMatchObject([
      { kind: "turn", athleteText: "A new start" },
    ]);
  });

  describe("each of the five reasons is named", () => {
    it("a reply runs", async () => {
      live = await liveChat("plan-check", { reply: hangs });
      await live.send("One");
      await live.asked(["One"]);
      await live.send("Two");
      await refusedFor("reply-running");
    });

    it("a reply stopped", async () => {
      live = await liveChat("plan-check", { reply: fails });
      await live.send("One");
      await live.until(({ stopped }) => stopped?.reason, "unknown");
      await live.send("Two");
      await refusedFor("reply-stopped");
      const turnId = (await live.state()).stopped?.turnId ?? "";
      await live.spendsMoreThan(2);
      await live.act({ kind: "discard", turnId });
      await refusedFor("message-waiting");
    });

    it("a message waits", async () => {
      live = await liveChat("plan-check", { reply: refuses });
      const submissionId = await live.send("One");
      await live.until(({ sending }) => sending.kind, "ai-refused");
      await refusedFor("message-waiting");
      await live.act({ kind: "remove", submissionId });
      expect(await row()).toBeNull();
      expect(await erase()).toMatchObject({ status: "deleted" });
    });

    it("an option waits", async () => {
      live = await liveChat("option-saved", { reply: refuses });
      const { stopped } = await live.state();
      await live.act({ kind: "retry", turnId: stopped?.turnId ?? "" });
      const { question } = await live.until(({ sending }) => sending.kind, "ai-refused");
      await refusedFor("option-waiting");
      await live.act({ kind: "skip-question", questionId: question?.questionId ?? "" });
      expect(await erase()).toMatchObject({ status: "deleted" });
    });

    it("a workout is being sent, and nothing is deleted", async () => {
      live = await liveChat("plan-check");
      const before = await live.state();
      workout.set = await fakeWorkoutSet("sending", POSTED_AT_MS);
      workout.sending = true;
      await refusedFor("workout-sending");
      expect((await live.state()).items).toEqual(before.items);
    });
  });

  it("a range that does not reach the card keeps it", async () => {
    live = await liveChat("plan-check");
    const before = await live.state();
    for (const state of ["ready", "sending"] as const) {
      workout.set = await fakeWorkoutSet(state, POSTED_AT_MS);
      expect(await erase("older-than-90-days")).toMatchObject({ status: "deleted" });
      expect(await workout.set.isOpen()).toBe(true);
    }
    expect((await live.state()).items).toEqual(before.items);
  });

  it("a message sent during a delete gets its reply, and a repeat after it gets none", async () => {
    live = await liveChat("plan-check");
    const [closing, close] = [gate(), gate()];
    const closePostedBefore = () => {
      closing.open();
      return close.opened.then(() => "closed" as const);
    };
    workout.set = { isOpen: async () => true, close: { closePostedBefore } };
    const erasing = erase();
    await closing.opened;
    const order: string[] = [];
    const sending = live.send("One").finally(() => order.push("sent"));
    await live.state();
    order.push("erased");
    close.open();
    expect(await erasing).toMatchObject({ status: "deleted" });
    const submissionId = await sending;
    expect(order).toEqual(["erased", "sent"]);
    await live.asked(["One"]);
    expect((await live.quiet()).items).toHaveLength(1);
    expect(await erase()).toMatchObject({ status: "deleted" });
    await live.restart();
    await live.send("One", { submissionId });
    await live.waits(15_000);
    expect(await live.state()).toMatchObject({ items: [], waiting: [], reply: null });
    expect(live.ai.asked).toEqual(["One"]);
  });
});
