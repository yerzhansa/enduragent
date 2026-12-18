import type { CustomWorkout } from "@enduragent/coach-contract";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { CustomSheetState } from "../src/calendar/custom-workout-controller";
import type { CustomTileMark } from "../src/state/calendar-custom-workout-slice";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { workoutId } from "./calendar-fixture";
import {
  calendarFocusHooks,
  connect,
  custom,
  customTile,
  heading,
  NAME,
  pressOpenCalendar,
  running,
  settled,
  sheetHeading,
  sidebarItem,
  state,
  TODAY,
  waiting,
} from "./calendar-late-focus-harness";
import { renderLocalized as render } from "./language-harness";

calendarFocusHooks();

describe("keyboard focus: a custom workout sheet that opens late", () => {
  it("moves from the Calendar heading to the sheet heading after Open Calendar", async () => {
    const wired = connect(running);
    wired.customRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    act(() => wired.customRead.release({ status: "read", workouts: [custom()] }));
    await settled();
    expect(sheetHeading()).toHaveFocus();
  });

  it("stays on a Plan tile the athlete Tabbed to while the first custom read is out", async () => {
    const wired = connect(running);
    wired.customRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    const tile = document.querySelector<HTMLElement>(`[data-workout-id="${workoutId(1)}"]`);
    tile?.focus();
    expect(tile).toHaveFocus();
    act(() => wired.customRead.release({ status: "read", workouts: [custom()] }));
    await settled();
    expect(state().calendarCustomWorkout.kind).toBe("open");
    expect(screen.getByRole("dialog", { name: NAME })).toBeInTheDocument();
    expect(tile).toHaveFocus();
  });

  it("stays on the requested workout's own tile when the athlete Tabbed to it during a re-read", async () => {
    const wired = connect(running);
    act(() => state().setActiveView("calendar"));
    const first = render(<CalendarView />);
    await settled();
    first.unmount();
    act(() => state().setActiveView("chat"));
    wired.planRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    const tile = customTile();
    tile?.focus();
    expect(tile).toHaveFocus();
    act(() => wired.planRead.release(running()));
    await settled();
    expect(state().calendarCustomWorkout.kind).toBe("open");
    expect(tile).toHaveFocus();
  });

  it("moves to the sheet heading when the athlete presses a custom tile", async () => {
    const user = userEvent.setup();
    connect(running);
    act(() => state().setActiveView("calendar"));
    render(<CalendarView />);
    await settled();
    const tile = customTile();
    if (tile === null) throw new Error("no custom tile");
    await user.click(tile);
    await settled();
    expect(sheetHeading()).toHaveFocus();
  });
});

describe("keyboard focus: a custom workout sheet still working when the Calendar opens", () => {
  const reopen = async (
    sheet: (workout: CustomWorkout) => CustomSheetState,
    mark: CustomTileMark | null,
  ) => {
    const changed = custom({
      facts: { ...custom().facts, durationSeconds: 2_400 },
      changed: { yours: custom().facts, seen: "40/50" },
    });
    connect(running, [changed]);
    act(() => state().setActiveView("calendar"));
    const first = render(<CalendarView />);
    await settled();
    first.unmount();
    act(() => useEnduragentStore.setState({ calendarCustomWorkout: sheet(changed) }));
    act(() => useEnduragentStore.setState({ calendarCustomMark: mark }));
    (document.activeElement as HTMLElement | null)?.blur();
    render(<CalendarView />);
    await settled();
  };

  const working =
    (action: "keep" | "restore") =>
    (workout: CustomWorkout): CustomSheetState => ({
      kind: "open",
      eventId: workout.eventId,
      gone: false,
      changed: { kind: "working", action, workout },
      remove: { kind: "none" },
    });

  it("does not put focus on the changed choice while Keep runs", async () => {
    const moves: Element[] = [];
    const record = (event: FocusEvent) => {
      if (event.target instanceof Element) moves.push(event.target);
    };
    document.addEventListener("focusin", record);
    await reopen(working("keep"), null);
    document.removeEventListener("focusin", record);
    const lead = document.querySelector("[data-custom-changed] p");
    expect(lead).not.toBeNull();
    expect(moves).not.toContain(lead);
    expect(lead).not.toHaveFocus();
    expect(sheetHeading()).toHaveFocus();
  });

  it.each(["keep", "restore"] as const)(
    "leaves focus on the Calendar heading when Open Calendar marked another tile while %s runs",
    async (action) => {
      await reopen(working(action), { name: "Far tempo", dateKey: 19980211 });
      expect(screen.getByRole("dialog", { name: NAME })).toBeInTheDocument();
      const lead = document.querySelector("[data-custom-changed] p");
      expect(lead).not.toBeNull();
      expect(lead).not.toHaveFocus();
      expect(heading()).toHaveFocus();
    },
  );

  it("leaves focus on the Calendar heading when Open Calendar marked another tile", async () => {
    await reopen(
      (workout) => ({
        kind: "open",
        eventId: workout.eventId,
        gone: false,
        changed: { kind: "ask" },
        remove: { kind: "removing", workout },
      }),
      { name: "Far tempo", dateKey: 19980211 },
    );
    expect(screen.getByRole("dialog", { name: NAME })).toBeInTheDocument();
    expect(heading()).toHaveFocus();
  });
  it("leaves focus on the Calendar heading when Open Calendar marked another tile after a Remove failed", async () => {
    await reopen(
      (workout) => ({
        kind: "open",
        eventId: workout.eventId,
        gone: false,
        changed: { kind: "ask" },
        remove: { kind: "failed", workout },
      }),
      { name: "Far tempo", dateKey: 19980211 },
    );
    expect(screen.getByRole("dialog", { name: NAME })).toBeInTheDocument();
    expect(screen.getByRole("alert")).not.toHaveFocus();
    expect(heading()).toHaveFocus();
  });
});

describe("keyboard focus: a Remove that finishes after the athlete moved on", () => {
  const removing = async () => {
    const user = userEvent.setup();
    const wired = connect(running);
    act(() => state().setActiveView("calendar"));
    const view = render(<CalendarView />);
    await settled();
    const tile = customTile();
    if (tile === null) throw new Error("no custom tile");
    await user.click(tile);
    await settled();
    const sheet = screen.getByRole("dialog", { name: NAME });
    await user.click(within(sheet).getByRole("button", { name: "Remove…" }));
    wired.remove.hold = true;
    await user.click(within(sheet).getByRole("button", { name: "Remove" }));
    await settled();
    expect(state().calendarCustomWorkout).toMatchObject({ remove: { kind: "removing" } });
    const finish = async () => {
      act(() => wired.remove.release({ status: "removed" }));
      await settled();
      expect(screen.queryByRole("dialog", { name: NAME })).toBeNull();
    };
    const reopen = async () => {
      view.unmount();
      act(() =>
        useEnduragentStore.setState({
          calendarCustomMark: { name: "Far tempo", dateKey: 19980211 },
        }),
      );
      (document.activeElement as HTMLElement | null)?.blur();
      render(<CalendarView />);
      await settled();
      expect(heading()).toHaveFocus();
    };
    return { finish, reopen };
  };
  const day = () => document.querySelector<HTMLElement>(`[role="cell"][data-date-key="${TODAY}"]`);

  it("leaves focus on the sidebar item the athlete moved to", async () => {
    const { finish } = await removing();
    const sidebar = document.createElement("button");
    document.body.append(sidebar);
    sidebar.focus();
    await finish();
    expect(sidebar).toHaveFocus();
    sidebar.remove();
  });

  it("leaves focus on Next week when the athlete moved there", async () => {
    const { finish } = await removing();
    const next = screen.getByRole("button", { name: "Next week" });
    next.focus();
    await finish();
    expect(next).toHaveFocus();
  });

  it("moves focus to the workout's day from the Calendar heading", async () => {
    const { finish, reopen } = await removing();
    await reopen();
    await finish();
    expect(day()).toHaveFocus();
  });

  it("moves focus to the workout's day when focus was lost", async () => {
    const { finish } = await removing();
    (document.activeElement as HTMLElement | null)?.blur();
    await finish();
    expect(day()).toHaveFocus();
  });
});

describe("keyboard focus: the Approve panel that opens with the Calendar", () => {
  it("stays on the Calendar heading after Open Calendar", async () => {
    const wired = connect(waiting, []);
    wired.planRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    act(() => wired.planRead.release(waiting()));
    await settled();
    expect(document.querySelector("[data-approve-sheet]")).not.toBeNull();
    expect(heading()).toHaveFocus();
  });

  it("stays on a week button the athlete Tabbed to while the Plan re-read is out", async () => {
    let read = running;
    const wired = connect(() => read(), []);
    act(() => state().setActiveView("calendar"));
    const first = render(<CalendarView />);
    await settled();
    first.unmount();
    act(() => state().setActiveView("chat"));
    read = waiting;
    wired.planRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    expect(heading()).toHaveFocus();
    const next = screen.getByRole("button", { name: "Next week" });
    next.focus();
    expect(next).toHaveFocus();
    act(() => wired.planRead.release(waiting()));
    await settled();
    expect(document.querySelector("[data-approve-sheet]")).not.toBeNull();
    expect(next).toHaveFocus();
  });

  it("stays on a Plan tile the athlete Tabbed to while the Plan re-read is out", async () => {
    let read = running;
    const wired = connect(() => read(), []);
    act(() => state().setActiveView("calendar"));
    const first = render(<CalendarView />);
    await settled();
    first.unmount();
    act(() => state().setActiveView("chat"));
    read = waiting;
    wired.planRead.hold = true;
    pressOpenCalendar();
    render(<CalendarView />);
    await settled();
    const tile = document.querySelector<HTMLElement>(`[data-workout-id="${workoutId(1)}"]`);
    tile?.focus();
    expect(tile).toHaveFocus();
    act(() => wired.planRead.release(waiting()));
    await settled();
    expect(document.querySelector("[data-approve-sheet]")).not.toBeNull();
    expect(tile).toHaveFocus();
  });

  it("takes focus from the sidebar control that opened the Calendar", async () => {
    const user = userEvent.setup();
    const wired = connect(waiting, []);
    wired.planRead.hold = true;
    const { nav, sidebar } = sidebarItem();
    sidebar.focus();
    await user.keyboard("{Enter}");
    act(() => state().setActiveView("calendar"));
    render(<CalendarView />);
    await settled();
    expect(sidebar).toHaveFocus();
    act(() => wired.planRead.release(waiting()));
    await settled();
    const panel = document.querySelector<HTMLElement>("[data-approve-sheet]");
    expect(panel).not.toBeNull();
    expect(panel?.contains(document.activeElement)).toBe(true);
    nav.remove();
  });
});
