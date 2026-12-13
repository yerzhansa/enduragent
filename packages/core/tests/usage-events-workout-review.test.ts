import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { USAGE_EVENT_PAGE_CATALOG } from "@enduragent/coach-contract";
import { createUsageEventClient } from "../src/usage-events/client.js";
import { recordUsageEvent, withUsageTurnRecorder } from "../src/usage-events/turn-recorder.js";
import {
  desktopWorkoutSet,
  ride,
  type DesktopWorkoutSetHarness,
} from "./helpers/desktop-workout-set.js";

describe("the usage events of the workout card", () => {
  let chat: DesktopWorkoutSetHarness;
  beforeEach(async () => {
    chat = await desktopWorkoutSet();
  });
  afterEach(() => chat.remove());

  it("a sent workout in the coach process reaches the event sender", async () => {
    await chat.commit([ride()]);
    await chat.press("send");

    const received: unknown[] = [];
    const client = createUsageEventClient({
      surface: "desktop",
      appVersion: "1998.3.3",
      os: "macos",
      endpoint: "http://127.0.0.1:9/v1/events",
      installId: () => "a".repeat(64),
      consent: () => "granted",
      request: async (_url, init) => {
        received.push(JSON.parse(String(init.body)));
        return { status: 202, headers: { get: () => null } };
      },
    });
    const inCall = withUsageTurnRecorder({ record: recordUsageEvent }, client);
    for (const event of chat.events) inCall.record(event);
    await client.settled();

    expect(received).toEqual([
      expect.objectContaining({
        event: "workout_review_shown",
        surface: "desktop",
        properties: { workout_count: 1 },
      }),
      expect.objectContaining({
        event: "workout_review_sent",
        surface: "desktop",
        properties: { workout_count: 1 },
      }),
    ]);
  });

  it("the four events carry no workout content, and Chat records no change_set_decided", async () => {
    await chat.commit([ride(), ride({ name: "Two", date: "1998-03-06" })]);
    chat.calendar.nextWrites(null, "refuse", "never-arrives");
    await chat.press("send");
    await chat.press("retry-remaining");
    await chat.press("dismiss");

    const mine = chat.calendar.add({
      category: "WORKOUT",
      name: "Not from the Coach",
      startDateLocal: "1998-03-05T00:00:00",
      tags: ["enduragent-coach"],
    });
    await chat.commit([ride()]);
    chat.calendar.remove(mine.id);
    await chat.press("cancel");

    expect(chat.events).toEqual([
      { name: "workout_review_shown", properties: { workout_count: 2 } },
      { name: "workout_review_failed", properties: { kind: "partial" } },
      { name: "workout_review_failed", properties: { kind: "uncertain" } },
      { name: "workout_review_canceled" },
      { name: "workout_review_shown", properties: { workout_count: 1 } },
      { name: "workout_review_canceled" },
    ]);
    for (const { name } of chat.events) {
      expect(USAGE_EVENT_PAGE_CATALOG.chat.events).toContain(name);
    }
  });

  it("a change of the card is not a new card", async () => {
    const { setId, revision } = await chat.commit([ride()]);
    await chat.prepare(
      { kind: "replace", base: { setId, revision }, changes: [ride({ name: "Other" })] },
      "turn-change",
    );
    await chat.settle("turn-change", "commit");
    expect(chat.events.map(({ name }) => name)).toEqual(["workout_review_shown"]);
  });
});
