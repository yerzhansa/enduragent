import type {
  MorningCheckCard,
  RideDebriefCard,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { Entry } from "../src/ui/coach-chat/Messages";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized } from "./language-harness";

const ACTIVITY_ID = "a".repeat(64);
const WORKOUT_ID = `${"0".repeat(24)}11`;
const TODAY = "1998-03-12";

function card(seq: number, cardId: string, body: object): TimelinePageItem {
  return {
    seq,
    localDay: TODAY,
    entry: { kind: "card", cardId, recordedAt: `${TODAY}T07:00:00.000Z`, card: body },
  } as TimelinePageItem;
}

const RIDE: RideDebriefCard = {
  cardType: "ride-debrief",
  activityId: ACTIVITY_ID,
  title: { name: "Synthetic endurance ride", durationS: 3_720, distanceM: 31_200 },
  facts: { load: 48, intensity: 0.68, averagePowerW: 171, averageHeartRateBpm: 132 },
  body: "Steady and easy, which is what Wednesday needed.",
  actions: ["open-activity-review"],
};

const MORNING: MorningCheckCard = {
  cardType: "morning-check",
  localDay: TODAY,
  workout: { planWorkoutId: WORKOUT_ID, name: "Long ride", durationS: 6_000 },
  facts: {
    hrv: { ms: 58, changePercent: -12 },
    sleepS: 20_400,
    form: -11,
    restingHeartRateBpm: 49,
  },
  body: "Sleep was short and HRV is below your usual. Ride it as planned, all in Zone 2.",
  actions: ["ride-as-planned", "make-it-easier"],
};

const RIDE_ITEM = card(1, `card:ride-debrief:${ACTIVITY_ID}`, RIDE);
const MORNING_ITEM = card(2, `card:morning-check:${TODAY}`, MORNING);
const UNKNOWN_ITEM = card(3, `card:race-week-brief:${TODAY}`, {
  cardType: "race-week-brief",
  title: "Synthetic race week brief",
});
const ANSWERED_ITEM = {
  seq: 4,
  localDay: TODAY,
  entry: {
    kind: "card-resolved",
    cardId: `card:morning-check:${TODAY}`,
    recordedAt: `${TODAY}T08:00:00.000Z`,
    resolution: { answer: "ride-as-planned", workout: MORNING.workout },
  },
} as TimelinePageItem;

let chat: ReturnType<typeof startChatOnScreen>;

async function show(items: readonly TimelinePageItem[], today = TODAY) {
  await act(() => chat.show(chatState({ today, items: [...items] })));
  return renderLocalized(
    <>
      {items.map((item) => (
        <Entry key={item.seq} item={item} />
      ))}
    </>,
  );
}

beforeEach(() => {
  chat = startChatOnScreen();
});
afterEach(() => {
  chat.close();
  useEnduragentStore.setState({ activityReviewActions: null });
});

describe("ride debrief and morning check cards in the new Chat", () => {
  it("renders the ride debrief and morning check cards and hides a card type it does not know", async () => {
    await show([RIDE_ITEM, MORNING_ITEM, UNKNOWN_ITEM]);

    const ride = screen.getByRole("region", {
      name: "Synthetic endurance ride · 1 h 2 min · 31 km",
    });
    expect(within(ride).getByText(/^Ride debrief · /u)).toBeInTheDocument();
    for (const [label, value] of [
      ["Load", "48"],
      ["Intensity", "0.68"],
      ["Avg power", "171 W"],
      ["Avg HR", "132 bpm"],
    ] as const) {
      expect(within(ride).getByText(label).nextElementSibling).toHaveTextContent(value);
    }
    expect(within(ride).getByText(RIDE.body).closest(".line-clamp-4")).not.toBeNull();

    const morning = screen.getByRole("region", { name: "Long ride today: 1 h 40 min" });
    expect(within(morning).getByText(/^Morning check · /u)).toBeInTheDocument();
    for (const [label, value] of [
      ["HRV", "58 ms · -12%"],
      ["Sleep", "5 h 40 min"],
      ["Form", "-11"],
      ["Resting HR", "49 bpm"],
    ] as const) {
      expect(within(morning).getByText(label).nextElementSibling).toHaveTextContent(value);
    }
    expect(within(morning).getByRole("button", { name: "Ride as planned" })).toBeEnabled();
    expect(within(morning).getByRole("button", { name: "Make it easier" })).toBeEnabled();

    expect(screen.queryByText("Synthetic race week brief")).not.toBeInTheDocument();
    expect(document.querySelectorAll("[data-coach-card]")).toHaveLength(2);
  });

  it("shows the fallback line and leaves out facts the morning had no value for", async () => {
    await show([
      card(2, `card:morning-check:${TODAY}`, {
        ...MORNING,
        facts: { hrv: null, sleepS: 25_800, form: -6, restingHeartRateBpm: 47 },
        body: null,
      }),
    ]);

    const morning = screen.getByRole("region", { name: "Long ride today: 1 h 40 min" });
    expect(within(morning).getByText("Here’s how you look this morning.")).toBeInTheDocument();
    expect(within(morning).queryByText("HRV")).not.toBeInTheDocument();
    expect(within(morning).getByText("Sleep").nextElementSibling).toHaveTextContent("7 h 10 min");
  });

  it("replaces an answered morning check with its one-line receipt", async () => {
    await show([MORNING_ITEM, ANSWERED_ITEM]);

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByText("Riding as planned · Long ride, 1 h 40 min")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ride as planned" })).not.toBeInTheDocument();
  });

  it("collapses an unanswered morning check to one line once its day ends", async () => {
    await show([MORNING_ITEM], "1998-03-13");

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByText(/^Morning check · /u)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ride as planned" })).not.toBeInTheDocument();
  });

  it("runs each card button as its own action, with no message sent", async () => {
    const user = userEvent.setup();
    const openRide = vi.fn();
    useEnduragentStore.setState({ activityReviewActions: { openRide } as never });
    chat.coach.answer = () => ({ status: "answered" });
    await show([RIDE_ITEM, MORNING_ITEM]);

    await user.click(screen.getByRole("button", { name: "Open Activity review" }));
    expect(openRide).toHaveBeenCalledWith(ACTIVITY_ID);

    await user.click(screen.getByRole("button", { name: "Make it easier" }));
    expect(useEnduragentStore.getState().composerPrefill?.text).toBe(
      "Can you make today’s Long ride easier? I slept 5 h 40 min and my HRV is 12% below usual.",
    );

    await user.click(screen.getByRole("button", { name: "Ride as planned" }));
    expect(chat.coach.calls).toContainEqual({
      method: "answerCoachCard",
      params: { answer: "ride-as-planned", localDay: TODAY },
    });
    expect(chat.coach.actions.filter(({ kind }) => kind === "send")).toEqual([]);
  });

  it("shows an alert and keeps the card when the answer is not saved", async () => {
    const user = userEvent.setup();
    chat.coach.answer = () => {
      throw new Error("lost");
    };
    await show([MORNING_ITEM]);

    await user.click(screen.getByRole("button", { name: "Ride as planned" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t save your answer. Try again.",
    );
    expect(screen.getByRole("button", { name: "Ride as planned" })).toBeEnabled();
  });
});
