import type { CoachClient } from "@enduragent/coach-client";
import type { PlanCalendarFtpOutcome, PlanCalendarFtpRead } from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { FTP_PANEL_START } from "../src/activity-review/ftp-controller";
import { RIDE_DETAIL_NONE } from "../src/activity-review/ride-detail-controller";
import { RIDE_REVIEW_NONE } from "../src/activity-review/review-controller";
import { refreshOpenCalendarPage, startCalendarPages } from "../src/page-wiring";
import { CLOSED_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore as store } from "../src/state/store";
import { TODAY, ride, rideId, rides } from "./activity-review-fixture";
import { calendarRead } from "./calendar-fixture";
import { stepsDetail } from "./planned-done-fixture";
import { READY_ONBOARDING } from "./onboarding-fixture";

interface CallParams {
  readonly action: string;
  readonly activityId?: string;
  readonly open?: boolean;
  readonly startDateKey?: number;
  readonly endDateKey?: number;
  readonly afterSync?: true;
}

function ftpRead(outcome: PlanCalendarFtpOutcome): PlanCalendarFtpRead {
  return {
    status: "ftp",
    todayDateKey: TODAY,
    current: { watts: 282, dateKey: 19980713, source: "intervals" },
    history: [{ watts: 282, dateKey: 19980713, source: "intervals" }],
    estimates: [],
    chart: { startDateKey: 19980223, endDateKey: TODAY, steps: [] },
    proposal: {
      kind: "confirming",
      watts: 288,
      shownOnDateKey: TODAY,
      percent: 2,
      basis: {
        kind: "drift",
        direction: "above",
        sinceDateKey: 19980806,
        lowWatts: 291,
        highWatts: 291,
        lowestWatts: 291,
        ride: null,
      },
      icuWatts: 282,
      changedSinceUse: false,
      icuChangedAtMs: null,
      workoutsOnIntervals: 3,
    },
    outcome,
  };
}

function started(
  answered: PlanCalendarFtpOutcome | null = null,
  answer: (params: CallParams) => unknown = () => undefined,
) {
  const call = vi.fn(async (_method: string, params: CallParams) => {
    const custom = answer(params);
    if (custom !== undefined) return custom;
    if (params.action === "rides") return rides([ride("a", TODAY)]);
    if (answered !== null && params.action === "ftp") return ftpRead("none");
    if (answered !== null && params.action === "ftp-answer") return ftpRead(answered);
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
  const actions = () =>
    call.mock.calls.flatMap(([method, params]) =>
      params.action === "read-review" ||
      params.action === "ride-plan-detail" ||
      params.action === "ride-rows"
        ? []
        : [`${method}:${params.action}`],
    );
  const detailReads = () =>
    call.mock.calls.flatMap(([, params]) =>
      params.action === "ride-plan-detail" ? [params.open === true ? "open" : "poll"] : [],
    );
  const calendarReads = () =>
    call.mock.calls.flatMap(([method, params]) =>
      method === "plan.calendar" && params.action === "read" ? [params] : [],
    );
  const count = (action: string) =>
    call.mock.calls.filter(([, params]) => params.action === action).length;
  const marker = () => call.mock.calls.length;
  const readsOf = (actions: readonly string[], from: number) =>
    call.mock.calls
      .slice(from)
      .flatMap(([, params]) =>
        actions.includes(params.action) && params.activityId !== undefined
          ? [params.activityId]
          : [],
      );
  const reviewReads = (from = 0) => readsOf(["read-review", "write-verdict", "check-file"], from);
  const rideReads = (from = 0) => readsOf(["ride-plan-detail"], from);
  return { dispose, actions, calendarReads, detailReads, count, marker, reviewReads, rideReads };
}

function sheetShowsRead(): boolean {
  const panel = store.getState().ftpPanel;
  return (
    panel.kind === "ready" &&
    panel.open &&
    panel.sheetRead !== "checking" &&
    panel.sheetRead !== "failed"
  );
}

afterEach(() => {
  store.setState({
    activeView: "chat",
    activityReview: ACTIVITY_REVIEW_START,
    rideDetail: RIDE_DETAIL_NONE,
    rideReview: RIDE_REVIEW_NONE,
    ftpPanel: FTP_PANEL_START,
    syncActions: null,
  });
});

describe("the Activity review wiring", () => {
  it("reads the rides when the page opens, and again after a sync while it is open", async () => {
    const test = started();
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().activityReview.kind).toBe("ready"));
    expect(test.actions()).toEqual(["plan.calendar:rides", "plan.calendar:ftp"]);
    refreshOpenCalendarPage(store);
    await vi.waitFor(() => expect(test.actions()).toHaveLength(4));
    expect(test.actions()).toEqual([
      "plan.calendar:rides",
      "plan.calendar:ftp",
      "plan.calendar:rides",
      "plan.calendar:ftp",
    ]);
    store.getState().setActiveView("chat");
    refreshOpenCalendarPage(store);
    await Promise.resolve();
    expect(test.actions()).toHaveLength(4);
    test.dispose();
    expect(store.getState().activityReviewActions).toBeNull();
    expect(store.getState().ftpActions).toBeNull();
  });

  it("after a sync, asks the open Calendar's read to wait for the calendar drain, and Try again does not", async () => {
    const test = started(null, (params) =>
      params.action === "read" ? calendarRead(TODAY, null) : undefined,
    );
    store.getState().setActiveView("calendar");
    await vi.waitFor(() => expect(store.getState().calendar.kind).toBe("ready"));
    refreshOpenCalendarPage(store);
    await vi.waitFor(() => expect(test.calendarReads()).toHaveLength(2));
    await vi.waitFor(() => expect(store.getState().calendar).toMatchObject({ refresh: "idle" }));
    store.getState().calendarActions?.refresh();
    await vi.waitFor(() => expect(test.calendarReads()).toHaveLength(3));
    expect(test.calendarReads().map((read) => read.afterSync)).toEqual([
      undefined,
      true,
      undefined,
    ]);
    test.dispose();
  });

  it("opens the shown ride's planned against done once each time the page opens, and stops when it closes", async () => {
    const test = started();
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().rideDetail.kind).toBe("unavailable"));
    expect(test.detailReads()).toEqual(["open"]);
    store.getState().setActiveView("chat");
    expect(store.getState().rideDetail).toEqual({ kind: "none" });
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(test.detailReads()).toEqual(["open", "open"]));
    test.dispose();
  });

  it("reads the shown ride's planned against done again after a sync, without opening its file again", async () => {
    const test = started();
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().rideDetail.kind).toBe("unavailable"));
    expect(test.detailReads()).toEqual(["open"]);

    refreshOpenCalendarPage(store);

    await vi.waitFor(() => expect(test.detailReads()).toEqual(["open", "poll"]));
    test.dispose();
  });

  it("reads the FTP proposal again once the shown ride's laps are read, and not on each poll", async () => {
    vi.useFakeTimers();
    try {
      const reading = stepsDetail({
        alignedBy: { kind: "time", reason: "reading", chart: { kind: "none", reason: "no-power" } },
      });
      let detailReads = 0;
      const test = started(null, (params) => {
        if (params.action !== "ride-plan-detail") return undefined;
        detailReads += 1;
        const detail = detailReads < 3 ? reading : stepsDetail();
        return { status: "ride-plan-detail", activityId: params.activityId, detail };
      });
      const settle = async () => {
        for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
      };
      store.getState().setActiveView("activity-review");
      await settle();
      expect(test.detailReads()).toEqual(["open"]);
      expect(test.count("ftp")).toBe(1);
      await vi.advanceTimersByTimeAsync(1_500);
      await settle();
      expect(test.detailReads()).toEqual(["open", "poll"]);
      expect(test.count("ftp")).toBe(1);
      await vi.advanceTimersByTimeAsync(1_500);
      await settle();
      expect(test.detailReads()).toEqual(["open", "poll", "poll"]);
      expect(test.count("ftp")).toBe(2);
      await vi.advanceTimersByTimeAsync(3_000);
      await settle();
      expect(test.detailReads()).toHaveLength(3);
      expect(test.count("ftp")).toBe(2);
      expect(store.getState().rideDetail).toMatchObject({ activityId: rideId("a") });
      test.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the FTP proposal again once the file check lands a waiting ride's file", async () => {
    let landed = false;
    const review = () => ({
      status: "review",
      review: {
        activityId: rideId("a"),
        verdict: { state: "not-written" },
        replies: 0,
        blocked: landed ? "none" : "waiting-for-file",
        fileCheckedAtMs: 903_600_000_000,
        note: null,
      },
    });
    const test = started(null, (params) => {
      if (params.action === "read-review") return review();
      if (params.action !== "check-file") return undefined;
      landed = true;
      return review();
    });
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(test.count("check-file")).toBe(1));
    await vi.waitFor(() => expect(test.count("ftp")).toBe(2));
    test.dispose();
  });

  it.each(["confirm", "extra", "rematch"] as const)(
    "reads the FTP proposal again after the athlete's ride decision: %s",
    async (decision) => {
      const test = started();
      store.getState().setActiveView("activity-review");
      await vi.waitFor(() => expect(test.count("ftp")).toBe(1));
      const actions = store.getState().activityReviewActions;
      if (decision === "extra") actions?.extra();
      else actions?.[decision]("0000000000000000000000000W");
      await vi.waitFor(() => expect(test.actions()).toContain("plan.calendar:decide-ride"));
      await vi.waitFor(() => expect(test.count("ftp")).toBe(2));
      test.dispose();
    },
  );

  it.each([
    ["written", 1],
    ["none", 0],
    ["changed", 0],
  ] as const)(
    "starts a quiet sync after the FTP answer only when it was written to intervals.icu: %s",
    async (outcome, syncs) => {
      const test = started(outcome);
      const request = vi.fn();
      const refreshQuietly = vi.fn();
      store.getState().bindSyncActions({ request, refreshQuietly });
      store.getState().setActiveView("activity-review");
      store.getState().ftpActions?.open();
      await vi.waitFor(() => expect(store.getState().ftpPanel.kind).toBe("ready"));
      store.getState().ftpActions?.answer("confirm");
      await vi.waitFor(() => expect(test.actions()).toContain("plan.calendar:ftp-answer"));
      await vi.waitFor(() => {
        const panel = store.getState().ftpPanel;
        expect(panel.kind === "ready" && panel.busy === null).toBe(true);
      });
      expect(refreshQuietly).toHaveBeenCalledTimes(syncs);
      expect(request).not.toHaveBeenCalled();
      await vi.waitFor(() =>
        expect(test.detailReads().filter((read) => read === "poll")).toHaveLength(syncs),
      );
      test.dispose();
    },
  );

  it("routes Plan a 20-minute test to Chat through the composer prefill and sends nothing", async () => {
    const test = started();
    store.setState({ composerPrefill: null });
    store.getState().setActiveView("activity-review");
    store.getState().ftpActions?.open();
    store.getState().ftpActions?.planTest("Please add a 20-minute FTP test to my Plan.");
    expect(store.getState().ftpPanel.open).toBe(false);
    expect(store.getState().composerPrefill?.text).toBe(
      "Please add a 20-minute FTP test to my Plan.",
    );
    expect(store.getState().activeView).toBe("chat");
    expect(test.actions().filter((action) => !action.startsWith("plan.calendar:"))).toEqual([]);
    test.dispose();
    store.setState({ composerPrefill: null });
  });

  it("refreshes the rides list when reopening FTP history shows a changed FTP, and not when unchanged", async () => {
    let currentWatts = 268;
    const call = vi.fn(async (_method: string, params: CallParams) => {
      if (params.action === "rides") return rides([ride("a", TODAY)]);
      if (params.action === "ftp") {
        return {
          ...ftpRead("none"),
          current: { watts: currentWatts, dateKey: 19980713, source: "intervals" as const },
          history: [{ watts: currentWatts, dateKey: 19980713, source: "intervals" as const }],
        };
      }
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
    const rideReads = () =>
      call.mock.calls.filter(([, params]) => params.action === "rides").length;
    const detailPolls = () =>
      call.mock.calls.filter(
        ([, params]) => params.action === "ride-plan-detail" && params.open === false,
      ).length;
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().activityReview.kind).toBe("ready"));
    await vi.waitFor(() => expect(store.getState().ftpPanel.kind).toBe("ready"));
    expect(rideReads()).toBe(1);

    store.getState().ftpActions?.open();
    await vi.waitFor(() =>
      expect(call.mock.calls.filter(([, params]) => params.action === "ftp")).toHaveLength(2),
    );
    await Promise.resolve();
    expect(rideReads()).toBe(1);
    expect(detailPolls()).toBe(0);

    store.getState().ftpActions?.close();
    currentWatts = 282;
    store.getState().ftpActions?.open();
    await vi.waitFor(() => expect(rideReads()).toBe(2));
    await vi.waitFor(() => expect(detailPolls()).toBe(1));
    dispose();
  });

  it("opens a ride chosen on the Calendar, and reads no other ride on the way", async () => {
    const shown = [ride("a", TODAY), ride("b", 19980819), ride("c", 19980812)];
    const test = started(null, (params) => (params.action === "rides" ? rides(shown) : undefined));
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().activityReview.kind).toBe("ready"));
    store.getState().activityReviewActions?.select(rideId("b"));
    await vi.waitFor(() => expect(test.reviewReads()).toContain(rideId("b")));
    store.getState().setActiveView("calendar");
    const from = test.marker();

    store.getState().activityReviewActions?.openRide(rideId("c"));

    expect(store.getState().activeView).toBe("activity-review");
    await vi.waitFor(() => {
      const state = store.getState().activityReview;
      expect(state.kind === "ready" && state.refresh === "idle").toBe(true);
    });
    const review = store.getState().activityReview;
    expect(review.kind === "ready" ? review.selectedId : null).toBe(rideId("c"));
    await vi.waitFor(() => expect(test.reviewReads(from)).toContain(rideId("c")));
    expect(new Set(test.reviewReads(from))).toEqual(new Set([rideId("c")]));
    expect(new Set(test.rideReads(from))).toEqual(new Set([rideId("c")]));
    test.dispose();
  });

  it("opens the Calendar on the ride's week from Show in calendar", async () => {
    const test = started();
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(store.getState().activityReview.kind).toBe("ready"));
    store.getState().activityReviewActions?.showInCalendar(19980105);
    expect(store.getState().activeView).toBe("calendar");
    await vi.waitFor(() => expect(test.actions()).toContain("plan.calendar:read"));
    await vi.waitFor(() => expect(test.calendarReads()).toHaveLength(2));
    const shown = test.calendarReads().at(-1);
    expect(shown?.startDateKey).toBeLessThanOrEqual(19980105);
    expect(shown?.endDateKey).toBeGreaterThanOrEqual(19980105);
    test.dispose();
  });

  it("reads the verdict again once the shown ride's laps are read, and checks for its file on Check now", async () => {
    const detailOf = (reason: "reading" | "failed") => ({
      kind: "steps",
      planWorkoutId: "0".repeat(26),
      ftpWatts: null,
      whole: {
        plannedS: 3_600,
        plannedLoad: 50,
        doneS: 3_600,
        doneLoad: 50,
        doneAveragePowerW: null,
        length: { kind: "as-planned" },
      },
      steps: [
        {
          part: "main",
          seconds: 3_600,
          target: { kind: "steady", percent: 60 },
          startS: 0,
          watts: null,
        },
      ],
      alignedBy: { kind: "time", reason, chart: { kind: "none", reason: "no-ftp" } },
      lapsReadAtMs: null,
      heartRate: null,
    });
    let detailReads = 0;
    const test = started(null, (params) => {
      if (params.action !== "ride-plan-detail") return undefined;
      detailReads += 1;
      return {
        status: "ride-plan-detail",
        activityId: params.activityId,
        detail: detailOf(detailReads === 1 ? "reading" : "failed"),
      };
    });
    const reviewReads = () => test.count("read-review");
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(reviewReads()).toBe(1));
    await vi.waitFor(() => expect(detailReads).toBe(2), { timeout: 4_000 });
    await vi.waitFor(() => expect(reviewReads()).toBe(2));
    const request = vi.fn();
    store.getState().bindSyncActions({ request, refreshQuietly: vi.fn() });
    store.getState().activityReviewActions?.checkNow();
    expect(request).toHaveBeenCalledWith("pointer");
    test.dispose();
  });

  it("checks a waiting ride's file when it is shown and on Check now, and reads its detail again once the file is there", async () => {
    let waiting = true;
    const review = (verdict: "not-written" | "writing" = "not-written") => ({
      status: "review",
      review: {
        activityId: rideId("a"),
        verdict: { state: verdict },
        replies: verdict === "writing" ? 1 : 0,
        blocked: waiting ? "waiting-for-file" : "none",
        fileCheckedAtMs: 903_600_000_000,
        note: null,
      },
    });
    const test = started(null, (params) => {
      if (params.action === "read-review") return review();
      if (params.action === "check-file") return review();
      if (params.action === "write-verdict") return review("writing");
      return undefined;
    });
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(test.count("check-file")).toBe(1));
    const request = vi.fn();
    store.getState().bindSyncActions({ request, refreshQuietly: vi.fn() });
    const detailBefore = test.detailReads().length;
    waiting = false;
    store.getState().activityReviewActions?.checkNow();
    expect(request).toHaveBeenCalledWith("pointer");
    await vi.waitFor(() => expect(test.count("check-file")).toBe(2));
    await vi.waitFor(() => expect(test.count("write-verdict")).toBe(1));
    await vi.waitFor(() => expect(test.detailReads().length).toBeGreaterThan(detailBefore));
    test.dispose();
  });

  it("closes the FTP sheet when the athlete leaves Activity review, so it never comes back on an earlier read", async () => {
    const test = started("written");
    store.getState().setActiveView("activity-review");
    store.getState().ftpActions?.open();
    await vi.waitFor(() => expect(store.getState().ftpPanel).toMatchObject({ kind: "ready" }));
    store.getState().setActiveView("chat");
    expect(store.getState().ftpPanel.open).toBe(false);
    store.getState().setActiveView("activity-review");
    expect(store.getState().ftpPanel.open).toBe(false);
    test.dispose();
  });

  it("closes an FTP sheet whose answer finished while the athlete was away", async () => {
    let finish: (value: unknown) => void = () => undefined;
    const test = started("written", (params) =>
      params.action === "ftp-answer"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : undefined,
    );
    store.getState().bindSyncActions({ request: vi.fn(), refreshQuietly: vi.fn() });
    store.getState().setActiveView("activity-review");
    store.getState().ftpActions?.open();
    await vi.waitFor(() => expect(sheetShowsRead()).toBe(true));
    store.getState().ftpActions?.answer("confirm");
    await vi.waitFor(() => expect(test.count("ftp-answer")).toBe(1));
    store.getState().setActiveView("chat");
    expect(store.getState().ftpPanel).toMatchObject({ open: true, busy: "confirm" });
    finish(ftpRead("written"));
    await vi.waitFor(() => expect(store.getState().ftpPanel).toMatchObject({ busy: null }));
    store.getState().setActiveView("activity-review");
    expect(store.getState().ftpPanel.open).toBe(false);
    test.dispose();
  });

  it("reads the rides again when a later read brings a new FTP after one the app wrote", async () => {
    let watts = 282;
    let landed = false;
    const line = () => ({ watts, dateKey: 19980713, source: "intervals" as const });
    const ftp = (outcome: PlanCalendarFtpOutcome) => ({
      ...ftpRead(outcome),
      current: line(),
      history: [line()],
    });
    const review = () => ({
      status: "review",
      review: {
        activityId: rideId("a"),
        verdict: { state: "not-written" },
        replies: 0,
        blocked: landed ? "none" : "waiting-for-file",
        fileCheckedAtMs: 903_600_000_000,
        note: null,
      },
    });
    const test = started(null, (params) => {
      if (params.action === "read-review" || params.action === "check-file") return review();
      if (params.action === "ftp") return ftp("none");
      if (params.action !== "ftp-answer") return undefined;
      watts = 288;
      return { ...ftp("written"), proposal: { kind: "none" } };
    });
    store.getState().bindSyncActions({ request: vi.fn(), refreshQuietly: vi.fn() });
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(test.count("check-file")).toBe(1));
    store.getState().ftpActions?.open();
    await vi.waitFor(() => expect(sheetShowsRead()).toBe(true));
    store.getState().ftpActions?.answer("confirm");
    await vi.waitFor(() => expect(store.getState().ftpPanel).toMatchObject({ notice: "written" }));
    await vi.waitFor(() => expect(test.count("rides")).toBe(2));

    watts = 300;
    landed = true;
    store.getState().activityReviewActions?.checkNow();
    await vi.waitFor(() =>
      expect(store.getState().ftpPanel).toMatchObject({ read: { current: { watts: 300 } } }),
    );
    expect(store.getState().ftpPanel).toMatchObject({ notice: "none" });
    await vi.waitFor(() => expect(test.count("rides")).toBe(3));
    test.dispose();
  });

  it("reads the shown ride's verdict again when an AI connects, so nobody has to open the ride again", async () => {
    let blocked: "no-model" | "none" = "no-model";
    const test = started(null, (params) =>
      params.action === "read-review"
        ? {
            status: "review",
            review: {
              activityId: params.activityId,
              verdict: { state: "not-written" },
              replies: 0,
              blocked,
              fileCheckedAtMs: null,
              note: null,
            },
          }
        : undefined,
    );
    const shownBlocked = () => {
      const review = store.getState().rideReview;
      return review.kind === "ready" ? review.review.blocked : null;
    };
    store.setState({
      onboarding: { ...READY_ONBOARDING, readiness: { provider: false, trainingData: true } },
    });
    store.getState().setActiveView("activity-review");
    await vi.waitFor(() => expect(shownBlocked()).toBe("no-model"));
    store.setState({ ridesChipDismissed: true });
    expect(test.count("read-review"), "nothing reads again while no AI is saved").toBe(1);

    blocked = "none";
    store.setState({ onboarding: READY_ONBOARDING });
    await vi.waitFor(() => expect(shownBlocked()).toBe("none"));
    store.setState({ onboarding: CLOSED_ONBOARDING, ridesChipDismissed: false });
    test.dispose();
  });
});
