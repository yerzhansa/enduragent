import { renderLocalized as render } from "./language-harness";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  PlanCalendarFtpProposal,
  PlanCalendarRide,
  PlanCalendarRideWorkout,
} from "@enduragent/coach-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { FTP_PANEL_START } from "../src/activity-review/ftp-controller";
import type { ActivityReviewActions, FtpActions } from "../src/state/activity-review-slice";
import type { CalendarActions } from "../src/state/calendar-slice";
import { useEnduragentStore } from "../src/state/store";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import { TODAY, planWorkout, ride, rideId, rides } from "./activity-review-fixture";

const SATURDAY = planWorkout(3, 19980822, "Long endurance", 8_100);
const LATER = planWorkout(4, 19980827, "Long ride", 6_000);

const CONFIRMED = ride("a", TODAY, {
  name: "Easy endurance",
  match: {
    kind: "confirmed",
    ...planWorkout(1, TODAY, "Easy endurance"),
    outcome: "done-as-planned",
    by: "you",
  },
});

const OLDER = ride("b", 19980819, { name: "Threshold 4×8" });

const TEST_PROPOSAL: PlanCalendarFtpProposal = {
  kind: "shown",
  watts: 276,
  shownOnDateKey: TODAY,
  percent: 2,
  basis: { kind: "planned-test", testDateKey: TODAY, bestWatts: 291 },
};

interface Bound {
  readonly review: ActivityReviewActions;
  readonly ftp: FtpActions;
  readonly calendar: CalendarActions;
}

function bound(): Bound {
  return {
    review: {
      openRide: vi.fn(),
      refresh: vi.fn(),
      select: vi.fn(),
      change: vi.fn(),
      otherDay: vi.fn(),
      closeChoices: vi.fn(),
      confirm: vi.fn(),
      extra: vi.fn(),
      rematch: vi.fn(),
      showInCalendar: vi.fn(),
      writeAgain: vi.fn(),
      saveNote: vi.fn(),
      askCoach: vi.fn(),
      checkNow: vi.fn(),
    },
    ftp: { open: vi.fn(), close: vi.fn(), answer: vi.fn(), planTest: vi.fn() },
    calendar: {
      refresh: vi.fn(),
      refreshAfterSync: vi.fn(),
      previous: vi.fn(),
      next: vi.fn(),
      today: vi.fn(),
      showWeekOf: vi.fn(),
      openThisWeek: vi.fn(),
      openDetails: vi.fn(),
      openWorkout: vi.fn(),
    },
  };
}

function show(
  list: readonly PlanCalendarRide[],
  next: PlanCalendarRideWorkout | null,
  options: {
    readonly plan?: boolean;
    readonly selected?: string;
    readonly proposal?: PlanCalendarFtpProposal;
  } = {},
): Bound {
  const actions = bound();
  act(() => {
    useEnduragentStore.setState({
      activityReview: {
        kind: "ready",
        read: rides(list, options.plan === false ? null : { weeks: 4 }, TODAY, next),
        selectedId: options.selected ?? null,
        refresh: "idle",
        choices: "closed",
        saving: "idle",
      },
      activityReviewActions: actions.review,
      ftpPanel: {
        kind: "ready",
        read: {
          status: "ftp",
          todayDateKey: TODAY,
          current: { watts: 270, dateKey: 19980713, source: "intervals" },
          history: [{ watts: 270, dateKey: 19980713, source: "intervals" }],
          estimates: [],
          chart: { startDateKey: 19980223, endDateKey: TODAY, steps: [] },
          proposal: options.proposal ?? { kind: "none" },
          outcome: "none",
        },
        open: false,
        busy: null,
        notice: "none",
        sheetRead: "fresh",
      },
      ftpActions: actions.ftp,
      calendarActions: actions.calendar,
    });
  });
  return actions;
}

function nextCard(): HTMLElement {
  return screen.getByRole("region", { name: "Next" });
}

function lineOf(card: HTMLElement): string {
  return (card.querySelector("p")?.textContent ?? "").replaceAll(" ", " ");
}

afterEach(() => {
  act(() => {
    useEnduragentStore.setState({
      activityReview: ACTIVITY_REVIEW_START,
      activityReviewActions: null,
      ftpPanel: FTP_PANEL_START,
      ftpActions: null,
      calendarActions: null,
    });
  });
});

describe("Next on Activity review", () => {
  it("names the next workout by its weekday and opens it on the Calendar", async () => {
    const user = userEvent.setup();
    const actions = show([CONFIRMED, OLDER], SATURDAY);
    render(<ActivityReviewView />);
    const card = nextCard();
    expect(lineOf(card)).toBe("Saturday: Long endurance, 2h 15m.");
    await user.click(within(card).getByRole("button", { name: "Open Saturday’s workout" }));
    expect(actions.calendar.openWorkout).toHaveBeenCalledWith(
      SATURDAY.planWorkoutId,
      SATURDAY.dateKey,
    );
  });

  it("names the date seven or more days ahead, and opens the workout", async () => {
    const user = userEvent.setup();
    const actions = show([CONFIRMED], LATER);
    render(<ActivityReviewView />);
    const card = nextCard();
    expect(lineOf(card)).toBe("Thu 27 Aug: Long ride, 1h 40m.");
    await user.click(within(card).getByRole("button", { name: "Open the workout" }));
    expect(actions.calendar.openWorkout).toHaveBeenCalledWith(LATER.planWorkoutId, LATER.dateKey);
  });

  it("leaves out the length when the workout has none", () => {
    show([CONFIRMED], planWorkout(3, 19980822, "Long endurance", null));
    render(<ActivityReviewView />);
    expect(lineOf(nextCard())).toBe("Saturday: Long endurance.");
  });

  it("names a race by its day and name, without its placeholder length", () => {
    show([CONFIRMED], { ...planWorkout(3, 19980822, "Local cycling event", 3_600), race: "goal" });
    render(<ActivityReviewView />);
    expect(lineOf(nextCard())).toBe("Saturday: Local cycling event.");
  });

  it("sits after the FTP line and before the ride's facts", () => {
    show([CONFIRMED], SATURDAY);
    render(<ActivityReviewView />);
    const ftpLine = document.querySelector("[data-ride-ftp]");
    const facts = document.querySelector("dl");
    const card = nextCard();
    expect(ftpLine?.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(facts?.compareDocumentPosition(card)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });

  it("shows no Next on an older ride, or while the newest ride waits for Is this it?", () => {
    const view = render(<></>);
    show([CONFIRMED, OLDER], SATURDAY, { selected: rideId("b") });
    view.rerender(<ActivityReviewView />);
    expect(screen.queryByRole("region", { name: "Next" })).toBeNull();
    show(
      [ride("a", TODAY, { match: { kind: "suggested", ...planWorkout(1, TODAY, "Easy") } })],
      SATURDAY,
    );
    view.rerender(<ActivityReviewView />);
    expect(screen.queryByRole("region", { name: "Next" })).toBeNull();
  });

  it("shows no Next when no Plan Workout is left", () => {
    show([CONFIRMED], null);
    render(<ActivityReviewView />);
    expect(screen.queryByRole("region", { name: "Next" })).toBeNull();
  });

  it("asks to check the FTP test's proposal and opens the FTP sheet", async () => {
    const user = userEvent.setup();
    const actions = show([CONFIRMED], SATURDAY, { proposal: TEST_PROPOSAL });
    render(<ActivityReviewView />);
    const card = nextCard();
    expect(lineOf(card)).toBe(
      "Your FTP test is done. Check the FTP it proposes before your next workout.",
    );
    await user.click(within(card).getByRole("button", { name: "Review the FTP proposal" }));
    expect(actions.ftp.open).toHaveBeenCalledOnce();
    expect(actions.calendar.openWorkout).not.toHaveBeenCalled();
  });

  it("offers to ask the coach for a Plan, as a Chat draft that sends nothing", async () => {
    const user = userEvent.setup();
    const actions = show([ride("a", TODAY, { name: "Café ride" })], null, { plan: false });
    render(<ActivityReviewView />);
    const card = nextCard();
    expect(lineOf(card)).toBe("No Plan yet, so nothing is scheduled.");
    await user.click(within(card).getByRole("button", { name: "Ask the coach for a Plan" }));
    expect(actions.review.askCoach).toHaveBeenCalledWith("Help me build a training Plan.");
  });
});
