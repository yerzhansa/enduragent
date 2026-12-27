import type { PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import {
  createRideRowsController,
  shownRideRows,
  type RideRowsState,
} from "../src/activity-review/ride-rows-controller";
import { rideId } from "./activity-review-fixture";
import { rideRowsRead } from "./ride-rows-fixture";

const A = rideId("a");
const B = rideId("b");
const NOT_READ = { kind: "none", reason: "not-read" } as const;

type Answer = PlanCalendarRpcResult | Error;

function started(answers: (activityId: string) => Answer | Promise<Answer>) {
  const published: RideRowsState[] = [];
  const asked: string[] = [];
  const controller = createRideRowsController({
    read: async (activityId) => {
      asked.push(activityId);
      const answer = await answers(activityId);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    publish: (state) => published.push(state),
  });
  return { controller, published, asked, last: () => published.at(-1) };
}

describe("the ride page's laps and intervals read", () => {
  it("shows loading, then the ride's laps and intervals", async () => {
    const test = started((activityId) => rideRowsRead(activityId));

    await test.controller.show(A);

    const read = rideRowsRead(A);
    expect(test.published).toEqual([
      { kind: "loading", activityId: A },
      { kind: "ready", activityId: A, laps: read.laps, intervals: read.intervals, retrying: false },
    ]);
  });

  it.each<[string, Answer]>([
    ["the read fails", new Error("offline")],
    ["the answer is something else", { status: "refused", reason: "no-active-plan" }],
    ["the answer is another ride's", rideRowsRead(B)],
  ])("says neither part was read when %s", async (_, answer) => {
    const test = started(() => answer);

    await test.controller.show(A);

    expect(test.last()).toEqual({
      kind: "ready",
      activityId: A,
      laps: NOT_READ,
      intervals: NOT_READ,
      retrying: false,
    });
  });

  it("reads again on retry, and says so while it reads", async () => {
    let online = false;
    const test = started((activityId) =>
      online ? rideRowsRead(activityId) : new Error("offline"),
    );
    await test.controller.show(A);
    online = true;

    await test.controller.retry();

    const read = rideRowsRead(A);
    expect(test.published.slice(-2)).toEqual([
      { kind: "ready", activityId: A, laps: NOT_READ, intervals: NOT_READ, retrying: true },
      { kind: "ready", activityId: A, laps: read.laps, intervals: read.intervals, retrying: false },
    ]);
    expect(test.asked).toEqual([A, A]);
  });

  it("keeps the rows it shows when a later read fails", async () => {
    let online = true;
    const test = started((activityId) =>
      online ? rideRowsRead(activityId) : new Error("offline"),
    );
    await test.controller.show(A);
    const shown = test.last();
    online = false;

    await test.controller.refresh();

    expect(test.last()).toEqual(shown);
    expect(test.asked).toEqual([A, A]);
  });

  it("drops an answer that arrives after another ride was opened", async () => {
    let release: (answer: Answer) => void = () => undefined;
    const slow = new Promise<Answer>((resolve) => (release = resolve));
    const test = started((activityId) => (activityId === A ? slow : rideRowsRead(activityId)));
    const first = test.controller.show(A);

    await test.controller.show(B);
    release(rideRowsRead(A));
    await first;

    expect(shownRideRows(test.last() as RideRowsState, B)?.kind).toBe("ready");
    expect(shownRideRows(test.last() as RideRowsState, A)).toBeNull();
  });

  it("shows nothing once no ride is open, and reads nothing on refresh or retry", async () => {
    const test = started((activityId) => rideRowsRead(activityId));
    await test.controller.show(A);

    await test.controller.show(null);
    await test.controller.refresh();
    await test.controller.retry();

    expect(test.last()).toEqual({ kind: "none" });
    expect(test.asked).toEqual([A]);
  });

  it("publishes nothing after it is disposed", async () => {
    let release: (answer: Answer) => void = () => undefined;
    const test = started(() => new Promise<Answer>((resolve) => (release = resolve)));
    const reading = test.controller.show(A);

    test.controller.dispose();
    release(rideRowsRead(A));
    await reading;

    expect(test.published).toEqual([{ kind: "loading", activityId: A }]);
  });
});
