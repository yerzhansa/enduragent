import type {
  MorningCheckCard,
  RideDebriefCard,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatViewControls } from "../src/chat/controller-helpers";
import { createChatViewAdapter } from "../src/state/adapters/chat";
import { EMPTY_CHAT_SURFACE } from "../src/state/chat-slice";
import type { CoachCardActions } from "../src/state/coach-card-slice";
import { useEnduragentStore } from "../src/state/store";
import { EMPTY_CHAT_STATE } from "../src/turn-state";
import { ConversationTimeline } from "../src/ui/chat/ConversationTimeline";
import { renderLocalized } from "./language-harness";

const ACTIVITY_ID = "a".repeat(64);
const WORKOUT_ID = `${"0".repeat(24)}11`;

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
  localDay: "1998-03-12",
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

function cardItem(seq: number, cardId: string, card: Record<string, unknown>): TimelinePageItem {
  return {
    seq,
    localDay: "1998-03-12",
    entry: { kind: "card", recordedAt: `1998-03-12T0${seq}:00:00.000Z`, cardId, card },
  };
}

function resolvedItem(seq: number, cardId: string, resolution: Record<string, unknown>) {
  return {
    seq,
    localDay: "1998-03-12",
    entry: {
      kind: "card-resolved" as const,
      recordedAt: `1998-03-12T0${seq}:00:00.000Z`,
      cardId,
      resolution,
    },
  };
}

const RIDE_ITEM = cardItem(1, `card:ride-debrief:${ACTIVITY_ID}`, { ...RIDE });
const MORNING_ITEM = cardItem(2, "card:morning-check:1998-03-12", { ...MORNING });
const UNKNOWN_ITEM = cardItem(3, "card:week-review:plan:2", {
  cardType: "week-review",
  title: "Synthetic week review",
});
const ANSWERED_ITEM = resolvedItem(4, "card:morning-check:1998-03-12", {
  answer: "ride-as-planned",
  workout: MORNING.workout,
});

function publishTimeline(items: readonly TimelinePageItem[]): void {
  const adapter = createChatViewAdapter({
    publish: (next) => useEnduragentStore.getState().setChatSurface(next),
  });
  const controls: ChatViewControls = {
    workBlocked: false,
    hydration: { status: "ready", hasEarlier: false, revision: 1, change: "initial", items },
  };
  act(() => adapter.view.render(EMPTY_CHAT_STATE, controls));
}

function stubCardActions(): CoachCardActions & {
  readonly answer: ReturnType<typeof vi.fn>;
  readonly askCoach: ReturnType<typeof vi.fn>;
  readonly openRide: ReturnType<typeof vi.fn>;
  readonly notNow: ReturnType<typeof vi.fn>;
} {
  return {
    answer: vi.fn(async () => true),
    notNow: vi.fn(async () => true),
    openRide: vi.fn(),
    askCoach: vi.fn(),
  };
}

function renderTimeline() {
  return renderLocalized(
    <ConversationTimeline
      onDecisionEditorOpenChange={() => {}}
      onPlanCreationEditorOpenChange={() => {}}
      onPlanChangeEditorOpenChange={() => {}}
    />,
    "en-GB",
  );
}

let actions = stubCardActions();

beforeEach(() => {
  actions = stubCardActions();
  useEnduragentStore.setState({
    activeView: "chat",
    chat: EMPTY_CHAT_SURFACE,
    coachCardActions: actions,
    planLibrary: { status: "ready", value: null },
  });
});

describe("coach cards in the Coach timeline", () => {
  it("renders the ride debrief and morning check cards and hides a card type it does not know", () => {
    publishTimeline([RIDE_ITEM, MORNING_ITEM, UNKNOWN_ITEM]);
    renderTimeline();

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
    expect(within(ride).getByText(RIDE.body)).toHaveClass("line-clamp-4");
    expect(within(ride).getByRole("button", { name: "Open Activity review" })).toBeEnabled();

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

    expect(screen.queryByText("Synthetic week review")).not.toBeInTheDocument();
    expect(document.querySelectorAll("[data-coach-card]")).toHaveLength(2);
  });

  it("shows the fallback line and leaves out facts the morning had no value for", () => {
    publishTimeline([
      cardItem(2, "card:morning-check:1998-03-12", {
        ...MORNING,
        facts: { hrv: null, sleepS: 25_800, form: -6, restingHeartRateBpm: 47 },
        body: null,
      }),
    ]);
    renderTimeline();

    const morning = screen.getByRole("region", { name: "Long ride today: 1 h 40 min" });
    expect(within(morning).getByText("Here’s how you look this morning.")).toBeInTheDocument();
    expect(within(morning).queryByText("HRV")).not.toBeInTheDocument();
    expect(within(morning).getByText("Sleep").nextElementSibling).toHaveTextContent("7 h 10 min");
  });

  it("replaces an answered morning check with its one-line receipt", () => {
    publishTimeline([MORNING_ITEM, ANSWERED_ITEM]);
    renderTimeline();

    expect(
      screen.queryByRole("region", { name: "Long ride today: 1 h 40 min" }),
    ).not.toBeInTheDocument();
    const receipt = screen.getByText("Riding as planned · Long ride, 1 h 40 min");
    expect(receipt.closest("[data-coach-card-receipt]")).toHaveAttribute(
      "data-coach-card-receipt",
      "morning-check",
    );
    expect(screen.queryByRole("button", { name: "Ride as planned" })).not.toBeInTheDocument();
  });

  it("runs each card button as a typed command with no message sent", async () => {
    const user = userEvent.setup();
    const submit = vi.fn(async () => true);
    useEnduragentStore.setState((state) => ({
      chatActions: state.chatActions === null ? null : { ...state.chatActions, submit },
    }));
    publishTimeline([RIDE_ITEM, MORNING_ITEM]);
    renderTimeline();

    await user.click(screen.getByRole("button", { name: "Open Activity review" }));
    expect(actions.openRide).toHaveBeenCalledWith(ACTIVITY_ID);

    await user.click(screen.getByRole("button", { name: "Make it easier" }));
    expect(actions.askCoach).toHaveBeenCalledWith(
      "Can you make today’s Long ride easier? I slept 5 h 40 min and my HRV is 12% below usual.",
    );

    await user.click(screen.getByRole("button", { name: "Ride as planned" }));
    expect(actions.answer).toHaveBeenCalledWith({
      answer: "ride-as-planned",
      localDay: "1998-03-12",
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it("shows an alert and keeps the card when the answer is not saved", async () => {
    const user = userEvent.setup();
    actions.answer.mockResolvedValueOnce(false);
    publishTimeline([MORNING_ITEM]);
    renderTimeline();

    await user.click(screen.getByRole("button", { name: "Ride as planned" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t save your answer. Try again.",
    );
    expect(screen.getByRole("button", { name: "Ride as planned" })).toBeEnabled();
  });
});
