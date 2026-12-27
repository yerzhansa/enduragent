import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openFtpFrom } from "../src/activity-review/ask-and-open";
import { startCalendar } from "../src/calendar/wiring";
import { MOVE_DIALOG_CLOSED } from "../src/calendar/move-controller";
import { moveStartedBy } from "../src/calendar/move-origin";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import type { ActivityReviewActions } from "../src/state/activity-review-slice";
import { useEnduragentStore } from "../src/state/store";
import { toManualSyncViewState } from "../src/training-context/manual-sync";
import { syncAskedFrom } from "../src/training-context/sync-asked-from";
import { ActivityReviewView } from "../src/ui/activity-review/ActivityReviewView";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { CleanupBanner } from "../src/ui/calendar/CleanupBanner";
import { KeepingEasyBanner } from "../src/ui/calendar/KeepingEasyBanner";
import { LifeHappenedCard } from "../src/ui/calendar/LifeHappenedCard";
import { SettingSwitch } from "../src/ui/calendar/SettingSwitch";
import { WorkoutArchiveExportControl } from "../src/ui/calendar/TrainingExportControls";
import { followControlUse } from "../src/usage-events/controls";
import { bindUsageRecorder } from "../src/usage-events/record";
import type { RendererUsageEvent } from "../src/usage-events/types";
import { ride, rides, TODAY as REVIEW_TODAY } from "./activity-review-fixture";
import { activity, calendarRead, plan, week, workout, workoutId } from "./calendar-fixture";
import { renderLocalized as render } from "./language-harness";

const MONDAY = 19980112;
const TODAY = 19980113;
const offline: DesktopCoachClientProvider = {
  getClient: () => Promise.reject(new Error("offline")),
  reconnect: () => Promise.reject(new Error("offline")),
  onConnectionOpen: () => () => undefined,
  close: async () => undefined,
};

let events: RendererUsageEvent[] = [];
let stops: (() => void)[] = [];
const start = useEnduragentStore.getState();
const outcomes = () => events.filter((event) => event.name !== "control_used");
const controls = () =>
  events.flatMap((event) => (event.name === "control_used" ? [event.properties.control] : []));

beforeEach(() => {
  events = [];
  const recorder = { record: (event: RendererUsageEvent) => void events.push(event) };
  bindUsageRecorder(recorder);
  stops = [followControlUse(document, recorder), () => bindUsageRecorder(null)];
});

afterEach(() => {
  for (const stop of stops) stop();
  act(() => useEnduragentStore.setState(start, true));
});

function showCalendar() {
  stops.push(startCalendar(useEnduragentStore, offline));
  act(() =>
    useEnduragentStore.setState({
      activeView: "chat",
      calendar: {
        kind: "ready",
        read: calendarRead(
          TODAY,
          plan(
            MONDAY,
            [week(1, MONDAY)],
            [
              workout(1, 19980114, { movable: true }),
              workout(2, 19980115, {
                copy: {
                  kind: "changed-in-intervals",
                  change: "edited",
                  name: null,
                  dateKey: 19980115,
                  durationS: 1_800,
                } as never,
              }),
            ],
          ),
          [activity("a", MONDAY)],
        ),
        range: { firstRowStart: MONDAY, rowCount: 1 },
        refresh: "idle",
      },
      calendarMove: MOVE_DIALOG_CLOSED,
    }),
  );
  render(<CalendarView />);
}

const press = (selector: string) => {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`Nothing at ${selector}`);
  fireEvent.click(found);
};

describe("training usage events on screen", () => {
  it("names which kind of Calendar cell was opened", () => {
    showCalendar();
    const openRide = vi.fn();
    act(() =>
      useEnduragentStore.setState({
        activityReviewActions: {
          openRide,
        } as Partial<ActivityReviewActions> as ActivityReviewActions,
      }),
    );
    press(`[data-workout-id="${workoutId(1)}"]`);
    act(() => useEnduragentStore.getState().calendarWorkoutActions?.open("plan", workoutId(1)));
    press(`[data-workout-id="${workoutId(2)}"]`);
    act(() => useEnduragentStore.getState().calendarChangeActions?.open("plan", workoutId(2)));
    press("[data-activity-id]");
    expect(openRide).toHaveBeenCalledOnce();
    expect(outcomes()).toEqual([
      { name: "workout_opened", properties: { kind: "planned" } },
      { name: "workout_opened", properties: { kind: "changed" } },
      { name: "workout_opened", properties: { kind: "activity" } },
    ]);
    expect(controls()).toEqual([
      "calendar.workout.open",
      "calendar.workout.open",
      "calendar.activity.open",
    ]);
  });

  it("records a Plan replacement and the Intervals.icu calendar link", () => {
    showCalendar();
    act(() => useEnduragentStore.getState().calendarDetailsActions?.replace());
    render(
      <CleanupBanner
        state={{ kind: "failed", closed: "ended", left: 1, failedAtMs: 1, reason: null }}
        onRetry={vi.fn()}
      />,
    );
    press('[data-usage="calendar.cleanup.open-intervals"]');
    expect(outcomes()).toEqual([
      { name: "plan_replace_started" },
      { name: "external_link_opened", properties: { target: "intervals-calendar" } },
    ]);
  });

  it("tells a dragged workout from the Move button", () => {
    showCalendar();
    const actions = useEnduragentStore.getState().calendarMoveActions;
    if (actions === null) throw new Error("no move actions");
    const how: unknown[] = [];
    act(() =>
      useEnduragentStore.setState({
        calendarMoveActions: { ...actions, request: () => void how.push(moveStartedBy()) },
      }),
    );
    const dataTransfer = { setData: vi.fn(), getData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const card = document.querySelector(`[data-workout-id="${workoutId(1)}"]`);
    const cell = document.querySelector('[role="cell"][data-date-key="19980116"]');
    if (card === null || cell === null) throw new Error("no card or day");
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(cell, { dataTransfer });
    fireEvent.drop(cell, { dataTransfer });
    press(`[data-workout-id="${workoutId(1)}"]`);
    press('[data-usage="calendar.workout.move"]');
    expect(how).toEqual(["drag", "button"]);
    expect(moveStartedBy()).toBeNull();
  });

  it("names Activity review as the place that asked for a sync", () => {
    const asked: string[] = [];
    const askCoach = vi.fn();
    act(() =>
      useEnduragentStore.setState({
        activeView: "activity-review",
        activityReview: {
          kind: "ready",
          read: rides([ride("a", REVIEW_TODAY)], null),
          selectedId: null,
          refresh: "idle",
          choices: "closed",
          saving: "idle",
        },
        activityReviewActions: {
          askCoach,
        } as Partial<ActivityReviewActions> as ActivityReviewActions,
        sync: {
          ...toManualSyncViewState({
            status: "failed",
            operation: 1,
            kind: "operation",
            retryable: true,
          }),
          failedAtMs: 1,
        },
        syncActions: { request: () => void asked.push(syncAskedFrom()), refreshQuietly: vi.fn() },
      }),
    );
    render(<ActivityReviewView />);
    press('[data-usage="review.sync.retry"]');
    expect(asked).toEqual(["activity-review"]);
    expect(syncAskedFrom()).toBe("sidebar");
    press('[data-usage="review.ride.ask-coach"]');
    expect(askCoach).toHaveBeenCalledOnce();
    const openFtp = vi.fn();
    act(() => useEnduragentStore.setState({ ftpActions: { open: openFtp } as never }));
    press('[data-usage="review.ftp.open"]');
    act(() => useEnduragentStore.setState({ ftpPanel: { kind: "loading", open: true } }));
    openFtpFrom("ride", { open: vi.fn() } as never);
    press('[data-usage="review.ride.open-intervals"]');
    expect(openFtp).toHaveBeenCalledOnce();
    expect(outcomes()).toEqual([
      { name: "ask_coach_opened", properties: { from: "ride" } },
      { name: "ftp_sheet_opened", properties: { from: "ride" } },
      { name: "external_link_opened", properties: { target: "intervals-activity" } },
    ]);
  });

  it("passes the control name through the shared switch and the format menu", () => {
    render(
      <>
        <SettingSwitch
          label="Synthetic switch"
          checked={false}
          disabled={false}
          usage="calendar.approve.start-at-login"
          onChange={vi.fn()}
        />
        <WorkoutArchiveExportControl oldest="1998-01-12" newest="1998-01-12" />
      </>,
    );
    fireEvent.click(screen.getByRole("switch"));
    expect(controls()).toEqual(["calendar.approve.start-at-login"]);
    expect(screen.getByRole("combobox")).toHaveAttribute("data-usage", "calendar.export.format");
  });

  it("names the controls that open a popover", () => {
    const read = calendarRead(
      TODAY,
      plan(MONDAY, [week(1, MONDAY)], [], {
        keepingEasy: { endDateKey: 19980116, changeId: "x", pendingChangeId: null } as never,
      }),
    );
    render(
      <>
        <KeepingEasyBanner read={read} />
        <LifeHappenedCard
          read={read}
          view={{} as never}
          workout={undefined}
          trigger={{ type: "button" }}
          onDetails={null}
        >
          Today
        </LifeHappenedCard>
      </>,
    );
    press('[data-parity="feel-better"]');
    press('[data-parity="life-happened-card"]');
    expect(controls()).toEqual(["calendar.keep-easy.feel-better", "calendar.today.open"]);
  });
});
