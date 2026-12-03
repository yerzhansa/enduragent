import { renderLocalized as render } from "./language-harness";
import type {
  PlanCalendarRpcResult,
  PlanCalendarWorkout,
  PlanCalendarWorkoutNote,
} from "@enduragent/coach-contract";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CALENDAR_START } from "../src/calendar/controller";
import type { PlanCalendarRead } from "../src/calendar/grid";
import {
  createWorkoutNoteController,
  WORKOUT_NOTE_NONE,
  WORKOUT_NOTE_SAVE_DELAY_MS,
  type WorkoutNoteController,
} from "../src/calendar/note-controller";
import {
  createWorkoutCardController,
  WORKOUT_CARD_CLOSED,
} from "../src/calendar/workout-card-controller";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { calendarRead, plan, week, workout, workoutId } from "./calendar-fixture";

const MONDAY = 19980112;
const TODAY = 19980114;
const SAVED_AT = 884_764_800_000;
const LABEL = "Note for the coach";
const HELP = "Only the coach reads this. It does not go to intervals.icu.";
const controllers: WorkoutNoteController[] = [];

const DONE: PlanCalendarWorkout["outcome"] = {
  kind: "done-as-planned",
  activityId: "b".repeat(64),
  actualDurationS: 3_500,
};

const TURNS: ReadonlyArray<
  readonly [string, number, string, Partial<PlanCalendarWorkout>, number]
> = [
  ["the day turns past", 2, "Tempo", { noteEditable: false }, 19980117],
  [
    "a ride is confirmed as the workout",
    1,
    "Long endurance",
    { noteEditable: false, outcome: DONE },
    TODAY,
  ],
];

interface Turned {
  readonly today: number;
  readonly workouts: ReadonlyMap<string, Partial<PlanCalendarWorkout>>;
  readonly removed: ReadonlySet<string>;
}

function calendar(
  notes: ReadonlyMap<string, PlanCalendarWorkoutNote>,
  turned: Turned,
): PlanCalendarRead {
  const noted = (entry: PlanCalendarWorkout): PlanCalendarWorkout => ({
    ...entry,
    note: notes.get(entry.id) ?? entry.note,
    ...turned.workouts.get(entry.id),
  });
  return calendarRead(
    turned.today,
    plan(
      MONDAY,
      [week(1, MONDAY), week(2, 19980119)],
      [
        workout(1, TODAY, { name: "Long endurance", noteEditable: true }),
        workout(2, 19980116, { name: "Tempo", noteEditable: true }),
        workout(3, MONDAY, {
          name: "Endurance",
          outcome: { kind: "done-as-planned", activityId: "a".repeat(64), actualDurationS: 3_500 },
          note: { text: "Legs heavy after moving house.", savedAtMs: SAVED_AT },
        }),
        workout(4, 19980113, { name: "Recovery spin", outcome: { kind: "missed" } }),
      ]
        .filter((entry) => !turned.removed.has(entry.id))
        .map(noted),
    ),
  );
}

function show(options: { readonly fail?: boolean } = {}) {
  const notes = new Map<string, PlanCalendarWorkoutNote>();
  const workouts = new Map<string, Partial<PlanCalendarWorkout>>();
  const removed = new Set<string>();
  let today = TODAY;
  let failing = options.fail === true;
  const save = vi.fn(
    async (request: {
      readonly planWorkoutId: string;
      readonly note: string;
    }): Promise<PlanCalendarRpcResult> => {
      if (failing) throw new Error("synthetic store failure");
      if (removed.has(request.planWorkoutId))
        return { status: "refused", reason: "workout-not-found" };
      const text = request.note.trim();
      if (text.length === 0) notes.delete(request.planWorkoutId);
      else notes.set(request.planWorkoutId, { text, savedAtMs: SAVED_AT });
      return {
        status: "workout-note",
        planWorkoutId: request.planWorkoutId,
        note: notes.get(request.planWorkoutId) ?? null,
        noteEditable: workouts.get(request.planWorkoutId)?.noteEditable ?? true,
      };
    },
  );
  const refresh = () =>
    useEnduragentStore.setState({
      calendar: {
        kind: "ready",
        read: calendar(notes, { today, workouts, removed }),
        range: { firstRowStart: MONDAY, rowCount: 2 },
        refresh: "idle",
      },
    });
  const note = createWorkoutNoteController({
    save,
    saved: refresh,
    refresh,
    later: (run) => {
      const timer = setTimeout(run, WORKOUT_NOTE_SAVE_DELAY_MS);
      return () => clearTimeout(timer);
    },
    publish: (next) => useEnduragentStore.getState().setCalendarWorkoutNote(next),
  });
  controllers.push(note);
  const card = createWorkoutCardController({
    prefillComposer: vi.fn(),
    openChangeInChat: vi.fn(),
    publish: (next) => useEnduragentStore.getState().setCalendarWorkout(next),
  });
  act(() => {
    refresh();
    useEnduragentStore.setState({
      calendarWorkoutActions: {
        open: (planId, id) => {
          note.sheetOpen(id);
          card.open(planId, id);
        },
        close: () => {
          note.sheetOpen(null);
          card.close();
        },
        askCoach: (draft) => card.askCoach(draft),
      },
      calendarWorkoutNoteActions: {
        type: (planId, id, text) => note.type(planId, id, text),
        blur: () => note.blur(),
        retry: () => note.retry(),
        flush: () => note.flush(),
      },
    });
  });
  render(<CalendarView />);
  return {
    save,
    notes,
    stopFailing: () => {
      failing = false;
    },
    turn: (id: string, patch: Partial<PlanCalendarWorkout>, nextToday: number) => {
      workouts.set(id, patch);
      today = nextToday;
      act(() => refresh());
    },
    remove: (id: string) => {
      removed.add(id);
    },
  };
}

function open(id: string) {
  const found = document.querySelector<HTMLElement>(`[data-workout-id="${id}"]`);
  if (found === null) throw new Error(`No card ${id}`);
  fireEvent.click(found);
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

afterEach(() => {
  for (const note of controllers.splice(0)) note.dispose();
  vi.useRealTimers();
  act(() => {
    useEnduragentStore.setState({
      calendar: CALENDAR_START,
      calendarWorkout: WORKOUT_CARD_CLOSED,
      calendarWorkoutActions: null,
      calendarWorkoutNote: WORKOUT_NOTE_NONE,
      calendarWorkoutNoteActions: null,
    });
  });
});

describe("the note for the coach on the workout card", () => {
  it("starts empty with its label, placeholder and help line, and no status", () => {
    show();
    open(workoutId(1));
    const sheet = screen.getByRole("dialog", { name: "Long endurance" });
    const field = within(sheet).getByRole("textbox", { name: LABEL });
    expect(field).toHaveValue("");
    expect(field).toHaveAttribute(
      "placeholder",
      "Anything the coach should know before this ride?",
    );
    expect(field).toHaveAttribute("rows", "2");
    expect(field).toHaveAttribute("maxlength", "500");
    expect(field).toHaveAccessibleDescription(HELP);
    const status = sheet.querySelector("[data-workout-note-status]");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toBeEmptyDOMElement();
    expect(sheet.querySelector("[data-workout-note-counter]")).toBeNull();
    const buttons = within(sheet)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(buttons).toEqual([
      "Close",
      "Ask the coach to change your Plan",
      "Export this day’s workouts",
    ]);
    const order = [...sheet.querySelectorAll("[data-workout-note], button")].map((element) =>
      element.textContent?.slice(0, 18),
    );
    expect(order.indexOf("Note for the coach")).toBe(1);
  });

  it("shows the counter from 450 characters and cuts a paste at 500", async () => {
    const user = userEvent.setup();
    show();
    open(workoutId(2));
    const field = screen.getByRole("textbox", { name: LABEL });
    const counter = () => document.querySelector("[data-workout-note-counter]");
    fireEvent.change(field, { target: { value: "x".repeat(449) } });
    expect(counter()).toBeNull();
    fireEvent.change(field, { target: { value: "x".repeat(450) } });
    expect(counter()).toHaveTextContent("450 of 500");
    await user.clear(field);
    await user.click(field);
    await user.paste("y".repeat(620));
    expect(field).toHaveValue("y".repeat(500));
    expect(counter()).toHaveTextContent("500 of 500");
  });

  it("saves one second after typing stops, shows Saving… then Saved, and Saved goes at the next keystroke", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const test = show();
    open(workoutId(2));
    const field = screen.getByRole("textbox", { name: LABEL });
    await user.type(field, "Riding indoors");
    await wait(WORKOUT_NOTE_SAVE_DELAY_MS - 50);
    expect(test.save).not.toHaveBeenCalled();
    const status = document.querySelector("[data-workout-note-status]");
    expect(status).toBeEmptyDOMElement();
    await wait(60);
    expect(test.save).toHaveBeenCalledOnce();
    expect(test.save.mock.calls[0]?.[0]).toMatchObject({ note: "Riding indoors" });
    expect(status).toHaveTextContent("Saved");
    await user.type(field, ".");
    expect(status).toBeEmptyDOMElement();
  });

  it("shows Saving… while the save is under way", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const test = show();
    let finish: (() => void) | undefined;
    test.save.mockImplementationOnce(
      (request) =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              status: "workout-note",
              planWorkoutId: request.planWorkoutId,
              note: { text: request.note, savedAtMs: SAVED_AT },
              noteEditable: true,
            });
        }),
    );
    open(workoutId(2));
    await user.type(screen.getByRole("textbox", { name: LABEL }), "Riding indoors");
    await wait(WORKOUT_NOTE_SAVE_DELAY_MS);
    const status = document.querySelector("[data-workout-note-status]");
    expect(status).toHaveTextContent("Saving…");
    await act(async () => finish?.());
    expect(status).toHaveTextContent("Saved");
  });

  it("saves on blur and when the sheet closes, and shows the saved text with no status when reopened", async () => {
    const user = userEvent.setup();
    const test = show();
    open(workoutId(2));
    await user.type(screen.getByRole("textbox", { name: LABEL }), "Legs heavy");
    await user.tab();
    expect(test.save).toHaveBeenCalledOnce();
    await user.type(screen.getByRole("textbox", { name: LABEL }), ", riding indoors");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(test.save).toHaveBeenCalledTimes(2);
    expect(test.save.mock.calls[1]?.[0]).toMatchObject({ note: "Legs heavy, riding indoors" });
    open(workoutId(2));
    expect(screen.getByRole("textbox", { name: LABEL })).toHaveValue("Legs heavy, riding indoors");
    expect(document.querySelector("[data-workout-note-status]")).toBeEmptyDOMElement();
  });

  it("removes the note when it is cleared, and says Saved", async () => {
    const user = userEvent.setup();
    const test = show();
    open(workoutId(2));
    const field = screen.getByRole("textbox", { name: LABEL });
    await user.type(field, "Riding indoors");
    await user.tab();
    expect(test.notes.has(workoutId(2))).toBe(true);
    await user.clear(field);
    await user.type(field, "   ");
    await user.tab();
    expect(test.notes.has(workoutId(2))).toBe(false);
    expect(document.querySelector("[data-workout-note-status]")).toHaveTextContent("Saved");
  });

  it("keeps the text after a failed save and saves it again with Try again", async () => {
    const user = userEvent.setup();
    const test = show({ fail: true });
    open(workoutId(2));
    const field = screen.getByRole("textbox", { name: LABEL });
    await user.type(field, "Riding indoors");
    await user.tab();
    expect(field).toHaveValue("Riding indoors");
    const error = document.querySelector("[data-workout-note-error]");
    expect(error).toHaveAttribute("aria-live", "polite");
    expect(error).toHaveTextContent("Your note was not saved.");
    expect(error?.querySelector(".text-danger")).toHaveTextContent("Your note was not saved.");
    test.stopFailing();
    await user.click(within(error as HTMLElement).getByRole("button", { name: "Try again" }));
    expect(test.notes.get(workoutId(2))?.text).toBe("Riding indoors");
    expect(error).toBeEmptyDOMElement();
    expect(document.querySelector("[data-workout-note-status]")).toHaveTextContent("Saved");
  });

  it.each(TURNS)(
    "keeps the field editable and the note saved when %s while the sheet is open, and the next open shows it read-only",
    async (_name, index, name, patch, today) => {
      const user = userEvent.setup();
      const test = show();
      open(workoutId(index));
      const field = screen.getByRole("textbox", { name: LABEL });
      test.turn(workoutId(index), patch, today);
      await user.type(field, "Riding indoors");
      await user.tab();
      expect(screen.getByRole("textbox", { name: LABEL })).toHaveValue("Riding indoors");
      expect(document.querySelector("[data-workout-note-status]")).toHaveTextContent("Saved");
      expect(test.notes.get(workoutId(index))?.text).toBe("Riding indoors");
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).toBeNull();
      open(workoutId(index));
      const sheet = screen.getByRole("dialog", { name });
      expect(within(sheet).queryByRole("textbox")).toBeNull();
      expect(sheet.querySelector('[data-workout-note="read-only"]')).toHaveTextContent(
        "Riding indoors",
      );
    },
  );

  it("closes the sheet when a save finds its workout no longer exists", async () => {
    const user = userEvent.setup();
    const test = show();
    open(workoutId(2));
    const field = screen.getByRole("textbox", { name: LABEL });
    test.remove(workoutId(2));
    await user.type(field, "Riding indoors");
    await user.tab();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector(`[data-workout-id="${workoutId(2)}"]`)).toBeNull();
    expect(test.notes.has(workoutId(2))).toBe(false);
  });

  it("shows a past or done workout's note as plain text under its heading", () => {
    show();
    open(workoutId(3));
    const sheet = screen.getByRole("dialog", { name: "Endurance" });
    expect(within(sheet).queryByRole("textbox")).toBeNull();
    expect(within(sheet).getByRole("heading", { name: LABEL })).toBeInTheDocument();
    expect(sheet.querySelector('[data-workout-note="read-only"]')).toHaveTextContent(
      "Legs heavy after moving house.",
    );
    expect(sheet).not.toHaveTextContent(HELP);
  });

  it("hides the whole block on a past workout with no note", () => {
    show();
    open(workoutId(4));
    const sheet = screen.getByRole("dialog", { name: "Recovery spin" });
    expect(sheet.querySelector("[data-workout-note]")).toBeNull();
    expect(sheet).not.toHaveTextContent(LABEL);
  });
});
