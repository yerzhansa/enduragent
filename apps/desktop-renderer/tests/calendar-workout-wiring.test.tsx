import type { CoachClient } from "@enduragent/coach-client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopCoachClientProvider } from "../src/coach-client";
import { startCalendar } from "../src/calendar/wiring";
import type { ChatActions } from "../src/state/chat-slice";
import type { PlanLibraryActions } from "../src/state/plan-slice";
import { useEnduragentStore } from "../src/state/store";
import { PLAN_ID, workoutId } from "./calendar-fixture";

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
  });
});

describe("saving the note for the coach as the workout card closes", () => {
  function started() {
    const call = vi.fn(async (_method: string, params: { readonly action: string }) =>
      params.action === "save-workout-note"
        ? { status: "workout-note", planWorkoutId: workoutId(1), note: null }
        : { status: "refused", reason: "no-active-plan" },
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
    const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
    return { dispose, saves, settled };
  }

  const state = () => useEnduragentStore.getState();

  it.each([
    ["Close", () => state().calendarWorkoutActions?.close()],
    ["another workout", () => state().calendarWorkoutActions?.open(PLAN_ID, workoutId(2))],
    ["Ask the coach", () => state().calendarWorkoutActions?.askCoach(DRAFT)],
  ] as const)("saves the typed note at once on %s", async (_name, leave) => {
    const test = started();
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

  it("saves nothing when the card closes with no new text", async () => {
    const test = started();
    state().calendarWorkoutActions?.open(PLAN_ID, workoutId(1));
    state().calendarWorkoutActions?.close();
    await test.settled();
    expect(test.saves()).toEqual([]);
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
