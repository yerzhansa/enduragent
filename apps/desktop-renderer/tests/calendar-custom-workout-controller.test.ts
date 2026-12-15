import type { CustomWorkout, CustomWorkoutsResult } from "@enduragent/coach-contract";
import { describe, expect, it, vi } from "vitest";
import {
  createCustomWorkoutController,
  type CustomSheetState,
} from "../src/calendar/custom-workout-controller";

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
    sheet.open(1);
    sheet.startRemove();
    sheet.confirmRemove();
    sheet.open(2);
    expect(shown.at(-1)).toMatchObject({ kind: "open", eventId: 1, remove: { kind: "removing" } });

    fail({ status: "refused", reason: "unreachable" });
    await vi.waitFor(() =>
      expect(shown.at(-1)).toMatchObject({ eventId: 1, remove: { kind: "failed" } }),
    );
  });
});
