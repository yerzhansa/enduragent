import type { CustomWorkout, CustomWorkoutsResult } from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import { createCalendarController, type CalendarViewState } from "../src/calendar/controller";
import {
  createCustomWorkoutController,
  type CustomSheetState,
} from "../src/calendar/custom-workout-controller";
import { calendarRead } from "./calendar-fixture";

const workout = (eventId: number) => ({ eventId }) as unknown as CustomWorkout;

describe("the custom workout sheet", () => {
  it("does not open another workout while a Remove runs, and shows its failure", async () => {
    let fail: (result: CustomWorkoutsResult) => void = () => undefined;
    const shown: CustomSheetState[] = [];
    const sheet = createCustomWorkoutController({
      call: async (request) => {
        if (request.action === "read") return { status: "read", workouts: [] };
        if (request.action === "remove") return new Promise((resolve) => (fail = resolve));
        return { status: "opened", workout: workout(request.eventId) };
      },
      find: (eventId) => workout(eventId),
      customSeq: () => 0,
      opened: vi.fn(),
      refresh: vi.fn(),
      askInChat: vi.fn(),
      publish: (next) => void shown.push(next),
    });
    sheet.open(1, "tile");
    sheet.startRemove();
    sheet.confirmRemove();
    sheet.open(2, "tile");
    expect(shown.at(-1)).toMatchObject({ kind: "open", eventId: 1, remove: { kind: "removing" } });

    fail({ status: "refused", reason: "unreachable" });
    await vi.waitFor(() =>
      expect(shown.at(-1)).toMatchObject({ eventId: 1, remove: { kind: "failed" } }),
    );
  });

  it("keeps the newer version when an open reply lands after a newer read", async () => {
    const tempo = (changed: boolean) =>
      ({
        eventId: 7,
        sport: "cycling",
        facts: { date: "1998-01-14", name: "Tempo", durationSeconds: 60 },
        changed: changed ? { yours: { name: "Tempo" } } : null,
        replaces: null,
      }) as unknown as CustomWorkout;
    let custom = [tempo(true)];
    let last: CalendarViewState | undefined;
    const calendar = createCalendarController({
      read: async () => calendarRead(19980114, null),
      readCustom: async () => ({ status: "read", workouts: custom }),
      firstDayOfWeek: () => 1,
      localTodayDateKey: () => 19980114,
      publish: (state) => (last = state),
    });
    await calendar.open();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const seen = calendar.customSeq();

    let reply: (result: CustomWorkoutsResult) => void = () => undefined;
    const opened = vi.fn(calendar.opened);
    const sheet = createCustomWorkoutController({
      call: (request) =>
        request.action === "open"
          ? new Promise((resolve) => (reply = resolve))
          : Promise.resolve({ status: "read", workouts: [] }),
      find: () => tempo(true),
      customSeq: calendar.customSeq,
      opened,
      refresh: vi.fn(),
      askInChat: vi.fn(),
      publish: vi.fn(),
    });
    sheet.open(7, "tile");
    custom = [tempo(false)];
    await calendar.refresh();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calendar.customSeq()).toBeGreaterThan(seen);

    reply({ status: "opened", workout: tempo(true) });
    await vi.waitFor(() => expect(opened).toHaveBeenCalledWith(tempo(true), seen));
    const shown = last?.kind === "ready" && last.custom?.kind === "read" ? last.custom : null;
    expect(shown?.workouts.map((workout) => workout.changed)).toEqual([null]);
  });
});
