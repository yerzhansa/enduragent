import type { CoachClient } from "@enduragent/coach-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { FTP_PANEL_START } from "../src/activity-review/ftp-controller";
import { RIDE_DETAIL_NONE } from "../src/activity-review/ride-detail-controller";
import { RIDE_ROWS_NONE } from "../src/activity-review/ride-rows-controller";
import { RIDE_REVIEW_NONE } from "../src/activity-review/review-controller";
import { startCalendarPages } from "../src/page-wiring";
import { useEnduragentStore as store } from "../src/state/store";
import { TODAY, ride, rideId, rides } from "./activity-review-fixture";
import { rideRowsRead } from "./ride-rows-fixture";

interface CallParams {
  readonly action: string;
  readonly activityId?: string;
}

function started(answer: (params: CallParams) => unknown = () => undefined) {
  const call = vi.fn(async (_method: string, params: CallParams) => {
    const custom = answer(params);
    if (custom !== undefined) return custom;
    if (params.action === "rides") return rides([ride("a", TODAY), ride("b", TODAY - 1)]);
    if (params.action === "ride-rows") return rideRowsRead(params.activityId ?? "");
    return { status: "refused", reason: "no-active-plan" };
  });
  const client: CoachClient = {
    handshake: {} as CoachClient["handshake"],
    call: call as never,
    close: vi.fn(async () => undefined),
  };
  const dispose = startCalendarPages(store, {
    getClient: async () => client,
    reconnect: async () => client,
    onConnectionOpen: () => () => undefined,
    close: async () => undefined,
  });
  const rowReads = () =>
    call.mock.calls.flatMap(([, params]) =>
      params.action === "ride-rows" ? [params.activityId] : [],
    );
  return { dispose, rowReads };
}

afterEach(() => {
  store.setState({
    activeView: "chat",
    activityReview: ACTIVITY_REVIEW_START,
    rideReview: RIDE_REVIEW_NONE,
    rideDetail: RIDE_DETAIL_NONE,
    rideRows: RIDE_ROWS_NONE,
    ftpPanel: FTP_PANEL_START,
  });
});

describe("the ride page's laps and intervals wiring", () => {
  it("reads the shown ride's laps and intervals, and another ride's when it is opened", async () => {
    const test = started();

    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().rideRows.kind).toBe("ready"));
    expect(test.rowReads()).toEqual([rideId("a")]);

    store.getState().activityReviewActions?.select(rideId("b"));
    await vi.waitFor(() => expect(test.rowReads()).toEqual([rideId("a"), rideId("b")]));
    await vi.waitFor(() =>
      expect(store.getState().rideRows).toMatchObject({ kind: "ready", activityId: rideId("b") }),
    );
    test.dispose();
  });

  it("shows nothing once the page is left", async () => {
    const test = started();
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().rideRows.kind).toBe("ready"));

    store.getState().setActiveView("chat");

    expect(store.getState().rideRows).toEqual({ kind: "none" });
    test.dispose();
  });

  it("reads them again once the ride's file arrives", async () => {
    let landed = false;
    const test = started((params) =>
      params.action === "read-review" || params.action === "check-file"
        ? {
            status: "review",
            review: {
              activityId: rideId("a"),
              verdict: { state: "not-written" },
              replies: 0,
              blocked: landed ? "none" : "waiting-for-file",
              fileCheckedAtMs: 903_600_000_000,
              note: null,
            },
          }
        : undefined,
    );
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().rideRows.kind).toBe("ready"));
    await vi.waitFor(() =>
      expect(store.getState().rideReview).toMatchObject({
        review: { blocked: "waiting-for-file" },
      }),
    );
    const before = test.rowReads().length;

    landed = true;
    store.getState().activityReviewActions?.checkNow();

    await vi.waitFor(() => expect(test.rowReads().length).toBe(before + 1));
    test.dispose();
  });

  it("reads them again after the rides are read again, and on Retry", async () => {
    const test = started();
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().rideRows.kind).toBe("ready"));

    store.getState().activityReviewActions?.refresh();
    await vi.waitFor(() => expect(test.rowReads()).toEqual([rideId("a"), rideId("a")]));

    await vi.waitFor(() => expect(store.getState().rideRows.kind).toBe("ready"));
    store.setState({
      rideRows: {
        kind: "ready",
        activityId: rideId("a"),
        laps: { kind: "none", reason: "not-read" },
        intervals: { kind: "none", reason: "not-read" },
        retrying: false,
      },
    });
    store.getState().retryRideRows?.();
    await vi.waitFor(() => expect(test.rowReads()).toHaveLength(3));
    test.dispose();
    expect(store.getState().retryRideRows).toBeNull();
  });
});
