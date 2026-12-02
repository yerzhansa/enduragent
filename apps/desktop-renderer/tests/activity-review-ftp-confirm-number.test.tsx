import type { CoachClient } from "@enduragent/coach-client";
import type {
  PlanCalendarFtpAnswer,
  PlanCalendarFtpExpected,
  PlanCalendarFtpOutcome,
  PlanCalendarFtpRead,
} from "@enduragent/coach-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_REVIEW_START } from "../src/activity-review/controller";
import { FTP_PANEL_START } from "../src/activity-review/ftp-controller";
import { RIDE_DETAIL_NONE } from "../src/activity-review/ride-detail-controller";
import { RIDE_REVIEW_NONE } from "../src/activity-review/review-controller";
import { startCalendarPages } from "../src/page-wiring";
import { useEnduragentStore as store } from "../src/state/store";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import { TODAY, ride, rides } from "./activity-review-fixture";
import { renderLocalized as render } from "./language-harness";

const FTP = 170;

interface Stored {
  readonly kind: "shown" | "confirming";
  readonly watts: number;
}

interface Params {
  readonly action: string;
  readonly answer?: PlanCalendarFtpAnswer;
  readonly expected?: PlanCalendarFtpExpected;
}

function fakeCoach(watts: number) {
  let stored: Stored = { kind: "shown", watts };
  let held: (() => void)[] | null = null;
  const answers: Params[] = [];
  const read = (outcome: PlanCalendarFtpOutcome): PlanCalendarFtpRead => {
    const shown = {
      watts: stored.watts,
      shownOnDateKey: TODAY,
      percent: Math.round(((stored.watts - FTP) / FTP) * 100),
      basis: {
        kind: "drift" as const,
        direction: "below" as const,
        sinceDateKey: 19980806,
        lowWatts: 162,
        highWatts: 164,
        lowestWatts: Math.ceil(stored.watts / 0.99),
        ride: null,
      },
    };
    return {
      status: "ftp",
      todayDateKey: TODAY,
      current: { watts: FTP, dateKey: 19980713, source: "intervals" },
      history: [{ watts: FTP, dateKey: 19980713, source: "intervals" }],
      estimates: [],
      chart: { startDateKey: 19980223, endDateKey: TODAY, steps: [] },
      proposal:
        stored.kind === "shown"
          ? { kind: "shown", ...shown }
          : {
              kind: "confirming",
              ...shown,
              icuWatts: FTP,
              changedSinceUse: false,
              icuChangedAtMs: null,
              workoutsOnIntervals: 0,
            },
      outcome,
    };
  };
  const call = vi.fn(async (_method: string, params: Params) => {
    if (params.action === "rides") return rides([ride("a", TODAY)]);
    if (params.action === "ftp") {
      if (held !== null) await new Promise<void>((resolve) => held?.push(resolve));
      return read("none");
    }
    if (params.action === "ftp-answer") {
      answers.push(params);
      const expected = params.expected;
      if (expected?.kind !== stored.kind || expected.watts !== stored.watts) {
        return read("refused");
      }
      if (params.answer === "use") stored = { kind: "confirming", watts: stored.watts };
      return read("none");
    }
    return { status: "refused", reason: "no-active-plan" };
  });
  const client: CoachClient = {
    handshake: {} as CoachClient["handshake"],
    call: call as never,
    close: vi.fn(async () => undefined),
  };
  return {
    client,
    answers,
    propose(next: number) {
      stored = { kind: "shown", watts: next };
    },
    hold() {
      held = [];
    },
    release() {
      const waiting = held ?? [];
      held = null;
      for (const resolve of waiting) resolve();
    },
  };
}

afterEach(() => {
  act(() => {
    store.setState({
      activeView: "chat",
      activityReview: ACTIVITY_REVIEW_START,
      rideDetail: RIDE_DETAIL_NONE,
      rideReview: RIDE_REVIEW_NONE,
      ftpPanel: FTP_PANEL_START,
    });
  });
});

describe("the FTP confirm's number", () => {
  it("never offers Use on a number the coach no longer proposes, so the confirm names the number pressed", async () => {
    const coach = fakeCoach(162);
    const dispose = startCalendarPages(store, {
      getClient: async () => coach.client,
      reconnect: async () => coach.client,
      onConnectionOpen: () => () => undefined,
      close: async () => undefined,
    });
    render(<ActivityReviewView />);
    act(() => store.getState().setActiveView("activity-review"));
    await waitFor(() => expect(store.getState().ftpPanel.kind).toBe("ready"));

    coach.propose(160);
    coach.hold();
    await userEvent.click(await screen.findByRole("button", { name: "FTP history" }));
    const sheet = screen.getByRole("complementary", { name: "FTP" });
    expect(within(sheet).queryByRole("button", { name: "Use 162 W from today" })).toBeNull();

    act(() => coach.release());
    const use = await within(sheet).findByRole("button", { name: "Use 160 W from today" });
    await userEvent.click(use);
    expect(
      await within(sheet).findByRole("heading", {
        name: "Set your FTP to 160 W in intervals.icu?",
      }),
    ).toBeVisible();
    expect(coach.answers).toEqual([
      { action: "ftp-answer", answer: "use", expected: { kind: "shown", watts: 160 } },
    ]);
    dispose();
  });
});
