import type { PlanCalendarRidePlanDetail, PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import {
  LAP_READ_FAILED_POLLS,
  createRideDetailController,
  type RideDetailState,
} from "../src/activity-review/ride-detail-controller";
import { rideId } from "./activity-review-fixture";
import { stepsDetail, wholeRide } from "./planned-done-fixture";

const RIDE = rideId("a");
const OTHER = rideId("b");

const READING = stepsDetail({
  alignedBy: { kind: "time", reason: "reading", chart: { kind: "none", reason: "no-power" } },
});
const SETTLED = stepsDetail();
const TIME_CHART = SETTLED.alignedBy.chart;
const NOT_CONFIRMED: PlanCalendarRidePlanDetail = { kind: "not-confirmed" };

function answer(activityId: string, detail: PlanCalendarRidePlanDetail): PlanCalendarRpcResult {
  return { status: "ride-plan-detail", activityId, detail };
}

function harness(script: (activityId: string, call: number) => PlanCalendarRidePlanDetail | Error) {
  const states: RideDetailState[] = [];
  const calls: string[] = [];
  const timers: (() => void)[] = [];
  let count = 0;
  const controller = createRideDetailController({
    read: async ({ activityId, open }) => {
      count += 1;
      calls.push(`${activityId.slice(0, 1)}:${open ? "open" : "poll"}`);
      const result = script(activityId, count);
      if (result instanceof Error) throw result;
      return answer(activityId, result);
    },
    later: (run) => {
      timers.push(run);
      return () => {
        const index = timers.indexOf(run);
        if (index >= 0) timers.splice(index, 1);
      };
    },
    publish: (next) => states.push(next),
  });
  const tick = async () => {
    const run = timers.shift();
    if (run === undefined) throw new Error("No poll is waiting");
    run();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { controller, states, calls, timers, tick };
}

describe("the ride detail controller", () => {
  it("reads the ride again when its file lands or a sync ends while its first read is still in flight, and shows only the newer read", async () => {
    const answers: ((detail: PlanCalendarRidePlanDetail) => void)[] = [];
    const calls: string[] = [];
    const states: RideDetailState[] = [];
    let polls = 0;
    const controller = createRideDetailController({
      read: ({ activityId, open }) => {
        calls.push(open ? "open" : "poll");
        return new Promise((resolve) => {
          answers.push((detail) => resolve(answer(activityId, detail)));
        });
      },
      later: () => {
        polls += 1;
        return () => undefined;
      },
      publish: (next) => states.push(next),
    });

    const shown = controller.show(RIDE);
    const refreshed = controller.refresh();
    answers[0]?.(READING);
    await shown;
    expect(states.at(-1)).toEqual({ kind: "loading", activityId: RIDE });
    answers[1]?.(SETTLED);
    await refreshed;

    expect(calls).toEqual(["open", "open"]);
    expect(polls).toBe(0);
    expect(states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: SETTLED,
      waitedForLaps: false,
    });
  });

  it("opens a ride once, polls while its laps are read, and stops once they arrive", async () => {
    const test = harness((_, call) => (call < 3 ? READING : SETTLED));

    await test.controller.show(RIDE);
    await test.tick();
    await test.tick();

    expect(test.calls).toEqual(["a:open", "a:poll", "a:poll"]);
    expect(test.states.map((state) => state.kind)).toEqual(["loading", "ready", "ready", "ready"]);
    expect(test.states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: SETTLED,
      waitedForLaps: true,
    });
    expect(test.timers).toHaveLength(0);
  });

  it("says whether the athlete waited for the laps of the ride shown", async () => {
    const opened = harness(() => SETTLED);
    await opened.controller.show(RIDE);
    expect(opened.states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: SETTLED,
      waitedForLaps: false,
    });

    const waited = harness((activityId, call) =>
      activityId === RIDE && call === 1 ? READING : SETTLED,
    );
    await waited.controller.show(RIDE);
    await waited.tick();
    await waited.controller.refresh();
    expect(
      waited.states.slice(1).map((state) => state.kind === "ready" && state.waitedForLaps),
    ).toEqual([true, true, true]);
    await waited.controller.reopen();
    expect(waited.states.at(-1)).toMatchObject({ activityId: RIDE, waitedForLaps: false });
    await waited.controller.show(OTHER);
    expect(waited.states.at(-1)).toEqual({
      kind: "ready",
      activityId: OTHER,
      detail: SETTLED,
      waitedForLaps: false,
    });
  });

  it("never polls a ride whose read is not waiting for laps", async () => {
    for (const detail of [
      SETTLED,
      NOT_CONFIRMED,
      { kind: "no-steps", planWorkoutId: SETTLED.planWorkoutId, whole: wholeRide() } as const,
    ]) {
      const test = harness(() => detail);

      await test.controller.show(RIDE);

      expect(test.calls).toEqual(["a:open"]);
      expect(test.timers).toHaveLength(0);
    }
  });

  it("stops polling when another ride opens, when the page closes, and when it is disposed", async () => {
    const test = harness((activityId) => (activityId === RIDE ? READING : SETTLED));

    await test.controller.show(RIDE);
    expect(test.timers).toHaveLength(1);
    await test.controller.show(OTHER);
    expect(test.timers).toHaveLength(0);
    await test.controller.show(RIDE);
    await test.controller.show(null);
    expect(test.timers).toHaveLength(0);
    await test.controller.show(RIDE);
    test.controller.dispose();

    expect(test.timers).toHaveLength(0);
    expect(test.calls).toEqual(["a:open", "b:open", "a:open", "a:open"]);
    expect(test.states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: READING,
      waitedForLaps: true,
    });
  });

  it("starts no poll when a sync or a match change lands after it is disposed", async () => {
    const test = harness(() => READING);

    await test.controller.show(RIDE);
    test.controller.dispose();
    await test.controller.refresh();
    await test.controller.reopen();

    expect(test.timers).toHaveLength(0);
  });

  it("opens the ride again after its match changes", async () => {
    const test = harness((_, call) => (call === 1 ? NOT_CONFIRMED : READING));

    await test.controller.show(RIDE);
    await test.controller.reopen();
    await test.tick();

    expect(test.calls).toEqual(["a:open", "a:open", "a:poll"]);
  });

  it("shows nothing new when the first read fails", async () => {
    const test = harness(() => new Error("The coach did not answer"));

    await test.controller.show(RIDE);

    expect(test.states.at(-1)).toEqual({ kind: "unavailable", activityId: RIDE });
    expect(test.timers).toHaveLength(0);
  });

  it("keeps polling after a poll fails while the laps are being read, until they arrive", async () => {
    const test = harness((_, call) =>
      call === 1 ? READING : call === 2 ? new Error("The coach restarted") : SETTLED,
    );

    await test.controller.show(RIDE);
    await test.tick();
    expect(test.states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: READING,
      waitedForLaps: true,
    });
    await test.tick();

    expect(test.calls).toEqual(["a:open", "a:poll", "a:poll"]);
    expect(test.states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: SETTLED,
      waitedForLaps: true,
    });
    expect(test.timers).toHaveLength(0);
  });

  it("stops polling once the coach has failed too many polls, shows the read as failed, and starts again when the ride opens again", async () => {
    const reading = stepsDetail({
      alignedBy: { kind: "time", reason: "reading", chart: TIME_CHART },
    });
    const test = harness((_, call) =>
      call === 1 || call > LAP_READ_FAILED_POLLS + 1
        ? reading
        : new Error("The coach is not answering"),
    );

    await test.controller.show(RIDE);
    for (let poll = 0; poll < LAP_READ_FAILED_POLLS; poll += 1) await test.tick();

    expect(test.calls).toHaveLength(LAP_READ_FAILED_POLLS + 1);
    expect(test.timers).toHaveLength(0);
    expect(test.states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: stepsDetail({ alignedBy: { kind: "time", reason: "failed", chart: TIME_CHART } }),
      waitedForLaps: true,
    });

    await test.controller.show(RIDE);

    expect(test.calls.at(-1)).toBe("a:open");
    expect(test.timers).toHaveLength(1);
  });

  it("counts only failed polls in a row, so a coach that answers between failures keeps the read going", async () => {
    const test = harness((_, call) =>
      call === 1 || call % 2 === 1 ? READING : new Error("The coach is busy"),
    );

    await test.controller.show(RIDE);
    for (let poll = 0; poll < LAP_READ_FAILED_POLLS * 3; poll += 1) await test.tick();

    expect(test.states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: READING,
      waitedForLaps: true,
    });
    expect(test.timers).toHaveLength(1);
  });

  it("polls again when a sync finds the laps still being read after the coach failed too many polls", async () => {
    const test = harness((_, call) =>
      call === 1 || call > LAP_READ_FAILED_POLLS + 1 ? READING : new Error("The coach restarted"),
    );

    await test.controller.show(RIDE);
    for (let poll = 0; poll < LAP_READ_FAILED_POLLS; poll += 1) await test.tick();
    expect(test.timers).toHaveLength(0);
    await test.controller.refresh();

    expect(test.states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: READING,
      waitedForLaps: true,
    });
    expect(test.timers).toHaveLength(1);
    await test.tick();
    expect(test.calls.at(-1)).toBe("a:poll");
    expect(test.timers).toHaveLength(1);
  });

  it("reads the shown ride again without opening its file after a sync, and keeps what it shows until the answer", async () => {
    const test = harness((_, call) => (call === 2 ? new Error("The coach restarted") : SETTLED));

    await test.controller.refresh();
    await test.controller.show(RIDE);
    await test.controller.refresh();
    await test.controller.refresh();

    expect(test.calls).toEqual(["a:open", "a:poll", "a:poll"]);
    expect(test.states.map((state) => state.kind)).toEqual(["loading", "ready", "ready"]);
    expect(test.timers).toHaveLength(0);
  });

  it("reads a ride whose first read failed again after a sync", async () => {
    const test = harness((_, call) =>
      call === 1 ? new Error("The coach did not answer") : SETTLED,
    );

    await test.controller.show(RIDE);
    await test.controller.refresh();

    expect(test.calls).toEqual(["a:open", "a:poll"]);
    expect(test.states.at(-1)).toEqual({
      kind: "ready",
      activityId: RIDE,
      detail: SETTLED,
      waitedForLaps: false,
    });
  });

  it("keeps one poll waiting when a sync re-reads a ride whose laps are being read", async () => {
    const test = harness(() => READING);

    await test.controller.show(RIDE);
    await test.controller.refresh();

    expect(test.calls).toEqual(["a:open", "a:poll"]);
    expect(test.timers).toHaveLength(1);
  });
});
