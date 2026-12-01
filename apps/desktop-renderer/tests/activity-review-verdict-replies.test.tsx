import type { CoachClient } from "@enduragent/coach-client";
import type {
  PlanCalendarRideReview,
  PlanCalendarRpcResult,
  PlanCalendarVerdictExpected,
} from "@enduragent/coach-contract";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { RIDE_REVIEW_NONE } from "../src/activity-review/review-controller";
import { refreshOpenCalendarPage, startCalendarPages } from "../src/page-wiring";
import { EMPTY_CHAT_SURFACE } from "../src/state/chat-slice";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore as store } from "../src/state/store";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { TODAY, ride, rideId, rides } from "./activity-review-fixture";

const SETTLED = { timeout: 5_000 };
const RIDE = rideId("a");

type Verdict =
  | { readonly state: "not-written" }
  | { readonly state: "writing" }
  | { readonly state: "kept" }
  | { readonly state: "failed"; readonly failedBy: "model" | "interrupted" };

function server() {
  let verdict: Verdict = { state: "not-written" };
  let replies = 0;
  const review = (): PlanCalendarRideReview => ({
    activityId: RIDE,
    verdict:
      verdict.state === "kept"
        ? {
            state: "kept",
            text: "Heart rate only, and steady.",
            writtenAtMs: 903_945_600_000,
            trigger: "opened",
            from: "summary",
            usedPlan: false,
            usedWorkoutNote: false,
            usedRideNote: false,
            marker: { kind: "current" },
          }
        : verdict.state === "failed"
          ? { state: "failed", failedBy: verdict.failedBy, earlier: null }
          : verdict,
    replies,
    blocked: "none",
    fileCheckedAtMs: null,
    note: null,
  });
  const write = (event: "opens" | "asks-again", expected: PlanCalendarVerdictExpected) => {
    if (expected.state !== verdict.state || expected.replies !== replies) {
      return { status: "refused", reason: "review-changed" } as const;
    }
    const spends =
      event === "opens"
        ? verdict.state === "not-written" ||
          (verdict.state === "failed" && verdict.failedBy === "interrupted")
        : verdict.state === "kept" || verdict.state === "failed";
    if (spends) {
      verdict = { state: "writing" };
      replies += 1;
    }
    return { status: "review", review: review() } as const;
  };
  const call = vi.fn(
    async (
      _method: string,
      params: {
        readonly action: string;
        readonly event?: "opens" | "asks-again";
        readonly expected?: PlanCalendarVerdictExpected;
      },
    ): Promise<PlanCalendarRpcResult> => {
      switch (params.action) {
        case "rides":
          return rides([ride("a", TODAY, { name: "Cycling", averagePowerW: null })]);
        case "read-review":
        case "check-file":
          return { status: "review", review: review() };
        case "write-verdict":
          return write(params.event ?? "opens", params.expected ?? { state: "kept", replies: -1 });
        default:
          return { status: "refused", reason: "no-active-plan" };
      }
    },
  );
  const client: CoachClient = {
    handshake: {} as CoachClient["handshake"],
    call: call as never,
    close: vi.fn(async () => undefined),
  };
  return {
    client,
    replies: () => replies,
    opens: () => call.mock.calls.filter(([, params]) => params.action === "write-verdict").length,
    finish() {
      verdict = { state: "kept" };
    },
    quitMidWrite() {
      verdict = { state: "failed", failedBy: "interrupted" };
    },
  };
}

function start(fake: ReturnType<typeof server>) {
  return startCalendarPages(store, {
    getClient: async () => fake.client,
    reconnect: async () => fake.client,
    onConnectionOpen: () => () => undefined,
    close: async () => undefined,
  });
}

async function enter(fake: ReturnType<typeof server>, opens: number) {
  act(() => store.getState().setActiveView("activity-review"));
  await vi.waitFor(() => expect(store.getState().rideReview.kind).toBe("ready"), SETTLED);
  await vi.waitFor(() => expect(fake.opens()).toBe(opens), SETTLED);
}

async function stayAndSync(fake: ReturnType<typeof server>) {
  const before = fake.opens();
  for (let sync = 0; sync < 3; sync += 1) {
    act(() => refreshOpenCalendarPage(store));
    act(() => store.setState({ runtimeReady: true }));
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(fake.opens()).toBe(before);
}

function leave() {
  act(() => store.getState().setActiveView("chat"));
}

beforeEach(() => {
  store.setState({
    activeView: "chat",
    runtimeReady: true,
    chat: { ...EMPTY_CHAT_SURFACE },
    firstSync: { status: "idle" },
    training: EMPTY_TRAINING_SURFACE,
    planLibrary: { status: "loading", value: null },
    planSurface: { status: "loading", value: null },
    onboarding: READY_ONBOARDING,
  });
});

afterEach(() => {
  store.setState({
    activeView: "chat",
    activityReview: ACTIVITY_REVIEW_START,
    rideReview: RIDE_REVIEW_NONE,
  });
});

describe("the replies a no-Plan ride's verdict spends from the page", () => {
  it("spends one reply on the first visit, and none on syncs, re-renders or later visits", async () => {
    const fake = server();
    const dispose = start(fake);
    await enter(fake, 1);
    fake.finish();
    await stayAndSync(fake);
    for (let visit = 0; visit < 3; visit += 1) {
      leave();
      await enter(fake, 1);
      await stayAndSync(fake);
    }
    expect(fake.replies()).toBe(1);
    dispose();
  });

  it("spends one reply on each visit after the app quit mid-write, and none on syncs", async () => {
    const fake = server();
    const dispose = start(fake);
    await enter(fake, 1);
    for (let quit = 1; quit <= 3; quit += 1) {
      fake.quitMidWrite();
      await stayAndSync(fake);
      leave();
      await enter(fake, quit + 1);
    }
    fake.finish();
    await stayAndSync(fake);
    expect(fake.replies()).toBe(4);
    dispose();
  });
});
