import { expect, it } from "vitest";
import type { WorkoutHistoryClose } from "../../src/desktop-chat/ports.js";

export type WorkoutCloseState = "ready" | "partial" | "unsure" | "expired" | "sending";

export interface OpenWorkoutSet {
  readonly close: WorkoutHistoryClose;
  isOpen(): Promise<boolean>;
}

export type OpenWorkoutSetIn = (
  state: WorkoutCloseState,
  postedAtMs: number,
) => Promise<OpenWorkoutSet>;

const POSTED_AT_MS = Date.parse("1998-03-11T07:00:00.000Z");

export function workoutCloseCases(open: OpenWorkoutSetIn): void {
  it.each(["ready", "partial", "unsure", "expired"] as const)(
    "closes a %s set whose card is deleted",
    async (state) => {
      const set = await open(state, POSTED_AT_MS);
      expect(await set.isOpen()).toBe(true);
      expect(await set.close.closePostedBefore(POSTED_AT_MS + 1)).toBe("closed");
      expect(await set.isOpen()).toBe(false);
    },
  );

  it("refuses while the set is being sent, and keeps it", async () => {
    const set = await open("sending", POSTED_AT_MS);
    expect(await set.close.closePostedBefore(POSTED_AT_MS + 1)).toBe("sending");
    expect(await set.isOpen()).toBe(true);
  });

  it("is safe to close two times", async () => {
    const set = await open("ready", POSTED_AT_MS);
    await set.close.closePostedBefore(POSTED_AT_MS + 1);
    expect(await set.close.closePostedBefore(POSTED_AT_MS + 1)).toBe("closed");
    expect(await set.isOpen()).toBe(false);
  });

  it("keeps a set whose card is newer than the deleted range, also while it is being sent", async () => {
    for (const state of ["ready", "sending"] as const) {
      const set = await open(state, POSTED_AT_MS);
      expect(await set.close.closePostedBefore(POSTED_AT_MS)).toBe("closed");
      expect(await set.isOpen()).toBe(true);
    }
  });
}

export const fakeWorkoutSet: OpenWorkoutSetIn = async (state, postedAtMs) => {
  let open = true;
  return {
    isOpen: async () => open,
    close: {
      closePostedBefore: async (beforeMs) => {
        if (!open || postedAtMs >= beforeMs) return "closed";
        if (state === "sending") return "sending";
        open = false;
        return "closed";
      },
    },
  };
};
