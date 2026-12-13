import { afterEach, describe, expect, it } from "vitest";
import { SECOND_ACCOUNT } from "../../core/tests/helpers/filled-calendar.js";
import {
  desktopWorkoutCard,
  ride,
  type DesktopWorkoutCardHarness,
} from "./helpers/desktop-workout-card.js";
import { workoutCloseCases, type OpenWorkoutSetIn } from "./helpers/workout-close-cases.js";

describe("Delete history closes the workout set", () => {
  const opened: DesktopWorkoutCardHarness[] = [];
  afterEach(async () => {
    for (const chat of opened.splice(0)) await chat.close();
  });

  const open = async () => {
    const chat = await desktopWorkoutCard();
    opened.push(chat);
    return chat;
  };

  const setIn: OpenWorkoutSetIn = async (state, postedAtMs) => {
    const chat = await open();
    chat.h.now.ms = postedAtMs;
    const dates = ["1998-03-12", "1998-03-13"];
    await chat.prepared("turn-1", {
      kind: "complete",
      changes: dates.map((date) => ride({ date })),
    });
    await chat.h.turn("turn-1", new Date(postedAtMs).toISOString());
    await chat.card().turnEnded("turn-1", "stored");
    if (state === "partial") chat.calendar.nextWrites(null, "refuse");
    if (state === "unsure") chat.calendar.nextWrites("never-arrives");
    if (state === "expired") chat.calendar.now.account = SECOND_ACCOUNT;
    if (state === "sending") {
      chat.calendar.now.beforeWrite = () => new Promise(() => undefined);
      const { setId, revision } = await chat.view();
      await chat.card().press({ kind: "workout", setId, revision, press: "send" });
    } else if (state !== "ready") await chat.press("send");
    expect((await chat.view()).state.kind).toBe(state);
    return { close: chat.card(), isOpen: async () => (await chat.card().view()) !== null };
  };

  workoutCloseCases(setIn);

  it("a closed set posts no result, makes way for the next one, and is not sent", async () => {
    const chat = await open();
    await chat.reply("turn-1", [ride()]);
    const seen = await chat.view();
    const entries = await chat.entries();
    expect(await chat.card().closePostedBefore(Date.parse("1998-03-04T00:00:00Z"))).toBe("closed");
    expect(await chat.press("send", seen)).toEqual({ status: "refused", reason: "gone" });
    await chat.card().turnEnded("turn-1", "stored");
    expect(await chat.entries()).toEqual(entries);
    await chat.reply("turn-2", [ride({ name: "Next" })]);
    expect((await chat.view()).workouts[0]?.after?.name).toBe("Next");
    expect(chat.calendar.tried).toEqual([]);
  });

  it("a set whose card is not in the conversation yet stays", async () => {
    const chat = await open();
    await chat.prepared("turn-1", { kind: "complete", changes: [ride()] });
    expect(await chat.card().closePostedBefore(Number.MAX_SAFE_INTEGER)).toBe("closed");
    expect(await chat.card().view()).not.toBeNull();
  });
});
