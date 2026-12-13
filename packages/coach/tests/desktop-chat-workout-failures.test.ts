import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COACH_EVENT_TAG } from "@enduragent/engine/sport";
import {
  desktopWorkoutCard,
  ride,
  type DesktopWorkoutCardHarness,
} from "./helpers/desktop-workout-card.js";
import { FIRST_ACCOUNT, SECOND_ACCOUNT } from "../../core/tests/helpers/filled-calendar.js";

const ACCEPTED = { status: "accepted" };
const ANSWER_LOST = { kind: "unsure", cause: "answer-lost", checking: null };
const APP_CLOSED = { kind: "unsure", cause: "app-closed", checking: null };
const WAITING = { ...ANSWER_LOST, checking: "check-again" };
const WAIT_MS = 60_000;
const NOT_SENT = { kind: "ready", note: "none" };

describe("a workout is never written without a press, never twice, and never to another account", () => {
  let chat: DesktopWorkoutCardHarness;
  beforeEach(async () => {
    chat = await desktopWorkoutCard();
  });
  afterEach(() => chat.close());

  const stateOf = async () => (await chat.card().view())?.state ?? "decided";

  it("the card is ready and the calendar got no write", async () => {
    await chat.reply("turn-1", [ride()]);
    expect(await stateOf()).toEqual(NOT_SENT);
    expect(chat.calendar.tried).toEqual([]);
    expect(chat.calendar.events()).toEqual([]);
  });

  it("Send then writes it exactly once", async () => {
    await chat.reply("turn-1", [ride()]);
    expect(await chat.press("send")).toEqual(ACCEPTED);
    expect(await stateOf()).toBe("decided");
    expect(chat.calendar.tried).toHaveLength(1);
    expect(chat.calendar.events()).toMatchObject([
      { name: "Steady 50", startDateLocal: "1998-03-05T00:00:00", type: "Ride" },
    ]);
  });

  it("a lost answer is looked up before another write", async () => {
    await chat.reply("turn-1", [ride()]);
    chat.calendar.nextWrites("lose-the-answer");
    await chat.press("send");
    expect(await stateOf()).toEqual(ANSWER_LOST);
    chat.calendar.looks.length = 0;
    await chat.press("check-again");
    expect(chat.calendar.looks).toEqual([FIRST_ACCOUNT]);
    expect(await stateOf()).toBe("decided");
    expect(chat.calendar.tried).toHaveLength(1);
  });

  it.each([
    ["duration", { durationSeconds: 4_200 }, { movingTime: 4_200 }],
    ["load", { trainingLoad: 61 }, { icuTrainingLoad: 61 }],
  ])(
    "a change of only the %s that never arrived stays unsure, and Check and try again writes it",
    async (_field, patch, written) => {
      const event = chat.calendar.add({
        category: "WORKOUT",
        name: "Tempo",
        startDateLocal: "1998-03-06T00:00:00",
        movingTime: 3_600,
        tags: [COACH_EVENT_TAG],
      });
      await chat.reply("turn-1", [{ kind: "edit", eventId: event.id, patch }]);
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      expect(await stateOf()).toEqual(ANSWER_LOST);
      expect(chat.calendar.events()).toMatchObject([{ movingTime: 3_600 }]);
      chat.h.now.ms += WAIT_MS;
      await chat.press("check-again");
      expect(await stateOf()).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(2);
      expect(chat.calendar.events()).toMatchObject([{ name: "Tempo", ...written }]);
    },
  );

  it("two presses write once", async () => {
    await chat.reply("turn-1", [ride()]);
    const seen = await chat.view();
    const results = await Promise.all([chat.press("send", seen), chat.press("send", seen)]);
    expect(results).toContainEqual(ACCEPTED);
    expect(results).toContainEqual({ status: "refused", reason: "gone" });
    expect(chat.calendar.tried).toHaveLength(1);
  });

  it("a press while the first write is on its way writes nothing, and Dismiss cannot close it", async () => {
    await chat.reply("turn-1", [ride()]);
    const { setId, revision } = await chat.view();
    const press = (name: "send" | "dismiss" | "cancel") =>
      chat.card().press({ kind: "workout", setId, revision, press: name });
    let answer: (() => void) | undefined;
    chat.calendar.now.beforeWrite = () => new Promise((resolve) => (answer = resolve));
    expect(await press("send")).toEqual(ACCEPTED);
    expect(await stateOf()).toEqual({ kind: "sending", done: 0 });
    for (const name of ["send", "dismiss", "cancel"] as const) {
      expect(await press(name)).toEqual({ status: "refused", reason: "gone" });
    }
    await expect.poll(() => answer).toBeDefined();
    answer?.();
    await chat.settled();
    expect(await stateOf()).toBe("decided");
    expect(chat.calendar.tried).toHaveLength(1);
  });

  it("the account changes after the first of three writes, and the other two go to no account", async () => {
    await chat.reply("turn-1", [
      ride({ name: "One" }),
      ride({ name: "Two", date: "1998-03-06" }),
      ride({ name: "Three", date: "1998-03-07" }),
    ]);
    chat.calendar.now.beforeWrite = () => void (chat.calendar.now.account = SECOND_ACCOUNT);
    await chat.press("send");
    expect(chat.calendar.tried).toMatchObject([{ account: FIRST_ACCOUNT, input: { name: "One" } }]);
    expect(await stateOf()).toEqual({ kind: "expired", cause: "account-changed" });
    expect(await chat.press("retry-remaining")).toEqual({ status: "refused", reason: "changed" });
    expect(chat.calendar.tried).toHaveLength(1);
  });

  it("Check and try again on another account looks nowhere and writes nothing", async () => {
    await chat.reply("turn-1", [ride()]);
    chat.calendar.nextWrites("never-arrives");
    await chat.press("send");
    const seen = await chat.view();
    chat.calendar.looks.length = 0;
    chat.calendar.now.account = SECOND_ACCOUNT;
    expect(await chat.press("check-again", seen)).toEqual(ACCEPTED);
    expect(chat.calendar.looks).toEqual([]);
    expect(chat.calendar.tried).toHaveLength(1);
    expect(await stateOf()).toEqual({ kind: "expired", cause: "account-changed" });
  });

  it.each([
    ["is there", "lose-the-answer", true, "workout-sent", true],
    ["is not there, so it can still arrive", "never-arrives", true, "workout-canceled", "unknown"],
    ["cannot be looked up", "lose-the-answer", false, "workout-canceled", "unknown"],
  ] as const)(
    "Dismiss on an unsure card looks once, writes nothing, and saves what it knows: the workout %s",
    async (_name, fate, readable, answer, sent) => {
      await chat.reply("turn-1", [ride()]);
      chat.calendar.nextWrites(fate);
      await chat.press("send");
      chat.calendar.now.readable = readable;
      expect(await chat.press("dismiss")).toEqual({ status: "accepted" });
      expect(await chat.card().view()).toBeNull();
      expect(await chat.results()).toMatchObject([{ answer, workouts: [{ sent }] }]);
      expect(chat.calendar.tried).toHaveLength(1);
    },
  );

  describe("Check and try again inside the waiting time", () => {
    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await chat.reply("turn-1", [ride()]);
      chat.calendar.nextWrites("arrives-late");
      await chat.press("send");
      expect(await chat.press("check-again")).toEqual(ACCEPTED);
      expect(await stateOf()).toEqual(WAITING);
    });
    afterEach(() => void vi.useRealTimers());
    const pass = async (ms: number) => {
      chat.h.now.ms += ms;
      await vi.advanceTimersByTimeAsync(ms);
      await chat.settled();
    };

    it("looks again by itself when the time is over, and only then writes", async () => {
      await pass(WAIT_MS - 1);
      expect(await stateOf()).toEqual(WAITING);
      expect(chat.calendar.tried).toHaveLength(1);
      await pass(1);
      expect(await stateOf()).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(2);
      expect(await chat.results()).toMatchObject([{ answer: "workout-sent" }]);
    });

    it("a late write that arrives meanwhile makes no second workout", async () => {
      chat.calendar.deliverLateWrites();
      await pass(WAIT_MS);
      expect(await stateOf()).toBe("decided");
      expect(chat.calendar.events()).toHaveLength(1);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("Dismiss works at once, and nothing is written later", async () => {
      expect(await chat.press("dismiss")).toEqual(ACCEPTED);
      expect(await chat.results()).toMatchObject([
        { answer: "workout-canceled", workouts: [{ sent: "unknown" }] },
      ]);
      await pass(WAIT_MS);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("a quit does not wait for it", async () => {
      const { invocations } = chat.ports();
      await invocations.closeAdmission().drain();
      await chat.card().turnEnded("turn-1", "stored");
      chat.h.now.ms += WAIT_MS;
      await vi.advanceTimersByTimeAsync(WAIT_MS);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("the timer does not keep the coach process alive", async () => {
      await chat.press("dismiss");
      await chat.reply("turn-2", [ride({ date: "1998-03-06" })]);
      chat.calendar.nextWrites("never-arrives");
      await chat.press("send");
      const timers = vi.spyOn(globalThis, "setTimeout");
      await chat.press("check-again");
      const planned = timers.mock.calls.findIndex(([, ms]) => ms === WAIT_MS);
      expect(timers.mock.results[planned]?.value.hasRef()).toBe(false);
    });

    it("two copies count as sent, stay in the calendar, and the result says so", async () => {
      chat.calendar.nextWrites("lose-the-answer");
      await pass(WAIT_MS);
      expect(await stateOf()).toEqual(ANSWER_LOST);
      chat.calendar.deliverLateWrites();
      await chat.press("check-again");
      expect(chat.calendar.events()).toHaveLength(2);
      expect(await chat.results()).toMatchObject([
        { answer: "workout-sent", workouts: [{ sent: true, isTwice: true }] },
      ]);
    });

    it("a look that is due while no new work is allowed starts when it is allowed again", async () => {
      const fence = chat.ports().invocations.closeAdmission();
      await fence.drain();
      chat.h.now.ms += WAIT_MS;
      await vi.advanceTimersByTimeAsync(WAIT_MS + 5_000);
      expect(await stateOf()).toEqual(WAITING);
      expect(fence.reopen()).toBe(true);
      await pass(1_000);
      expect(await stateOf()).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(2);
    });

    it("after Dismiss, the same request waits and shows the late workout", async () => {
      await chat.press("dismiss");
      await chat.reply("turn-2", [ride()]);
      expect(await chat.press("send")).toEqual(ACCEPTED);
      await chat.settled();
      expect(await stateOf()).toEqual(WAITING);
      expect(chat.calendar.tried).toHaveLength(1);
      chat.calendar.deliverLateWrites();
      await pass(WAIT_MS);
      expect(await stateOf()).toMatchObject({ kind: "ready", note: "day-changed" });
      expect(chat.calendar.events()).toHaveLength(1);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("a new reply does not wait for it", async () => {
      await chat.storeTurn("turn-2");
      expect(await chat.entries()).toContain("turn: turn-2");
      expect(await stateOf()).toEqual(WAITING);
    });
  });

  describe("for each failure, the write was tried and the calendar has the workout at most once", () => {
    const tryAgain = { send: "send", again: "check-again", rest: "retry-remaining" } as const;
    const failures = [
      {
        name: "a lost answer, and the workout arrived",
        fail: () => chat.calendar.nextWrites("lose-the-answer"),
        shows: ANSWER_LOST,
        next: tryAgain.again,
      },
      {
        name: "a lost answer, and the workout never arrived",
        fail: () => chat.calendar.nextWrites("never-arrives"),
        shows: ANSWER_LOST,
        next: tryAgain.again,
      },
      {
        name: "a refused write",
        fail: () => chat.calendar.nextWrites("refuse"),
        shows: { kind: "partial", done: 0 },
        next: tryAgain.rest,
      },
    ];
    it.each(failures)("$name", async ({ fail, shows, next }) => {
      await chat.reply("turn-1", [ride()]);
      fail();
      await chat.press("send");
      expect(await stateOf()).toEqual(shows);
      expect(chat.calendar.tried).toHaveLength(1);
      chat.h.now.ms += WAIT_MS;
      await chat.press(next);
      expect(await stateOf()).toBe("decided");
      expect(chat.calendar.events()).toHaveLength(1);
    });

    it.each([
      ["before", "the-app-quits-first", { kind: "partial", done: 0 }, 2],
      ["after", "the-app-quits-after", "decided", 1],
    ] as const)("the app closed, %s the workout arrived", async (_when, fate, shows, writes) => {
      await chat.reply("turn-1", [ride()]);
      chat.calendar.nextWrites(fate);
      const { setId, revision } = await chat.view();
      await chat.card().press({ kind: "workout", setId, revision, press: "send" });
      await expect.poll(() => chat.calendar.tried.length).toBe(1);
      chat.calendar.now.online = false;
      chat.restart();
      expect(await stateOf()).toEqual(APP_CLOSED);
      expect(chat.calendar.tried).toHaveLength(1);

      chat.calendar.now.online = true;
      chat.h.now.ms += WAIT_MS;
      await expect.poll(stateOf).toEqual(shows);
      expect(chat.calendar.tried).toHaveLength(1);
      if (shows !== "decided") await chat.press("retry-remaining");
      expect(await stateOf()).toBe("decided");
      expect(chat.calendar.tried).toHaveLength(writes);
      expect(chat.calendar.events()).toHaveLength(1);
    });

    it("a changed day", async () => {
      chat.calendar.add({
        category: "WORKOUT",
        name: "Was there",
        startDateLocal: "1998-03-05T00:00:00",
      });
      await chat.reply("turn-1", [ride()]);
      chat.calendar.add({
        category: "WORKOUT",
        name: "Group ride",
        startDateLocal: "1998-03-05T00:00:00",
        movingTime: 7_200,
      });
      const seen = await chat.view();
      await chat.press("send");
      expect(await stateOf()).toEqual({
        kind: "ready",
        note: "day-changed",
        newOnDay: [{ date: "1998-03-05", name: "Group ride", durationSeconds: 7_200 }],
      });
      expect(chat.calendar.tried).toEqual([]);
      expect(await chat.press("send", seen)).toEqual({ status: "refused", reason: "changed" });
      await chat.press("send");
      expect(chat.calendar.events().map(({ name }) => name)).toEqual([
        "Was there",
        "Group ride",
        "Steady 50",
      ]);
    });

    it.each([
      ["key", "not-connected", { account: null }, { account: FIRST_ACCOUNT }],
      ["network", "unreachable", { online: false }, { online: true }],
    ] as const)("a start with no %s", async (_what, note, without, withIt) => {
      Object.assign(chat.calendar.now, without);
      await chat.reply("turn-1", [ride()]);
      expect(await stateOf()).toEqual(NOT_SENT);
      await chat.press("send");
      expect(await stateOf()).toEqual({ kind: "ready", note });
      expect(chat.calendar.tried).toEqual([]);

      Object.assign(chat.calendar.now, withIt);
      await chat.press("send");
      expect(await stateOf()).toBe("decided");
      expect(chat.calendar.events()).toHaveLength(1);
      expect(chat.calendar.tried).toHaveLength(1);
    });

    it("a set without Send has none, whatever else happens", async () => {
      await chat.reply("turn-1", [ride()]);
      chat.restart();
      await chat.view();
      chat.calendar.now.account = SECOND_ACCOUNT;
      chat.ports().signals.changed({ kind: "everything" });
      await chat.view();
      await chat.card().closePostedBefore(Number.MAX_SAFE_INTEGER);
      await chat.settled();
      expect(chat.calendar.tried).toEqual([]);
      expect(chat.calendar.events()).toEqual([]);
    });
  });
});
