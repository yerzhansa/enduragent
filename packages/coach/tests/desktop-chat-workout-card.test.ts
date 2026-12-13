import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkoutCardViewSchema, type UsageEvent } from "@enduragent/coach-contract";
import { withUsageTurnRecorder } from "@enduragent/core";
import type { PreparedChange } from "@enduragent/engine";
import { COACH_EVENT_TAG } from "@enduragent/engine/sport";
import {
  desktopWorkoutCard,
  ride,
  type DesktopWorkoutCardHarness,
} from "./helpers/desktop-workout-card.js";
import { FIRST_ACCOUNT, SECOND_ACCOUNT } from "../../core/tests/helpers/filled-calendar.js";

const READY = { kind: "ready", note: "none" };
const IN_ORDER = ["turn: turn-1", "card: Steady 50"];
const steps = (minutes: number) => [
  {
    type: "warmup",
    duration: { value: 10, unit: "minutes" },
    power: { kind: "watts", value: 100 },
  },
  {
    type: "set",
    repeat: 4,
    interval: {
      type: "interval",
      duration: { value: 10, unit: "minutes" },
      power: { kind: "watts", low: 200, high: 220 },
    },
    recovery: {
      type: "rest",
      duration: { value: 5, unit: "minutes" },
      power: { kind: "percent_ftp", value: 50 },
    },
  },
  {
    type: "cooldown",
    duration: { value: minutes - 70, unit: "minutes" },
    power: { kind: "watts", value: 90 },
  },
];

describe("the workout card in the desktop Chat", () => {
  let chat: DesktopWorkoutCardHarness;
  beforeEach(async () => {
    chat = await desktopWorkoutCard();
  });
  afterEach(() => chat.close());

  const complete = (...changes: PreparedChange[]) => ({ kind: "complete" as const, changes });
  const sentWorkout = (name = "Tempo") =>
    chat.calendar.add({
      category: "WORKOUT",
      name,
      startDateLocal: "1998-03-06T00:00:00",
      movingTime: 3_600,
      description: "- 60m 150w",
      tags: [COACH_EVENT_TAG],
    });

  describe("its place in the conversation", () => {
    it("the order is message, reply, card, also after a restart", async () => {
      await chat.prepared("turn-1", complete(ride()));
      expect((await chat.view()).entrySeq).toBeNull();
      expect(await chat.entries()).toEqual([]);
      await chat.storeTurn("turn-1");
      expect(await chat.entries()).toEqual(IN_ORDER);
      const before = await chat.view();
      expect(before.entrySeq).toBe(2);
      expect(WorkoutCardViewSchema.parse(before)).toEqual(before);

      chat.restart();
      expect(await chat.view()).toEqual(before);
      await chat.h.turn("turn-2", "1998-03-03T09:30:00Z");
      expect(await chat.entries()).toEqual([...IN_ORDER, "turn: turn-2"]);
    });

    it("a quit between the commit and the turn, then Retry, keeps that order", async () => {
      await chat.prepared("turn-1", complete(ride()));
      chat.stopTurn("turn-1");
      chat.restart();
      expect((await chat.view()).entrySeq).toBeNull();
      await chat.card().turnEnded("turn-0", "stored");
      expect(await chat.entries()).toEqual([]);

      const retry = await chat.prepared("turn-1", complete(ride({ name: "Other" })));
      expect(retry).toEqual({ kind: "prepared", changeCount: 1, alreadyMade: true });
      await chat.storeTurn("turn-1");
      expect(await chat.entries()).toEqual(IN_ORDER);
    });

    it("a quit after the turn was stored and before the entry posts the card at the next start", async () => {
      await chat.prepared("turn-1", complete(ride()));
      await chat.h.turn("turn-1", "1998-03-03T09:00:00Z");
      chat.restart();
      await chat.view();
      await expect.poll(() => chat.entries()).toEqual(IN_ORDER);
    });

    it("a set whose turn was not stored, and that nothing waits for, gets its entry at the next start", async () => {
      await chat.prepared("turn-1", complete(ride()));
      chat.restart();
      await chat.view();
      await expect.poll(() => chat.entries()).toEqual(["card: Steady 50"]);
    });

    it.each(["Discard", "Remove", "Skip"])(
      "%s of a turn that the app quit after its set was saved posts the card entry",
      async () => {
        await chat.prepared("turn-1", complete(ride()));
        chat.stopTurn("turn-1");
        chat.restart();
        await chat.view();
        expect(await chat.entries()).toEqual([]);
        await chat.leaveTurn("turn-1");
        expect(await chat.entries()).toEqual(["card: Steady 50"]);
        expect((await chat.view()).entrySeq).toBe(1);
      },
    );

    it("waits while old conversations still move, and is posted when the move ends", async () => {
      const { ports } = chat;
      const { cards } = ports();
      const moving = { ...cards, postAfterTurn: async () => null };
      Object.assign(ports(), { cards: moving });
      await chat.reply("turn-1", [ride()]);
      expect(await chat.entries()).toEqual(["turn: turn-1"]);
      Object.assign(ports(), { cards });
      ports().signals.changed({ kind: "everything" });
      await expect.poll(() => chat.entries()).toEqual(IN_ORDER);
    });

    it.each([
      ["send", "workout-sent"],
      ["cancel", "workout-canceled"],
    ] as const)(
      "%s before the card entry exists posts the result together with the entry",
      async (press, answer) => {
        await chat.prepared("turn-1", complete(ride()));
        chat.stopTurn("turn-1");
        expect(await chat.press(press)).toEqual({ status: "accepted" });
        expect(await chat.entries()).toEqual([]);
        await chat.storeTurn("turn-1");
        expect(await chat.entries()).toEqual([...IN_ORDER, answer]);
        expect(await chat.results()).toEqual([
          {
            answer,
            workouts: [
              {
                change: "create",
                name: "Steady 50",
                date: "1998-03-05",
                durationS: 3_000,
                sent: press === "send",
              },
            ],
          },
        ]);
      },
    );

    it("a result that could not be saved comes at the next start", async () => {
      await chat.reply("turn-1", [ride()]);
      const { cards } = chat.ports();
      Object.assign(chat.ports(), { cards: { ...cards, resolve: async () => undefined } });
      await chat.press("send");
      expect(await chat.entries()).toEqual(IN_ORDER);
      chat.restart();
      expect(await chat.card().view()).toBeNull();
      await expect.poll(() => chat.entries()).toEqual([...IN_ORDER, "workout-sent"]);
    });

    it("a failed save is told once, and the Chat then reads the card again", async () => {
      await chat.reply("turn-1", [ride()]);
      const { cards, signals } = chat.ports();
      const resolve = async () => Promise.reject(new Error("The disk is full."));
      Object.assign(chat.ports(), { cards: { ...cards, resolve } });
      await chat.press("send");
      const parts: string[] = [];
      signals.listen(({ kind }) => void parts.push(kind));
      await expect(chat.card().view()).rejects.toThrow("The disk is full.");
      expect(parts).toEqual(["rest"]);
      expect(await chat.card().view()).toBeNull();
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("a result that was not posted before the next card still comes", async () => {
      await chat.prepared("turn-1", complete(ride()));
      chat.stopTurn("turn-1");
      await chat.press("send");
      await chat.prepared("turn-2", complete(ride({ name: "Next" })));
      await chat.h.turn("turn-1", "1998-03-03T09:00:00Z");
      await chat.storeTurn("turn-2");
      const entries = await chat.entries();
      expect(entries.filter((line) => line.startsWith("card"))).toHaveLength(2);
      expect(entries).toContain("workout-sent");
      expect((await chat.view()).workouts[0]?.after?.name).toBe("Next");
    });
  });

  describe("what it shows", () => {
    const asked = { preparation: { kind: "complete", changes: [] as unknown[] } };
    const toolCall = (change: unknown) => ({
      preparation: { ...asked.preparation, changes: [change] },
    });

    it("50 min asked and 90 min of steps go from the tool input to a card with both times, also after a restart", async () => {
      const preparation = await chat.toolInput(
        toolCall({
          kind: "add-cycling",
          date: "1998-03-05",
          askedDurationMinutes: 50,
          workout: { name: "Sweet spot", steps: steps(90) },
        }),
      );
      await chat.prepared("turn-1", preparation);
      await chat.storeTurn("turn-1");
      const shown = await chat.view();
      expect(shown.workouts).toMatchObject([
        {
          change: "create",
          before: null,
          after: { durationSeconds: 5_400, power: null },
          mismatch: { askedSeconds: 3_000, stepsSeconds: 5_400 },
          delivery: "not-tried",
        },
      ]);
      expect(shown.workouts[0]?.after?.steps).toMatchObject([
        { kind: "step", intent: "warmup", seconds: 600 },
        {
          kind: "repeat",
          times: 4,
          steps: [
            { seconds: 600, target: { kind: "steady", unit: "watts", low: 200, high: 220 } },
            { seconds: 300, target: { kind: "steady", unit: "percent_ftp", low: 50, high: 50 } },
          ],
        },
        { kind: "step", intent: "cooldown", seconds: 1_200 },
      ]);
      chat.restart();
      expect(await chat.view()).toEqual(shown);
    });

    it("a change of a sent workout with new steps also shows both times, and a strength workout shows no mismatch", async () => {
      const { id } = sentWorkout();
      await chat.prepared(
        "turn-1",
        await chat.toolInput(
          toolCall({
            kind: "edit",
            eventId: id,
            askedDurationMinutes: 50,
            patch: { structure: { steps: steps(90) } },
          }),
        ),
      );
      await chat.storeTurn("turn-1");
      expect((await chat.view()).workouts).toMatchObject([
        {
          change: "change",
          before: { name: "Tempo", durationSeconds: 3_600 },
          after: { name: "Tempo", durationSeconds: 5_400 },
          mismatch: { askedSeconds: 3_000, stepsSeconds: 5_400 },
        },
      ]);
      await chat.press("cancel");

      await chat.prepared(
        "turn-2",
        await chat.toolInput(
          toolCall({
            kind: "add-strength",
            date: "1998-03-05",
            name: "Legs",
            durationMinutes: 40,
            effort: "Moderate",
            description: "Squats and lunges",
          }),
        ),
      );
      expect((await chat.view()).workouts).toMatchObject([
        { after: { durationSeconds: 2_400, steps: [], power: null }, mismatch: null },
      ]);
    });

    it("steps that add up to the asked time show no mismatch", async () => {
      const preparation = await chat.toolInput(
        toolCall({
          kind: "add-cycling",
          date: "1998-03-05",
          askedDurationMinutes: 90,
          workout: { name: "Sweet spot", steps: steps(90) },
        }),
      );
      await chat.prepared("turn-1", preparation);
      await chat.storeTurn("turn-1");
      expect((await chat.view()).workouts[0]?.mismatch).toBeNull();
    });

    it("a deleted workout has no version after the change", async () => {
      const { id } = sentWorkout();
      await chat.reply("turn-1", [{ kind: "delete", eventId: id }]);
      expect((await chat.view()).workouts).toMatchObject([
        { change: "delete", before: { name: "Tempo" }, after: null, mismatch: null },
      ]);
    });
  });

  it("its usage events go to the sender of the app, with no workout content", async () => {
    const events: UsageEvent[] = [];
    const recorder = { record: (event: UsageEvent) => void events.push(event) };
    Object.assign(chat.ports(), {
      recorded: <T extends object>(target: T) => withUsageTurnRecorder(target, recorder),
    });
    await chat.reply("turn-1", [ride()]);
    await chat.press("send");
    expect(events).toEqual([
      { name: "workout_review_shown", properties: { workout_count: 1 } },
      { name: "workout_review_sent", properties: { workout_count: 1 } },
    ]);
  });

  describe("one card at a time", () => {
    it("a different workout does not change the waiting card without replace", async () => {
      await chat.reply("turn-1", [ride()]);
      const before = await chat.view();
      expect(await chat.reply("turn-2", [ride({ name: "Other" })])).toMatchObject({
        kind: "refused",
      });
      expect(await chat.view()).toEqual(before);
    });

    it("a change updates the one card", async () => {
      await chat.reply("turn-1", [ride()]);
      const before = await chat.view();
      const base = { setId: before.setId, revision: before.revision };
      const change = chat.attempt("turn-2");
      await change.prepare({ kind: "replace", base, changes: [ride({ name: "Shorter" })] });
      expect(await chat.view()).toEqual({ ...before, state: { kind: "updating" } });
      await change.settle("commit");
      await chat.storeTurn("turn-2");
      const after = await chat.view();
      expect(after).toMatchObject({ setId: before.setId, entrySeq: before.entrySeq, state: READY });
      expect(after.workouts[0]?.after?.name).toBe("Shorter");
      expect(await chat.entries()).toEqual([...IN_ORDER, "turn: turn-2"]);
    });

    it("a Plan workout cannot be put on the workout card", async () => {
      const plan = chat.calendar.add({
        category: "WORKOUT",
        name: "From the Plan",
        startDateLocal: "1998-03-06T00:00:00",
        externalId: "cycling-coach:plan:01J00000000000000000000001",
        tags: [COACH_EVENT_TAG],
      });
      for (const change of [
        { kind: "delete", eventId: plan.id },
        { kind: "edit", eventId: plan.id, patch: { name: "Other" } },
      ] as const) {
        expect(await chat.reply(`turn-${change.kind}`, [change])).toMatchObject({
          kind: "refused",
        });
      }
      expect(await chat.card().view()).toBeNull();
    });
  });

  describe("Stop and Retry", () => {
    it.each(["Stop", "a failure", "a quit"])(
      "Retry after %s during the preparation makes the card, and a late call of the stopped attempt is refused",
      async (how) => {
        const stopped = chat.attempt("turn-1");
        expect(await stopped.prepare(complete(ride()))).toMatchObject({ kind: "prepared" });
        if (how === "a quit") chat.restart();
        else await stopped.settle("abandon");
        expect(await chat.card().view()).toBeNull();

        const retry = chat.attempt("turn-1");
        expect(await retry.prepare(complete(ride({ name: "Retried" })))).toEqual({
          kind: "prepared",
          changeCount: 1,
        });
        expect(await stopped.prepare(complete(ride({ name: "Late" })))).toMatchObject({
          kind: "refused",
        });
        await stopped.settle("abandon");
        await stopped.settle("commit");
        await retry.settle("commit");
        await chat.storeTurn("turn-1");
        expect((await chat.view()).workouts[0]?.after?.name).toBe("Retried");
        expect(await chat.entries()).toEqual(["turn: turn-1", "card: Retried"]);
      },
    );

    it("a new attempt that comes before the old one ended keeps the waiting card", async () => {
      await chat.reply("turn-1", [ride()]);
      const { setId, revision } = await chat.view();
      const base = { setId, revision };
      const old = chat.attempt("turn-2");
      await old.prepare({ kind: "replace", base, changes: [ride({ name: "Old" })] });
      const retry = chat.attempt("turn-2");
      const changes = [ride({ name: "Retried" })];
      expect(await retry.prepare({ kind: "replace", base, changes })).toMatchObject({
        kind: "prepared",
      });
      await old.settle("commit");
      expect((await chat.view()).state).toEqual({ kind: "updating" });
      await retry.settle("commit");
      expect(await chat.view()).toMatchObject({
        setId,
        workouts: [{ after: { name: "Retried" } }],
      });
    });

    it("the tool call starts, Stop ends the reply, no card stays, and the next request makes one", async () => {
      const stopped = chat.attempt("turn-1");
      await stopped.prepare(complete(ride()));
      await stopped.settle("abandon");
      await chat.leaveTurn("turn-1");
      expect(await chat.card().view()).toBeNull();
      expect(await chat.entries()).toEqual([]);
      await chat.reply("turn-2", [ride()]);
      expect(await chat.entries()).toEqual(["turn: turn-2", "card: Steady 50"]);
    });

    it.each(["is still open", "send", "cancel"] as const)(
      "Retry of a turn that already committed its set returns that set and makes no second card: %s",
      async (press) => {
        await chat.prepared("turn-1", complete(ride()));
        chat.stopTurn("turn-1");
        if (press !== "is still open") await chat.press(press);
        chat.restart();
        expect(await chat.prepared("turn-1", complete(ride({ name: "Second" })))).toEqual({
          kind: "prepared",
          changeCount: 1,
          alreadyMade: true,
        });
        await chat.storeTurn("turn-1");
        const result = { send: ["workout-sent"], cancel: ["workout-canceled"] };
        expect(await chat.entries()).toEqual([
          ...IN_ORDER,
          ...(press === "is still open" ? [] : result[press]),
        ]);
        expect(chat.calendar.tried).toHaveLength(press === "send" ? 1 : 0);
      },
    );
  });

  describe("what cannot be sent", () => {
    it("a workout whose day passed cannot be sent", async () => {
      await chat.reply("turn-1", [ride()]);
      chat.h.now.ms = Date.parse("1998-03-06T00:00:01Z");
      const { state } = await chat.view();
      expect(state).toEqual({ kind: "expired", cause: "day-passed" });
      expect(await chat.press("send")).toEqual({ status: "refused", reason: "changed" });
      expect(chat.calendar.tried).toEqual([]);
      expect(await chat.press("dismiss")).toEqual({ status: "accepted" });
      expect(await chat.card().view()).toBeNull();
      expect(await chat.entries()).toEqual([...IN_ORDER, "workout-canceled"]);
    });

    it("a new request after its day passed posts one result, and then the new card", async () => {
      await chat.reply("turn-1", [ride()]);
      chat.h.now.ms = Date.parse("1998-03-06T00:00:01Z");
      const request = complete(ride({ name: "New day", date: "1998-03-07" }));
      expect(await chat.prepared("turn-2", request)).toEqual({ kind: "prepared", changeCount: 1 });
      await expect.poll(() => chat.entries()).toEqual([...IN_ORDER, "workout-canceled"]);
      await chat.h.turn("turn-2", "1998-03-06T00:01:00Z");
      await chat.card().turnEnded("turn-2", "stored");
      expect(await chat.entries()).toEqual([
        ...IN_ORDER,
        "workout-canceled",
        "turn: turn-2",
        "card: New day",
      ]);
      expect((await chat.view()).state).toEqual(READY);
    });

    it("a new request closes a card for another account that was never sent, and makes a new one", async () => {
      await chat.reply("turn-1", [ride()]);
      chat.calendar.now.account = SECOND_ACCOUNT;
      const result = await chat.reply("turn-2", [ride({ name: "New" })]);
      expect(result).toEqual({ kind: "prepared", changeCount: 1 });
      expect(await chat.press("send")).toEqual({ status: "accepted" });
      expect(chat.calendar.events(SECOND_ACCOUNT).map(({ name }) => name)).toEqual(["New"]);
      expect(chat.calendar.events(FIRST_ACCOUNT)).toEqual([]);
    });

    it.each([
      ["refuse", "another account"],
      ["lose-the-answer", "another account"],
      ["refuse", "a passed day"],
      ["lose-the-answer", "a passed day"],
    ] as const)(
      "a new request closes nothing of a card that was sent in part or is unsure: %s, and then %s",
      async (fate, then) => {
        await chat.reply("turn-1", [ride(), ride({ name: "Two", date: "1998-03-06" })]);
        chat.calendar.nextWrites(null, fate);
        await chat.press("send");
        if (then === "a passed day") chat.h.now.ms = Date.parse("1998-03-07T10:00:00.000Z");
        else chat.calendar.now.account = SECOND_ACCOUNT;
        const later = complete(ride({ date: "1998-03-20" }));
        expect(await chat.prepared("turn-2", later)).toMatchObject({
          kind: "refused",
          message: expect.stringContaining("The athlete must press Dismiss"),
        });
        expect(await chat.entries()).toEqual(IN_ORDER);
      },
    );

    it("a card for another account cannot be sent", async () => {
      await chat.reply("turn-1", [ride()]);
      await chat.view();
      chat.calendar.now.account = SECOND_ACCOUNT;
      await chat.view();
      await expect
        .poll(async () => (await chat.view()).state)
        .toEqual({ kind: "expired", cause: "account-changed" });
      expect(await chat.press("send")).toEqual({ status: "refused", reason: "changed" });
      expect(chat.calendar.tried).toEqual([]);
    });

    it("a card that was sent in part for another account shows what was sent, and Retry remaining is back with the first account", async () => {
      await chat.reply("turn-1", [ride(), ride({ name: "Two", date: "1998-03-06" })]);
      chat.calendar.nextWrites(null, "refuse");
      await chat.press("send");
      expect((await chat.view()).state).toEqual({ kind: "partial", done: 1 });

      chat.calendar.now.account = SECOND_ACCOUNT;
      await expect
        .poll(async () => (await chat.view()).state)
        .toEqual({ kind: "expired", cause: "account-changed" });
      expect((await chat.view()).workouts.map(({ delivery }) => delivery)).toEqual([
        "sent",
        "refused",
      ]);

      chat.calendar.now.account = FIRST_ACCOUNT;
      await expect
        .poll(async () => (await chat.view()).state)
        .toEqual({ kind: "partial", done: 1 });
      expect(await chat.press("retry-remaining")).toEqual({ status: "accepted" });
      expect(await chat.entries()).toEqual([...IN_ORDER, "workout-sent"]);
      expect(chat.calendar.events(SECOND_ACCOUNT)).toEqual([]);
    });
  });
});
