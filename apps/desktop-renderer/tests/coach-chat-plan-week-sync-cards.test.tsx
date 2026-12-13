import type {
  MissedWorkoutCard,
  SyncProblemCard,
  TimelinePageItem,
  WeekReviewCard,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "../src/coach-client";
import { createIntervalsSignInHealth } from "../src/intervals-sign-in-health";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import type { TrainingSyncState, TrainingSyncStateListener } from "../src/training-sync";
import { Entry } from "../src/ui/coach-chat/Messages";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { runtimeSnapshot } from "./fake-coach-socket";
import { renderLocalized } from "./language-harness";

const PLAN_ID = `${"0".repeat(25)}P`;

function localIso(day: number, hour: number, minute = 0): string {
  return new Date(1998, 2, day, hour, minute).toISOString();
}

function cardItem(
  seq: number,
  cardId: string,
  card: object,
  localDay: string,
  recordedAt: string,
): TimelinePageItem {
  return { seq, localDay, entry: { kind: "card", cardId, recordedAt, card } } as TimelinePageItem;
}

const MISSED: MissedWorkoutCard = {
  cardType: "missed-workout",
  localDay: "1998-03-10",
  workouts: [
    { planWorkoutId: `${"0".repeat(24)}11`, name: "Threshold intervals", durationS: 4_500 },
  ],
  week: { done: 1, counted: 2 },
  next: { localDay: "1998-03-12", name: "Tempo", durationS: 3_600 },
  actions: ["move-it", "drop-it", "swap-it"],
};

const missedItem = (card: MissedWorkoutCard = MISSED) =>
  cardItem(1, "card:missed-workout:1998-03-10", card, "1998-03-11", localIso(11, 7, 10));

const REVIEW: WeekReviewCard = {
  cardType: "week-review",
  planId: PLAN_ID,
  week: 1,
  startDay: "1998-03-09",
  endDay: "1998-03-15",
  facts: {
    workouts: { done: 2, counted: 3 },
    time: { doneS: 3_900, plannedS: 10_800 },
    load: 104,
    form: { first: -8, last: -14 },
  },
  nextWeek: {
    startDay: "1998-03-16",
    workouts: [
      { localDay: "1998-03-17", name: "Threshold 4 × 8 min", durationS: 4_500 },
      { localDay: "1998-03-21", name: "Long ride", durationS: 9_000 },
    ],
  },
  body: "A solid week. Saturday’s long ride matters most next.",
  actions: ["open-calendar", "ask-about-next-week"],
};

const reviewItem = (card: WeekReviewCard = REVIEW) =>
  cardItem(2, `card:week-review:${PLAN_ID}:1`, card, "1998-03-16", localIso(16, 7, 5));

const PROBLEM: SyncProblemCard = {
  cardType: "sync-problem",
  cause: "sign-in-rejected",
  lastGoodSyncAt: localIso(9, 6),
};

const problemItem = (card: SyncProblemCard) =>
  cardItem(3, "card:sync-problem:889430400000", card, "1998-03-11", localIso(11, 8, 30));

function liveSignIn(rejected: boolean): void {
  useEnduragentStore.setState({
    intervalsSignInRejected: rejected,
    onboarding: {
      ...READY_ONBOARDING,
      wizard: {
        ...READY_ONBOARDING.wizard,
        credentialStatus: {
          ...READY_ONBOARDING.wizard.credentialStatus,
          "intervals-icu": "configured",
        },
      },
    },
  });
}

function factValue(card: HTMLElement, label: string): Element | null {
  return within(card).getByText(label).nextElementSibling;
}

const prefill = () => useEnduragentStore.getState().composerPrefill?.text;

let chat: ReturnType<typeof startChatOnScreen>;

async function show(item: TimelinePageItem, today: string) {
  await act(() => chat.show(chatState({ today, items: [item] })));
  return renderLocalized(<Entry item={item} />);
}

beforeEach(() => {
  chat = startChatOnScreen();
  useEnduragentStore.setState({ intervalsSignInChecked: false });
  liveSignIn(false);
});

afterEach(() => {
  chat.close();
  useEnduragentStore.setState({
    intervalsSignInRejected: false,
    intervalsSignInChecked: false,
    syncActions: null,
    calendarActions: null,
  });
});

describe("the missed workout card", () => {
  it("shows yesterday's workout, the week so far and the next workout, and each button fills a draft", async () => {
    const user = userEvent.setup();
    await show(missedItem(), "1998-03-11");

    const card = screen.getByRole("region", {
      name: "Yesterday: Threshold intervals, 1 h 15 min",
    });
    expect(within(card).getByText("Missed workout · 7:10 AM")).toBeInTheDocument();
    expect(factValue(card, "This week")).toHaveTextContent("1 of 2 done");
    expect(factValue(card, "Next workout")).toHaveTextContent("Thu · Tempo, 1 h 0 min");
    expect(
      within(card).getByText(
        "No ride synced for it. Choose what to do, and the coach adjusts the rest of the week.",
      ),
    ).toBeInTheDocument();

    const drafts: (string | undefined)[] = [];
    for (const name of ["Move it", "Drop it", "Swap it"]) {
      await user.click(within(card).getByRole("button", { name }));
      drafts.push(prefill());
    }
    expect(drafts).toEqual([
      "Can you move yesterday’s Threshold intervals to another day this week?",
      "Let’s drop yesterday’s Threshold intervals. Does the rest of the week need to change?",
      "Can you swap yesterday’s Threshold intervals for something that fits this week better?",
    ]);
    expect(chat.coach.calls.filter(({ method }) => method === "answerCoachCard")).toEqual([]);
  });

  it("lists every workout missed yesterday and leaves out facts it has no value for", async () => {
    const user = userEvent.setup();
    await show(
      missedItem({
        ...MISSED,
        workouts: [
          ...MISSED.workouts,
          { planWorkoutId: `${"0".repeat(24)}12`, name: "Core", durationS: null },
        ],
        week: null,
        next: null,
      }),
      "1998-03-11",
    );

    const card = screen.getByRole("region", {
      name: "Yesterday: Threshold intervals, 1 h 15 min · Core",
    });
    expect(within(card).queryByText("This week")).not.toBeInTheDocument();
    expect(within(card).queryByText("Next workout")).not.toBeInTheDocument();
    expect(within(card).getByText(/^No ride synced for them\./u)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Move it" }));
    expect(prefill()).toBe(
      "Can you move yesterday’s Threshold intervals and Core to another day this week?",
    );
  });

  it("collapses to one line once the day it was shown ends", async () => {
    await show(missedItem(), "1998-03-12");

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByText("Missed workout · Tue")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Move it" })).not.toBeInTheDocument();
  });
});

describe("the week review card", () => {
  it("shows the week's facts, next week's longest workouts and the coach's note", async () => {
    const user = userEvent.setup();
    const showWeekOf = vi.fn();
    useEnduragentStore.setState({ calendarActions: { showWeekOf } as never });
    await show(reviewItem(), "1998-03-16");

    const card = screen.getByRole("region", { name: "Training Week 1 · 9–15 Mar" });
    expect(within(card).getByText("Week review · 7:05 AM")).toBeInTheDocument();
    for (const [label, value] of [
      ["Workouts", "2 of 3 done"],
      ["Time", "1 h 05 of 3 h"],
      ["Load", "104"],
      ["Form", "-8 → -14"],
    ] as const) {
      expect(factValue(card, label)).toHaveTextContent(value);
    }
    const nextWeek = within(card).getByRole("list", { name: "Next week" });
    expect(
      within(nextWeek)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["TueThreshold 4 × 8 min1 h 15 min", "SatLong ride2 h 30 min"]);
    expect(within(card).getByText(REVIEW.body ?? "")).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: "Open Calendar" }));
    expect(showWeekOf).toHaveBeenCalledWith(19980316);
    await user.click(within(card).getByRole("button", { name: "Ask about next week" }));
    expect(prefill()).toBe("How should I approach next week?");
  });

  it("shows the fixed line when the writer gave no note, and leaves out missing facts", async () => {
    await show(
      reviewItem({
        ...REVIEW,
        facts: { workouts: null, time: null, load: 104, form: null },
        nextWeek: { startDay: "1998-03-16", workouts: [] },
        body: null,
      }),
      "1998-03-16",
    );

    const card = screen.getByRole("region", { name: "Training Week 1 · 9–15 Mar" });
    expect(within(card).getByText("Here’s how your week went.")).toBeInTheDocument();
    expect(within(card).queryByText("Workouts")).not.toBeInTheDocument();
    expect(within(card).queryByText("Form")).not.toBeInTheDocument();
    expect(within(card).queryByRole("list", { name: "Next week" })).not.toBeInTheDocument();
  });
});

describe("the sync problem card (#1462)", () => {
  it("asks the athlete to sign in again when intervals.icu rejected the sign-in", async () => {
    const user = userEvent.setup();
    const requestIntervalsSignIn = vi.fn();
    useEnduragentStore.setState({ requestIntervalsSignIn });
    await show(problemItem(PROBLEM), "1998-03-11");

    const card = screen.getByRole("region", {
      name: "intervals.icu stopped accepting your sign-in",
    });
    expect(within(card).getByText("Sync problem · 8:30 AM")).toBeInTheDocument();
    expect(factValue(card, "Last good sync")).toHaveTextContent("Mon 9 Mar, 6:00 AM");
    expect(factValue(card, "Waiting")).toHaveTextContent("New rides, wellness");
    expect(
      within(card).getByText(
        "New rides and wellness aren’t arriving, so ride debriefs and morning checks wait too.",
      ),
    ).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Sync now" })).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Sign in again" }));
    expect(requestIntervalsSignIn).toHaveBeenCalledOnce();
  });

  it("offers Sync now for a plain failure and switches to Sign in again once the sign-in is rejected", async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    useEnduragentStore.setState({ syncActions: { request } as never });
    await show(problemItem({ ...PROBLEM, cause: "not-syncing" }), "1998-03-11");

    const card = screen.getByRole("region", {
      name: "intervals.icu hasn’t synced since Mon 9 Mar",
    });
    await user.click(within(card).getByRole("button", { name: "Sync now" }));
    expect(request).toHaveBeenCalledWith("pointer");

    act(() => liveSignIn(true));
    const rejected = screen.getByRole("region", {
      name: "intervals.icu stopped accepting your sign-in",
    });
    expect(within(rejected).getByRole("button", { name: "Sign in again" })).toBeEnabled();
    expect(within(rejected).queryByRole("button", { name: "Sync now" })).not.toBeInTheDocument();
  });

  it("offers Sync now once the sign-in works again but intervals.icu still isn't syncing (F1)", async () => {
    const user = userEvent.setup();
    const request = vi.fn();
    useEnduragentStore.setState({ syncActions: { request } as never });
    await show(problemItem(PROBLEM), "1998-03-11");

    act(() => useEnduragentStore.getState().setIntervalsSignInRejected(false, true));

    const card = screen.getByRole("region", {
      name: "intervals.icu hasn’t synced since Mon 9 Mar",
    });
    expect(within(card).queryByRole("button", { name: "Sign in again" })).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Sync now" }));
    expect(request).toHaveBeenCalledOnce();
  });

  it("asks to sign in again when the sign-in is rejected and the saved sign-in can't be read (F1)", async () => {
    await show(problemItem({ ...PROBLEM, cause: "not-syncing" }), "1998-03-11");

    act(() => {
      useEnduragentStore.setState({
        onboarding: {
          ...READY_ONBOARDING,
          wizard: {
            ...READY_ONBOARDING.wizard,
            credentialStatus: {
              ...READY_ONBOARDING.wizard.credentialStatus,
              "intervals-icu": "re-prompt",
            },
          },
        },
      });
      useEnduragentStore.getState().setIntervalsSignInRejected(true, false);
    });

    const card = screen.getByRole("region", {
      name: "intervals.icu stopped accepting your sign-in",
    });
    expect(within(card).getByRole("button", { name: "Sign in again" })).toBeEnabled();
    expect(within(card).queryByRole("button", { name: "Sync now" })).not.toBeInTheDocument();
  });

  it("keeps Sign in again when the sign-in has never synced, whatever the live state says", async () => {
    await show(problemItem({ ...PROBLEM, lastGoodSyncAt: null }), "1998-03-11");

    act(() => useEnduragentStore.getState().setIntervalsSignInRejected(false, true));

    const card = screen.getByRole("region", {
      name: "intervals.icu stopped accepting your sign-in",
    });
    expect(within(card).getByRole("button", { name: "Sign in again" })).toBeEnabled();
  });

  it("keeps Sign in again after launch until the coach process gets an answer from intervals.icu (F1)", async () => {
    let checked = false;
    const runtime = vi.fn(async () => {
      const snapshot = runtimeSnapshot();
      return checked
        ? { ...snapshot, intervals: { ...snapshot.intervals, credential_checked: true } }
        : snapshot;
    });
    const client = { handshake: {}, call: runtime } as unknown as DesktopCoachClient;
    const provider = {
      getClient: async () => client,
      reconnect: async () => client,
      close: async () => undefined,
      onConnectionOpen: () => () => undefined,
    } satisfies DesktopCoachClientProvider;
    const listeners = new Set<TrainingSyncStateListener>();
    const coordinator = {
      subscribe: (listener: TrainingSyncStateListener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      request: async () => undefined,
    };
    const emit = (state: TrainingSyncState): void => {
      for (const listener of listeners) listener(state);
    };
    await show(problemItem(PROBLEM), "1998-03-11");
    const health = createIntervalsSignInHealth(provider, useEnduragentStore);
    const stop = health.follow(coordinator, new EventTarget() as unknown as Window);
    const signInAgain = () =>
      screen.getByRole("region", { name: "intervals.icu stopped accepting your sign-in" });
    try {
      await vi.waitFor(() => expect(runtime).toHaveBeenCalledOnce());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(within(signInAgain()).getByRole("button", { name: "Sign in again" })).toBeEnabled();

      act(() => emit({ status: "failed", operation: 1, kind: "operation", retryable: true }));
      await vi.waitFor(() => expect(runtime).toHaveBeenCalledTimes(2));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(within(signInAgain()).getByRole("button", { name: "Sign in again" })).toBeEnabled();

      checked = true;
      act(() => emit({ status: "failed", operation: 2, kind: "operation", retryable: true }));
      const answered = await screen.findByRole("region", {
        name: "intervals.icu hasn’t synced since Mon 9 Mar",
      });
      expect(within(answered).getByRole("button", { name: "Sync now" })).toBeEnabled();
    } finally {
      stop();
    }
  });

  it("turns into its receipt, at the time of the good sync, once intervals.icu syncs again", async () => {
    const problem = problemItem(PROBLEM);
    const synced = {
      seq: 4,
      localDay: "1998-03-11",
      entry: {
        kind: "card-resolved",
        cardId: "card:sync-problem:889430400000",
        recordedAt: localIso(11, 9, 14),
        resolution: { answer: "synced-again" },
      },
    } as TimelinePageItem;
    await act(() => chat.show(chatState({ today: "1998-03-11", items: [problem, synced] })));
    renderLocalized(<Entry item={problem} />);

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByText("intervals.icu is syncing again · 9:14 AM")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in again" })).not.toBeInTheDocument();
  });
});
