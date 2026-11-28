import type { CoachClient } from "@enduragent/coach-client";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import { CALENDAR_START } from "../src/calendar/controller";
import { WORKOUT_NOTE_NONE, WORKOUT_NOTE_SAVE_DELAY_MS } from "../src/calendar/note-controller";
import { WORKOUT_CARD_CLOSED } from "../src/calendar/workout-card-controller";
import { startCalendar } from "../src/calendar/wiring";
import type { ChatActions } from "../src/state/chat-slice";
import type { PlanLibraryActions } from "../src/state/plan-slice";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { calendarRead, PLAN_ID, plan, week, workout, workoutId } from "./calendar-fixture";
import { renderLocalized as render } from "./language-harness";

const DRAFT = "Please change “Long endurance” on Wed 14 Jan:";

const clients: DesktopCoachClientProvider = {
  getClient: () => Promise.reject(new Error("no coach in this test")),
  reconnect: () => Promise.reject(new Error("no coach in this test")),
  onConnectionOpen: () => () => undefined,
  close: () => Promise.resolve(),
};

function start() {
  const saveAttachmentDraftText = vi.fn();
  const submit = vi.fn();
  const changeInChat = vi.fn();
  useEnduragentStore.setState({
    chatActions: { saveAttachmentDraftText, submit } as Partial<ChatActions> as ChatActions,
    planLibraryActions: { changeInChat } as Partial<PlanLibraryActions> as PlanLibraryActions,
  });
  const dispose = startCalendar(useEnduragentStore, clients);
  return { dispose, saveAttachmentDraftText, submit, changeInChat };
}

afterEach(() => {
  useEnduragentStore.setState({
    chatActions: null,
    planLibraryActions: null,
    composerPrefill: null,
    calendarWorkout: WORKOUT_CARD_CLOSED,
    calendarWorkoutNote: WORKOUT_NOTE_NONE,
  });
});

function connected(options: { readonly editableAfterSave?: boolean } = {}) {
  const read = calendarRead(
    19980114,
    plan(
      19980112,
      [week(1, 19980112), week(2, 19980119)],
      [workout(1, 19980116, { name: "Tempo", noteEditable: true })],
    ),
  );
  const call = vi.fn(
    async (
      _method: string,
      params: { readonly action: string; readonly planWorkoutId?: string; readonly note?: string },
    ) => {
      if (params.action === "read") return read;
      if (params.action !== "save-workout-note")
        return { status: "refused", reason: "no-active-plan" };
      const text = params.note?.trim() ?? "";
      return {
        status: "workout-note",
        planWorkoutId: params.planWorkoutId,
        note: text.length === 0 ? null : { text, savedAtMs: 884_764_800_000 },
        noteEditable: options.editableAfterSave ?? true,
      };
    },
  );
  const client: CoachClient = {
    handshake: {} as CoachClient["handshake"],
    call: call as never,
    close: vi.fn(async () => undefined),
  };
  useEnduragentStore.setState({
    planLibraryActions: {
      changeInChat: vi.fn(),
    } as Partial<PlanLibraryActions> as PlanLibraryActions,
  });
  const dispose = startCalendar(useEnduragentStore, {
    getClient: async () => client,
    reconnect: async () => client,
    onConnectionOpen: () => () => undefined,
    close: async () => undefined,
  });
  const saves = () =>
    call.mock.calls.flatMap(([, params]) =>
      params.action === "save-workout-note" ? [params] : [],
    );
  const reads = () => call.mock.calls.filter(([, params]) => params.action === "read").length;
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { dispose, saves, reads, settled };
}

describe("saving the note for the coach as the workout card closes", () => {
  const state = () => useEnduragentStore.getState();

  it.each([
    ["Close", () => state().calendarWorkoutActions?.close()],
    ["another workout", () => state().calendarWorkoutActions?.open(PLAN_ID, workoutId(2))],
    ["Ask the coach", () => state().calendarWorkoutActions?.askCoach(DRAFT)],
  ] as const)("saves the typed note at once on %s", async (_name, leave) => {
    const test = connected();
    state().calendarWorkoutActions?.open(PLAN_ID, workoutId(1));
    state().calendarWorkoutNoteActions?.type(PLAN_ID, workoutId(1), "Riding indoors.");
    expect(test.saves()).toEqual([]);
    leave();
    await test.settled();
    expect(test.saves()).toEqual([
      {
        action: "save-workout-note",
        planId: PLAN_ID,
        planWorkoutId: workoutId(1),
        note: "Riding indoors.",
      },
    ]);
    expect(state().calendarWorkoutNote).toEqual({ kind: "none" });
    test.dispose();
  });

  it("sends the typed note at once on flush, before the coach connection closes", async () => {
    const test = connected();
    state().calendarWorkoutActions?.open(PLAN_ID, workoutId(1));
    state().calendarWorkoutNoteActions?.type(PLAN_ID, workoutId(1), "Riding indoors.");
    state().calendarWorkoutNoteActions?.flush();
    for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
    expect(test.saves()).toEqual([
      {
        action: "save-workout-note",
        planId: PLAN_ID,
        planWorkoutId: workoutId(1),
        note: "Riding indoors.",
      },
    ]);
    test.dispose();
  });

  it("sends no typed note once the Calendar stops", async () => {
    vi.useFakeTimers();
    const test = connected();
    state().calendarWorkoutActions?.open(PLAN_ID, workoutId(1));
    state().calendarWorkoutNoteActions?.type(PLAN_ID, workoutId(1), "Riding indoors.");
    test.dispose();
    vi.advanceTimersByTime(WORKOUT_NOTE_SAVE_DELAY_MS);
    vi.useRealTimers();
    await test.settled();
    expect(test.saves()).toEqual([]);
  });

  it("saves nothing when the card closes with no new text", async () => {
    const test = connected();
    state().calendarWorkoutActions?.open(PLAN_ID, workoutId(1));
    state().calendarWorkoutActions?.close();
    await test.settled();
    expect(test.saves()).toEqual([]);
    test.dispose();
  });
});

describe("merging a saved note into the Calendar", () => {
  const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const field = () => screen.getByRole("textbox", { name: "Note for the coach" });
  const openTempo = () => {
    const card = document.querySelector<HTMLElement>(`[data-workout-id="${workoutId(1)}"]`);
    if (card === null) throw new Error("No Tempo card");
    fireEvent.click(card);
  };

  afterEach(() => {
    act(() => {
      useEnduragentStore.setState({
        calendar: CALENDAR_START,
        calendarWorkout: WORKOUT_CARD_CLOSED,
        calendarWorkoutNote: WORKOUT_NOTE_NONE,
      });
    });
  });

  it("shows the saved note in the sheet and after a reopen, with no new Calendar read", async () => {
    const test = connected();
    act(() => useEnduragentStore.getState().calendarActions?.showWeekOf(19980116));
    await settled();
    render(<CalendarView />);
    expect(test.reads()).toBe(1);
    openTempo();
    fireEvent.change(field(), { target: { value: "Riding indoors." } });
    fireEvent.blur(field());
    await settled();
    expect(document.querySelector("[data-workout-note-status]")).toHaveTextContent("Saved");
    expect(test.reads()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    openTempo();
    expect(field()).toHaveValue("Riding indoors.");
    expect(test.reads()).toBe(1);
    test.dispose();
  });

  it("keeps the open sheet editable when the save answers that the note is read-only now, and shows it read-only on the next open", async () => {
    const test = connected({ editableAfterSave: false });
    act(() => useEnduragentStore.getState().calendarActions?.showWeekOf(19980116));
    await settled();
    render(<CalendarView />);
    openTempo();
    fireEvent.change(field(), { target: { value: "Riding indoors." } });
    fireEvent.blur(field());
    await settled();
    expect(field()).toHaveValue("Riding indoors.");
    expect(document.querySelector("[data-workout-note-status]")).toHaveTextContent("Saved");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    openTempo();
    const sheet = screen.getByRole("dialog", { name: "Tempo" });
    expect(within(sheet).queryByRole("textbox")).toBeNull();
    expect(sheet.querySelector('[data-workout-note="read-only"]')).toHaveTextContent(
      "Riding indoors.",
    );
    expect(test.reads()).toBe(1);
    test.dispose();
  });
});

describe("asking the coach from a workout card", () => {
  it("asks Chat to put the question in the composer and opens Change in Chat, sending nothing", () => {
    const test = start();
    useEnduragentStore.getState().calendarWorkoutActions?.open(PLAN_ID, workoutId(1));
    useEnduragentStore.getState().calendarWorkoutActions?.askCoach(DRAFT);
    expect(useEnduragentStore.getState().composerPrefill).toMatchObject({
      text: DRAFT,
      mode: "plan-change",
    });
    expect(test.changeInChat).toHaveBeenCalledOnce();
    expect(test.saveAttachmentDraftText).not.toHaveBeenCalled();
    expect(test.submit).not.toHaveBeenCalled();
    test.dispose();
  });

  it("asks nothing when no workout card is open", () => {
    const test = start();
    useEnduragentStore.getState().calendarWorkoutActions?.askCoach(DRAFT);
    expect(useEnduragentStore.getState().composerPrefill).toBeNull();
    expect(test.changeInChat).not.toHaveBeenCalled();
    test.dispose();
  });
});
