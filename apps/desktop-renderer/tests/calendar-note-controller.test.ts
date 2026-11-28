import type { PlanCalendarRpcResult } from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import {
  createWorkoutNoteController,
  WORKOUT_NOTE_NONE,
  type WorkoutNoteState,
} from "../src/calendar/note-controller";

const PLAN = `${"0".repeat(25)}P`;
const FIRST = `${"0".repeat(24)}11`;
const SECOND = `${"0".repeat(24)}12`;

function answer(planWorkoutId: string, note: string): PlanCalendarRpcResult {
  const text = note.trim();
  return {
    status: "workout-note",
    planWorkoutId,
    note: text.length === 0 ? null : { text, savedAtMs: 883_958_400_000 },
  };
}

function harness() {
  const states: WorkoutNoteState[] = [];
  const pending: Array<{
    readonly request: { planId: string; planWorkoutId: string; note: string };
    resolve(result: PlanCalendarRpcResult): void;
    reject(error: Error): void;
  }> = [];
  const timers: Array<{ run: () => void; cancelled: boolean }> = [];
  const refresh = vi.fn();
  const saved = vi.fn();
  const controller = createWorkoutNoteController({
    save: (request) =>
      new Promise<PlanCalendarRpcResult>((resolve, reject) => {
        pending.push({ request, resolve, reject });
      }),
    saved,
    refresh,
    later: (run) => {
      const timer = { run, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    publish: (next) => states.push(next),
  });
  const state = () => states.at(-1) ?? WORKOUT_NOTE_NONE;
  const fireTimers = () => {
    for (const timer of timers.splice(0)) if (!timer.cancelled) timer.run();
  };
  const settle = async (result?: PlanCalendarRpcResult | Error) => {
    const call = pending.shift();
    if (call === undefined) throw new Error("No save is waiting");
    if (result instanceof Error) call.reject(result);
    else call.resolve(result ?? answer(call.request.planWorkoutId, call.request.note));
    await Promise.resolve();
    await Promise.resolve();
  };
  return {
    controller,
    state,
    published: () => states.length,
    pending,
    fireTimers,
    settle,
    refresh,
    saved,
  };
}

describe("the note controller", () => {
  it("saves one second after typing stops, shows Saving… then Saved, and clears Saved at the next keystroke", async () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "Riding");
    test.controller.type(PLAN, FIRST, "Riding indoors");
    expect(test.pending).toEqual([]);
    expect(test.state()).toMatchObject({
      workoutId: FIRST,
      text: "Riding indoors",
      status: "idle",
    });
    test.fireTimers();
    expect(test.pending.map((call) => call.request)).toEqual([
      { planId: PLAN, planWorkoutId: FIRST, note: "Riding indoors" },
    ]);
    expect(test.state()).toMatchObject({ status: "saving" });
    await test.settle();
    expect(test.state()).toMatchObject({ text: "Riding indoors", status: "saved" });
    expect(test.saved.mock.calls).toEqual([
      [FIRST, { text: "Riding indoors", savedAtMs: 883_958_400_000 }],
    ]);
    expect(test.refresh).not.toHaveBeenCalled();
    test.controller.type(PLAN, FIRST, "Riding indoors.");
    expect(test.state()).toMatchObject({ status: "idle" });
  });

  it("saves at once on blur, and blur or close with nothing new saves nothing", async () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "Legs heavy");
    test.controller.blur();
    expect(test.pending).toHaveLength(1);
    test.fireTimers();
    expect(test.pending).toHaveLength(1);
    await test.settle();
    test.controller.blur();
    test.controller.sheetOpen(null);
    expect(test.pending).toEqual([]);
    expect(test.state()).toEqual(WORKOUT_NOTE_NONE);
  });

  it("saves a pending note when the sheet closes or another workout opens, and forgets its status", async () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "Closing now");
    test.controller.sheetOpen(FIRST);
    expect(test.pending).toEqual([]);
    test.controller.sheetOpen(SECOND);
    expect(test.state()).toEqual(WORKOUT_NOTE_NONE);
    expect(test.pending.map((call) => call.request.note)).toEqual(["Closing now"]);
    test.fireTimers();
    expect(test.pending).toHaveLength(1);
    await test.settle();
    expect(test.state()).toEqual(WORKOUT_NOTE_NONE);
    expect(test.saved.mock.calls).toEqual([
      [FIRST, { text: "Closing now", savedAtMs: 883_958_400_000 }],
    ]);
    test.controller.type(PLAN, SECOND, "Second workout");
    test.controller.sheetOpen(null);
    expect(test.pending.map((call) => call.request)).toEqual([
      { planId: PLAN, planWorkoutId: SECOND, note: "Second workout" },
    ]);
  });

  it("keeps the typed text after a failed save, retries on Try again, and the next keystroke keeps the error until the retry", async () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "Riding indoors");
    test.fireTimers();
    await test.settle(new Error("local store is busy"));
    expect(test.state()).toMatchObject({ text: "Riding indoors", status: "failed" });
    test.controller.type(PLAN, FIRST, "Riding indoors!");
    expect(test.state()).toMatchObject({ status: "failed" });
    test.controller.retry();
    expect(test.state()).toMatchObject({ status: "saving" });
    expect(test.pending.map((call) => call.request.note)).toEqual(["Riding indoors!"]);
    await test.settle();
    expect(test.state()).toMatchObject({ text: "Riding indoors!", status: "saved" });
  });

  it("saves the latest text when the athlete types during a save, and shows Saved only for it", async () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "First");
    test.controller.blur();
    test.controller.type(PLAN, FIRST, "First and second");
    test.controller.blur();
    await test.settle();
    expect(test.state()).toMatchObject({ status: "saving", text: "First and second" });
    expect(test.pending.map((call) => call.request.note)).toEqual(["First and second"]);
    await test.settle();
    expect(test.state()).toMatchObject({ status: "saved", text: "First and second" });
  });

  it("finishes a closed sheet's newer text after an earlier save settles", async () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "First");
    test.controller.blur();
    test.controller.type(PLAN, FIRST, "First, then closed");
    test.controller.sheetOpen(null);
    await test.settle();
    expect(test.pending.map((call) => call.request.note)).toEqual(["First, then closed"]);
  });

  it("reopens a workout on its unsaved text while a save is out, and sends the last text last", async () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "A");
    test.controller.blur();
    test.controller.type(PLAN, FIRST, "AB");
    test.controller.sheetOpen(null);
    test.controller.sheetOpen(FIRST);
    expect(test.state()).toMatchObject({ workoutId: FIRST, text: "AB" });
    test.controller.type(PLAN, FIRST, "XYZ");
    test.controller.blur();
    expect(test.pending.map((call) => call.request.note)).toEqual(["A"]);
    await test.settle();
    expect(test.pending.map((call) => call.request.note)).toEqual(["XYZ"]);
    await test.settle();
    expect(test.pending).toEqual([]);
    expect(test.state()).toMatchObject({ text: "XYZ", status: "saved" });
  });

  it("sends every unsaved note on flush, with the newest text even while a save is out", () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "A");
    test.controller.blur();
    test.controller.type(PLAN, FIRST, "AB");
    test.controller.type(PLAN, SECOND, "Second workout");
    test.controller.flush();
    expect(test.pending.map((call) => call.request)).toEqual([
      { planId: PLAN, planWorkoutId: FIRST, note: "A" },
      { planId: PLAN, planWorkoutId: FIRST, note: "AB" },
      { planId: PLAN, planWorkoutId: SECOND, note: "Second workout" },
    ]);
    test.fireTimers();
    expect(test.pending).toHaveLength(3);
  });

  it("drops the note and reloads the Calendar when the save is refused as read-only", async () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "Typed at midnight");
    test.fireTimers();
    await test.settle({ status: "refused", reason: "note-read-only" });
    expect(test.state()).toEqual(WORKOUT_NOTE_NONE);
    expect(test.refresh).toHaveBeenCalledOnce();
    expect(test.saved).not.toHaveBeenCalled();
    test.controller.blur();
    expect(test.pending).toEqual([]);
  });

  it("sends and publishes nothing once disposed, not even when a save under way settles", async () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "A");
    test.controller.blur();
    test.controller.type(PLAN, FIRST, "AB");
    test.controller.type(PLAN, SECOND, "Second workout");
    const published = test.published();
    test.controller.dispose();
    test.fireTimers();
    await test.settle();
    test.controller.flush();
    expect(test.pending).toEqual([]);
    expect(test.saved).not.toHaveBeenCalled();
    expect(test.refresh).not.toHaveBeenCalled();
    expect(test.published()).toBe(published);
  });

  it("cuts the text at 500 characters", () => {
    const test = harness();
    test.controller.type(PLAN, FIRST, "x".repeat(620));
    expect(test.state()).toMatchObject({ text: "x".repeat(500) });
  });
});
