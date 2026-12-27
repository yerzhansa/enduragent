import type { CoachClient } from "@enduragent/coach-client";
import type { PlanCalendarRideReview } from "@enduragent/coach-contract";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { RIDE_REVIEW_NONE } from "../src/activity-review/review-controller";
import { startCalendarPages } from "../src/page-wiring";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore as store } from "../src/state/store";
import { EMPTY_TRAINING_SURFACE } from "../src/state/training-slice";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { TODAY, ride, rideId, rides } from "./activity-review-fixture";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized as render } from "./language-harness";

const SETTLED = { timeout: 5_000 };

function review(patch: Partial<PlanCalendarRideReview> = {}): PlanCalendarRideReview {
  return {
    activityId: rideId("a"),
    verdict: { state: "not-written" },
    replies: 0,
    blocked: "none",
    fileCheckedAtMs: null,
    note: null,
    ...patch,
  };
}

function started() {
  let verdict = review();
  const call = vi.fn(async (_method: string, params: { readonly action: string }) => {
    switch (params.action) {
      case "rides":
        return rides([ride("a", TODAY, { name: "Road ride" })]);
      case "read-review":
        return { status: "review", review: verdict };
      case "write-verdict":
        verdict = review({ verdict: { state: "writing" }, replies: 1 });
        return { status: "review", review: verdict };
      default:
        return { status: "refused", reason: "no-active-plan" };
    }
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
    call.mock.calls.flatMap(([, params]) =>
      params.action === "ftp" ||
      params.action === "ride-plan-detail" ||
      params.action === "ride-rows"
        ? []
        : [params.action],
    );
  return { dispose, actions };
}

beforeEach(() => {
  store.setState({
    activeView: "chat",
    runtimeReady: true,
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

function composer(): HTMLTextAreaElement {
  const element = document.querySelector("textarea#message");
  if (!(element instanceof HTMLTextAreaElement)) throw new TypeError("composer missing");
  return element;
}

describe("the coach's verdict wiring", () => {
  it("reads the shown ride's verdict and asks for it once per page open", async () => {
    const test = started();
    act(() => store.getState().setActiveView("activity-review"));
    await vi.waitFor(() => expect(store.getState().rideReview.kind).toBe("ready"), SETTLED);
    await vi.waitFor(
      () => expect(test.actions()).toEqual(["rides", "read-review", "write-verdict"]),
      SETTLED,
    );
    act(() => store.getState().activityReviewActions?.refresh());
    await vi.waitFor(
      () => expect(test.actions().filter((a) => a === "read-review")).toHaveLength(2),
      SETTLED,
    );
    expect(test.actions().filter((action) => action === "write-verdict")).toHaveLength(1);
    act(() => store.getState().setActiveView("chat"));
    expect(store.getState().rideReview).toEqual({ kind: "none" });
    test.dispose();
  });
});

describe("Ask the coach about this ride", () => {
  async function openChat() {
    const chat = startChatOnScreen();
    await act(() => chat.show(chatState()));
    render(<ChatView />);
    return chat;
  }

  it("opens the mounted Chat with a draft that names the ride and sends nothing", async () => {
    const test = started();
    const chat = await openChat();
    act(() => store.getState().setActiveView("activity-review"));
    await vi.waitFor(() => expect(store.getState().activityReview.kind).toBe("ready"), SETTLED);
    act(() =>
      store
        .getState()
        .activityReviewActions?.askCoach("What do you make of my ride “Road ride” on Thu 20 Aug?"),
    );
    expect(store.getState().activeView).toBe("chat");
    await waitFor(
      () =>
        expect(composer()).toHaveValue("What do you make of my ride “Road ride” on Thu 20 Aug?"),
      SETTLED,
    );
    expect(chat.coach.actions.filter(({ kind }) => kind === "send")).toEqual([]);
    expect(store.getState().composerPrefill).toBeNull();
    chat.close();
    test.dispose();
  });

  it("keeps a draft the athlete already started and adds the ride after it", async () => {
    const test = started();
    const chat = await openChat();
    act(() => store.getState().coachChatActions?.type("Keep my question"));
    await waitFor(() => expect(composer()).toHaveValue("Keep my question"), SETTLED);
    act(() => store.getState().setActiveView("activity-review"));
    await vi.waitFor(() => expect(store.getState().activityReview.kind).toBe("ready"), SETTLED);
    act(() => store.getState().activityReviewActions?.askCoach("About my ride on Thu 20 Aug?"));
    await waitFor(
      () => expect(composer()).toHaveValue("Keep my question\n\nAbout my ride on Thu 20 Aug?"),
      SETTLED,
    );
    chat.close();
    test.dispose();
  });
});
