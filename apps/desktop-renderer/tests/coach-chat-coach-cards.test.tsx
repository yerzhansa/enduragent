import type { ChatState, TimelinePageItem } from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { Entry, Exchange, savedExchange } from "../src/ui/coach-chat/Messages";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

const DAY = "2031-05-14";
const YESTERDAY = "2031-05-13";
const WORKOUT = {
  planWorkoutId: "01J0000000000000000000000A",
  name: "Controlled effort",
  durationS: 5400,
};
const ACTIVITY = "a".repeat(64);

function cardItem(seq: number, card: object, localDay = DAY): TimelinePageItem {
  return {
    seq,
    localDay,
    entry: {
      kind: "card",
      cardId: `card:test:${seq}`,
      recordedAt: `${localDay}T07:00:00.000Z`,
      card,
    },
  } as TimelinePageItem;
}

function resolvedItem(seq: number, cardSeq: number, resolution: object): TimelinePageItem {
  return {
    seq,
    localDay: DAY,
    entry: {
      kind: "card-resolved",
      cardId: `card:test:${cardSeq}`,
      recordedAt: `${DAY}T09:05:00.000Z`,
      resolution,
    },
  } as TimelinePageItem;
}

const morning = cardItem(1, {
  cardType: "morning-check",
  localDay: DAY,
  workout: WORKOUT,
  facts: {
    hrv: { ms: 58, changePercent: -12 },
    sleepS: 20_400,
    form: -11,
    restingHeartRateBpm: 49,
  },
  body: "Sleep was short and HRV is below your usual.",
  actions: ["ride-as-planned", "make-it-easier"],
});

const missed = cardItem(2, {
  cardType: "missed-workout",
  localDay: YESTERDAY,
  workouts: [WORKOUT],
  week: { done: 0, counted: 1 },
  next: { localDay: "2031-05-15", name: "Endurance ride", durationS: 6000 },
  actions: ["move-it", "drop-it", "swap-it"],
});

const debrief = cardItem(3, {
  cardType: "ride-debrief",
  activityId: ACTIVITY,
  title: { name: "Controlled effort", durationS: 3720, distanceM: 31_000 },
  facts: { load: 48, intensity: 0.7, averagePowerW: 171, averageHeartRateBpm: 132 },
  body: "Steady and easy.",
  actions: ["open-activity-review"],
});

const weekReview = cardItem(4, {
  cardType: "week-review",
  planId: "01J0000000000000000000000B",
  week: 1,
  startDay: "2031-05-05",
  endDay: "2031-05-11",
  facts: {
    workouts: { done: 1, counted: 3 },
    time: { doneS: 5400, plannedS: 17_400 },
    load: 52,
    form: { first: -8, last: -14 },
  },
  nextWeek: {
    startDay: "2031-05-12",
    workouts: [{ localDay: "2031-05-12", name: "Controlled effort", durationS: 5400 }],
  },
  body: "A steady first week.",
  actions: ["open-calendar", "ask-about-next-week"],
});

const syncProblem = (cause: "sign-in-rejected" | "not-syncing") =>
  cardItem(5, { cardType: "sync-problem", cause, lastGoodSyncAt: "2031-05-12T06:00:00.000Z" });

const region = (name: RegExp) => screen.getByRole("region", { name });
const buttonsOf = (card: HTMLElement) => within(card).getAllByRole("button");

describe("Coach cards in the new Chat", () => {
  let chat: ReturnType<typeof startChatOnScreen>;

  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => chat.close());

  const show = async (item: TimelinePageItem, values: Partial<ChatState> = {}) => {
    await act(() => chat.show(chatState({ items: [item], ...values })));
    return renderLocalized(
      savedExchange(item) === null ? <Entry item={item} /> : <Exchange item={item} live={null} />,
    );
  };

  it("every card that asks uses one style with the main action first", async () => {
    for (const [item, name, first] of [
      [morning, /Controlled effort today/u, "Ride as planned"],
      [missed, /Yesterday/u, "Move it"],
      [syncProblem("not-syncing"), /hasn’t synced/u, "Sync now"],
    ] as const) {
      const { unmount } = await show(item);
      const card = region(name);
      expect(card.closest("[data-coach-card]")).toBe(card);
      const [main, ...others] = buttonsOf(card);
      expect(main?.textContent).toBe(first);
      expect(main?.getAttribute("data-emphasis")).toBe("primary");
      for (const other of others) expect(other.getAttribute("data-emphasis")).toBe("secondary");
      unmount();
    }
  });

  it("cards that only inform have no main action", async () => {
    for (const [item, name] of [
      [debrief, /Controlled effort · 1 h 2 min/u],
      [weekReview, /Training Week 1/u],
    ] as const) {
      const { unmount } = await show(item);
      for (const button of buttonsOf(region(name)))
        expect(button.getAttribute("data-emphasis")).toBe("secondary");
      unmount();
    }
  });

  it("a decided card is one line, and its record shows nothing more", async () => {
    const answered = resolvedItem(9, 1, { answer: "ride-as-planned", workout: WORKOUT });
    await act(() => chat.show(chatState({ items: [morning, answered] })));
    const { container, unmount } = renderLocalized(<Entry item={morning} />);
    expect(screen.queryByRole("region")).toBeNull();
    expect(container.querySelector("[data-coach-card-line]")?.textContent).toBe(
      "Riding as planned · Controlled effort, 1 h 30 min",
    );
    unmount();
    expect(renderLocalized(<Entry item={answered} />).container.textContent).toBe("");
  });

  it("a missed workout card posted today asks, although its workout was yesterday", async () => {
    await show(missed, { today: DAY });
    expect(within(region(/Yesterday/u)).getByRole("button", { name: "Move it" })).toBeTruthy();
  });

  it("a card whose day passed is one line, and it changes when the day changes", async () => {
    const { container } = await show(missed);
    expect(region(/Yesterday/u)).toBeTruthy();
    await act(() =>
      chat.send({
        kind: "change",
        epoch: "a",
        seq: 1,
        change: { kind: "day", today: "2031-05-15" },
      }),
    );
    expect(screen.queryByRole("region")).toBeNull();
    expect(container.textContent).toMatch(/^Missed workout · /u);
  });

  it("the sync card offers Sign in again or Sync now", async () => {
    useEnduragentStore.setState({ intervalsSignInRejected: true });
    const requestSignIn = vi.fn();
    useEnduragentStore.setState({ requestIntervalsSignIn: requestSignIn });
    const { unmount } = await show(syncProblem("sign-in-rejected"));
    await userEvent.click(
      within(region(/stopped accepting/u)).getByRole("button", { name: "Sign in again" }),
    );
    expect(requestSignIn).toHaveBeenCalledOnce();
    unmount();

    useEnduragentStore.setState({ intervalsSignInRejected: false });
    const request = vi.fn();
    useEnduragentStore.setState({ syncActions: { request } as never });
    await show(syncProblem("not-syncing"));
    await userEvent.click(
      within(region(/hasn’t synced/u)).getByRole("button", { name: "Sync now" }),
    );
    expect(request).toHaveBeenCalledWith("pointer");
  });

  it("Ride as planned answers the card in the coach process, and a failure shows on the card", async () => {
    chat.coach.answer = (method) => {
      if (method === "answerCoachCard") throw new Error("lost");
      return {};
    };
    await show(morning);
    await userEvent.click(screen.getByRole("button", { name: "Ride as planned" }));
    expect(chat.coach.calls).toContainEqual({
      method: "answerCoachCard",
      params: { answer: "ride-as-planned", localDay: DAY },
    });
    expect(within(region(/Controlled effort today/u)).getByRole("alert").textContent).toBe(
      "Couldn’t save your answer. Try again.",
    );
  });

  it("Make it easier adds the question below the unsent text", async () => {
    await show(morning);
    await userEvent.click(screen.getByRole("button", { name: "Make it easier" }));
    expect(useEnduragentStore.getState().composerPrefill?.text).toBe(
      "Can you make today’s Controlled effort easier? I slept 5 h 40 min and my HRV is 12% below usual.",
    );
  });

  it("a workout card record is left to the workout card and draws no other card", async () => {
    const workout = cardItem(6, {
      cardType: "workout",
      workouts: [{ change: "create", name: "2 × 10", date: DAY, durationS: 3000 }],
    });
    expect((await show(workout)).container.textContent).toBe("");
  });

  it("3b: a decided workout card draws the workout line", async () => {
    const sent = resolvedItem(7, 6, {
      answer: "workout-sent",
      workouts: [{ change: "create", name: "2 × 10", date: DAY, durationS: 3000, sent: true }],
    });
    expect((await show(sent)).container.textContent).toBe(
      "Sent 2 × 10 (Wed 14 May) to intervals.icu. Open Calendar",
    );
  });

  it("a Plan request from an old version only informs", async () => {
    const turn: TimelinePageItem = {
      seq: 7,
      localDay: DAY,
      entry: {
        kind: "turn",
        turnId: "turn-7",
        completedAt: `${DAY}T08:00:00.000Z`,
        athleteText: "Shorter Wednesdays please",
        coachText: "Sure.",
        planHandoff: {
          kind: "plan_change",
          title: "Shorter Wednesdays",
          intent: "Shorter Wednesdays",
        },
      },
    };
    await show(turn);
    const card = region(/Shorter Wednesdays/u);
    expect(within(card).queryByRole("button")).toBeNull();
    expect(card.textContent).toContain(
      "This request went to the old Plan page, so ask here in Chat to continue.",
    );
  });

  it("Plan cards show the current Plan, this week and one workout, and the week rows match the week review", async () => {
    const workout = {
      id: "w1",
      dateKey: 20310514,
      sport: "Ride",
      name: "Endurance ride",
      durationSeconds: 6000,
      purpose: "Builds your aerobic base.",
      origin: "coach",
      navigation: { destination: "plan", focus: "workout", entityId: "w1" },
    };
    useEnduragentStore.setState({
      planSurface: {
        status: "ready",
        value: {
          schemaVersion: 1,
          status: "ready",
          asOfDateKey: 20310514,
          plan: {
            id: "p1",
            name: "General fitness",
            goal: "",
            lifecycle: "active",
            startDateKey: 20310505,
            targetDateKey: null,
            currentWeek: 2,
            totalWeeks: 4,
            phase: "Base",
            weekStartDateKey: 20310512,
            weekEndDateKey: 20310518,
            workouts: [workout],
            todayWorkout: null,
            navigation: { destination: "plan", focus: "active-plan", entityId: "p1" },
          },
        },
      } as never,
    });
    const turn = (planReference: object): TimelinePageItem =>
      ({
        seq: 8,
        localDay: DAY,
        entry: {
          kind: "turn",
          turnId: "turn-8",
          completedAt: `${DAY}T08:00:00.000Z`,
          athleteText: "Plan?",
          coachText: "Here.",
          planReference,
        },
      }) as TimelinePageItem;
    const summary = await show(turn({ kind: "active_plan_summary", planId: "p1" }));
    expect(within(region(/General fitness/u)).getByRole("table").textContent).toContain("2 of 4");
    summary.unmount();
    const week = await show(turn({ kind: "current_week", planId: "p1", weekNumber: 2 }));
    const row = within(region(/Week 2 of 4/u)).getByRole("listitem");
    expect(row.textContent).toBe("Wed 14 MayEndurance rideRide100 min");
    week.unmount();
    await show(turn({ kind: "workout_detail", planId: "p1", workoutId: "w1" }));
    const card = region(/^Endurance ride$/u);
    expect(card.textContent).toContain("Builds your aerobic base.");
    expect(within(card).getByRole("button").textContent).toBe("Open workout");
  });
});
