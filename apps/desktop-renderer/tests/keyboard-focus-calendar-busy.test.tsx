import { act, cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHANGE_SHEET_CLOSED,
  type ChangeDetail,
  type ChangeSheetState,
} from "../src/calendar/change-controller";
import { CALENDAR_START } from "../src/calendar/controller";
import {
  DETAILS_SHEET_CLOSED,
  type DetailsSheetState,
  type PlanDetails,
} from "../src/calendar/details-controller";
import { useEnduragentStore } from "../src/state/store";
import { IDLE_TRAINING_EXPORT } from "../src/training-export/controller";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { WorkoutArchiveExportControl } from "../src/ui/calendar/TrainingExportControls";
import { resetFocusLanding } from "../src/ui/focus-landing";
import { calendarRead, PLAN_ID, plan, week, workout, workoutId } from "./calendar-fixture";
import { renderLocalized as render } from "./language-harness";

const MONDAY = 19980112;
const TODAY = 19980113;

function changedRead() {
  return calendarRead(
    TODAY,
    plan(
      MONDAY,
      [week(1, MONDAY, { plannedS: 14_400 })],
      [
        workout(1, 19980114, {
          copy: {
            kind: "changed-in-intervals",
            change: "edited",
            toDateKey: null,
            name: "Endurance 1",
            durationS: 2_700,
          },
        }),
        workout(4, 19980118),
      ],
    ),
  );
}

const DETAIL: ChangeDetail = {
  status: "change-detail",
  planWorkoutId: workoutId(1),
  basis: "1@19980114:seen",
  change: "edited",
  plan: { dateKey: 19980114, name: "Endurance 1", durationS: 3_600, description: null },
  intervals: { dateKey: 19980114, name: "Endurance 1", durationS: 2_700, description: null },
  editedAt: "1998-01-13T21:10:00.000Z",
};

const DETAILS: PlanDetails = {
  status: "plan-details",
  planId: PLAN_ID,
  version: 2,
  history: [{ kind: "saved", atMs: Date.UTC(1998, 0, 4, 12) }],
  ending: { removes: [], staysToday: [], athleteChanges: [] },
};

function ready(read = changedRead()) {
  return {
    kind: "ready" as const,
    read,
    range: { firstRowStart: MONDAY, rowCount: 2 },
    refresh: "idle" as const,
  };
}

function showChange(change: ChangeSheetState) {
  act(() =>
    useEnduragentStore.setState({
      calendar: ready(),
      calendarChange: change,
      calendarChangeActions: {
        open: vi.fn(),
        keep: () =>
          showChange({ kind: "working", planId: PLAN_ID, detail: DETAIL, choice: "keep" }),
        putBack: vi.fn(),
        close: vi.fn(),
      },
    }),
  );
}

function showDetails(details: DetailsSheetState, read = changedRead()) {
  act(() =>
    useEnduragentStore.setState({
      calendar: ready(read),
      calendarDetails: details,
      calendarDetailsActions: {
        open: vi.fn(),
        close: vi.fn(),
        startEnd: vi.fn(),
        setRemoveChanges: vi.fn(),
        cancelEnd: vi.fn(),
        confirmEnd: () =>
          showDetails({
            kind: "open",
            details: DETAILS,
            end: { kind: "ending", removeChanges: false, commandId: "end-1", ticked: [] },
          }),
        replace: vi.fn(),
      },
    }),
  );
}

function expectHeld(button: HTMLElement) {
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).not.toHaveAttribute("disabled");
}

beforeEach(() => resetFocusLanding());

afterEach(() => {
  cleanup();
  act(() =>
    useEnduragentStore.setState({
      calendar: CALENDAR_START,
      calendarChange: CHANGE_SHEET_CLOSED,
      calendarChangeActions: null,
      calendarDetails: DETAILS_SHEET_CLOSED,
      calendarDetailsActions: null,
      trainingExport: IDLE_TRAINING_EXPORT,
      trainingExportActions: null,
    }),
  );
});

describe("keyboard focus after a busy Calendar action", () => {
  it("Export workouts keeps focus on the button while the export runs", async () => {
    act(() =>
      useEnduragentStore.setState({
        trainingExport: IDLE_TRAINING_EXPORT,
        trainingExportActions: {
          exportActivity: vi.fn(async () => undefined),
          exportWorkoutArchive: vi.fn(async () =>
            useEnduragentStore.setState({
              trainingExport: { status: "running", target: "workout-archive" },
            }),
          ),
        },
      }),
    );
    render(<WorkoutArchiveExportControl oldest="1998-07-11" newest="1998-07-17" />);
    const user = userEvent.setup();
    const save = screen.getByRole("button", { name: "Export workouts" });
    save.focus();
    await user.keyboard("{Enter}");
    expectHeld(save);
  });

  it("Keep holds focus while it saves, then gives it to the workout's tile when the sheet closes", async () => {
    showChange({ kind: "open", planId: PLAN_ID, detail: DETAIL });
    render(<CalendarView />);
    const user = userEvent.setup();
    const sheet = document.querySelector<HTMLElement>("[data-change-sheet]");
    if (sheet === null) throw new Error("no change sheet");
    const keep = within(sheet).getByRole("button", { name: /^Keep / });
    keep.focus();
    await user.keyboard("{Enter}");
    expectHeld(keep);
    showChange(CHANGE_SHEET_CLOSED);
    expect(document.querySelector(`[data-workout-id="${workoutId(1)}"]`)).toHaveFocus();
  });

  it("a sheet that closes while the athlete is on a sidebar item leaves focus there", () => {
    showChange({ kind: "open", planId: PLAN_ID, detail: DETAIL });
    render(<CalendarView />);
    const sidebar = document.createElement("button");
    sidebar.textContent = "Coach";
    document.body.append(sidebar);
    sidebar.focus();
    showChange(CHANGE_SHEET_CLOSED);
    expect(sidebar).toHaveFocus();
    sidebar.remove();
  });

  it("End Plan holds focus while it runs, then gives it to the Calendar heading", async () => {
    showDetails({
      kind: "open",
      details: DETAILS,
      end: { kind: "idle", removeChanges: false, commandId: "end-1" },
    });
    render(<CalendarView />);
    const user = userEvent.setup();
    const confirm = document.querySelector<HTMLElement>("[data-end-confirm]");
    if (confirm === null) throw new Error("no end confirm");
    const end = within(confirm).getByRole("button", { name: "End Plan" });
    end.focus();
    await user.keyboard("{Enter}");
    expectHeld(end);
    const ended = changedRead();
    showDetails(DETAILS_SHEET_CLOSED, { ...ended, plan: null });
    expect(screen.getByRole("heading", { level: 1, name: "Calendar" })).toHaveFocus();
  });

  it("Close on Plan details gives focus back to the Plan details button", async () => {
    showDetails({ kind: "open", details: DETAILS, end: null });
    render(<CalendarView />);
    const sheet = document.querySelector<HTMLElement>("[data-plan-details]");
    if (sheet === null) throw new Error("no details sheet");
    within(sheet).getByRole("button", { name: "Close" }).focus();
    showDetails(DETAILS_SHEET_CLOSED);
    expect(screen.getByRole("button", { name: "Plan details" })).toHaveFocus();
  });
});
